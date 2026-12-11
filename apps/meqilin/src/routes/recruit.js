// 招募网站 → 美麒麟：招募网站上有人交预审、状态变了（Move to next step、Approve for screening……），
// 招募网站把申请推过来，这边建 / 更新捐献者档案。不走员工登录，用共享密钥签名：
//   POST /api/integrations/recruit/applications
//   x-recruit-timestamp: 秒级时间戳
//   x-recruit-signature: sha256=hex(HMAC_SHA256(RECRUIT_SYNC_SECRET, `${timestamp}.${原始 body}`))
//   body：一条申请（招募网站 applications 表的一行），或 { applications: [ … ] }
import crypto from 'node:crypto';
import { Router } from 'express';
import { config } from '../config.js';
import { one, query, tx } from '../db/index.js';
import { nextCode } from '../domain/codes.js';
import { instantiate, latestTemplate } from '../domain/workflow.js';
import { audit } from '../domain/audit.js';
import { normalizeIdentity } from '../../public/js/validate.js';
import { countryCode } from '../../public/js/intl.js';
import { recruitTarget, recruitDoneSteps, RECRUIT_STATUSES } from '../../public/js/recruit.js';
import { cleanProfile } from './donors.js';
import { startSession } from './portal.js';
import { createSession } from '../auth.js';
import { signTicket, readTicket, safePath } from '../domain/sso.js';

export const router = Router();

export function signRecruit(body, ts = Math.floor(Date.now() / 1000), secret = config.recruit.secret) {
  return { 'x-recruit-timestamp': String(ts), 'x-recruit-signature': `sha256=${crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex')}` };
}

function verify(req) {
  if (!config.recruit.secret) return false;
  const ts = Number(req.headers['x-recruit-timestamp']);
  if (!ts || Math.abs(Date.now() / 1000 - ts) > 300) return false; // 5 分钟内，防重放
  const want = signRecruit(req.rawBody || Buffer.alloc(0), ts)['x-recruit-signature'];
  const got = String(req.headers['x-recruit-signature'] || '');
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? undefined : Number(v));

/** 一条招募网站申请 → 捐献者。按 recruit_application_id 找；没有就按邮箱 + 类型认领老档案；再没有就新建 */
export async function upsertFromRecruit(q, a) {
  const appId = String(a.id || '').trim();
  if (!appId) throw Object.assign(new Error('缺申请 id'), { status: 400 });
  if (a.status && !RECRUIT_STATUSES.includes(a.status)) throw Object.assign(new Error(`不认识的状态 ${a.status}`), { status: 400 });
  const kind = a.donor_type === 'sperm' ? 'sperm' : 'egg';
  const country = countryCode(a.country) || 'US';
  const { identity, error } = normalizeIdentity({ first_name: a.first_name, last_name: a.last_name, email: a.email, phone: a.phone }, country);
  if (error) throw Object.assign(new Error(error), { status: 400 });
  const profile = Object.fromEntries(Object.entries({
    height_cm: num(a.height_in) && Math.round(num(a.height_in) * 2.54), weight_kg: num(a.weight_lb) && Math.round(num(a.weight_lb) * 0.4536),
    height_in: num(a.height_in), weight_lb: num(a.weight_lb), bmi: num(a.bmi), education: a.education || undefined,
    age: /^\d{4}-\d{2}-\d{2}/.test(a.date_of_birth || '') ? Math.floor((Date.now() - new Date(a.date_of_birth)) / 31557600000) : undefined,
    location: [a.city, a.state || a.region, a.zip || a.postal_code].filter(Boolean).join(', ') || undefined, source: '招募网站',
  }).filter(([, v]) => v !== undefined));
  // 招募网站完整申请里的去身份化资料（眼睛、头发、血型、族裔、学校、职业、自我介绍……）直接进档案
  Object.assign(profile, cleanProfile(a.profile || {}, kind));
  const region = a.state || a.region || null;

  let donor = await one('SELECT * FROM donors WHERE recruit_application_id=$1', [appId], q);
  if (!donor && identity.email) {
    donor = await one(`SELECT d.* FROM donors d JOIN donor_identities i ON i.donor_id=d.id
      WHERE lower(i.email)=lower($1) AND d.kind=$2 AND d.recruit_application_id IS NULL ORDER BY d.id LIMIT 1`, [identity.email, kind], q);
  }
  let created = false;
  if (!donor) {
    donor = await one(`INSERT INTO donors(code, kind, region, profile, country, language, languages, funnel_stage, recruit_application_id)
      VALUES ($1,$2,$3,$4,$5,'en','{en}','prescreen',$6) RETURNING *`,
    [await nextCode(q, 'donor', country), kind, region, JSON.stringify(profile), country, appId], q);
    await instantiate(q, { subject: 'donor', id: donor.id, template: await latestTemplate('donor_onboarding', q) });
    created = true;
  } else {
    donor = await one(`UPDATE donors SET recruit_application_id=$2, profile = profile || $3::jsonb, region=COALESCE(region, $4) WHERE id=$1 RETURNING *`,
      [donor.id, appId, JSON.stringify(profile), region], q);
  }
  // 真实身份：名、姓、邮箱、电话、生日（地址这边不动：招募网站只有州 / 邮编）
  await one(`INSERT INTO donor_identities(donor_id, legal_name, first_name, last_name, phone, email, dob) VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT (donor_id) DO UPDATE SET legal_name=EXCLUDED.legal_name, first_name=EXCLUDED.first_name, last_name=EXCLUDED.last_name,
      phone=COALESCE(EXCLUDED.phone, donor_identities.phone), email=COALESCE(EXCLUDED.email, donor_identities.email), dob=COALESCE(EXCLUDED.dob, donor_identities.dob)
    RETURNING donor_id`,
  [donor.id, identity.legal_name, identity.first_name, identity.last_name, identity.phone, identity.email, /^\d{4}-\d{2}-\d{2}/.test(a.date_of_birth || '') ? a.date_of_birth.slice(0, 10) : null], q);

  const target = a.status ? recruitTarget(a.status, donor) : null;
  donor = await one(`UPDATE donors SET recruit_status=COALESCE($2, recruit_status), recruit_synced_at=now(),
      funnel_stage=COALESCE($3, funnel_stage), status=COALESCE($4, status),
      disqualify_reason=CASE WHEN $4='Disqualified' THEN COALESCE(disqualify_reason, '招募网站：' || $2) ELSE disqualify_reason END
    WHERE id=$1 RETURNING *`, [donor.id, a.status || null, target?.funnel_stage || null, target?.status || null], q);
  // 在招募网站已经做完的步骤（预审、完整申请……）这边跟着勾上，不然捐献者门户显示 0/3
  const doneKeys = recruitDoneSteps(donor.funnel_stage);
  if (doneKeys.length) {
    await query(`UPDATE steps SET status='done', done_at=now(), note=COALESCE(note, '在招募网站完成')
      WHERE donor_id=$1 AND status='todo' AND step_key = ANY($2::text[])`, [donor.id, doneKeys], q);
  }
  await audit(q, null, created ? 'create' : 'sync', 'donors', donor.id, { source: '招募网站', recruit_status: a.status, moved: target });
  return { recruit_id: appId, id: donor.id, code: donor.code, created, funnel_stage: donor.funnel_stage, status: donor.status, recruit_status: donor.recruit_status };
}

router.post('/integrations/recruit/applications', async (req, res) => {
  if (!verify(req)) return res.status(401).json({ error: '签名不对或已过期' });
  const list = Array.isArray(req.body?.applications) ? req.body.applications : [req.body];
  if (list.length > 500) return res.status(400).json({ error: '一次最多 500 条' });
  const results = [];
  for (const a of list) {
    try { results.push(await tx((q) => upsertFromRecruit(q, a || {}))); }
    catch (e) { if (!e.status) throw e; results.push({ recruit_id: a?.id || null, error: e.message }); }
  }
  res.json({ results });
});

// ───────── 一次登录、两边通用（票据见 src/domain/sso.js，和招募网站同一份代码）─────────
//   员工 → 招募后台      GET /api/integrations/recruit/sso-out?to=/admin/…   （要先登录美麒麟；没登录先去登录页，登录完自动接着走）
//   招募后台 → 员工系统  GET /api/integrations/recruit/sso-in?ticket=…       （按邮箱找员工账号，不自动建：员工账号只由管理员开）
//   申请人 → 捐献者门户  GET /api/integrations/recruit/portal-in?ticket=…    （按招募网站的申请 id 找捐献者；第一次来自动开通门户账号）
const recruitBase = () => config.recruit.url.replace(/\/$/, '');
const page = (res, status, title, text, link) => res.status(status).type('html').send(`<!DOCTYPE html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>
<body style="font-family:system-ui,sans-serif;background:#f7f5f0;color:#1d2b26;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0">
<div style="background:#fff;border:1px solid #e4dfd3;border-radius:14px;padding:32px;max-width:420px"><div style="color:#c49e64;letter-spacing:.2em;font-size:11px">MEQILIN</div>
<h2 style="color:#0e463b;margin:8px 0 10px">${title}</h2><p style="color:#5d6b65;line-height:1.6">${text.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c])}</p>${link ? `<a href="${link[0]}" style="color:#0e463b">${link[1]}</a>` : ''}</div></body></html>`);

router.get('/integrations/recruit/sso-out', async (req, res) => {
  const to = safePath(req.query.to, '/admin', ['/admin']);
  if (!config.recruit.url || !config.recruit.secret) return page(res, 404, '还没接招募网站', '要设置 RECRUIT_SITE_URL 和 RECRUIT_SYNC_SECRET。', ['/donor', '回美麒麟']);
  if (!req.user) return res.redirect(303, `/donor?next=${encodeURIComponent(req.originalUrl)}`);
  const u = await one('SELECT id, email, first_name, last_name, display_name, role FROM users WHERE id=$1', [req.user.id]);
  if (!u.email) return page(res, 400, '没有登记邮箱', '招募后台按邮箱认人。请管理员在"员工与权限"里给你的账号补上邮箱。', ['/donor', '回美麒麟']);
  const ticket = signTicket(config.recruit.secret, 'recruit-admin', {
    uid: u.id, email: u.email, first_name: u.first_name || u.display_name, last_name: u.last_name, meqilin_role: u.role,
    donor_access: req.user.portals.includes('donor') && req.user.perms.some((k) => k.startsWith('donor.')), to,
  });
  res.redirect(303, `${recruitBase()}/auth/meqilin?ticket=${encodeURIComponent(ticket)}`);
});

router.get('/integrations/recruit/sso-in', async (req, res) => {
  let d;
  try { d = readTicket(config.recruit.secret, 'meqilin-staff', req.query.ticket); } catch (e) { return page(res, 401, '没能直接登录', e.message, ['/donor', '去登录']); }
  const u = await one('SELECT id, portals FROM users WHERE lower(email)=lower($1) AND active', [String(d.email || '')]);
  if (!u) return page(res, 403, '美麒麟里没有你的员工账号', `招募后台的邮箱 ${d.email || ''} 在美麒麟没有对应的员工账号（或已停用）。请找管理员开通，或者用美麒麟的账号密码登录。`, ['/donor', '去登录']);
  const to = safePath(d.to, '/donor', ['/donor', '/ivf']);
  const token = await createSession(u.id);
  await audit(null, u.id, 'login', 'users', u.id, { via: 'recruit' });
  res.setHeader('Set-Cookie', `mq_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${7 * 86400}${req.secure ? '; Secure' : ''}`);
  res.redirect(303, u.portals.includes(to.split('/')[1]) ? to : `/${u.portals[0] || 'ivf'}`);
});

router.get('/integrations/recruit/portal-in', async (req, res) => {
  const back = recruitBase() ? [`${recruitBase()}/portal`, 'Back to my application'] : null;
  let d;
  try { d = readTicket(config.recruit.secret, 'donor-portal', req.query.ticket); } catch (e) { return page(res, 401, 'Please try again', `We couldn't open your donor portal: ${e.message}`, back); }
  const donor = await one('SELECT d.id, di.email FROM donors d LEFT JOIN donor_identities di ON di.donor_id=d.id WHERE d.recruit_application_id=$1', [String(d.application_id || '')]);
  if (!donor) return page(res, 404, 'Not ready yet', 'Your donor portal is not set up yet. Your coordinator will let you know when it is ready.', back);
  const account = await tx(async (q) => {
    let a = await one('SELECT * FROM client_accounts WHERE donor_id=$1', [donor.id], q);
    if (a && !a.active) return { paused: true };
    if (!a) {
      // 第一次从招募网站进来：直接开通（她已经在招募网站登录过，等于验证过本人），登录名用邮箱（被占了就先空着）
      const login = String(d.email || donor.email || '').trim().toLowerCase();
      const taken = login && await one('SELECT 1 FROM client_accounts WHERE lower(login)=$1', [login], q);
      a = await one(`INSERT INTO client_accounts(donor_id, login, activated_at) VALUES ($1,$2, now()) RETURNING *`, [donor.id, taken ? null : login || null], q);
      await audit(q, null, 'portal_activate', 'donors', donor.id, { via: 'recruit' });
    } else if (!a.activated_at) {
      a = await one('UPDATE client_accounts SET activated_at=now(), invite_token=NULL, invite_expires_at=NULL WHERE id=$1 RETURNING *', [a.id], q);
    }
    return a;
  });
  if (account.paused) return page(res, 403, 'Portal paused', 'Your donor portal access is paused. Please contact your coordinator.', back);
  await startSession(res, req, account.id);
  res.redirect(303, '/portal');
});
