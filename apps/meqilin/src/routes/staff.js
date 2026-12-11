// 员工与权限：只有管理员能看和改。管理员决定每个客服能做什么。
import crypto from 'node:crypto';
import { Router } from 'express';
import { one, many, query } from '../db/index.js';
import { requireAdmin, hashPassword, createSession } from '../auth.js';
import { audit } from '../domain/audit.js';
import { sendNotice } from '../domain/mail.js';
import { config } from '../config.js';
import { ROLES, PERMISSION_KEYS, ROLE_DEFAULTS } from '../../public/js/categories.js';
import { displayName } from '../../public/js/intl.js';

export const router = Router();
router.use(['/users', '/staff-log'], requireAdmin);

// ───────── 邀请 / 重设密码链接 ─────────
// 管理员不设密码：新员工收到邀请链接自己设；忘记密码由管理员发重设链接（也走邮件）。链接 3 天有效、只能用一次。
const INVITE_DAYS = 3;
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const origin = (req) => config.staffBase || `${req.protocol}://${req.get('host')}`;

async function issueInvite(req, u, { email = true } = {}) {
  const token = crypto.randomBytes(24).toString('base64url');
  const row = await one(`UPDATE users SET invite_token=$2, invite_expires_at=now() + make_interval(days => $3), invited_at=now() WHERE id=$1
    RETURNING invite_expires_at, activated_at`, [u.id, sha(token), INVITE_DAYS]);
  const reset = Boolean(row.activated_at);
  const url = `${origin(req)}/join/${token}`;
  const zh = /[\u3400-\u9fff]/.test(`${u.last_name}${u.first_name}`);
  const subject = zh ? `美麒麟员工系统 · ${reset ? '重设密码' : '开通账号'}` : `MeQilin staff portal · ${reset ? 'reset your password' : 'set up your account'}`;
  const text = zh
    ? `${u.display_name}您好：\n\n请点下面的链接${reset ? '重新设置您的密码（旧密码会作废）' : '设置密码，开通您的美麒麟员工账号'}。登录名：${u.username}\n\n${url}\n\n链接 ${INVITE_DAYS} 天内有效，只能用一次。如果不是您本人申请，请忽略并告诉管理员。`
    : `Hi ${u.first_name || u.display_name},\n\nPlease use the link below to ${reset ? 'reset your password (your old password will stop working)' : 'set your password and activate your MeQilin staff account'}. Username: ${u.username}\n\n${url}\n\nThe link is valid for ${INVITE_DAYS} days and can be used once.`;
  const emailed = email && u.email ? { to: u.email, ...(await sendNotice({ to: u.email, subject, text })) } : null;
  await audit(null, req.user.id, 'update', 'users', u.id, { changed: [reset ? 'reset_link' : 'invite'], emailed: Boolean(emailed?.ok) });
  return { url, expires_at: row.invite_expires_at, reset, days: INVITE_DAYS, message: `${subject}\n${text}`, emailed };
}

function readNames(b, cur = {}) {
  const first_name = b.first_name !== undefined ? String(b.first_name).trim() : cur.first_name || '';
  const last_name = b.last_name !== undefined ? String(b.last_name).trim() : cur.last_name || '';
  const email = b.email !== undefined ? String(b.email).trim().toLowerCase() : cur.email || '';
  if (!first_name || !last_name) return { error: '姓和名都要填' };
  if (!EMAIL_RE.test(email)) return { error: '请填正确的邮箱（邀请和重设密码链接发到这里）' };
  return { first_name, last_name, email, display_name: displayName(first_name, last_name) };
}

const PORTALS = ['ivf', 'donor'];
const cleanPerms = (list) => [...new Set((list || []).filter((k) => PERMISSION_KEYS.includes(k)))];
const cleanPortals = (list) => PORTALS.filter((p) => (list || []).includes(p));

router.get('/users', async (_req, res) => {
  res.json(await many(
    `SELECT u.id, u.username, u.display_name, u.first_name, u.last_name, u.email, u.role, u.portals, u.permissions, u.active, u.created_at,
            u.invited_at, u.invite_expires_at, u.activated_at, (u.invite_token IS NOT NULL) AS link_pending,
            (SELECT max(a.at) FROM audit_log a WHERE a.user_id=u.id AND a.action='login') AS last_login,
            (SELECT count(*)::int FROM donors d WHERE d.owner_id=u.id AND d.kind='egg' AND d.status NOT IN ('Disqualified','Retired')) AS egg_donors,
            (SELECT count(*)::int FROM donors d WHERE d.owner_id=u.id AND d.kind='sperm' AND d.status NOT IN ('Disqualified','Retired')) AS sperm_donors
     FROM users u ORDER BY u.role <> 'admin', u.active DESC, u.id`));
});

router.post('/users', async (req, res) => {
  const b = req.body || {};
  const username = String(b.username || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,32}$/.test(username)) return res.status(400).json({ error: '用户名用 2–32 位小写字母、数字、点、横线' });
  const n = readNames(b);
  if (n.error) return res.status(400).json({ error: n.error });
  if (!ROLES[b.role]) return res.status(400).json({ error: '角色不对' });
  if (await one('SELECT 1 FROM users WHERE username=$1', [username])) return res.status(409).json({ error: '用户名已存在' });
  if (await one('SELECT 1 FROM users WHERE lower(email)=$1', [n.email])) return res.status(409).json({ error: '这个邮箱已经有员工账号了' });
  const perms = b.role === 'admin' ? [] : cleanPerms(b.permissions ?? ROLE_DEFAULTS[b.role]);
  const portals = cleanPortals(b.portals ?? PORTALS);
  if (!portals.length) return res.status(400).json({ error: '至少开通一个门户' });
  const row = await one(
    `INSERT INTO users(username, display_name, first_name, last_name, email, role, portals, permissions) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING id, username, display_name, first_name, last_name, email, role, portals, permissions, active`,
    [username, n.display_name, n.first_name, n.last_name, n.email, b.role, portals, perms]);
  await audit(null, req.user.id, 'create', 'users', row.id, { username, role: row.role, permissions: perms, portals });
  const invite = await issueInvite(req, row, { email: b.send_email !== false });
  res.json({ ...row, invite });
});

// 发邀请 / 重设密码链接（已开通的就是重设）
router.post('/users/:id/invite', async (req, res) => {
  const u = await one('SELECT * FROM users WHERE id=$1', [Number(req.params.id)]);
  if (!u) return res.status(404).json({ error: '员工不存在' });
  if (!u.active) return res.status(400).json({ error: '账号已停用，先恢复再发链接' });
  if (req.body?.email && !u.email) return res.status(400).json({ error: '这位员工没有登记邮箱，请先在"编辑"里补上' });
  res.json(await issueInvite(req, u, { email: Boolean(req.body?.email) }));
});

router.patch('/users/:id', async (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  const cur = await one('SELECT * FROM users WHERE id=$1', [id]);
  if (!cur) return res.status(404).json({ error: '员工不存在' });
  const self = id === req.user.id;
  if (self && ((b.role && b.role !== 'admin') || b.active === false)) return res.status(400).json({ error: '不能停用自己或取消自己的管理员身份' });
  if (b.role && !ROLES[b.role]) return res.status(400).json({ error: '角色不对' });
  const names = ['first_name', 'last_name', 'email'].some((k) => b[k] !== undefined) ? readNames(b, cur) : null;
  if (names?.error) return res.status(400).json({ error: names.error });
  if (names && names.email !== (cur.email || '') && await one('SELECT 1 FROM users WHERE lower(email)=$1 AND id<>$2', [names.email, id])) return res.status(409).json({ error: '这个邮箱已经有员工账号了' });
  const next = {
    display_name: names ? names.display_name : cur.display_name,
    first_name: names ? names.first_name : cur.first_name,
    last_name: names ? names.last_name : cur.last_name,
    email: names ? names.email : cur.email,
    role: b.role || cur.role,
    portals: b.portals !== undefined ? cleanPortals(b.portals) : cur.portals,
    permissions: b.permissions !== undefined ? cleanPerms(b.permissions) : cur.permissions,
    active: b.active !== undefined ? Boolean(b.active) : cur.active,
  };
  if (!next.portals.length) return res.status(400).json({ error: '至少开通一个门户' });
  if (cur.role === 'admin' && (next.role !== 'admin' || !next.active)) {
    const admins = (await one(`SELECT count(*)::int AS n FROM users WHERE role='admin' AND active AND id<>$1`, [id])).n;
    if (!admins) return res.status(400).json({ error: '系统里至少要留一位在用的管理员' });
  }
  // 密码只能由本人通过链接设置，这里不接受
  await query(`UPDATE users SET display_name=$2, first_name=$3, last_name=$4, email=$5, role=$6, portals=$7, permissions=$8, active=$9,
      invite_token=CASE WHEN $9 THEN invite_token END WHERE id=$1`,
    [id, next.display_name, next.first_name, next.last_name, next.email, next.role, next.portals, next.permissions, next.active]);
  // 停用：立即踢下线，没用的链接也作废
  if (!next.active) await query('DELETE FROM sessions WHERE user_id=$1', [id]);
  const changed = Object.keys(next).filter((k) => JSON.stringify(next[k] ?? null) !== JSON.stringify(cur[k] ?? null));
  await audit(null, req.user.id, 'update', 'users', id, {
    changed,
    ...(changed.includes('permissions') ? { from: cur.permissions, to: next.permissions } : {}),
  });
  res.json({ id, ...next });
});

// 权限变更记录：谁在什么时候给谁开 / 关了什么
router.get('/staff-log', async (_req, res) => {
  res.json(await many(
    `SELECT a.id, a.action, a.detail, a.at, by.display_name AS by_name, t.display_name AS target
     FROM audit_log a LEFT JOIN users by ON by.id=a.user_id LEFT JOIN users t ON t.id=a.entity_id
     WHERE a.entity='users' AND a.action IN ('create','update') ORDER BY a.at DESC LIMIT 30`));
});

// ───────── 员工本人打开邀请 / 重设链接（不需要登录） ─────────
export const inviteRouter = Router();
const byToken = (t) => one('SELECT * FROM users WHERE invite_token=$1', [sha(String(t))]);
inviteRouter.get('/staff-invite/:token', async (req, res) => {
  const u = await byToken(req.params.token);
  if (!u || !u.active) return res.status(404).json({ error: '链接无效，可能已经用过了。请找管理员重新发' });
  if (new Date(u.invite_expires_at) < new Date()) return res.status(410).json({ error: '链接已过期，请找管理员重新发' });
  res.json({ name: u.display_name, username: u.username, email: u.email, reset: Boolean(u.activated_at) });
});
inviteRouter.post('/staff-invite/:token', async (req, res) => {
  const u = await byToken(req.params.token);
  if (!u || !u.active) return res.status(404).json({ error: '链接无效，可能已经用过了。请找管理员重新发' });
  if (new Date(u.invite_expires_at) < new Date()) return res.status(410).json({ error: '链接已过期，请找管理员重新发' });
  const pw = String(req.body?.password || '');
  if (pw.length < 8 || !/\d/.test(pw) || !/[a-z]/i.test(pw)) return res.status(400).json({ error: '密码至少 8 位，要有字母和数字' });
  await query(`UPDATE users SET password_hash=$2, invite_token=NULL, invite_expires_at=NULL, activated_at=COALESCE(activated_at, now()) WHERE id=$1`, [u.id, hashPassword(pw)]);
  await query('DELETE FROM sessions WHERE user_id=$1', [u.id]); // 重设密码：旧登录全部作废
  await audit(null, u.id, 'update', 'users', u.id, { changed: [u.activated_at ? 'password_reset' : 'activated'] });
  const token = await createSession(u.id);
  res.setHeader('Set-Cookie', `mq_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${7 * 86400}${req.secure ? '; Secure' : ''}`);
  res.json({ ok: true, portal: u.portals[0] || 'ivf' });
});
