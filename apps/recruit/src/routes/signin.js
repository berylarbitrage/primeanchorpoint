// 登录方式（照 goodbeginningsclub 的两个登录页）：
//   /admin/login   团队：邮箱 + 密码，或者发一次性登录链接到邮箱；也可以"用美麒麟员工账号登录"
//   /portal/login  捐卵 / 捐精申请人：邮箱 + 密码，或者发一次性登录链接到邮箱
// 和美麒麟内部门户连在一起（一次登录、两边通用，票据见 src/domain/sso.js）：
//   美麒麟员工 → 招募后台     GET /auth/meqilin?ticket=…              （美麒麟签票据，这边验了直接登录；第一次来自动建团队账号）
//   招募后台 → 美麒麟         GET /api/sso/meqilin?to=/donor/…         （这边签票据，跳到美麒麟登录）
//   申请人 → 美麒麟捐献者门户 GET /api/portal/donor-portal             （进入筛查后：打针日历、预约、视频通话、文件都在那边，不用另开账号）
import { Router } from 'express';
import { one, query, tx } from '../db/index.js';
import { config } from '../config.js';
import { createSession, setSessionCookie, randomToken, sha256, rateLimit } from '../auth.js';
import { sendMail, mailMode } from '../domain/mail.js';
import { siteBase, audit } from '../domain/applications.js';
import { signTicket, readTicket, safePath } from '../domain/sso.js';
import { BRAND } from '../../public/js/constants.js';

export const router = Router();   // 挂在 /api 下
export const pages = Router();    // 挂在网站根上（邮件里的链接、另一边跳过来的链接，都是整页跳转）

/** 批准进入筛查以后（美麒麟接手建档、预约、打针），申请人门户才给"进入捐献者门户"的按钮 */
export const DONOR_PORTAL_STATUSES = ['screening', 'active', 'matched', 'completed'];
export const donorPortalReady = (app) => Boolean(config.meqilin.enabled && app && (app.meqilin_donor_id || app.meqilin_code) && DONOR_PORTAL_STATUSES.includes(app.status));

const isStaff = (role) => role && role !== 'applicant';
/** 登录后去哪：团队只去 /admin…，申请人只去 /portal… */
export const landingFor = (role, next) => (isStaff(role) ? safePath(next, '/admin', ['/admin']) : safePath(next, '/portal', ['/portal']));
const loginFor = (next) => (String(next || '').startsWith('/admin') ? '/admin/login' : '/portal/login');
const withQuery = (path, params) => `${path}?${new URLSearchParams(Object.entries(params).filter(([, v]) => v))}`;

// ───────── 一次性登录链接 ─────────
// 只给已有账号的邮箱发；不管有没有都回 { ok: true }，不能拿来试谁申请过
router.post('/auth/magic-link', rateLimit('magic-link', 5, 10 * 60_000), async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 254) return res.status(400).json({ error: 'Please enter a valid email' });
  const area = req.body?.area === 'admin' ? 'admin' : 'portal';
  const next = safePath(req.body?.next, `/${area}`, ['/admin', '/portal']);
  const u = await one('SELECT * FROM users WHERE lower(email)=$1 AND active', [email]);
  let devLink;
  if (u) {
    const t = randomToken();
    await query(`UPDATE users SET login_token=$2, login_expires_at=now() + interval '1 hour' WHERE id=$1`, [u.id, sha256(t)]);
    const url = withQuery(`${siteBase(req)}/auth/confirm`, { t, next });
    const app = u.role === 'applicant' ? await one('SELECT id FROM applications WHERE user_id=$1 ORDER BY id DESC LIMIT 1', [u.id]) : null;
    await sendMail({ to: u.email, kind: 'signin', applicationId: app?.id, subject: `Your ${BRAND} sign-in link`,
      text: `Sign in to your account\n\nClick the link below to sign in. This link can only be used once and expires soon.\n\n${url}\n\nIf you didn't request this, you can safely ignore this email.\n\n— ${BRAND}` });
    if (mailMode() === 'outbox') devLink = url; // 本地没配邮件时，页面上直接给链接（和验证码一样，只在这种模式下）
  }
  res.json({ ok: true, ...(devLink ? { dev_link: devLink } : {}) });
});

/** 点邮件里的链接：验证、登录、各去各的地方；不对就回对应的登录页并提示 */
pages.get('/auth/confirm', async (req, res) => {
  const next = String(req.query.next || '');
  const t = String(req.query.t || '');
  const u = t && await tx(async (q) => {
    const row = await one(`UPDATE users SET login_token=NULL, login_expires_at=NULL, activated_at=COALESCE(activated_at, now())
      WHERE login_token=$1 AND login_expires_at > now() AND active RETURNING id, role, activated_at`, [sha256(t)], q);
    if (row && row.role === 'applicant') {
      const app = await one('SELECT id FROM applications WHERE user_id=$1 ORDER BY id DESC LIMIT 1', [row.id], q);
      const first = app && !(await one(`SELECT 1 FROM audit_log WHERE application_id=$1 AND action='registered'`, [app.id], q));
      if (first) await audit(q, row.id, 'registered', app.id, { via: 'link' });
    }
    return row;
  });
  if (!u) return res.redirect(303, withQuery(loginFor(next), { error: 'link', next }));
  setSessionCookie(res, await createSession(u.id));
  res.redirect(303, landingFor(u.role, next));
});

// ───────── 美麒麟员工 → 招募后台 ─────────
const ssoFail = (res, reason, to = '/admin') => res.redirect(303, withQuery('/admin/login', { error: 'sso', reason, next: to }));

pages.get('/auth/meqilin', async (req, res) => {
  if (!config.meqilin.enabled) return ssoFail(res, '这个网站还没接美麒麟（MEQILIN_URL / MEQILIN_SYNC_SECRET）');
  let d;
  try { d = readTicket(config.meqilin.secret, 'recruit-admin', req.query.ticket); } catch (e) { return ssoFail(res, e.message); }
  const to = safePath(d.to, '/admin', ['/admin']);
  const email = String(d.email || '').trim().toLowerCase();
  if (!email) return ssoFail(res, '你在美麒麟的员工账号没有登记邮箱，请管理员在"员工与权限"里补上', to);
  const out = await tx(async (q) => {
    let u = await one('SELECT * FROM users WHERE lower(email)=$1', [email], q);
    if (u?.role === 'applicant') return { fail: '这个邮箱是申请人账号，不能进团队后台' };
    if (u && !u.active) return { fail: '你在招募后台的账号已停用，请找管理员' };
    if (!u) {
      // 第一次从美麒麟进来：按美麒麟的身份自动建团队账号（管理员 → 管理员；有捐献者权限 → 协调员）
      const role = d.meqilin_role === 'admin' ? 'admin' : d.donor_access ? 'coordinator' : null;
      if (!role) return { fail: '你在美麒麟没有捐献者相关的权限，请找管理员开通' };
      u = await one(`INSERT INTO users(email, first_name, last_name, role, activated_at, meqilin_user_id) VALUES ($1,$2,$3,$4, now(), $5) RETURNING *`,
        [email, String(d.first_name || d.name || '').slice(0, 80) || null, String(d.last_name || '').slice(0, 80) || null, role, Number(d.uid) || null], q);
      await audit(q, u.id, 'team_join', null, { via: 'meqilin', role });
    } else if (d.uid && u.meqilin_user_id !== Number(d.uid)) {
      await query('UPDATE users SET meqilin_user_id=$2, activated_at=COALESCE(activated_at, now()) WHERE id=$1', [u.id, Number(d.uid)], q);
    }
    return { user: u, token: await createSession(u.id, q) };
  });
  if (out.fail) return ssoFail(res, out.fail, to);
  setSessionCookie(res, out.token);
  res.redirect(303, to);
});

// ───────── 招募后台 → 美麒麟员工系统 ─────────
router.get('/sso/meqilin', (req, res) => {
  const to = safePath(req.query.to, '/donor', ['/donor', '/ivf']);
  if (!isStaff(req.user?.role)) return res.redirect(303, withQuery('/admin/login', { next: '/admin' }));
  if (!config.meqilin.enabled) return res.status(404).json({ error: '还没接美麒麟' });
  const ticket = signTicket(config.meqilin.secret, 'meqilin-staff', { email: req.user.email, name: req.user.first_name, to });
  res.redirect(303, `${config.meqilin.url}/api/integrations/recruit/sso-in?ticket=${encodeURIComponent(ticket)}`);
});

// ───────── 申请人 → 美麒麟捐献者门户（同一个人，不用另开账号）─────────
router.get('/portal/donor-portal', async (req, res) => {
  if (req.user?.role !== 'applicant') return res.redirect(303, withQuery('/portal/login', { next: '/portal' }));
  const app = await one('SELECT * FROM applications WHERE user_id=$1 ORDER BY id DESC LIMIT 1', [req.user.id]);
  if (!donorPortalReady(app)) return res.redirect(303, '/portal');
  const ticket = signTicket(config.meqilin.secret, 'donor-portal', { application_id: app.public_id, email: app.email, first_name: app.first_name });
  res.redirect(303, `${config.meqilin.url}/api/integrations/recruit/portal-in?ticket=${encodeURIComponent(ticket)}`);
});
