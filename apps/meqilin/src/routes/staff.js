// 员工与权限：只有管理员能看和改。管理员决定每个客服能做什么。
import { Router } from 'express';
import { one, many, query } from '../db/index.js';
import { requireAdmin, hashPassword } from '../auth.js';
import { audit } from '../domain/audit.js';
import { ROLES, PERMISSION_KEYS, ROLE_DEFAULTS } from '../../public/js/categories.js';

export const router = Router();
router.use(['/users', '/staff-log'], requireAdmin);

const PORTALS = ['ivf', 'donor'];
const cleanPerms = (list) => [...new Set((list || []).filter((k) => PERMISSION_KEYS.includes(k)))];
const cleanPortals = (list) => PORTALS.filter((p) => (list || []).includes(p));

router.get('/users', async (_req, res) => {
  res.json(await many(
    `SELECT u.id, u.username, u.display_name, u.role, u.portals, u.permissions, u.active, u.created_at,
            (SELECT max(a.at) FROM audit_log a WHERE a.user_id=u.id AND a.action='login') AS last_login
     FROM users u ORDER BY u.role <> 'admin', u.active DESC, u.id`));
});

router.post('/users', async (req, res) => {
  const b = req.body || {};
  const username = String(b.username || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,32}$/.test(username)) return res.status(400).json({ error: '用户名用 2–32 位小写字母、数字、点、横线' });
  if (!String(b.display_name || '').trim()) return res.status(400).json({ error: '姓名必填' });
  if (!ROLES[b.role]) return res.status(400).json({ error: '角色不对' });
  if (String(b.password || '').length < 8) return res.status(400).json({ error: '初始密码至少 8 位' });
  if (await one('SELECT 1 FROM users WHERE username=$1', [username])) return res.status(409).json({ error: '用户名已存在' });
  const perms = b.role === 'admin' ? [] : cleanPerms(b.permissions ?? ROLE_DEFAULTS[b.role]);
  const portals = cleanPortals(b.portals ?? PORTALS);
  if (!portals.length) return res.status(400).json({ error: '至少开通一个门户' });
  const row = await one(
    `INSERT INTO users(username, display_name, role, portals, permissions, password_hash) VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING id, username, display_name, role, portals, permissions, active`,
    [username, b.display_name.trim(), b.role, portals, perms, hashPassword(String(b.password))]);
  await audit(null, req.user.id, 'create', 'users', row.id, { username, role: row.role, permissions: perms, portals });
  res.json(row);
});

router.patch('/users/:id', async (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  const cur = await one('SELECT * FROM users WHERE id=$1', [id]);
  if (!cur) return res.status(404).json({ error: '员工不存在' });
  const self = id === req.user.id;
  if (self && ((b.role && b.role !== 'admin') || b.active === false)) return res.status(400).json({ error: '不能停用自己或取消自己的管理员身份' });
  if (b.role && !ROLES[b.role]) return res.status(400).json({ error: '角色不对' });
  const next = {
    display_name: b.display_name !== undefined ? String(b.display_name).trim() || cur.display_name : cur.display_name,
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
  if (b.password !== undefined && String(b.password).length < 8) return res.status(400).json({ error: '新密码至少 8 位' });
  await query(`UPDATE users SET display_name=$2, role=$3, portals=$4, permissions=$5, active=$6 WHERE id=$1`,
    [id, next.display_name, next.role, next.portals, next.permissions, next.active]);
  if (b.password !== undefined) await query('UPDATE users SET password_hash=$2 WHERE id=$1', [id, hashPassword(String(b.password))]);
  // 停用或重设密码：立即踢下线
  if (!next.active || b.password !== undefined) await query('DELETE FROM sessions WHERE user_id=$1', [id]);
  const changed = Object.keys(next).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(cur[k]));
  await audit(null, req.user.id, 'update', 'users', id, {
    changed: b.password !== undefined ? [...changed, 'password'] : changed,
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
