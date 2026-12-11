// 登录、会话、密码规则、一次性设置链接。团队成员和申请人同一套账号，按角色分。
import crypto from 'node:crypto';
import { config } from './config.js';
import { one, query } from './db/index.js';
import { can } from '../public/js/constants.js';

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
}
export function verifyPassword(pw, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const a = Buffer.from(hash, 'hex');
  const b = crypto.scryptSync(String(pw), salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** 10–72 位，有字母和数字，不包含邮箱 @ 前面那段。返回问题（英文，申请人看）或 null */
export function passwordProblem(pw, email = '') {
  const s = String(pw || '');
  if (s.length < 10) return 'Use at least 10 characters.';
  if (s.length > 72) return 'Use 72 characters or fewer.';
  if (!/[A-Za-z]/.test(s) || !/\d/.test(s)) return 'Include at least one letter and one number.';
  const local = String(email).split('@')[0].toLowerCase();
  if (local.length >= 3 && s.toLowerCase().includes(local)) return "Don't include your email address in your password.";
  return null;
}

export const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
export const randomToken = () => crypto.randomBytes(32).toString('base64url');

/** 发一个一次性设置 / 重设密码链接（14 天）。返回明文 token（只出现在邮件里） */
export async function issueSetupToken(q, userId, next = '/portal') {
  const token = randomToken();
  await query(`UPDATE users SET setup_token=$2, setup_expires_at=now() + interval '14 days', setup_next=$3 WHERE id=$1`, [userId, sha256(token), next], q);
  return token;
}

export async function createSession(userId, q) {
  const token = randomToken();
  await query(`INSERT INTO sessions(token, user_id, expires_at) VALUES ($1,$2, now() + ($3 || ' days')::interval)`, [sha256(token), userId, String(config.sessionDays)], q);
  return token;
}
export function setSessionCookie(res, token) {
  const secure = config.siteUrl.startsWith('https') ? '; Secure' : '';
  res.setHeader('Set-Cookie', `mqr_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${config.sessionDays * 86400}${secure}`);
}
export const clearSessionCookie = (res) => res.setHeader('Set-Cookie', 'mqr_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');

export const cookie = (req, name) =>
  (req.headers.cookie || '').split(';').map((s) => s.trim().split('=')).find(([k]) => k === name)?.[1];

export async function loadUser(req, _res, next) {
  try {
    const token = cookie(req, 'mqr_session');
    if (token) {
      req.user = await one(`SELECT u.id, u.email, u.first_name, u.last_name, u.role FROM sessions s JOIN users u ON u.id=s.user_id
        WHERE s.token=$1 AND s.expires_at > now() AND u.active`, [sha256(token)]);
      req.sessionToken = token;
    }
    next();
  } catch (e) { next(e); }
}

/** 团队成员，且角色能做 what（view / edit / export / delete / team） */
export const requireStaff = (what = 'view') => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: '请先登录' });
  if (req.user.role === 'applicant') return res.status(403).json({ error: '这是团队后台' });
  if (!can(req.user.role, what)) return res.status(403).json({ error: '你的角色不能做这件事，请找管理员' });
  next();
};

export function requireApplicant(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.role !== 'applicant') return res.status(403).json({ error: 'This page is for applicants.' });
  next();
}

/** 简单的按 IP 限流（每个 key 每 windowMs 最多 max 次） */
const buckets = new Map();
export const rateLimit = (key, max, windowMs) => (req, res, next) => {
  const k = `${key}:${req.ip}`;
  const now = Date.now();
  const b = buckets.get(k)?.filter((t) => now - t < windowMs) || [];
  if (b.length >= max) return res.status(429).json({ error: 'Too many attempts. Please wait a few minutes and try again.' });
  b.push(now);
  buckets.set(k, b);
  next();
};
export const resetRateLimits = () => buckets.clear();
