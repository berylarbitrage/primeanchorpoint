// 登录、会话、门户与角色校验。不用 Google 登录（国内打不开）。
import crypto from 'node:crypto';
import { config } from './config.js';
import { one, query } from './db/index.js';
import { PERMISSION_KEYS } from '../public/js/categories.js';

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
}

export function verifyPassword(pw, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const a = Buffer.from(hash, 'hex');
  const b = crypto.scryptSync(pw, salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function createSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await query(`INSERT INTO sessions(token, user_id, expires_at) VALUES ($1,$2, now() + ($3 || ' days')::interval)`,
    [token, userId, String(config.sessionDays)]);
  return token;
}

const cookie = (req, name) =>
  (req.headers.cookie || '').split(';').map((s) => s.trim().split('=')).find(([k]) => k === name)?.[1];

/** 读会话，挂 req.user。 */
export async function loadUser(req, _res, next) {
  try {
    const token = cookie(req, 'mq_session');
    if (token) {
      req.user = await one(
        `SELECT u.id, u.username, u.display_name, u.role, u.portals, u.permissions FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token=$1 AND s.expires_at > now() AND u.active`, [token]);
      if (req.user) req.user.perms = effectivePerms(req.user);
      req.sessionToken = token;
    }
    next();
  } catch (e) { next(e); }
}

/**
 * 决定门户：单独给捐献者门户配了域名（DONOR_HOSTS）就按域名；
 * 其他情况（ivf.meiqilin.com、本地开发）看请求头 X-Portal，前端从 /ivf、/donor 路径带上来。
 * 门户不是权限边界，权限看 requireUser 里的 user.portals。
 */
export function detectPortal(req, _res, next) {
  const host = (req.headers.host || '').split(':')[0];
  if (config.hosts.donor.includes(host)) req.portal = 'donor';
  else req.portal = req.headers['x-portal'] === 'donor' ? 'donor' : 'ivf';
  next();
}

export function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: '请先登录' });
  if (!req.user.portals.includes(req.portal)) return res.status(403).json({ error: '没有这个门户的权限' });
  next();
}

/** 管理员拥有全部权限；其他人按管理员勾选的 users.permissions。 */
export const effectivePerms = (user) => (user.role === 'admin' ? [...PERMISSION_KEYS] : (user.permissions || []).filter((k) => PERMISSION_KEYS.includes(k)));
export const can = (user, key) => Boolean(user?.perms?.includes(key));

export function requirePerm(key) {
  return (req, res, next) => (can(req.user, key) ? next() : res.status(403).json({ error: '没有这项权限，请找管理员开通', perm: key }));
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: '只有管理员可以操作' });
  next();
}

/** 捐献者真实身份：管理员勾了"看捐献者真实身份"的人才能看 */
export const canSeeDonorIdentity = (user) => can(user, 'donor.identity');
