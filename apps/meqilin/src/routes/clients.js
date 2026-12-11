// 全部客户：一个客户 = 一个家庭，下面是家庭成员（各自的称呼、联系方式、打针提醒设置）。
// 联系方式要有"看客户联系方式"权限，没有时显示 ***。
import { Router } from 'express';
import { one, many, tx, query } from '../db/index.js';
import { can, requirePerm } from '../auth.js';
import { audit } from '../domain/audit.js';
import { syncPersonReminders } from '../domain/wechat.js';

export const router = Router();

const CONTACT = ['wechat', 'phone', 'email'];
export const maskContact = (row) => Object.fromEntries(CONTACT.filter((k) => k in row).map((k) => [k, row[k] ? '***' : row[k]]));
const maskPeople = (people) => people.map((p) => ({ ...p, ...maskContact(p), wecom_external_userid: p.wecom_external_userid ? '***' : null }));

export const PEOPLE_SQL = `COALESCE((SELECT json_agg(json_build_object('id', p.id, 'sort', p.sort, 'sex', p.sex, 'name_zh', p.name_zh, 'name_en', p.name_en,
  'birth_date', p.birth_date, 'wechat', p.wechat, 'phone', p.phone, 'email', p.email, 'remind', p.remind, 'remind_lead_min', p.remind_lead_min,
  'wecom_external_userid', p.wecom_external_userid, 'notes', p.notes) ORDER BY p.sort, p.id) FROM client_people p WHERE p.client_id=cl.id), '[]')`;

/** 看不到联系方式的人：家庭成员里的联系方式也遮住 */
export const viewPeople = (user, people) => (can(user, 'client.contact') ? people : maskPeople(people));

router.get('/clients', async (req, res) => {
  const { q } = req.query;
  const rows = await many(
    `SELECT cl.id, cl.code, cl.name_zh, cl.name_en, cl.country, cl.language, cl.source, cl.notes, cl.created_at,
            u.display_name AS owner, ${PEOPLE_SQL} AS people,
            COALESCE((SELECT json_agg(json_build_object('id', c.id, 'code', c.code, 'case_type', c.case_type, 'status', c.status, 'clinic', o.name) ORDER BY c.code)
                      FROM cases c LEFT JOIN organizations o ON o.id=c.clinic_id WHERE c.client_id=cl.id), '[]') AS cases,
            (SELECT max(m.occurred_at) FROM communications m JOIN cases c ON c.id=m.case_id WHERE c.client_id=cl.id) AS last_contact
     FROM clients cl LEFT JOIN users u ON u.id=cl.owner_id
     WHERE ($1::text IS NULL OR cl.code ILIKE '%'||$1||'%' OR cl.name_zh ILIKE '%'||$1||'%' OR cl.name_en ILIKE '%'||$1||'%'
            OR EXISTS (SELECT 1 FROM client_people p WHERE p.client_id=cl.id AND (p.name_zh ILIKE '%'||$1||'%' OR p.name_en ILIKE '%'||$1||'%'))
            OR EXISTS (SELECT 1 FROM cases c WHERE c.client_id=cl.id AND c.code ILIKE '%'||$1||'%'))
     ORDER BY cl.code DESC`, [q || null]);
  rows.forEach((r) => { r.people = viewPeople(req.user, r.people); });
  res.json(rows);
});

const FAMILY = ['name_zh', 'name_en', 'country', 'language', 'source', 'notes'];
const PERSON = ['sex', 'name_zh', 'name_en', 'birth_date', 'wechat', 'phone', 'email', 'notes', 'remind', 'remind_lead_min', 'wecom_external_userid'];
const PERSON_CONTACT = [...CONTACT, 'wecom_external_userid'];

/** 校验一个成员；返回 { person, error }。canContact=false 时联系方式字段不收（防止 *** 写回去） */
export function normalizePerson(b, canContact = true) {
  const out = {};
  for (const k of PERSON) {
    if (!(k in b)) continue;
    if (PERSON_CONTACT.includes(k) && (!canContact || b[k] === '***')) continue;
    out[k] = b[k];
  }
  for (const k of ['name_zh', 'name_en', 'wechat', 'phone', 'email', 'notes', 'wecom_external_userid']) if (k in out) out[k] = String(out[k] ?? '').trim() || null;
  if ('name_zh' in out && !out.name_zh) return { error: '成员的称呼不能为空' };
  if ('sex' in out) out.sex = ['F', 'M'].includes(out.sex) ? out.sex : null;
  if ('birth_date' in out) out.birth_date = /^\d{4}-\d{2}-\d{2}$/.test(out.birth_date || '') ? out.birth_date : null;
  if ('remind' in out) out.remind = Boolean(out.remind);
  if ('remind_lead_min' in out) {
    const n = Number(out.remind_lead_min);
    if (!Number.isInteger(n) || n < 0 || n > 720) return { error: '提前提醒的分钟数要在 0–720 之间' };
    out.remind_lead_min = n;
  }
  if (out.email && !/^\S+@\S+\.\S+$/.test(out.email)) return { error: `${out.name_zh || ''} 的邮箱格式不对` };
  return { person: out };
}

router.patch('/clients/:id', requirePerm('client.edit'), async (req, res) => {
  const b = req.body || {};
  const id = Number(req.params.id);
  if ('name_zh' in b && !String(b.name_zh).trim()) return res.status(400).json({ error: '家庭名称不能为空' });
  const fields = FAMILY.filter((k) => k in b);
  const canContact = can(req.user, 'client.contact');
  // people：[{id?, ...}] 整组提交；没出现的旧成员不删（有步骤和文件挂着），删除走单独的接口
  const people = [];
  for (const p of b.people || []) {
    const { person, error } = normalizePerson(p, canContact);
    if (error) return res.status(400).json({ error });
    if (!p.id && !person.name_zh) return res.status(400).json({ error: '新成员要填称呼' });
    people.push({ id: Number(p.id) || null, ...person });
  }
  const row = await tx(async (q) => {
    const cl = await one('SELECT id, code FROM clients WHERE id=$1', [id], q);
    if (!cl) return null;
    if (fields.length) {
      await query(`UPDATE clients SET ${fields.map((k, i) => `${k}=$${i + 2}`).join(', ')} WHERE id=$1`,
        [id, ...fields.map((k) => String(b[k] ?? '').trim() || null)], q);
    }
    const touched = [];
    for (const [i, p] of people.entries()) {
      const cols = Object.keys(p).filter((k) => k !== 'id');
      if (p.id) {
        const own = await one('SELECT id FROM client_people WHERE id=$1 AND client_id=$2', [p.id, id], q);
        if (!own) throw Object.assign(new Error('成员不属于这个家庭'), { status: 400 });
        if (cols.length) await query(`UPDATE client_people SET sort=$2, ${cols.map((k, j) => `${k}=$${j + 3}`).join(', ')} WHERE id=$1`, [p.id, i + 1, ...cols.map((k) => p[k])], q);
        touched.push(p.id);
      } else {
        const r = await one(`INSERT INTO client_people(client_id, sort, ${cols.join(', ')}) VALUES ($1, $2, ${cols.map((_, j) => `$${j + 3}`).join(', ')}) RETURNING id`,
          [id, i + 1, ...cols.map((k) => p[k])], q);
        touched.push(r.id);
      }
    }
    for (const pid of touched) await syncPersonReminders(q, pid);
    await audit(q, req.user.id, 'update', 'clients', id, { fields, people: people.map((p) => p.name_zh || p.id) });
    return cl;
  }).catch((e) => { if (e.status) return { error: e.message, status: e.status }; throw e; });
  if (!row) return res.status(404).json({ error: '客户不存在' });
  if (row.error) return res.status(row.status).json({ error: row.error });
  res.json(row);
});

// 删一个家庭成员：只有还没有步骤、文件、用药挂在他名下时才能删
router.delete('/people/:id', requirePerm('client.edit'), async (req, res) => {
  const id = Number(req.params.id);
  const used = await one(`SELECT (SELECT count(*) FROM steps WHERE person_id=$1) + (SELECT count(*) FROM documents WHERE person_id=$1)
    + (SELECT count(*) FROM med_doses WHERE person_id=$1) AS n`, [id]);
  if (Number(used.n)) return res.status(409).json({ error: '这个人名下已经有步骤、文件或用药，不能删。可以改名字或联系方式' });
  await query('DELETE FROM client_people WHERE id=$1', [id]);
  await audit(null, req.user.id, 'delete', 'client_people', id, {});
  res.json({ ok: true });
});

// 打针日历里直接开关某个人的微信提醒、改提前多久（客服日常操作，不需要改客户资料的权限）
router.patch('/people/:id/reminder', requirePerm('step.work'), async (req, res) => {
  const id = Number(req.params.id);
  const lead = req.body?.remind_lead_min;
  if (lead != null && !(Number.isInteger(Number(lead)) && Number(lead) >= 0 && Number(lead) <= 720)) return res.status(400).json({ error: '提前时间要在 0–720 分钟之间' });
  const row = await tx(async (q) => {
    const p = await one(`UPDATE client_people SET remind=COALESCE($2, remind), remind_lead_min=COALESCE($3, remind_lead_min) WHERE id=$1
      RETURNING id, remind, remind_lead_min`, [id, typeof req.body?.remind === 'boolean' ? req.body.remind : null, lead == null ? null : Number(lead)], q);
    if (p) await syncPersonReminders(q, id);
    return p;
  });
  if (!row) return res.status(404).json({ error: '成员不存在' });
  await audit(null, req.user.id, 'update', 'client_people', id, { remind: row.remind, remind_lead_min: row.remind_lead_min });
  res.json(row);
});

void many;
