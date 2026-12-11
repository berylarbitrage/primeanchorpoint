// 前后端共用的校验（后端 src/routes/orgs.js、在线演示 demo/api.js、前端表单都用这一份）。
import { normalizePhone, phoneError, checkAddress, formatAddress, fullNameEn, fullNameZh, splitNameEn, countryCode, langList } from './intl.js';

const EMAIL = /^\S+@\S+\.\S+$/;
const clean = (v) => String(v ?? '').trim();

const lang = (v, d) => langList(v)[0] || d;
/** 语言多选：{ language: 主要语言, languages: [...] }。传了 languages 用它，否则用 language（可以是 "zh,en"） */
export const langPair = (b, d) => { const l = langList(b?.languages?.length ? b.languages : b?.language); const list = l.length ? l : (d ? [d] : []); return { language: list[0] || null, languages: list }; };

/** 对接机构：诊所必须至少一位联系人；每位联系人要有名和姓，电话和邮箱至少一个。地址分字段，校验格式。返回 { org } 或 { error }。 */
export function normalizeOrg(b = {}) {
  const check = checkAddress(b.addr || (b.address || b.city ? { country: b.country, line1: b.address, city: b.city } : {}), { label: '地址' });
  if (check.errors.length) return { error: check.errors[0] };
  const addr = check.addr;
  const country = addr?.country || countryCode(b.country) || 'US';
  const org = {
    kind: clean(b.kind) || 'clinic', name: clean(b.name), country, city: addr?.city || clean(b.city) || null,
    timezone: clean(b.timezone) || 'America/Los_Angeles', addr, address: addr ? formatAddress(addr, { withCountry: false }) : null, website: clean(b.website) || null,
    ...langPair(b, country === 'MX' ? 'es' : country === 'CN' ? 'zh' : 'en'),
    notes: clean(b.notes) || null, active: b.active === undefined ? true : Boolean(b.active),
  };
  if (!org.name) return { error: '机构名称必填' };
  const contacts = (Array.isArray(b.contacts) ? b.contacts : []).map((c) => {
    // 老数据只有 name：拆成名和姓
    const split = !('first_name' in c) && c.name ? splitNameEn(c.name) : null;
    const prefix = clean(split ? split.prefix : c.prefix);
    const first = clean(split ? split.first : c.first_name);
    const last = clean(split ? split.last : c.last_name);
    return { prefix, first_name: first, last_name: last, name: [prefix, fullNameEn(first, last)].filter(Boolean).join(' '),
      title: clean(c.title), phone: normalizePhone(c.phone, country) || '', whatsapp: normalizePhone(c.whatsapp, country) || '',
      email: clean(c.email), wechat: clean(c.wechat), language: lang(c.languages?.length ? c.languages : c.language, ''), languages: langPair(c).languages, primary: Boolean(c.primary) };
  }).filter((c) => c.first_name || c.last_name || c.title || c.phone || c.email || c.wechat || c.whatsapp);
  for (const [i, c] of contacts.entries()) {
    const who = c.name || `第 ${i + 1} 位联系人`;
    if (!c.first_name || !c.last_name) return { error: `${who}：名和姓都要填` };
    if (!c.phone && !c.email) return { error: `${who}：电话和邮箱至少填一个` };
    if (c.email && !EMAIL.test(c.email)) return { error: `${who}：邮箱格式不对` };
    const pe = phoneError(c.phone, `${who}的电话`) || phoneError(c.whatsapp, `${who}的 WhatsApp`);
    if (pe) return { error: pe };
  }
  if (org.kind === 'clinic' && !contacts.length) return { error: '对接诊所至少要填一位联系人（名、姓 + 电话或邮箱）' };
  if (contacts.length && !contacts.some((c) => c.primary)) contacts[0].primary = true;
  return { org: { ...org, contacts } };
}

const SEX_TITLE = { F: '女士', M: '先生' };
export const PERSON_CONTACT = ['wechat', 'phone', 'whatsapp', 'email', 'address', 'wecom_external_userid'];
const PERSON_KEYS = ['sex', 'cn_last', 'cn_first', 'en_first', 'en_last', 'name_zh', 'birth_date', 'language', 'languages', 'notes', 'remind', 'remind_lead_min', ...PERSON_CONTACT];

/**
 * 家庭成员：中文姓 / 名、护照英文 First / Last 分开填；称呼（郑女士）不填就按姓 + 身份生成；name_en 由英文名和姓拼出来。
 * canContact=false：联系方式一律不收（防止把 *** 写回去）。只校验传进来的字段（部分更新也能用）。返回 { person } 或 { error }。
 */
export function normalizePerson(b = {}, { canContact = true, countryHint = '' } = {}) {
  const out = {};
  for (const k of PERSON_KEYS) {
    if (!(k in b)) continue;
    if (PERSON_CONTACT.includes(k) && (!canContact || b[k] === '***')) continue;
    out[k] = b[k];
  }
  for (const k of ['cn_last', 'cn_first', 'en_first', 'en_last', 'name_zh', 'wechat', 'email', 'notes', 'wecom_external_userid']) if (k in out) out[k] = clean(out[k]) || null;
  if ('sex' in out) out.sex = ['F', 'M'].includes(out.sex) ? out.sex : null;
  if ('en_first' in out || 'en_last' in out) out.name_en = fullNameEn(out.en_first, out.en_last) || null;
  if (!out.name_zh && ('cn_last' in out || 'name_zh' in out)) out.name_zh = out.cn_last ? `${out.cn_last}${SEX_TITLE[out.sex] || ''}` : (fullNameZh(out.cn_last, out.cn_first) || out.name_en || null);
  if ('name_zh' in out && !out.name_zh) return { error: '成员要填中文姓（或称呼）' };
  const who = out.name_zh || '成员';
  if ('birth_date' in out) out.birth_date = /^\d{4}-\d{2}-\d{2}$/.test(out.birth_date || '') ? out.birth_date : null;
  if ('language' in out || 'languages' in out) Object.assign(out, langPair(out));
  if ('remind' in out) out.remind = Boolean(out.remind);
  if ('remind_lead_min' in out) {
    const n = Number(out.remind_lead_min);
    if (!Number.isInteger(n) || n < 0 || n > 720) return { error: '提前提醒的分钟数要在 0–720 之间' };
    out.remind_lead_min = n;
  }
  for (const k of ['phone', 'whatsapp']) if (k in out) {
    out[k] = normalizePhone(out[k], countryHint);
    const e = phoneError(out[k], `${who}的${k === 'phone' ? '电话' : ' WhatsApp'}`);
    if (e) return { error: e };
  }
  if (out.email && !EMAIL.test(out.email)) return { error: `${who}的邮箱格式不对` };
  if ('address' in out) {
    const c = checkAddress(out.address || {}, { label: `${who}的地址` });
    if (c.errors.length) return { error: c.errors[0] };
    out.address = c.addr;
  }
  return { person: out };
}

/** 捐献者真实身份：名和姓分开，电话、WhatsApp 带区号，地址分字段 */
export function normalizeIdentity(b = {}, countryHint = 'US') {
  const first = clean(b.first_name);
  const last = clean(b.last_name);
  if (!first || !last) return { error: '捐献者的名和姓都要填' };
  const out = { first_name: first, last_name: last, legal_name: fullNameEn(first, last), email: clean(b.email) || null,
    phone: normalizePhone(b.phone, countryHint), whatsapp: normalizePhone(b.whatsapp, countryHint) };
  const pe = phoneError(out.phone, '电话') || phoneError(out.whatsapp, 'WhatsApp');
  if (pe) return { error: pe };
  if (out.email && !EMAIL.test(out.email)) return { error: '邮箱格式不对' };
  const c = checkAddress(b.addr || {}, { label: '地址' });
  if (c.errors.length) return { error: c.errors[0] };
  out.addr = c.addr;
  out.address = c.addr ? formatAddress(c.addr) : null;
  return { identity: out };
}
