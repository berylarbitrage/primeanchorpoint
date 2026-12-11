// 客户端咨询：ivf.meiqilin.com 首页的人自己填信息、约会议（不用登录）；已签约客户在客户门户里约会议（portal.js 调这里的 readAsk / saveInquiry）。
// 员工在 IVF 门户"咨询"里看、改状态、一键转成客户（建客户 + 案例，状态"线索"），然后在案例的"视频通话"里排会议，咨询自动变"已约会议"。
import crypto from 'node:crypto';
import { Router } from 'express';
import { one, many, query, tx } from '../db/index.js';
import { audit } from '../domain/audit.js';
import { can } from '../auth.js';
import { createCase } from './cases.js';
import { CASE_SERVICE_KEYS, INQUIRY_STATUS } from '../../public/js/services.js';
import { readAsk, readInquiry } from '../../public/js/inquiry-form.js';

export { readAsk, readInquiry };

export const publicRouter = Router();
export const router = Router();

const bad = (res, msg, status = 400) => res.status(status).json({ error: msg });
const text = (v, max = 200) => String(v ?? '').trim().slice(0, max);

// 每个 IP 一小时最多交 5 次（防刷）
const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 3600_000);
  list.push(now); hits.set(ip, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < 3600_000)) hits.delete(k);
  return list.length > 5;
}

const newRef = () => `Q-${crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 6)}`;

export async function saveInquiry(q, x) {
  const cols = ['ref', 'source', 'client_id', 'case_id', 'person_id', 'name_zh', 'en_first', 'en_last', 'sex', 'email', 'phone', 'wechat', 'whatsapp',
    'country', 'languages', 'services', 'about', 'meeting', 'ip'];
  const row = { ...x, ref: newRef(), about: JSON.stringify(x.about || {}), meeting: JSON.stringify(x.meeting || {}) };
  return one(`INSERT INTO inquiries(${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id, ref, status, created_at`,
    cols.map((k) => row[k] ?? (k === 'languages' || k === 'services' ? [] : null)), q);
}

publicRouter.post('/public/inquiries', async (req, res) => {
  const b = req.body || {};
  if (text(b.website)) return res.json({ ok: true, ref: newRef() }); // 机器人填了隐藏栏：假装收到
  if (limited(req.ip || 'x')) return bad(res, 'rate', 429);
  const { inquiry, error } = readInquiry(b);
  if (error) return bad(res, error);
  const row = await tx(async (q) => {
    const r = await saveInquiry(q, { ...inquiry, source: 'site', ip: String(req.ip || '').slice(0, 64) });
    await audit(q, null, 'create', 'inquiries', r.id, { source: 'site', services: inquiry.services });
    return r;
  });
  res.json({ ok: true, ref: row.ref });
});

// ───────── 员工 ─────────

const LIST_SQL = `SELECT i.*, cl.code AS client_code, cl.name_zh AS client_name, c.code AS case_code, u.display_name AS handled_by_name,
    m.starts_at AS meeting_at, m.join_url AS meeting_url
  FROM inquiries i LEFT JOIN clients cl ON cl.id=i.client_id LEFT JOIN cases c ON c.id=i.case_id
  LEFT JOIN users u ON u.id=i.handled_by LEFT JOIN meetings m ON m.id=i.meeting_id`;

// 没有"看客户联系方式"权限的员工看不到联系方式
const mask = (user) => (r) => (can(user, 'client.contact') ? r : { ...r, email: r.email && '***', phone: r.phone && '***', wechat: r.wechat && '***', whatsapp: r.whatsapp && '***', ip: null });

router.get('/inquiries', async (req, res) => {
  const st = INQUIRY_STATUS[req.query.status] ? req.query.status : null;
  const rows = await many(`${LIST_SQL} ${st ? 'WHERE i.status=$1' : ''} ORDER BY (i.status='new') DESC, i.created_at DESC LIMIT 300`, st ? [st] : []);
  const counts = Object.fromEntries((await many('SELECT status, count(*)::int AS n FROM inquiries GROUP BY status')).map((r) => [r.status, r.n]));
  res.json({ inquiries: rows.map(mask(req.user)), counts });
});

router.patch('/inquiries/:id', async (req, res) => {
  if (!can(req.user, 'client.edit') && !can(req.user, 'step.work')) return bad(res, '没有这项权限，请找管理员开通', 403);
  const b = req.body || {};
  const sets = []; const vals = [Number(req.params.id)];
  if (b.status !== undefined) { if (!INQUIRY_STATUS[b.status] || b.status === 'converted') return bad(res, '状态不对'); vals.push(b.status); sets.push(`status=$${vals.length}`); }
  if (b.staff_note !== undefined) { vals.push(text(b.staff_note, 2000) || null); sets.push(`staff_note=$${vals.length}`); }
  if (!sets.length) return bad(res, '没有要改的');
  vals.push(req.user.id);
  const r = await one(`UPDATE inquiries SET ${sets.join(', ')}, handled_by=$${vals.length}, updated_at=now() WHERE id=$1 RETURNING id, status`, vals);
  if (!r) return bad(res, '不存在', 404);
  await audit(null, req.user.id, 'update', 'inquiries', r.id, b);
  res.json(r);
});

/** 转成客户：按咨询里的姓名、联系方式建客户和家庭成员，开一个"线索"状态的案例；已经是客户的（门户里约的）不用转 */
router.post('/inquiries/:id/convert', async (req, res) => {
  if (!can(req.user, 'client.edit')) return bad(res, '没有这项权限，请找管理员开通', 403);
  const i = await one('SELECT * FROM inquiries WHERE id=$1', [Number(req.params.id)]);
  if (!i) return bad(res, '不存在', 404);
  if (i.case_id) return bad(res, '已经有案例了', 409);
  const caseType = CASE_SERVICE_KEYS.includes(req.body?.case_type) ? req.body.case_type
    : i.services.find((k) => CASE_SERVICE_KEYS.includes(k));
  if (!caseType) return bad(res, '请选案例类型');
  const out = await tx(async (q) => {
    const body = {
      case_type: caseType, source: '官网咨询', country: i.country || 'CN', languages: i.languages.length ? i.languages : ['zh'], client_id: i.client_id || undefined,
      people: [{ name_zh: i.name_zh || [i.en_first, i.en_last].filter(Boolean).join(' '), sex: i.sex || undefined, en_first: i.en_first, en_last: i.en_last,
        email: i.email, phone: i.phone, wechat: i.wechat, whatsapp: i.whatsapp, languages: i.languages.length ? i.languages : undefined,
        notes: [i.about?.note, `官网咨询 ${i.ref}`].filter(Boolean).join('\n') }],
    };
    const r = await createCase(body, req.user, q);
    if (r.error) throw Object.assign(new Error(r.error), { status: 400 });
    const c = r.case;
    const person = await one('SELECT id FROM client_people WHERE client_id=$1 ORDER BY sort, id LIMIT 1', [c.client_id], q);
    await query(`UPDATE inquiries SET client_id=$2, case_id=$3, person_id=COALESCE(person_id, $4), status=CASE WHEN status='scheduled' THEN status ELSE 'converted' END,
      handled_by=$5, updated_at=now() WHERE id=$1`, [i.id, c.client_id, c.id, person?.id || null, req.user.id], q);
    await audit(q, req.user.id, 'convert', 'inquiries', i.id, { case: c.code });
    return c;
  });
  res.json({ case_id: out.id, case_code: out.code, client_id: out.client_id });
});

/** 案例上排了和客户的会议：这个案例还在等的咨询（新 / 已联系 / 已转客户）变成"已约会议" */
export async function markScheduled(q, caseId, meetingId) {
  await query(`UPDATE inquiries SET status='scheduled', meeting_id=$2, updated_at=now()
    WHERE case_id=$1 AND status IN ('new','contacted','converted') AND meeting_id IS NULL`, [caseId, meetingId], q);
}
