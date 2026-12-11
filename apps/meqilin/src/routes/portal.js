// 客户门户 + 捐献者门户（同一个登录页、同一张账号表）。
// 客户：家里每个人各有自己的门户账号（男女分开）：只看到自己的打针、自己要传的文件，案例进度全家共用。
// 捐献者：每位捐献者一个账号，看自己的建档 / 周期进度、要做的事、打针日历、预约和视频通话，上传自己的文件；看不到客户是谁。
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
import { normalizePerson, normalizeIdentity, langPair } from '../../public/js/validate.js';
import { CASE_TYPES } from '../../public/js/categories.js';
import { readAsk, saveInquiry, freeSlots } from './inquiries.js';
import { libraryDonor } from '../../public/js/public-donor.js';

export const router = Router();
export const INVITE_DAYS = 7;
const CLIENT_UPLOADS = new Set(['identity', 'ip_tests', 'payments', 'travel']);
// 捐献者自己手上的文件：申请、照片、证件、签好的协议、报销凭证
const DONOR_UPLOADS = new Set(['预审问答', '申请表', '照片', '身份证件', '签好的文件', '报销凭证', '行程单']);
const donorUploadable = (d) => DONOR_UPLOADS.has(d.label) || d.cat === 'compensation';
const SESSION_DAYS = 30;
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const cookie = (req, name) => (req.headers.cookie || '').split(';').map((s) => s.trim().split('=')).find(([k]) => k === name)?.[1];
const bad = (res, msg, status = 400) => res.status(status).json({ error: msg });

// ───────── 员工端用：生成邀请链接 ─────────
/** 给一位家庭成员生成（或重新生成）邀请链接。已开通的人再生成 = 重设密码的链接。返回 { url, token, expires_at } */
/** target：家庭成员 id，或 { donorId } 捐献者 */
export async function createInvite(q, target, user, origin) {
  const t = typeof target === 'object' ? target : { personId: target };
  const col = t.donorId ? 'donor_id' : 'person_id';
  const id = Number(t.donorId || t.personId);
  const p = await one(t.donorId ? 'SELECT id FROM donors WHERE id=$1' : 'SELECT id FROM client_people WHERE id=$1', [id], q);
  if (!p) throw Object.assign(new Error(t.donorId ? '捐献者不存在' : '成员不存在'), { status: 404 });
  const token = crypto.randomBytes(24).toString('base64url');
  const row = await one(
    `INSERT INTO client_accounts(${col}, invite_token, invite_expires_at, invited_by, invited_at)
     VALUES ($1,$2, now() + make_interval(days => $3), $4, now())
     ON CONFLICT (${col}) DO UPDATE SET invite_token=EXCLUDED.invite_token, invite_expires_at=EXCLUDED.invite_expires_at,
       invited_by=EXCLUDED.invited_by, invited_at=now(), active=true
     RETURNING invite_expires_at, activated_at`, [id, sha(token), INVITE_DAYS, user.id], q);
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
export async function startSession(res, req, accountId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await query(`INSERT INTO client_sessions(token, account_id, expires_at) VALUES ($1,$2, now() + make_interval(days => $3))`, [sha(token), accountId, SESSION_DAYS]);
  await query('UPDATE client_accounts SET last_login_at=now() WHERE id=$1', [accountId]);
  res.setHeader('Set-Cookie', `mq_client=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${req.secure ? '; Secure' : ''}`);
}
// 一个账号是家庭成员（kind=client）或捐献者（kind=donor）
const ACCOUNT_COLS = `a.id, a.login, a.person_id, a.donor_id, CASE WHEN a.donor_id IS NULL THEN 'client' ELSE 'donor' END AS kind,
  p.client_id, COALESCE(p.name_zh, di.legal_name, d.code) AS name_zh, p.sex, cl.name_zh AS family_name, COALESCE(cl.code, d.code) AS client_code,
  d.code AS donor_code, d.kind AS donor_kind`;
const ACCOUNT_JOINS = `LEFT JOIN client_people p ON p.id=a.person_id LEFT JOIN clients cl ON cl.id=p.client_id
  LEFT JOIN donors d ON d.id=a.donor_id LEFT JOIN donor_identities di ON di.donor_id=d.id`;
async function loadAccount(req) {
  const token = cookie(req, 'mq_client');
  if (!token) return null;
  return one(
    `SELECT ${ACCOUNT_COLS} FROM client_sessions s JOIN client_accounts a ON a.id=s.account_id ${ACCOUNT_JOINS}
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
  `SELECT a.*, COALESCE(p.name_zh, di.legal_name) AS name_zh, COALESCE(p.email, di.email) AS email, COALESCE(p.phone, di.phone) AS phone,
     cl.name_zh AS family_name, d.code AS donor_code
   FROM client_accounts a ${ACCOUNT_JOINS} WHERE a.invite_token=$1`, [sha(token)]);

// 打开邀请链接：显示是谁、建议的登录名
router.get('/invite/:token', async (req, res) => {
  const a = await inviteRow(req.params.token);
  if (!a) return bad(res, '链接无效，可能已经用过了。请联系客服重新发送', 404);
  if (new Date(a.invite_expires_at) < new Date()) return bad(res, '链接已过期，请联系客服重新发送', 410);
  res.json({ name: a.name_zh, family: a.family_name, donor_code: a.donor_code, kind: a.donor_id ? 'donor' : 'client',
    login: a.login || a.email || (a.phone || '').replace(/\s/g, ''), reset: Boolean(a.activated_at) });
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
  await audit(null, null, a.activated_at ? 'portal_reset' : 'portal_activate', a.donor_id ? 'donors' : 'client_people', a.donor_id || a.person_id, {});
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

// recruit_url：捐献者在招募网站（donor.meiqilin.com）申请的，登录页和门户顶上给一个回去的链接
router.get('/me', async (req, res) => {
  const account = await loadAccount(req);
  const recruitUrl = config.recruit.url ? config.recruit.url.replace(/\/$/, '') : null;
  if (account?.donor_id) account.from_recruit = Boolean((await one('SELECT recruit_application_id FROM donors WHERE id=$1', [account.donor_id]))?.recruit_application_id);
  res.json({ account, recruit_url: recruitUrl });
});

// ───────── 登录后 ─────────
const clientOnly = (req, res, next) => (req.account.kind === 'client' ? next() : bad(res, '不存在', 404));
const donorOnly = (req, res, next) => (req.account.kind === 'donor' ? next() : bad(res, '不存在', 404));
const familyCase = (req, caseId) => one('SELECT id FROM cases WHERE id=$1 AND client_id=$2', [caseId, req.account.client_id]);

router.get('/home', need, async (req, res) => {
  const a = req.account;
  if (a.kind === 'donor') return res.json(await donorHome(a));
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
    // 客服"同步给客户"的进展（包括捐献者那边的，去掉了捐献者身份）
    c.updates = await many(
      `SELECT u.id, u.text, u.source, u.created_at, u.document_id, d.original_name AS file
       FROM client_updates u LEFT JOIN documents d ON d.id=u.document_id WHERE u.case_id=$1 ORDER BY u.created_at DESC LIMIT 50`, [c.id]);
  }
  res.json({ account: a, me, people, cases });
});

router.get('/doses', need, async (req, res) => {
  if (req.account.kind === 'donor') {
    const doses = await many(
      `SELECT m.id, m.kind, m.drug, m.dose, m.route, m.notes, m.timezone, m.starts_at, m.status, to_char(m.on_date,'YYYY-MM-DD') AS on_date,
              to_char(m.at_time,'HH24:MI') AS at_time, ${PROOFS_SQL} AS proofs
       FROM med_doses m WHERE ${DONOR_OWNS('m')} ORDER BY m.starts_at`, [req.account.donor_id]);
    return res.json({ doses, today: bjToday() });
  }
  const doses = await many(
    `SELECT m.id, m.case_id, m.kind, m.drug, m.dose, m.route, m.notes, m.timezone, m.starts_at, m.status, m.person_id,
            to_char(m.on_date,'YYYY-MM-DD') AS on_date, to_char(m.at_time,'HH24:MI') AS at_time, p.name_zh AS person_name, ${PROOFS_SQL} AS proofs
     FROM med_doses m JOIN cases c ON c.id=m.case_id LEFT JOIN client_people p ON p.id=m.person_id
     WHERE c.client_id=$1 AND (m.person_id IS NULL OR m.person_id=$2) ORDER BY m.starts_at`, [req.account.client_id, req.account.person_id]);
  res.json({ doses, today: bjToday() });
});

const up = multer({ storage: multer.memoryStorage(), limits: { fileSize: PROOF_MAX } });
router.post('/doses/:id/proof', need, up.single('file'), async (req, res) => {
  const d = req.account.kind === 'donor'
    ? await one(`SELECT m.id FROM med_doses m WHERE m.id=$2 AND ${DONOR_OWNS('m')}`, [req.account.donor_id, Number(req.params.id)])
    : await one('SELECT m.id FROM med_doses m JOIN cases c ON c.id=m.case_id WHERE m.id=$1 AND c.client_id=$2 AND (m.person_id IS NULL OR m.person_id=$3)', [Number(req.params.id), req.account.client_id, req.account.person_id]);
  if (!d) return bad(res, '不存在', 404);
  try {
    const doc = await tx((q) => saveDoseProof(q, d.id, req.file, { account: req.account }));
    res.json({ id: doc.id, file_name: doc.file_name });
  } catch (e) { bad(res, e.message, e.status || 400); }
});

// 客户传文件：进"待归档"，客服核对后归到对应步骤（客户传错了不会直接算数）
router.post('/cases/:id/upload', need, clientOnly, multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } }).single('file'), async (req, res) => {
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

// 只能看自己（家庭）上传的文件、打针凭证、客服同步给自己的文件
router.get('/documents/:id', need, async (req, res) => {
  const id = Number(req.params.id);
  const d = req.account.kind === 'donor'
    ? await one(`SELECT d.* FROM documents d WHERE d.id=$2 AND ${DONOR_OWNS('d')} AND (d.client_account_id=$3 OR d.dose_id IS NOT NULL)`, [req.account.donor_id, id, req.account.id])
    : await one(`SELECT d.* FROM documents d WHERE d.id=$1 AND (
        (d.case_id IN (SELECT id FROM cases WHERE client_id=$2) AND (d.client_account_id IS NOT NULL OR d.dose_id IS NOT NULL))
        OR EXISTS (SELECT 1 FROM client_updates u JOIN cases c ON c.id=u.case_id WHERE u.document_id=d.id AND c.client_id=$2))`, [id, req.account.client_id]);
  if (!d) return res.status(404).end();
  res.setHeader('Content-Type', d.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(d.original_name)}`);
  const body = await storage.stream(d.storage_key);
  if (!body) return res.status(404).end();
  body.on('error', () => res.destroy()).pipe(res);
});

// 客户自己填地址时的验证（同员工系统那一个）
router.post('/address/validate', need, async (req, res) => { res.json(await validateAddress(req.body || {})); });

// 改自己的联系方式、地址、语言、提醒设置
// 客户约会议：看自己案例上排好的会议（进会链接）和自己提过的请求；提一个新请求，客服确认时间后在案例上排会议
router.get('/meetings', need, clientOnly, async (req, res) => {
  const a = req.account;
  const meetings = await many(
    `SELECT m.id, m.topic, m.starts_at, m.duration_min, m.timezone, m.join_url, m.passcode, m.status, c.code AS case_code
     FROM meetings m JOIN cases c ON c.id=m.case_id WHERE c.client_id=$1 AND m.with_whom='client' AND m.status <> 'cancelled'
       AND m.starts_at > now() - interval '1 day' ORDER BY m.starts_at LIMIT 20`, [a.client_id]);
  const requests = await many(
    `SELECT i.id, i.ref, i.status, i.meeting, i.created_at FROM inquiries i WHERE i.client_id=$1 AND i.source='portal' AND i.person_id=$2
     ORDER BY i.created_at DESC LIMIT 10`, [a.client_id, a.person_id]);
  res.json({ meetings, requests });
});

// 约会议的错误代码 → 门户里给客户看的话
const ASK_ZH = { meeting_method: '请选会议方式', meeting_time: '请选一个顾问的时间，或者自己提时间 / 勾"什么时候都行"', slot_taken: '这个时间刚被约走了，请换一个' };

/** 门户里约会议（普通会议、"请顾问介绍这位捐卵者"共用）：选顾问的空闲时段，或自己提时间 */
async function portalAsk(req, res, { topic, services, about = {} }) {
  const a = req.account;
  const { meeting, slot_at: slotAt, error } = readAsk(req.body || {});
  if (error) return bad(res, ASK_ZH[error] || error);
  meeting.topic = meeting.topic || topic;
  if (!meeting.topic) return bad(res, '写一下想聊什么');
  const pending = await one(`SELECT count(*)::int AS n FROM inquiries WHERE person_id=$1 AND source='portal' AND status IN ('new','contacted')`, [a.person_id]);
  if (pending.n >= 3) return bad(res, '您已经有几个请求在等客服确认了，请稍等', 429);
  const p = await one('SELECT * FROM client_people WHERE id=$1', [a.person_id]);
  const c = await one(`SELECT id, case_type FROM cases WHERE client_id=$1 AND status NOT IN ('Closed','Withdrawn') ORDER BY opened_at DESC LIMIT 1`, [a.client_id]);
  try {
    const row = await tx(async (q) => {
      if (slotAt && !(await freeSlots(q)).includes(slotAt)) throw Object.assign(new Error('slot_taken'), { status: 409 });
      const r = await saveInquiry(q, {
        source: 'portal', client_id: a.client_id, case_id: c?.id || null, person_id: a.person_id, name_zh: p.name_zh, en_first: p.en_first, en_last: p.en_last, sex: p.sex,
        email: p.email, phone: p.phone, wechat: p.wechat, whatsapp: p.whatsapp, languages: p.languages || [], services: services || (c ? [c.case_type] : ['consult']), about, meeting, slot_at: slotAt,
      });
      await audit(q, null, 'create', 'inquiries', r.id, { source: 'portal', client_account: a.id, donor: about.donor });
      return r;
    });
    res.json({ ...row, slot_at: slotAt });
  } catch (e) { if (e.message === 'slot_taken') return bad(res, ASK_ZH.slot_taken, 409); throw e; }
}

router.post('/meeting-request', need, clientOnly, (req, res) => portalAsk(req, res, {}));

// ───────── 捐卵者 / 捐精者库（只给登录的客户看，去身份化；?kind=sperm 看捐精者） ─────────
const LIBRARY = `SELECT d.id, d.code, d.kind, d.region, d.proven, d.cycles_done, d.profile, (f.donor_id IS NOT NULL) AS fav
  FROM donors d LEFT JOIN client_donor_favorites f ON f.donor_id=d.id AND f.client_id=$1
  WHERE d.listed AND d.status='Candidate' AND d.kind IN ('egg','sperm')`;
const libRow = (r) => ({ ...libraryDonor(r), fav: r.fav });

router.get('/donors', need, clientOnly, async (req, res) => {
  const kind = req.query.kind === 'sperm' ? 'sperm' : 'egg';
  res.json((await many(`${LIBRARY} AND d.kind=$2 ORDER BY d.proven DESC, d.code`, [req.account.client_id, kind])).map(libRow));
});
router.get('/donors/:code', need, clientOnly, async (req, res) => {
  const d = await one(`${LIBRARY} AND d.code=$2`, [req.account.client_id, String(req.params.code).slice(0, 40)]);
  if (!d) return bad(res, '这份档案已经下架或不存在', 404);
  res.json(libRow(d));
});
router.post('/donors/:code/favorite', need, clientOnly, async (req, res) => {
  const d = await one(`${LIBRARY} AND d.code=$2`, [req.account.client_id, String(req.params.code).slice(0, 40)]);
  if (!d) return bad(res, '这份档案已经下架或不存在', 404);
  if (req.body?.on === false) await query('DELETE FROM client_donor_favorites WHERE client_id=$1 AND donor_id=$2', [req.account.client_id, d.id]);
  else await query('INSERT INTO client_donor_favorites(client_id, donor_id, added_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [req.account.client_id, d.id, req.account.person_id]);
  res.json({ code: d.code, fav: req.body?.on !== false });
});
// 请顾问介绍这位：建一条门户约会议请求，员工"咨询"里看到是哪位捐献者
router.post('/donors/:code/ask', need, clientOnly, async (req, res) => {
  const d = await one(`${LIBRARY} AND d.code=$2`, [req.account.client_id, String(req.params.code).slice(0, 40)]);
  if (!d) return bad(res, '这份档案已经下架或不存在', 404);
  await query('INSERT INTO client_donor_favorites(client_id, donor_id, added_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [req.account.client_id, d.id, req.account.person_id]);
  const sperm = d.kind === 'sperm';
  return portalAsk(req, res, { topic: `想了解${sperm ? '捐精者' : '捐卵者'} ${d.code}`, services: [sperm ? 'donor_sperm_surrogacy' : 'donor_egg_surrogacy'], about: { donor: d.code, note: String(req.body?.note || '').trim().slice(0, 1000) || undefined } });
});

router.patch('/me', need, async (req, res) => {
  if (req.account.kind === 'donor') return donorPatchMe(req, res);
  const allowed = ['wechat', 'phone', 'whatsapp', 'email', 'address', 'language', 'languages', 'remind', 'remind_lead_min'];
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

// ───────── 捐献者门户 ─────────
const bjToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
/** 这一行（打针 / 文件 / 步骤）属于捐献者 $1：建档本身或者他的周期 */
const DONOR_OWNS = (t) => `(${t}.donor_id=$1 OR ${t}.donor_cycle_id IN (SELECT id FROM donor_cycles WHERE donor_id=$1))`;

async function donorHome(a) {
  const id = a.donor_id;
  const donor = await one(
    `SELECT d.id, d.code, d.kind, d.status, d.funnel_stage, d.country, d.language, d.languages,
            i.first_name, i.last_name, i.legal_name, i.phone, i.whatsapp, i.email, i.addr
     FROM donors d LEFT JOIN donor_identities i ON i.donor_id=d.id WHERE d.id=$1`, [id]);
  // 周期：只给自己的日程、诊所、状态；不给客户、补偿以外的内部信息
  const cycles = await many(
    `SELECT y.id, y.code, y.kind, y.status, y.key_dates, o.name AS clinic, o.timezone AS clinic_tz
     FROM donor_cycles y LEFT JOIN organizations o ON o.id=y.clinic_id WHERE y.donor_id=$1 AND y.status <> 'Cancelled' ORDER BY y.opened_at DESC`, [id]);
  const steps = await many(
    `SELECT s.id, s.step_key AS key, s.name, s.stage, s.status, s.due_at, s.donor_cycle_id, s.def->>'role' AS role, s.def->'docs' AS docs,
            (SELECT json_agg(x.label) FROM documents x WHERE x.step_id=s.id) AS have
     FROM steps s WHERE ${DONOR_OWNS('s')} AND s.mirror_of IS NULL ORDER BY s.donor_cycle_id NULLS FIRST, COALESCE(s.attempt_no,1), s.seq`, [id]);
  for (const s of steps) {
    const have = new Set(s.have || []);
    s.missing = s.status === 'todo' ? (s.docs || []).filter(donorUploadable).map((d) => d.label).filter((l) => !have.has(l)) : [];
    s.mine = s.status === 'todo' && (s.missing.length > 0 || Boolean(s.due_at));
    delete s.docs; delete s.have;
  }
  const visible = steps.filter((s) => s.role !== 'finance');
  for (const s of visible) delete s.role;
  // 日程：预约（B 超、取卵……）+ 视频通话（给对方的链接，不给主持人链接）
  const appts = await many(
    `SELECT a.id, a.kind, a.title, a.starts_at, a.timezone, o.name AS place FROM appointments a LEFT JOIN organizations o ON o.id=a.org_id
     WHERE a.donor_cycle_id IN (SELECT id FROM donor_cycles WHERE donor_id=$1) AND a.starts_at > now() - interval '1 day' ORDER BY a.starts_at LIMIT 30`, [id]);
  const meetings = await many(
    `SELECT m.id, m.topic, m.starts_at, m.duration_min, m.timezone, m.join_url, m.passcode, m.status FROM meetings m
     WHERE ${DONOR_OWNS('m')} AND m.with_whom='donor' AND m.status <> 'cancelled' AND m.starts_at > now() - interval '1 day' ORDER BY m.starts_at LIMIT 20`, [id]);
  const uploads = await many(
    `SELECT d.id, d.label, d.original_name, d.status, d.uploaded_at FROM documents d WHERE ${DONOR_OWNS('d')} AND d.client_account_id=$2 AND d.dose_id IS NULL
     ORDER BY d.id DESC LIMIT 30`, [id, a.id]);
  return { account: a, donor, cycles, steps: visible, appts, meetings, uploads };
}

// 捐献者传文件：进"待归档"，协调员核对后归档
router.post('/donor/upload', need, donorOnly, multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } }).single('file'), async (req, res) => {
  if (!req.file) return bad(res, '请选文件');
  const a = req.account;
  const label = String(req.body?.label || '').trim().slice(0, 80) || req.file.originalname;
  const hash = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
  const key = `${a.donor_code}/donor-${Date.now()}-${hash.slice(0, 8)}${(req.file.originalname.match(/\.[a-z0-9]+$/i) || [''])[0]}`;
  await storage.put(key, req.file.buffer);
  const doc = await one(
    `INSERT INTO documents(donor_id, category, label, file_name, original_name, storage_key, mime, size_bytes, sha256, status, client_account_id)
     VALUES ($1,'unfiled',$2,$3,$4,$5,$6,$7,$8,'unfiled',$9) RETURNING id, label, original_name, status, uploaded_at`,
    [a.donor_id, label, `${a.donor_code}_待归档_捐献者上传_${req.file.originalname}`, req.file.originalname, key, req.file.mimetype, req.file.size, hash, a.id]);
  await audit(null, null, 'upload', 'documents', doc.id, { file_name: req.file.originalname, by_donor: a.id });
  res.json(doc);
});

// 捐献者改自己的联系方式、地址、语言（名字、证件信息要协调员核实后改）
async function donorPatchMe(req, res) {
  const id = req.account.donor_id;
  const cur = await one('SELECT d.country, d.language, d.languages, i.* FROM donors d LEFT JOIN donor_identities i ON i.donor_id=d.id WHERE d.id=$1', [id]);
  const b = req.body || {};
  const merged = { first_name: cur.first_name, last_name: cur.last_name, phone: cur.phone, whatsapp: cur.whatsapp, email: cur.email, addr: cur.addr };
  for (const k of ['phone', 'whatsapp', 'email']) if (k in b) merged[k] = b[k];
  if ('address' in b) merged.addr = b.address;
  if ('addr' in b) merged.addr = b.addr;
  const { identity, error } = normalizeIdentity(merged, merged.addr?.country || cur.country || 'US');
  if (error) return bad(res, error);
  const langs = 'languages' in b || 'language' in b ? langPair(b, cur.language) : { language: cur.language, languages: cur.languages };
  await tx(async (q) => {
    await query(`UPDATE donor_identities SET phone=$2, whatsapp=$3, email=$4, addr=$5, address=$6 WHERE donor_id=$1`,
      [id, identity.phone, identity.whatsapp, identity.email, identity.addr ? JSON.stringify(identity.addr) : null, identity.address], q);
    await query('UPDATE donors SET language=$2, languages=$3 WHERE id=$1', [id, langs.language, langs.languages], q);
  });
  await audit(null, null, 'update', 'donor_identities', id, { by_donor: req.account.id, fields: Object.keys(b) });
  res.json({ ok: true });
}
