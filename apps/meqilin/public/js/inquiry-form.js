// 客户端咨询表、约会议请求的校验。后端（src/routes/inquiries.js、portal.js）和在线演示（demo/api.js）共用。
// 错误返回代码（name / email / phone / contact / services / meeting_method / meeting_time），前端按语言显示。
import { langList, normalizePhone, phoneError, countryCode } from './intl.js';
import { SERVICE_KEYS, MEETING_METHODS } from './services.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const text = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const MAX_SLOTS = 3;

const validTz = (tz) => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } };

/** 约会议的部分：方式、时区、选好的顾问时段（slot_at）或最多 3 个自己提的时间（未来 90 天内）或"什么时候都行"、想聊什么。
 *  slot_at 是不是真的空着由调用方查（后端查数据库，演示查内存） */
export function readAsk(m = {}) {
  const method = MEETING_METHODS.includes(m.method) ? m.method : null;
  if (!method) return { error: 'meeting_method' };
  const timezone = validTz(m.timezone) ? String(m.timezone) : 'Asia/Shanghai';
  const now = Date.now();
  const slots = [...new Set((Array.isArray(m.slots) ? m.slots : []).map((s) => new Date(s)).filter((d) => !Number.isNaN(d.getTime()))
    .filter((d) => d.getTime() > now && d.getTime() < now + 90 * 86400_000).map((d) => d.toISOString()))].sort().slice(0, MAX_SLOTS);
  const anyTime = Boolean(m.any_time);
  const at = m.slot_at ? new Date(m.slot_at) : null;
  const slotAt = at && !Number.isNaN(at.getTime()) && at.getTime() > now && at.getTime() < now + 90 * 86400_000 ? at.toISOString() : null;
  if (m.slot_at && !slotAt) return { error: 'slot_taken' };
  if (!slotAt && !slots.length && !anyTime) return { error: 'meeting_time' };
  return { meeting: { method, timezone, slots, any_time: anyTime, topic: text(m.topic, 200) || null }, slot_at: slotAt };
}

/** 网站上的咨询：姓名、至少一种联系方式、服务、情况、约会议。错误返回代码，前端按语言显示 */
export function readInquiry(b = {}) {
  const name_zh = text(b.name_zh, 40) || null;
  const en_first = text(b.en_first, 60) || null;
  const en_last = text(b.en_last, 60) || null;
  if (!name_zh && !(en_first && en_last)) return { error: 'name' };
  const country = countryCode(b.country) || null;
  const email = text(b.email, 200) || null;
  if (email && !EMAIL.test(email)) return { error: 'email' };
  const phone = normalizePhone(text(b.phone, 40), country || '') || null;
  const whatsapp = normalizePhone(text(b.whatsapp, 40), country || '') || null;
  if (phone && phoneError(phone)) return { error: 'phone' };
  if (whatsapp && phoneError(whatsapp)) return { error: 'phone' };
  const wechat = text(b.wechat, 60) || null;
  if (!email && !phone && !wechat && !whatsapp) return { error: 'contact' };
  const services = [...new Set((Array.isArray(b.services) ? b.services : []).filter((k) => SERVICE_KEYS.includes(k)))];
  if (!services.length) return { error: 'services' };
  const a = b.about || {};
  const age = Number(a.age);
  const about = Object.fromEntries(Object.entries({
    age: Number.isInteger(age) && age >= 18 && age <= 70 ? age : undefined,
    ivf_before: ['yes', 'no'].includes(a.ivf_before) ? a.ivf_before : undefined,
    frozen: ['none', 'eggs', 'embryos'].includes(a.frozen) ? a.frozen : undefined,
    start: ['asap', '3m', '6m', 'later'].includes(a.start) ? a.start : undefined,
    note: text(a.note, 2000) || undefined,
    donor: /^[A-Z0-9-]{3,40}$/.test(text(a.donor, 40)) ? text(a.donor, 40) : undefined, // 在捐卵者库里点"问问这位"带过来的编号
  }).filter(([, v]) => v !== undefined));
  const ask = readAsk(b.meeting);
  if (ask.error) return ask;
  return {
    inquiry: {
      lang: ['zh', 'en', 'es'].includes(b.lang) ? b.lang : 'zh', slot_at: ask.slot_at,
      name_zh, en_first, en_last, sex: ['F', 'M'].includes(b.sex) ? b.sex : null, email, phone, wechat, whatsapp, country,
      languages: langList(b.languages).slice(0, 4), services, about, meeting: ask.meeting,
    },
  };
}
