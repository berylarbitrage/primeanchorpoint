// 登录 / 退出 / 设置密码链接 / 忘记密码。团队和申请人共用。
import { Router } from 'express';
import { one, query, tx } from '../db/index.js';
import { verifyPassword, hashPassword, passwordProblem, createSession, setSessionCookie, clearSessionCookie, sha256, issueSetupToken, rateLimit } from '../auth.js';
import { sendMail, mailMode } from '../domain/mail.js';
import { config } from '../config.js';
import { siteBase, audit } from '../domain/applications.js';
import { BRAND } from '../../public/js/constants.js';

export const router = Router();

// links.meqilin：接了美麒麟就给出它的地址（登录页上"用美麒麟员工账号登录"要用）；dev：没配邮件时为 true（页面上显示演示账号和链接）
router.get('/me', async (req, res) => {
  const links = { meqilin: config.meqilin.enabled ? config.meqilin.url : null };
  const dev = mailMode() === 'outbox';
  if (!req.user) return res.json({ user: null, links, dev });
  const app = req.user.role === 'applicant' ? await one('SELECT public_id, status FROM applications WHERE user_id=$1 ORDER BY id DESC LIMIT 1', [req.user.id]) : null;
  res.json({ user: { ...req.user, application: app }, links, dev });
});

router.post('/login', rateLimit('login', 20, 10 * 60_000), async (req, res) => {
  const email = String(req.body?.email || '').trim();
  const u = await one('SELECT * FROM users WHERE lower(email)=lower($1) AND active', [email]);
  if (!u || !u.password_hash || !verifyPassword(req.body?.password, u.password_hash)) return res.status(401).json({ error: 'Wrong email or password.' });
  setSessionCookie(res, await createSession(u.id));
  res.json({ ok: true, role: u.role, next: u.role === 'applicant' ? '/portal' : '/admin' });
});

router.post('/logout', async (req, res) => {
  if (req.sessionToken) await query('DELETE FROM sessions WHERE token=$1', [sha256(req.sessionToken)]);
  clearSessionCookie(res);
  res.json({ ok: true });
});

async function byToken(token) {
  return one(`SELECT id, email, first_name, role, setup_next, activated_at, password_hash IS NOT NULL AS has_password FROM users
    WHERE setup_token=$1 AND setup_expires_at > now() AND active`, [sha256(token)]);
}

router.get('/setup/:token', async (req, res) => {
  const u = await byToken(req.params.token);
  if (!u) return res.status(404).json({ error: 'This link has expired or was already used. Ask us for a new one, or use "Forgot password".' });
  res.json({ email: u.email, first_name: u.first_name, staff: u.role !== 'applicant', reset: u.has_password });
});

router.post('/setup/:token', rateLimit('setup', 20, 10 * 60_000), async (req, res) => {
  const u = await byToken(req.params.token);
  if (!u) return res.status(404).json({ error: 'This link has expired or was already used.' });
  const problem = passwordProblem(req.body?.password, u.email);
  if (problem) return res.status(400).json({ error: problem });
  const token = await tx(async (q) => {
    await query(`UPDATE users SET password_hash=$2, setup_token=NULL, setup_expires_at=NULL, activated_at=COALESCE(activated_at, now()) WHERE id=$1`, [u.id, hashPassword(req.body.password)], q);
    await query('DELETE FROM sessions WHERE user_id=$1', [u.id], q); // 重设密码：别的设备退出
    const app = await one('SELECT id FROM applications WHERE user_id=$1 ORDER BY id DESC LIMIT 1', [u.id], q);
    if (app && !u.activated_at) await audit(q, u.id, 'registered', app.id);
    return createSession(u.id, q);
  });
  setSessionCookie(res, token);
  res.json({ ok: true, next: u.setup_next || (u.role === 'applicant' ? '/portal' : '/admin') });
});

// 忘记密码：不管邮箱存不存在都说"发了"
router.post('/forgot', rateLimit('forgot', 5, 15 * 60_000), async (req, res) => {
  const u = await one('SELECT * FROM users WHERE lower(email)=lower($1) AND active AND activated_at IS NOT NULL', [String(req.body?.email || '').trim()]);
  if (u) {
    const t = await issueSetupToken(null, u.id, u.role === 'applicant' ? '/portal' : '/admin');
    const app = await one('SELECT id FROM applications WHERE user_id=$1 ORDER BY id DESC LIMIT 1', [u.id]);
    await sendMail({ to: u.email, kind: 'reset', applicationId: app?.id, subject: `Reset your ${BRAND} password`,
      text: `Hi ${u.first_name || 'there'},\n\nUse this link to set a new password (valid for 14 days):\n${siteBase(req)}/register?t=${t}\n\nIf you didn't ask for this, you can ignore this email.\n\n— ${BRAND}` });
  }
  res.json({ ok: true });
});
