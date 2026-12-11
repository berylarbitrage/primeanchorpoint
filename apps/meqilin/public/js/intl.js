// 国家、电话区号、地址格式、语言、姓名、编号：前端表单、后端校验、在线演示共用这一份。

/** 国家：中文名、电话区号、手机号位数（国内号码，不含区号）、地址里"州/省"叫什么、邮编格式 */
export const COUNTRY_LIST = [
  { code: 'CN', zh: '中国', dial: '86', digits: [11, 11], state: '省 / 直辖市', postal: /^\d{6}$/, postalHint: '6 位数字' },
  { code: 'US', zh: '美国', dial: '1', digits: [10, 10], state: '州', postal: /^\d{5}(-\d{4})?$/, postalHint: '5 位数字，或 12345-6789' },
  { code: 'MX', zh: '墨西哥', dial: '52', digits: [10, 10], state: '州', postal: /^\d{5}$/, postalHint: '5 位数字' },
  { code: 'CA', zh: '加拿大', dial: '1', digits: [10, 10], state: '省', postal: /^[A-Z]\d[A-Z] ?\d[A-Z]\d$/i, postalHint: '如 M5V 3L9' },
  { code: 'HK', zh: '中国香港', dial: '852', digits: [8, 8], state: '区', postal: null },
  { code: 'MO', zh: '中国澳门', dial: '853', digits: [8, 8], state: '区', postal: null },
  { code: 'TW', zh: '中国台湾', dial: '886', digits: [9, 10], state: '县市', postal: /^\d{3}(\d{2,3})?$/, postalHint: '3、5 或 6 位数字' },
  { code: 'SG', zh: '新加坡', dial: '65', digits: [8, 8], state: '', postal: /^\d{6}$/, postalHint: '6 位数字' },
  { code: 'MY', zh: '马来西亚', dial: '60', digits: [9, 10], state: '州', postal: /^\d{5}$/, postalHint: '5 位数字' },
  { code: 'TH', zh: '泰国', dial: '66', digits: [9, 9], state: '府', postal: /^\d{5}$/, postalHint: '5 位数字' },
  { code: 'VN', zh: '越南', dial: '84', digits: [9, 10], state: '省', postal: /^\d{6}$/, postalHint: '6 位数字' },
  { code: 'PH', zh: '菲律宾', dial: '63', digits: [10, 10], state: '省', postal: /^\d{4}$/, postalHint: '4 位数字' },
  { code: 'JP', zh: '日本', dial: '81', digits: [10, 11], state: '都道府县', postal: /^\d{3}-?\d{4}$/, postalHint: '如 100-0001' },
  { code: 'KR', zh: '韩国', dial: '82', digits: [9, 11], state: '道 / 市', postal: /^\d{5}$/, postalHint: '5 位数字' },
  { code: 'AU', zh: '澳大利亚', dial: '61', digits: [9, 9], state: '州', postal: /^\d{4}$/, postalHint: '4 位数字' },
  { code: 'NZ', zh: '新西兰', dial: '64', digits: [8, 10], state: '大区', postal: /^\d{4}$/, postalHint: '4 位数字' },
  { code: 'GB', zh: '英国', dial: '44', digits: [10, 10], state: '郡', postal: /^[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}$/i, postalHint: '如 SW1A 1AA' },
  { code: 'DE', zh: '德国', dial: '49', digits: [10, 11], state: '州', postal: /^\d{5}$/, postalHint: '5 位数字' },
  { code: 'FR', zh: '法国', dial: '33', digits: [9, 9], state: '大区', postal: /^\d{5}$/, postalHint: '5 位数字' },
  { code: 'ES', zh: '西班牙', dial: '34', digits: [9, 9], state: '省', postal: /^\d{5}$/, postalHint: '5 位数字' },
  { code: 'AE', zh: '阿联酋', dial: '971', digits: [9, 9], state: '酋长国', postal: null },
  { code: 'CO', zh: '哥伦比亚', dial: '57', digits: [10, 10], state: '省', postal: /^\d{6}$/, postalHint: '6 位数字' },
  { code: 'AR', zh: '阿根廷', dial: '54', digits: [10, 11], state: '省', postal: /^[A-Z]?\d{4}([A-Z]{3})?$/i, postalHint: '如 C1425 或 C1425DKA' },
  { code: 'BR', zh: '巴西', dial: '55', digits: [10, 11], state: '州', postal: /^\d{5}-?\d{3}$/, postalHint: '如 01310-100' },
  { code: 'XX', zh: '其他', dial: '', digits: [5, 15], state: '州 / 省', postal: null },
];
export const COUNTRY = Object.fromEntries(COUNTRY_LIST.map((c) => [c.code, c]));
export const COUNTRY_NAMES = Object.fromEntries(COUNTRY_LIST.map((c) => [c.code, c.zh]));
/** 旧数据里的 'other' 当作 XX */
export const countryCode = (c) => (COUNTRY[String(c || '').toUpperCase()] ? String(c).toUpperCase() : c === 'other' ? 'XX' : (c ? 'XX' : ''));

/** 沟通语言（客户、捐献者、诊所都用） */
export const LANGUAGES = {
  zh: '中文（普通话）', yue: '粤语', en: 'English 英语', es: 'Español 西班牙语', ja: '日本語 日语', ko: '한국어 韩语',
  vi: 'Tiếng Việt 越南语', th: 'ไทย 泰语', fr: 'Français 法语', de: 'Deutsch 德语', pt: 'Português 葡萄牙语', ru: 'Русский 俄语',
};

/** 多选语言：数组或 "zh,en" 都行，去掉不认识的、去重，第一个是主要语言 */
export const langList = (v) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(/[,\s]+/)).map((x) => String(x).trim()).filter((x) => LANGUAGES[x]))];
/** 显示用：中文（普通话）· English 英语 */
export const langNames = (list, sep = ' · ') => langList(list).map((k) => LANGUAGES[k]).join(sep);
/** 一条记录的语言列表（新数据有 languages，老数据只有 language） */
export const langsOf = (x) => (x?.languages?.length ? langList(x.languages) : langList(x?.language));
/** 发给这个人的文字用中文还是英文：会中文（普通话 / 粤语）就用中文 */
export const prefersChinese = (x) => { const l = langsOf(x); return !l.length || l.some((k) => k === 'zh' || k === 'yue'); };

/** 州 / 省列表：有列表的国家地址里用下拉，存代码 */
export const STATES = {
  US: { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia',
    FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine',
    MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada',
    NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon',
    PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia',
    WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', PR: 'Puerto Rico' },
  CN: { BJ: '北京', TJ: '天津', HE: '河北', SX: '山西', NM: '内蒙古', LN: '辽宁', JL: '吉林', HL: '黑龙江', SH: '上海', JS: '江苏', ZJ: '浙江', AH: '安徽',
    FJ: '福建', JX: '江西', SD: '山东', HA: '河南', HB: '湖北', HN: '湖南', GD: '广东', GX: '广西', HI: '海南', CQ: '重庆', SC: '四川', GZ: '贵州',
    YN: '云南', XZ: '西藏', SN: '陕西', GS: '甘肃', QH: '青海', NX: '宁夏', XJ: '新疆' },
  MX: { AGU: 'Aguascalientes', BCN: 'Baja California', BCS: 'Baja California Sur', CAM: 'Campeche', CHP: 'Chiapas', CHH: 'Chihuahua', CMX: 'Ciudad de México',
    COA: 'Coahuila', COL: 'Colima', DUR: 'Durango', GUA: 'Guanajuato', GRO: 'Guerrero', HID: 'Hidalgo', JAL: 'Jalisco', MEX: 'Estado de México', MIC: 'Michoacán',
    MOR: 'Morelos', NAY: 'Nayarit', NLE: 'Nuevo León', OAX: 'Oaxaca', PUE: 'Puebla', QUE: 'Querétaro', ROO: 'Quintana Roo', SLP: 'San Luis Potosí', SIN: 'Sinaloa',
    SON: 'Sonora', TAB: 'Tabasco', TAM: 'Tamaulipas', TLA: 'Tlaxcala', VER: 'Veracruz', YUC: 'Yucatán', ZAC: 'Zacatecas' },
  CA: { AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba', NB: 'New Brunswick', NL: 'Newfoundland and Labrador', NS: 'Nova Scotia', NT: 'Northwest Territories',
    NU: 'Nunavut', ON: 'Ontario', PE: 'Prince Edward Island', QC: 'Quebec', SK: 'Saskatchewan', YT: 'Yukon' },
};

const clean = (v) => String(v ?? '').trim();

// ───────── 电话：存成 "+86 18605550191"（区号 + 空格 + 本地号码，只留数字） ─────────
/** "+1 619-555-0142" → { country:'US', dial:'1', number:'6195550142' }。同区号多国（美加）按 hint 选 */
export function parsePhone(s, hint = '') {
  const t = clean(s);
  if (!t) return { country: hint || '', dial: COUNTRY[hint]?.dial || '', number: '' };
  const m = t.match(/^\+(\d{1,4})[\s-]*(.*)$/);
  if (!m) return { country: hint || '', dial: COUNTRY[hint]?.dial || '', number: t.replace(/\D/g, '') };
  const digits = (m[1] + m[2]).replace(/\D/g, '');
  // 最长匹配区号
  const byLen = COUNTRY_LIST.filter((c) => c.dial && digits.startsWith(c.dial)).sort((a, b) => b.dial.length - a.dial.length);
  const dial = byLen[0]?.dial || m[1];
  const country = (byLen.find((c) => c.code === hint) || byLen[0])?.code || 'XX';
  return { country, dial, number: digits.slice(dial.length) };
}
export const formatPhone = (dial, number) => {
  const n = clean(number).replace(/\D/g, '');
  if (!n) return '';
  return dial ? `+${dial} ${n}` : n;
};
/** 校验电话：返回错误文字或 null */
export function phoneError(s, who = '电话') {
  if (!clean(s)) return null;
  const p = parsePhone(s);
  if (!/^\+\d/.test(clean(s))) return `${who}要选国家区号`;
  const c = COUNTRY[p.country];
  const [lo, hi] = c?.digits || [5, 15];
  if (p.number.length < lo || p.number.length > hi) return `${who}：${c?.zh || ''}号码应为 ${lo === hi ? lo : `${lo}–${hi}`} 位（不含区号），现在是 ${p.number.length} 位`;
  return null;
}
/** 把用户输入整理成标准格式；没写区号时按国家补上 */
export function normalizePhone(s, countryHint = '') {
  const t = clean(s);
  if (!t) return null;
  if (t.startsWith('+')) { const p = parsePhone(t, countryHint); return formatPhone(p.dial, p.number); }
  const dial = COUNTRY[countryHint]?.dial;
  return dial ? formatPhone(dial, t) : t;
}
/** 显示：+86 186 0555 0191 / +1 (619) 555-0142 */
export function prettyPhone(s) {
  const p = parsePhone(s);
  if (!p.number) return clean(s);
  const n = p.number;
  if (p.dial === '1' && n.length === 10) return `+1 (${n.slice(0, 3)}) ${n.slice(3, 6)}-${n.slice(6)}`;
  if (p.dial === '86' && n.length === 11) return `+86 ${n.slice(0, 3)} ${n.slice(3, 7)} ${n.slice(7)}`;
  if (p.dial === '52' && n.length === 10) return `+52 ${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`;
  return `+${p.dial} ${n.replace(/(\d{4})(?=\d)/g, '$1 ')}`;
}
/** WhatsApp 链接 */
export const whatsappLink = (s) => { const p = parsePhone(s); return p.number ? `https://wa.me/${p.dial}${p.number}` : ''; };

// ───────── 地址：{ country, line1, line2, city, state, postal } ─────────
export const ADDRESS_KEYS = ['country', 'line1', 'line2', 'city', 'state', 'postal'];
export const emptyAddress = (country = '') => ({ country, line1: '', line2: '', city: '', state: '', postal: '' });
export const hasAddress = (a) => Boolean(a && (a.line1 || a.city || a.postal));
/** 整理地址，返回 { addr, errors:[], warnings:[] }。errors 不让保存，warnings 只提示 */
export function checkAddress(a = {}, { required = false, label = '地址' } = {}) {
  const addr = Object.fromEntries(ADDRESS_KEYS.map((k) => [k, clean(a[k])]));
  addr.country = countryCode(addr.country) || '';
  if (a.verified) addr.verified = a.verified;
  const errors = [];
  const warnings = [];
  if (!hasAddress(addr)) {
    if (required) errors.push(`${label}必填`);
    return { addr: null, errors, warnings };
  }
  const c = COUNTRY[addr.country];
  if (!c) errors.push(`${label}：请选国家`);
  if (!addr.line1) errors.push(`${label}：街道地址必填`);
  if (!addr.city && addr.country !== 'SG' && addr.country !== 'HK' && addr.country !== 'MO') errors.push(`${label}：城市必填`);
  const states = STATES[addr.country];
  if (states) {
    const hit = Object.entries(states).find(([k, v]) => k.toLowerCase() === addr.state.toLowerCase() || v.toLowerCase() === addr.state.toLowerCase());
    if (!addr.state) errors.push(`${label}：${c.state}必填`);
    else if (!hit) errors.push(`${label}：${c.zh}没有"${addr.state}"这个${c.state}`);
    else addr.state = hit[0];
  }
  if (c?.postal) {
    if (!addr.postal) (addr.country === 'US' || addr.country === 'CA' ? errors : warnings).push(`${label}：邮编没填`);
    else if (!c.postal.test(addr.postal)) errors.push(`${label}：邮编格式不对（${c.zh}是${c.postalHint}）`);
    else if (addr.country === 'CA' || addr.country === 'GB') addr.postal = addr.postal.toUpperCase();
  }
  // 美国：邮编首位和州大致对应（0 东北 … 9 西海岸），对不上只提醒
  if (addr.country === 'US' && /^\d/.test(addr.postal) && addr.state) {
    const zone = { 0: 'CT MA ME NH NJ PR RI VT', 1: 'DE NY PA', 2: 'DC MD NC SC VA WV', 3: 'AL FL GA MS TN', 4: 'IN KY MI OH', 5: 'IA MN MT ND SD WI',
      6: 'IL KS MO NE', 7: 'AR LA OK TX', 8: 'AZ CO ID NM NV UT WY', 9: 'AK CA HI OR WA' }[addr.postal[0]];
    if (zone && !zone.split(' ').includes(addr.state)) warnings.push(`${label}：邮编 ${addr.postal} 看起来不在 ${STATES.US[addr.state]}，请再核对`);
  }
  return { addr, errors, warnings };
}
/** 一行显示：1200 Harbor View Dr, Suite 300, San Diego, CA 92101, 美国 */
export function formatAddress(a, { withCountry = true } = {}) {
  if (!hasAddress(a)) return '';
  const c = COUNTRY[a.country];
  if (a.country === 'CN') return [c?.zh, STATES.CN[a.state] || a.state, a.city, a.line1, a.line2, a.postal && `邮编 ${a.postal}`].filter(Boolean).join(' ');
  const cityLine = [a.city, [a.state, a.postal].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return [a.line1, a.line2, cityLine, withCountry && c?.zh].filter(Boolean).join(', ');
}

// ───────── 姓名：姓、名分开存，显示时拼起来 ─────────
/** 英文（护照）姓名：First Last */
export const fullNameEn = (first, last) => [clean(first), clean(last)].filter(Boolean).join(' ');
/** 中文姓名：姓 + 名 */
export const fullNameZh = (last, first) => `${clean(last)}${clean(first)}`;
/** 只有一整串名字时拆开（英文：最后一个词是姓；"Dr." 当称谓） */
/** 员工等只有一组姓名的人：中文姓在前不加空格，其他 First Last */
export const displayName = (first, last) => (/[\u3400-\u9fff]/.test(`${last}${first}`) ? fullNameZh(last, first) : fullNameEn(first, last));
export function splitNameEn(full) {
  let t = clean(full);
  let prefix = '';
  const m = t.match(/^(Dr|Mr|Ms|Mrs|Miss)\.?\s+/i);
  if (m) { prefix = `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()}.`; t = t.slice(m[0].length); }
  const parts = t.split(/\s+/).filter(Boolean);
  if (parts.length < 2) return { prefix, first: parts[0] || '', last: '' };
  return { prefix, first: parts.slice(0, -1).join(' '), last: parts[parts.length - 1] };
}
/** 中文"郑女士 / 吴先生"→ 姓 */
export const surnameFromTitle = (t) => clean(t).replace(/(先生|女士|小姐|太太)$/, '');

// ───────── 编号：前缀-国家-日期-序号，比如 C-US-20261211-001 ─────────
export const CODE_RE = /^[A-Z]{1,2}-[A-Z]{2}-\d{8}-\d{3,}$/;
export const makeCode = (prefix, country, ymd, n) => `${prefix}-${countryCode(country) || 'XX'}-${ymd}-${String(n).padStart(3, '0')}`;
/** 北京时间的日期 YYYYMMDD */
export const ymdBeijing = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(d)).replaceAll('-', '');

/** 客户成员显示名：中文全名 + 英文名（中国客户两种都显示）。没填全名时用称呼 */
export function personNames(p = {}) {
  const zh = p.cn_first ? fullNameZh(p.cn_last, p.cn_first) : (p.name_zh || clean(p.cn_last));
  const en = p.name_en || fullNameEn(p.en_first, p.en_last);
  return { zh, en, title: p.name_zh || zh, label: [zh, en].filter(Boolean).join(' ') };
}
