// 登录、会话、门户与角色校验。不用 Google 登录（国内打不开）。
import crypto from 'node:crypto';
import { config } from './config.js';
import { one, query } from './db/index.js';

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
        `SELECT u.id, u.username, u.display_name, u.role, u.portals FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token=$1 AND s.expires_at > now() AND u.active`, [token]);
      req.sessionToken = token;
    }
    next();
  } catch (e) { next(e); }
}

/** 按域名决定门户；本地开发用请求头 X-Portal（前端从 /ivf、/donor 路径带上来）。 */
export function detectPortal(req, _res, next) {
  const host = (req.headers.host || '').split(':')[0];
  if (config.hosts.ivf.includes(host)) req.portal = 'ivf';
  else if (config.hosts.donor.includes(host)) req.portal = 'donor';
  else req.portal = req.headers['x-portal'] === 'donor' ? 'donor' : 'ivf';
  next();
}

export function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: '请先登录' });
  if (!req.user.portals.includes(req.portal)) return res.status(403).json({ error: '没有这个门户的权限' });
  next();
}

/** 能编辑：管理员、国内客服；以后加的角色按设计文档的权限表细分。 */
export function requireEditor(req, res, next) {
  if (!['admin', 'cs', 'ip_coord', 'donor_coord', 'finance'].includes(req.user?.role)) {
    return res.status(403).json({ error: '只读账号不能修改' });
  }
  next();
}

/** 捐献者真实身份：只有捐献者团队和管理员能看（第一期国内客服两边都管，也能看）。 */
export const canSeeDonorIdentity = (user) => ['admin', 'cs', 'donor_coord'].includes(user.role);
