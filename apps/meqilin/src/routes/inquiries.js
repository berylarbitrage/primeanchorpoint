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
import { openSlots } from '../../public/js/slots.js';
import { publicDonor } from '../../public/js/public-donor.js';
import { SERVICE } from '../../public/js/services.js';
import { config } from '../config.js';
import { sendNotice } from '../domain/mail.js';
import { createMeeting } from './meetings.js';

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

const newToken = () => crypto.randomBytes(16).toString('hex'); // 只用十六进制：在线演示的 # 路由不能有横线
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const baseUrl = (req) => config.portalBase || `${req.protocol}://${req.get('host')}`;

/** 顾问已经占用的时间：排好的客户会议 + 别的访客选走、还没排成会议的时段 */
async function busyTimes(q = null, exceptId = 0) {
  const rows = await many(`SELECT starts_at AS start, duration_min AS minutes FROM meetings WHERE status='scheduled' AND with_whom='client' AND starts_at > now() - interval '4 hours'
    UNION ALL SELECT slot_at, $2::int FROM inquiries WHERE slot_at > now() AND meeting_id IS NULL AND status IN ('new','contacted','converted') AND id <> $1`,
  [exceptId, config.consult.step], q);
  return rows;
}
export const freeSlots = async (q = null, exceptId = 0) => openSlots(config.consult, await busyTimes(q, exceptId));

const newRef = () => `Q-${crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 6)}`;

export async function saveInquiry(q, x) {
  const cols = ['ref', 'source', 'lang', 'slot_at', 'token_hash', 'client_id', 'case_id', 'person_id', 'name_zh', 'en_first', 'en_last', 'sex', 'email', 'phone', 'wechat', 'whatsapp',
    'country', 'languages', 'services', 'about', 'meeting', 'ip'];
  const row = { ...x, lang: x.lang || 'zh', ref: newRef(), about: JSON.stringify(x.about || {}), meeting: JSON.stringify(x.meeting || {}) };
  return one(`INSERT INTO inquiries(${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id, ref, status, created_at`,
    cols.map((k) => row[k] ?? (k === 'languages' || k === 'services' ? [] : null)), q);
}

publicRouter.post('/public/inquiries', async (req, res) => {
  const b = req.body || {};
  if (text(b.website)) return res.json({ ok: true, ref: newRef() }); // 机器人填了隐藏栏：假装收到
  if (limited(req.ip || 'x')) return bad(res, 'rate', 429);
  const { inquiry, error } = readInquiry(b);
  if (error) return bad(res, error);
  const token = newToken();
  let row;
  try {
    row = await tx(async (q) => {
      if (inquiry.slot_at && !(await freeSlots(q)).includes(inquiry.slot_at)) throw Object.assign(new Error('slot_taken'), { status: 409 });
      const r = await saveInquiry(q, { ...inquiry, source: 'site', token_hash: hashToken(token), ip: String(req.ip || '').slice(0, 64) });
      await audit(q, null, 'create', 'inquiries', r.id, { source: 'site', services: inquiry.services, slot: Boolean(inquiry.slot_at) });
      return r;
    });
  } catch (e) { if (e.message === 'slot_taken') return bad(res, 'slot_taken', 409); throw e; }
  const link = `${baseUrl(req)}/consult/s/${token}`;
  await confirmMail(inquiry, row.ref, link).catch((e) => console.warn('[inquiry] 确认邮件没发出去', e.message));
  await staffMail(inquiry, row.ref, req).catch((e) => console.warn('[inquiry] 员工提醒没发出去', e.message));
  res.json({ ok: true, ref: row.ref, token, slot_at: inquiry.slot_at });
});

// ───────── 访客确认邮件、员工提醒 ─────────

const MAIL = {
  zh: { subject: (ref) => `美麒麟 · 已收到您的咨询 ${ref}`, hi: (n) => `${n}，您好：`, body: '谢谢您联系美麒麟。我们已经收到您的咨询，顾问会在 1 个工作日内和您确认。',
    when: '您选的时间', ask: '您提的时间', any: '时间由顾问和您约', link: '查看进度、改时间或取消：', bye: '美麒麟 MeQilin', loc: 'zh-CN' },
  en: { subject: (ref) => `MeQilin · We received your request ${ref}`, hi: (n) => `Hello ${n},`, body: 'Thank you for contacting MeQilin. We have your request and an advisor will confirm within one business day.',
    when: 'Your chosen time', ask: 'Times you suggested', any: 'Your advisor will suggest a time', link: 'Check status, reschedule or cancel:', bye: 'MeQilin', loc: 'en-US' },
  es: { subject: (ref) => `MeQilin · Recibimos su solicitud ${ref}`, hi: (n) => `Hola ${n}:`, body: 'Gracias por contactar a MeQilin. Recibimos su solicitud y una asesora confirmará en un día hábil.',
    when: 'Horario elegido', ask: 'Horarios propuestos', any: 'La asesora le propondrá un horario', link: 'Ver estado, cambiar horario o cancelar:', bye: 'MeQilin', loc: 'es-MX' },
};
const fmtWhen = (iso, tz, loc) => new Intl.DateTimeFormat(loc, { timeZone: tz, dateStyle: 'full', timeStyle: 'short' }).format(new Date(iso));

async function confirmMail(x, ref, link) {
  if (!x.email) return;
  const m = MAIL[x.lang] || MAIL.zh;
  const name = x.lang === 'zh' ? (x.name_zh || x.en_first) : (x.en_first || x.name_zh);
  const tz = x.meeting.timezone;
  const when = x.slot_at ? `${m.when}：${fmtWhen(x.slot_at, tz, m.loc)}（${tz}）`
    : x.meeting.slots.length ? `${m.ask}：\n${x.meeting.slots.map((s) => `  · ${fmtWhen(s, tz, m.loc)}`).join('\n')}（${tz}）` : m.any;
  const services = x.services.map((k) => SERVICE[k]?.[x.lang]?.name || k).join(' / ');
  await sendNotice({ to: x.email, subject: m.subject(ref), text: [m.hi(name), '', m.body, '', `· ${services}`, `· ${when}`, '', m.link, link, '', m.bye].join('\n') });
}

async function staffMail(x, ref, req) {
  if (!config.consult.notify.length) return;
  const name = x.name_zh || [x.en_first, x.en_last].filter(Boolean).join(' ');
  const when = x.slot_at ? `选了 ${fmtWhen(x.slot_at, 'Asia/Shanghai', 'zh-CN')}（北京时间）` : '没选固定时段';
  for (const to of config.consult.notify) {
    await sendNotice({ to, subject: `新咨询 ${ref} · ${name}`, text: `${name} 在客户网站提交了咨询（${x.services.map((k) => SERVICE[k]?.zh.name || k).join('、')}），${when}。\n\n去处理：${config.staffBase || baseUrl(req)}/ivf/inquiries` });
  }
}

// ───────── 客户网站公开接口：空闲时段、捐卵者库、网站信息、状态链接 ─────────

publicRouter.get('/public/slots', async (_req, res) => {
  res.json({ slots: await freeSlots(), tz: config.consult.tz, step: config.consult.step });
});

const PUBLIC_DONORS = `SELECT code, region, proven, profile FROM donors WHERE listed AND status='Candidate' AND kind='egg'`;
publicRouter.get('/public/profiles', async (_req, res) => {
  res.json((await many(`${PUBLIC_DONORS} ORDER BY proven DESC, code`)).map(publicDonor));
});
publicRouter.get('/public/profiles/:code', async (req, res) => {
  const d = await one(`${PUBLIC_DONORS} AND code=$1`, [text(req.params.code, 40)]);
  if (!d) return bad(res, 'not_found', 404);
  res.json(publicDonor(d));
});

// 合作诊所只说城市（名字、联系人不放到公开网站）
publicRouter.get('/public/site', async (_req, res) => {
  const clinics = await many(`SELECT DISTINCT city, country FROM organizations WHERE kind='clinic' AND city IS NOT NULL ORDER BY country DESC, city`);
  res.json({ clinics, consult: { tz: config.consult.tz, hours: config.consult.hours, weekdays: config.consult.weekdays, step: config.consult.step } });
});

const byToken = (t) => one(`SELECT i.*, m.starts_at AS m_at, m.duration_min AS m_min, m.timezone AS m_tz, m.join_url AS m_url, m.passcode AS m_pass, m.status AS m_status
  FROM inquiries i LEFT JOIN meetings m ON m.id=i.meeting_id WHERE i.token_hash=$1`, [hashToken(t)]);
const canChange = (i) => ['new', 'contacted', 'converted'].includes(i.status) && !i.meeting_id;
const statusView = (i) => ({
  ref: i.ref, status: i.status, lang: i.lang, services: i.services, created_at: i.created_at, slot_at: i.slot_at, meeting: i.meeting,
  cancelled: i.status === 'closed' && i.cancelled_by_visitor, can_change: canChange(i),
  scheduled: i.meeting_id && i.m_status === 'scheduled' ? { starts_at: i.m_at, duration_min: i.m_min, timezone: i.m_tz, join_url: i.m_url, passcode: i.m_pass } : null,
});
const tokenOk = (t) => /^[0-9a-f]{32}$/.test(String(t || ''));

publicRouter.get('/public/inquiries/s/:token', async (req, res) => {
  const i = tokenOk(req.params.token) && await byToken(req.params.token);
  if (!i) return bad(res, 'not_found', 404);
  res.json(statusView(i));
});

publicRouter.post('/public/inquiries/s/:token/reschedule', async (req, res) => {
  const i = tokenOk(req.params.token) && await byToken(req.params.token);
  if (!i) return bad(res, 'not_found', 404);
  if (!canChange(i)) return bad(res, 'locked', 409);
  const at = new Date(req.body?.slot_at || '');
  if (Number.isNaN(at.getTime())) return bad(res, 'slot_taken');
  const iso = at.toISOString();
  const ok = await tx(async (q) => {
    if (!(await freeSlots(q, i.id)).includes(iso)) return false;
    await query(`UPDATE inquiries SET slot_at=$2, updated_at=now() WHERE id=$1`, [i.id, iso], q);
    await audit(q, null, 'reschedule', 'inquiries', i.id, { by: 'visitor' });
    return true;
  });
  if (!ok) return bad(res, 'slot_taken', 409);
  res.json(statusView(await byToken(req.params.token)));
});

publicRouter.post('/public/inquiries/s/:token/cancel', async (req, res) => {
  const i = tokenOk(req.params.token) && await byToken(req.params.token);
  if (!i) return bad(res, 'not_found', 404);
  if (!canChange(i)) return bad(res, 'locked', 409);
  await tx(async (q) => {
    await query(`UPDATE inquiries SET status='closed', cancelled_by_visitor=true, slot_at=NULL,
      staff_note=concat_ws(E'\\n', staff_note, '访客在状态页自己取消了'), updated_at=now() WHERE id=$1`, [i.id], q);
    await audit(q, null, 'cancel', 'inquiries', i.id, { by: 'visitor' });
  });
  res.json(statusView(await byToken(req.params.token)));
});

// ───────── 员工 ─────────

const LIST_SQL = `SELECT i.*, cl.code AS client_code, cl.name_zh AS client_name, c.code AS case_code, u.display_name AS handled_by_name,
    m.starts_at AS meeting_at, m.join_url AS meeting_url
  FROM inquiries i LEFT JOIN clients cl ON cl.id=i.client_id LEFT JOIN cases c ON c.id=i.case_id
  LEFT JOIN users u ON u.id=i.handled_by LEFT JOIN meetings m ON m.id=i.meeting_id`;

// 没有"看客户联系方式"权限的员工看不到联系方式
const mask = (user) => ({ token_hash: _t, ...r }) => (can(user, 'client.contact') ? r : { ...r, email: r.email && '***', phone: r.phone && '***', wechat: r.wechat && '***', whatsapp: r.whatsapp && '***', ip: null });

router.get('/inquiries', async (req, res) => {
  const st = INQUIRY_STATUS[req.query.status] ? req.query.status : null;
  const rows = await many(`${LIST_SQL} ${st ? 'WHERE i.status=$1' : ''} ORDER BY (i.status='new') DESC, i.created_at DESC LIMIT 300`, st ? [st] : []);
  const counts = Object.fromEntries((await many('SELECT status, count(*)::int AS n FROM inquiries GROUP BY status')).map((r) => [r.status, r.n]));
  res.json({ inquiries: rows.map(mask(req.user)), counts });
});

// 侧栏"咨询"上的数字：还没人处理的新咨询
router.get('/inquiries/count', async (_req, res) => {
  res.json(await one(`SELECT count(*)::int AS new FROM inquiries WHERE status='new'`));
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
    // 访客在网站上选了顾问时段：顺手把会议排上（配了 Zoom 就自动建），咨询变"已约会议"
    let meeting = null;
    if (req.body?.schedule && i.slot_at && new Date(i.slot_at) > new Date()) {
      const m = await createMeeting({ case_id: c.id, with_whom: 'client', topic: `初次咨询 · ${i.ref}`, starts_at: i.slot_at, duration_min: config.consult.step,
        timezone: i.meeting?.timezone || 'Asia/Shanghai' }, req.user, q);
      if (m.error) throw Object.assign(new Error(m.error), { status: 400 });
      meeting = m.meeting;
    }
    return { ...c, meeting };
  });
  res.json({ case_id: out.id, case_code: out.code, client_id: out.client_id, meeting_id: out.meeting?.id || null });
});

/** 案例上排了和客户的会议：这个案例还在等的咨询（新 / 已联系 / 已转客户）变成"已约会议" */
export async function markScheduled(q, caseId, meetingId) {
  await query(`UPDATE inquiries SET status='scheduled', meeting_id=$2, updated_at=now()
    WHERE case_id=$1 AND status IN ('new','contacted','converted') AND meeting_id IS NULL`, [caseId, meetingId], q);
}
