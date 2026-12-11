// 全部客户：基本信息 + 名下案例。联系方式要有"看客户联系方式"权限。
import { Router } from 'express';
import { one, many } from '../db/index.js';
import { can, requirePerm } from '../auth.js';
import { audit } from '../domain/audit.js';

export const router = Router();

const CONTACT = ['wechat', 'phone', 'email'];
export const maskContact = (row) => Object.fromEntries(CONTACT.filter((k) => k in row).map((k) => [k, row[k] ? '***' : row[k]]));

router.get('/clients', async (req, res) => {
  const { q } = req.query;
  const rows = await many(
    `SELECT cl.id, cl.code, cl.name_zh, cl.name_en, cl.country, cl.language, cl.wechat, cl.phone, cl.email, cl.source, cl.notes, cl.created_at,
            u.display_name AS owner,
            COALESCE((SELECT json_agg(json_build_object('id', c.id, 'code', c.code, 'case_type', c.case_type, 'status', c.status, 'clinic', o.name) ORDER BY c.code)
                      FROM cases c LEFT JOIN organizations o ON o.id=c.clinic_id WHERE c.client_id=cl.id), '[]') AS cases,
            (SELECT max(m.occurred_at) FROM communications m JOIN cases c ON c.id=m.case_id WHERE c.client_id=cl.id) AS last_contact
     FROM clients cl LEFT JOIN users u ON u.id=cl.owner_id
     WHERE ($1::text IS NULL OR cl.code ILIKE '%'||$1||'%' OR cl.name_zh ILIKE '%'||$1||'%' OR cl.name_en ILIKE '%'||$1||'%'
            OR EXISTS (SELECT 1 FROM cases c WHERE c.client_id=cl.id AND c.code ILIKE '%'||$1||'%'))
     ORDER BY cl.code DESC`, [q || null]);
  if (!can(req.user, 'client.contact')) rows.forEach((r) => Object.assign(r, maskContact(r)));
  res.json(rows);
});

const EDITABLE = ['name_zh', 'name_en', 'country', 'language', 'wechat', 'phone', 'email', 'source', 'notes'];

router.patch('/clients/:id', requirePerm('client.edit'), async (req, res) => {
  const b = req.body || {};
  // 看不到联系方式的人提交回来的是 ***，不能拿它覆盖真实号码
  const fields = EDITABLE.filter((k) => k in b && !(CONTACT.includes(k) && (!can(req.user, 'client.contact') || b[k] === '***')));
  if ('name_zh' in b && !String(b.name_zh).trim()) return res.status(400).json({ error: '客户姓名不能为空' });
  if (b.email && fields.includes('email') && !/^\S+@\S+\.\S+$/.test(b.email)) return res.status(400).json({ error: '邮箱格式不对' });
  if (!fields.length) return res.json({ ok: true });
  const set = fields.map((k, i) => `${k}=$${i + 2}`).join(', ');
  const row = await one(`UPDATE clients SET ${set} WHERE id=$1 RETURNING id, code`,
    [Number(req.params.id), ...fields.map((k) => String(b[k] ?? '').trim() || null)]);
  if (!row) return res.status(404).json({ error: '客户不存在' });
  await audit(null, req.user.id, 'update', 'clients', row.id, { fields });
  res.json(row);
});
