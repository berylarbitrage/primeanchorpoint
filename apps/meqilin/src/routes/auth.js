import { Router } from 'express';
import { one, query } from '../db/index.js';
import { verifyPassword, createSession } from '../auth.js';
import { audit } from '../domain/audit.js';

export const router = Router();

router.post('/login', async (req, res) => {
  const { username, password } = req.body || {};
  const login = String(username || '').trim().toLowerCase();
  const user = await one('SELECT * FROM users WHERE (username=$1 OR lower(email)=$1) AND active', [login]);
  if (!user || !user.password_hash || !verifyPassword(String(password || ''), user.password_hash)) {
    return res.status(401).json({ error: '用户名或密码不对' });
  }
  // TODO 第一期上线前：TOTP 两步验证（users.totp_secret）
  const token = await createSession(user.id);
  await audit(null, user.id, 'login', 'users', user.id, { portal: req.portal });
  res.setHeader('Set-Cookie', `mq_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${7 * 86400}${req.secure ? '; Secure' : ''}`);
  res.json({ ok: true });
});

router.post('/logout', async (req, res) => {
  if (req.sessionToken) await query('DELETE FROM sessions WHERE token=$1', [req.sessionToken]);
  res.setHeader('Set-Cookie', 'mq_session=; Path=/; Max-Age=0');
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  res.json({ user: req.user || null, portal: req.portal });
});
