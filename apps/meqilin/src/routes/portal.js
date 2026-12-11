// 客户门户。家里每个人各有自己的门户账号（男女分开）：只看到自己的打针、自己要传的文件，案例进度全家共用。
// 员工直接登录系统；客户不能自己注册：员工建好客户档案后，给某位家庭成员生成邀请链接（7 天有效），
// 客户打开链接设登录名和密码才开通。客户只能看自己家庭的案例进度、打针日历（上传打针照片 / 视频）、要传的文件、自己的联系方式。
// 和员工系统完全分开：单独的会话 cookie（mq_client），这里的接口不会返回员工备注、内部沟通记录、敏感文件。
import { Router } from 'express';
import crypto from 'node:crypto';
import multer from 'multer';
import { one, many, tx, query } from '../db/index.js';
import { hashPassword, verifyPassword } from '../auth.js';
import { audit } from '../domain/audit.js';
import { config } from '../config.js';
import { storage } from '../domain/documents.js';
import { PROOFS_SQL } from '../domain/instructions.js';
import { saveDoseProof, PROOF_MAX } from '../domain/proofs.js';
import { validateAddress } from '../domain/address.js';
import { syncPersonReminders } from '../domain/wechat.js';
import { normalizePerson } from '../../public/js/validate.js';
import { CASE_TYPES } from '../../public/js/categories.js';

export const router = Router();
export const INVITE_DAYS = 7;
const CLIENT_UPLOADS = new Set(['identity', 'ip_tests', 'payments', 'travel']);
const SESSION_DAYS = 30;
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const cookie = (req, name) => (req.headers.cookie || '').split(';').map((s) => s.trim().split('=')).find(([k]) => k === name)?.[1];
const bad = (res, msg, status = 400) => res.status(status).json({ error: msg });

// ───────── 员工端用：生成邀请链接 ─────────
/** 给一位家庭成员生成（或重新生成）邀请链接。已开通的人再生成 = 重设密码的链接。返回 { url, token, expires_at } */
export async function createInvite(q, personId, user, origin) {
  const p = await one('SELECT id FROM client_people WHERE id=$1', [personId], q);
  if (!p) throw Object.assign(new Error('成员不存在'), { status: 404 });
  const token = crypto.randomBytes(24).toString('base64url');
  const row = await one(
    `INSERT INTO client_accounts(person_id, invite_token, invite_expires_at, invited_by, invited_at)
     VALUES ($1,$2, now() + make_interval(days => $3), $4, now())
     ON CONFLICT (person_id) DO UPDATE SET invite_token=EXCLUDED.invite_token, invite_expires_at=EXCLUDED.invite_expires_at,
       invited_by=EXCLUDED.invited_by, invited_at=now(), active=true
     RETURNING invite_expires_at, activated_at`, [personId, sha(token), INVITE_DAYS, user.id], q);
  const base = config.portalBase || origin;
  return { token, url: `${base}/portal/invite/${token}`, expires_at: row.invite_expires_at, reset: Boolean(row.activated_at) };
}

// ───────── 会话 ─────────
const fails = new Map(); // 登录失败次数（按登录名，15 分钟 10 次）
function throttled(login) {
  const f = fails.get(login);
  if (!f || f.until < Date.now()) return false;
  return f.n >= 10;
}
function failed(login) {
  const f = fails.get(login);
  if (!f || f.until < Date.now()) fails.set(login, { n: 1, until: Date.now() + 15 * 60e3 });
  else f.n += 1;
}
async function startSession(res, req, accountId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await query(`INSERT INTO client_sessions(token, account_id, expires_at) VALUES ($1,$2, now() + make_interval(days => $3))`, [sha(token), accountId, SESSION_DAYS]);
  await query('UPDATE client_accounts SET last_login_at=now() WHERE id=$1', [accountId]);
  res.setHeader('Set-Cookie', `mq_client=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${req.secure ? '; Secure' : ''}`);
}
async function loadAccount(req) {
  const token = cookie(req, 'mq_client');
  if (!token) return null;
  return one(
    `SELECT a.id, a.login, a.person_id, p.client_id, p.name_zh, p.sex, cl.name_zh AS family_name, cl.code AS client_code
     FROM client_sessions s JOIN client_accounts a ON a.id=s.account_id JOIN client_people p ON p.id=a.person_id JOIN clients cl ON cl.id=p.client_id
     WHERE s.token=$1 AND s.expires_at > now() AND a.active AND a.activated_at IS NOT NULL`, [sha(token)]);
}
const need = async (req, res, next) => {
  try {
    req.account = await loadAccount(req);
    if (!req.account) return bad(res, '请先登录', 401);
    next();
  } catch (e) { next(e); }
};
const inviteRow = (token) => one(
  `SELECT a.*, p.name_zh, p.email, p.phone, cl.name_zh AS family_name FROM client_accounts a JOIN client_people p ON p.id=a.person_id
   JOIN clients cl ON cl.id=p.client_id WHERE a.invite_token=$1`, [sha(token)]);

// 打开邀请链接：显示是谁、建议的登录名
router.get('/invite/:token', async (req, res) => {
  const a = await inviteRow(req.params.token);
  if (!a) return bad(res, '链接无效，可能已经用过了。请联系客服重新发送', 404);
  if (new Date(a.invite_expires_at) < new Date()) return bad(res, '链接已过期，请联系客服重新发送', 410);
  res.json({ name: a.name_zh, family: a.family_name, login: a.login || a.email || (a.phone || '').replace(/\s/g, ''), reset: Boolean(a.activated_at) });
});

// 设登录名和密码 → 开通并登录
router.post('/invite/:token', async (req, res) => {
  const a = await inviteRow(req.params.token);
  if (!a || new Date(a.invite_expires_at) < new Date()) return bad(res, '链接无效或已过期，请联系客服重新发送', 410);
  const login = String(req.body?.login || '').trim().toLowerCase();
  const pw = String(req.body?.password || '');
  if (!/^\S{4,}$/.test(login)) return bad(res, '登录名用邮箱或手机号');
  if (pw.length < 8 || !/\d/.test(pw) || !/[a-z]/i.test(pw)) return bad(res, '密码至少 8 位，要有字母和数字');
  const taken = await one('SELECT id FROM client_accounts WHERE lower(login)=$1 AND id<>$2', [login, a.id]);
  if (taken) return bad(res, '这个登录名已经有人用了，换一个');
  await query(`UPDATE client_accounts SET login=$2, password_hash=$3, invite_token=NULL, invite_expires_at=NULL, activated_at=COALESCE(activated_at, now()) WHERE id=$1`,
    [a.id, login, hashPassword(pw)]);
  await query('DELETE FROM client_sessions WHERE account_id=$1', [a.id]); // 重设密码：之前登录的设备都退出
  await audit(null, null, a.activated_at ? 'portal_reset' : 'portal_activate', 'client_people', a.person_id, {});
  await startSession(res, req, a.id);
  res.json({ ok: true });
});

router.post('/login', async (req, res) => {
  const login = String(req.body?.login || '').trim().toLowerCase();
  if (throttled(login)) return bad(res, '尝试次数太多，请 15 分钟后再试', 429);
  const a = await one('SELECT * FROM client_accounts WHERE lower(login)=$1 AND active AND activated_at IS NOT NULL', [login]);
  if (!a || !verifyPassword(String(req.body?.password || ''), a.password_hash)) { failed(login); return bad(res, '登录名或密码不对', 401); }
  fails.delete(login);
  await startSession(res, req, a.id);
  res.json({ ok: true });
});

router.post('/logout', async (req, res) => {
  const token = cookie(req, 'mq_client');
  if (token) await query('DELETE FROM client_sessions WHERE token=$1', [sha(token)]);
  res.setHeader('Set-Cookie', 'mq_client=; Path=/; Max-Age=0');
  res.json({ ok: true });
});

router.get('/me', async (req, res) => { res.json({ account: await loadAccount(req) }); });

// ───────── 登录后 ─────────
const familyCase = (req, caseId) => one('SELECT id FROM cases WHERE id=$1 AND client_id=$2', [caseId, req.account.client_id]);

router.get('/home', need, async (req, res) => {
  const a = req.account;
  const me = await one(`SELECT id, sex, name_zh, cn_last, cn_first, en_first, en_last, wechat, phone, whatsapp, email, address, language, remind, remind_lead_min
                        FROM client_people WHERE id=$1`, [a.person_id]);
  const people = await many('SELECT id, sex, name_zh FROM client_people WHERE client_id=$1 ORDER BY sort, id', [a.client_id]);
  const cases = await many(
    `SELECT c.id, c.code, c.case_type, c.status, c.current_stage, c.key_dates, o.name AS clinic, o.timezone AS clinic_tz
     FROM cases c LEFT JOIN organizations o ON o.id=c.clinic_id
     WHERE c.client_id=$1 AND c.status NOT IN ('Withdrawn') ORDER BY c.opened_at DESC`, [a.client_id]);
  for (const c of cases) {
    c.type_name = CASE_TYPES[c.case_type];
    // 客户看得到的步骤：名字、阶段、状态；不给备注、内部文件
    c.steps = await many(
      `SELECT s.id, s.name, s.stage, s.status, s.def->>'role' AS role, s.person_id, s.due_at, s.def->'docs' AS docs,
              (SELECT json_agg(d.label) FROM documents d WHERE d.step_id=s.id) AS have
       FROM steps s WHERE s.case_id=$1 AND s.mirror_of IS NULL ORDER BY COALESCE(s.attempt_no,1), s.seq`, [c.id]);
    // 只列已经走到的阶段（当前阶段和之前），后面的还早
    const order = [...new Set(c.steps.map((s) => s.stage))];
    const reached = order.indexOf(c.current_stage);
    for (const s of c.steps) {
      const have = new Set(s.have || []);
      // 要客户自己传的：准父母负责（role=ip）、还没做完、客户手上的文件（证件、检查、付款凭证、行程）；分人的步骤只给本人
      s.mine = s.status === 'todo' && s.role === 'ip' && (!s.person_id || s.person_id === a.person_id) && (reached < 0 || order.indexOf(s.stage) <= reached);
      s.missing = s.mine ? (s.docs || []).filter((d) => CLIENT_UPLOADS.has(d.cat)).map((d) => d.label).filter((l) => !have.has(l)) : [];
      delete s.docs; delete s.have; delete s.role;
    }
    c.uploads = await many(
      `SELECT d.id, d.label, d.original_name, d.status, d.uploaded_at FROM documents d WHERE d.case_id=$1 AND d.client_account_id IS NOT NULL AND d.dose_id IS NULL
       ORDER BY d.id DESC LIMIT 30`, [c.id]);
  }
  res.json({ account: a, me, people, cases });
});

router.get('/doses', need, async (req, res) => {
  const doses = await many(
    `SELECT m.id, m.case_id, m.kind, m.drug, m.dose, m.route, m.notes, m.timezone, m.starts_at, m.status, m.person_id,
            to_char(m.on_date,'YYYY-MM-DD') AS on_date, to_char(m.at_time,'HH24:MI') AS at_time, p.name_zh AS person_name, ${PROOFS_SQL} AS proofs
     FROM med_doses m JOIN cases c ON c.id=m.case_id LEFT JOIN client_people p ON p.id=m.person_id
     WHERE c.client_id=$1 AND (m.person_id IS NULL OR m.person_id=$2) ORDER BY m.starts_at`, [req.account.client_id, req.account.person_id]);
  res.json({ doses, today: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date()) });
});

const up = multer({ storage: multer.memoryStorage(), limits: { fileSize: PROOF_MAX } });
router.post('/doses/:id/proof', need, up.single('file'), async (req, res) => {
  const d = await one('SELECT m.id FROM med_doses m JOIN cases c ON c.id=m.case_id WHERE m.id=$1 AND c.client_id=$2 AND (m.person_id IS NULL OR m.person_id=$3)', [Number(req.params.id), req.account.client_id, req.account.person_id]);
  if (!d) return bad(res, '不存在', 404);
  try {
    const doc = await tx((q) => saveDoseProof(q, d.id, req.file, { account: req.account }));
    res.json({ id: doc.id, file_name: doc.file_name });
  } catch (e) { bad(res, e.message, e.status || 400); }
});

// 客户传文件：进"待归档"，客服核对后归到对应步骤（客户传错了不会直接算数）
router.post('/cases/:id/upload', need, multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } }).single('file'), async (req, res) => {
  const c = await familyCase(req, Number(req.params.id));
  if (!c || !req.file) return bad(res, req.file ? '不存在' : '请选文件', req.file ? 404 : 400);
  const label = String(req.body?.label || '').trim().slice(0, 80) || req.file.originalname;
  const code = (await one('SELECT code FROM cases WHERE id=$1', [c.id])).code;
  const hash = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
  const key = `${code}/client-${Date.now()}-${hash.slice(0, 8)}${(req.file.originalname.match(/\.[a-z0-9]+$/i) || [''])[0]}`;
  await storage.put(key, req.file.buffer);
  const doc = await one(
    `INSERT INTO documents(case_id, category, label, file_name, original_name, storage_key, mime, size_bytes, sha256, status, client_account_id, person_id)
     VALUES ($1,'unfiled',$2,$3,$4,$5,$6,$7,$8,'unfiled',$9,$10) RETURNING id, label, original_name, status, uploaded_at`,
    [c.id, label, `${code}_待归档_客户上传_${req.file.originalname}`, req.file.originalname, key, req.file.mimetype, req.file.size, hash, req.account.id, req.account.person_id]);
  await audit(null, null, 'upload', 'documents', doc.id, { file_name: req.file.originalname, by_client: req.account.id });
  res.json(doc);
});

// 只能看自己家庭上传的文件和打针凭证
router.get('/documents/:id', need, async (req, res) => {
  const d = await one(`SELECT d.* FROM documents d JOIN cases c ON c.id=d.case_id WHERE d.id=$1 AND c.client_id=$2 AND (d.client_account_id IS NOT NULL OR d.dose_id IS NOT NULL)`,
    [Number(req.params.id), req.account.client_id]);
  if (!d) return res.status(404).end();
  res.setHeader('Content-Type', d.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(d.original_name)}`);
  storage.stream(d.storage_key).on('error', () => res.status(404).end()).pipe(res);
});

// 客户自己填地址时的验证（同员工系统那一个）
router.post('/address/validate', need, async (req, res) => { res.json(await validateAddress(req.body || {})); });

// 改自己的联系方式、地址、语言、提醒设置
router.patch('/me', need, async (req, res) => {
  const allowed = ['wechat', 'phone', 'whatsapp', 'email', 'address', 'language', 'remind', 'remind_lead_min'];
  const b = Object.fromEntries(Object.entries(req.body || {}).filter(([k]) => allowed.includes(k)));
  const { person, error } = normalizePerson(b, { canContact: true, countryHint: 'CN' });
  if (error) return bad(res, error);
  const cols = Object.keys(person);
  if (!cols.length) return res.json({ ok: true });
  if ('address' in person) person.address = person.address ? JSON.stringify(person.address) : null;
  await tx(async (q) => {
    await query(`UPDATE client_people SET ${cols.map((k, i) => `${k}=$${i + 2}`).join(', ')} WHERE id=$1`, [req.account.person_id, ...cols.map((k) => person[k])], q);
    await syncPersonReminders(q, req.account.person_id);
  });
  await audit(null, null, 'update', 'client_people', req.account.person_id, { by_client: req.account.id, fields: cols });
  res.json({ ok: true });
});
