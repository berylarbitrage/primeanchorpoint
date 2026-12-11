// 给客户看的网站（ivf.meiqilin.com）：/ 服务介绍，/consult 填信息、约会议（不用登录）。中文 / English / Español 可切换。
// 已签约客户点"客户登录"进 /portal；想当捐献者的去 donor.meiqilin.com。
import { api } from '../api.js';
import { esc, toast, zonedToIso } from '../ui.js';
import { currentPath, go } from '../router.js';
import { COUNTRY_LIST, LANGUAGES } from '../intl.js';
import { SERVICES, SERVICE, SITE_LANGS, MEETING_METHODS } from '../services.js';

const RECRUIT = 'https://donor.meiqilin.com';
const LANG_KEY = 'mq_site_lang';

const T = {
  zh: {
    title: '美麒麟 · 冻卵、试管与代孕', nav: { services: '服务', how: '流程', consult: '约会议' }, signin: '客户登录',
    heroEyebrow: '美国生殖服务 · 中文全程陪伴', heroTitle: '把每一步，都安排妥当', heroBody: '冻卵、自卵或捐卵加代孕。国内客服和美国团队看同一份档案，检查、打针、出行、法律和付款，每一步您都在线看得到。',
    heroCta: '约一次会议', heroCta2: '看服务',
    servicesTitle: '我们的服务', servicesBody: '每位客户一份档案，一位顾问从咨询跟到宝宝回家。', ask: '就这个约会议',
    howTitle: '从咨询到回家', how: [['咨询', '一对一会议，说说您的情况和打算'], ['方案', '顾问给出诊所、时间和费用建议'], ['签约', '合同、信托付款，开通客户门户'], ['匹配与检查', '捐卵者、代母匹配，各项检查'], ['周期', '打针日历、取卵、移植，在线看进度'], ['回家', '出生、证件、宝宝回家']],
    whyTitle: '为什么选美麒麟', why: [['一份档案', '国内客服和美国团队看到的是同一份最新信息，不用反复问。'], ['进度在线看', '客户门户里有进度、打针日历、文件，打完针拍照上传。'], ['中文、英文、西语', '和您、诊所、捐献者都用对方的语言沟通。']],
    donorBand: '想成为捐卵者或捐精者？', donorLink: '去捐献者网站',
    footer: '美麒麟 MeQilin', staff: '员工系统',
    formTitle: '约一次会议', formBody: '填一下您的情况和方便的时间，顾问会在 1 个工作日内联系您确认。信息只用于这次咨询。',
    s1: '您想了解', s2: '您的信息', s3: '您的情况（选填）', s4: '约会议',
    name_zh: '中文姓名', en_first: '英文名（护照）', en_last: '英文姓（护照）', sex: '称呼', female: '女士', male: '先生', country: '所在国家 / 地区', languages: '沟通语言（可多选）',
    email: '邮箱', phone: '电话（带国家区号）', wechat: '微信号', whatsapp: 'WhatsApp', contactHint: '邮箱、电话、微信至少填一个',
    age: '年龄', ivf_before: '做过试管吗', yes: '做过', no: '没有', frozen: '已经冻好的', none: '没有', eggs: '卵子', embryos: '胚胎',
    start: '打算什么时候开始', asap: '越快越好', m3: '3 个月内', m6: '半年内', later: '还早，先了解', note: '想说的话', notePh: '比如之前的检查结果、特别关心的问题',
    method: '会议方式', methods: { zoom: 'Zoom 视频', wechat: '微信视频', phone: '电话' }, tz: '您的时区', slots: '方便的时间（最多 3 个）', anyTime: '什么时候都行，顾问来约', topic: '想聊什么',
    consent: '我同意美麒麟用这些信息联系我，安排这次咨询。', submit: '提交', sending: '提交中…',
    doneTitle: '收到了，谢谢！', doneBody: (ref) => `咨询编号 ${ref}。顾问会在 1 个工作日内通过您留的联系方式确认会议时间。`, back: '回到首页', again: '再填一份',
    errors: { name: '请填中文姓名，或英文名和姓', email: '邮箱格式不对', phone: '电话号码不对，请带上国家区号', contact: '邮箱、电话、微信至少填一个', services: '请选至少一项服务', meeting_method: '请选会议方式', meeting_time: '请选至少一个方便的时间，或勾"什么时候都行"', rate: '提交太频繁了，请过一会儿再试', consent: '请勾选同意' },
  },
  en: {
    title: 'MeQilin · Egg freezing, IVF & surrogacy', nav: { services: 'Services', how: 'How it works', consult: 'Book a meeting' }, signin: 'Client sign-in',
    heroEyebrow: 'U.S. fertility care · Guided in your language', heroTitle: 'Every step, taken care of', heroBody: 'Egg freezing, own-egg or donor-egg surrogacy. Our team in China and the U.S. works from one shared file — testing, medications, travel, legal and payments, all visible to you online.',
    heroCta: 'Book a meeting', heroCta2: 'See services',
    servicesTitle: 'Our services', servicesBody: 'One file per family, and one advisor from first call to going home.', ask: 'Ask about this',
    howTitle: 'From first call to going home', how: [['Consult', 'A one-on-one meeting about your situation and goals'], ['Plan', 'Clinic, timeline and cost recommendations'], ['Sign', 'Contracts, escrow and your client portal'], ['Match & test', 'Donor and surrogate matching, all testing'], ['Cycle', 'Medication calendar, retrieval, transfer — tracked online'], ['Home', 'Birth, documents and going home']],
    whyTitle: 'Why MeQilin', why: [['One file', 'Everyone on our team sees the same up-to-date information.'], ['Progress online', 'Your portal shows progress, the medication calendar and documents.'], ['Chinese, English, Spanish', 'We talk with you, clinics and donors in their own language.']],
    donorBand: 'Interested in becoming an egg or sperm donor?', donorLink: 'Visit our donor site',
    footer: 'MeQilin', staff: 'Staff',
    formTitle: 'Book a meeting', formBody: 'Tell us a little about yourself and when you’re free. An advisor will confirm within one business day. Your information is used only for this consultation.',
    s1: 'What you’re interested in', s2: 'About you', s3: 'Your situation (optional)', s4: 'Meeting',
    name_zh: 'Chinese name (if any)', en_first: 'First name', en_last: 'Last name', sex: 'Title', female: 'Ms.', male: 'Mr.', country: 'Country / region', languages: 'Languages (choose any)',
    email: 'Email', phone: 'Phone (with country code)', wechat: 'WeChat ID', whatsapp: 'WhatsApp', contactHint: 'At least one of email, phone or WeChat',
    age: 'Age', ivf_before: 'Done IVF before?', yes: 'Yes', no: 'No', frozen: 'Already frozen', none: 'None', eggs: 'Eggs', embryos: 'Embryos',
    start: 'When would you like to start?', asap: 'As soon as possible', m3: 'Within 3 months', m6: 'Within 6 months', later: 'Just exploring', note: 'Anything else', notePh: 'Past test results, questions you care about…',
    method: 'How to meet', methods: { zoom: 'Zoom video', wechat: 'WeChat video', phone: 'Phone' }, tz: 'Your time zone', slots: 'Times that work (up to 3)', anyTime: 'Any time — have an advisor suggest one', topic: 'What would you like to talk about?',
    consent: 'I agree that MeQilin may contact me about this consultation.', submit: 'Send', sending: 'Sending…',
    doneTitle: 'Thank you — we got it!', doneBody: (ref) => `Reference ${ref}. An advisor will confirm your meeting time within one business day.`, back: 'Back to home', again: 'Send another',
    errors: { name: 'Please enter your first and last name', email: 'That email doesn’t look right', phone: 'Please check the phone number and include the country code', contact: 'Please give at least one of email, phone or WeChat', services: 'Please choose at least one service', meeting_method: 'Please choose how to meet', meeting_time: 'Please pick at least one time, or tick “Any time”', rate: 'Too many requests — please try again later', consent: 'Please tick the consent box' },
  },
  es: {
    title: 'MeQilin · Congelación de óvulos, FIV y gestación subrogada', nav: { services: 'Servicios', how: 'Proceso', consult: 'Agendar reunión' }, signin: 'Acceso clientes',
    heroEyebrow: 'Fertilidad en EE. UU. · En su idioma', heroTitle: 'Cada paso, bien atendido', heroBody: 'Congelación de óvulos, gestación subrogada con óvulos propios o donados. Nuestro equipo en China y EE. UU. trabaja con un solo expediente: estudios, medicamentos, viaje, trámites legales y pagos, todo visible en línea.',
    heroCta: 'Agendar reunión', heroCta2: 'Ver servicios',
    servicesTitle: 'Nuestros servicios', servicesBody: 'Un expediente por familia y una asesora desde la primera llamada hasta el regreso a casa.', ask: 'Preguntar por esto',
    howTitle: 'De la primera llamada al regreso a casa', how: [['Consulta', 'Reunión individual sobre su situación y metas'], ['Plan', 'Clínica, tiempos y costos recomendados'], ['Firma', 'Contratos, fideicomiso y su portal'], ['Match y estudios', 'Match con donante y gestante, estudios'], ['Ciclo', 'Calendario de medicamentos, extracción, transferencia'], ['Casa', 'Nacimiento, documentos y regreso']],
    whyTitle: 'Por qué MeQilin', why: [['Un expediente', 'Todo el equipo ve la misma información actualizada.'], ['Avance en línea', 'Su portal muestra el avance, el calendario de medicamentos y documentos.'], ['Chino, inglés, español', 'Hablamos con usted, las clínicas y las donantes en su idioma.']],
    donorBand: '¿Le interesa ser donante de óvulos o de esperma?', donorLink: 'Visite nuestro sitio de donantes',
    footer: 'MeQilin', staff: 'Personal',
    formTitle: 'Agendar una reunión', formBody: 'Cuéntenos un poco sobre usted y cuándo puede. Una asesora confirmará en un día hábil. Sus datos solo se usan para esta consulta.',
    s1: 'Qué le interesa', s2: 'Sus datos', s3: 'Su situación (opcional)', s4: 'Reunión',
    name_zh: 'Nombre en chino (si aplica)', en_first: 'Nombre', en_last: 'Apellido', sex: 'Tratamiento', female: 'Sra.', male: 'Sr.', country: 'País / región', languages: 'Idiomas (puede elegir varios)',
    email: 'Correo', phone: 'Teléfono (con código de país)', wechat: 'WeChat', whatsapp: 'WhatsApp', contactHint: 'Al menos correo, teléfono o WeChat',
    age: 'Edad', ivf_before: '¿Ha hecho FIV?', yes: 'Sí', no: 'No', frozen: 'Ya congelados', none: 'Nada', eggs: 'Óvulos', embryos: 'Embriones',
    start: '¿Cuándo quiere empezar?', asap: 'Lo antes posible', m3: 'En 3 meses', m6: 'En 6 meses', later: 'Solo me informo', note: 'Algo más', notePh: 'Resultados previos, dudas importantes…',
    method: 'Cómo reunirnos', methods: { zoom: 'Video por Zoom', wechat: 'Video por WeChat', phone: 'Teléfono' }, tz: 'Su zona horaria', slots: 'Horarios posibles (hasta 3)', anyTime: 'Cualquier hora: que la asesora proponga', topic: '¿De qué quiere hablar?',
    consent: 'Acepto que MeQilin me contacte sobre esta consulta.', submit: 'Enviar', sending: 'Enviando…',
    doneTitle: '¡Gracias, lo recibimos!', doneBody: (ref) => `Referencia ${ref}. Una asesora confirmará la hora de su reunión en un día hábil.`, back: 'Volver al inicio', again: 'Enviar otra',
    errors: { name: 'Escriba su nombre y apellido', email: 'El correo no parece válido', phone: 'Revise el teléfono e incluya el código de país', contact: 'Indique al menos correo, teléfono o WeChat', services: 'Elija al menos un servicio', meeting_method: 'Elija cómo reunirnos', meeting_time: 'Elija al menos un horario o marque “Cualquier hora”', rate: 'Demasiados envíos; intente más tarde', consent: 'Marque la casilla de consentimiento' },
  },
};

const TZS = ['Asia/Shanghai', 'Asia/Hong_Kong', 'Asia/Taipei', 'Asia/Singapore', 'Asia/Tokyo', 'America/Los_Angeles', 'America/Denver', 'America/Chicago', 'America/New_York',
  'America/Mexico_City', 'America/Tijuana', 'America/Toronto', 'America/Vancouver', 'Europe/London', 'Europe/Paris', 'Australia/Sydney'];

const root = () => document.getElementById('root');
const browserLang = () => { const l = (navigator.language || 'zh').toLowerCase(); return l.startsWith('zh') ? 'zh' : l.startsWith('es') ? 'es' : 'en'; };
const getLang = () => { try { const l = localStorage.getItem(LANG_KEY); if (T[l]) return l; } catch { /* 无痕模式 */ } return browserLang(); };
const setLang = (l) => { try { localStorage.setItem(LANG_KEY, l); } catch { /* 无痕模式只这一次 */ } };
const nav = (p) => { if (go(p)) render(); };
const myTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai'; } catch { return 'Asia/Shanghai'; } };
const regionName = (code, lang) => { try { return new Intl.DisplayNames([{ zh: 'zh-CN', en: 'en', es: 'es' }[lang]], { type: 'region' }).of(code); } catch { return code; } };

const logo = '<svg class="site-logo" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="18.5" fill="none" stroke="#c49e64" stroke-width="1.2"/><circle cx="20" cy="20" r="15" fill="none" stroke="#c49e64" stroke-width=".5" opacity=".6"/><text x="20" y="26.5" text-anchor="middle" font-size="17" fill="#c49e64" font-family="Songti SC, Noto Serif SC, serif">麒</text></svg>';

function frame(inner, t, lang) {
  return `<div class="site" lang="${lang === 'zh' ? 'zh-CN' : lang}">
    <header class="site-top"><a href="/" class="site-brand">${logo}<span><b>美麒麟</b><small>MEQILIN</small></span></a>
      <nav class="site-nav"><a href="/" data-jump="services">${esc(t.nav.services)}</a><a href="/" data-jump="how">${esc(t.nav.how)}</a><a href="/consult" class="cta">${esc(t.nav.consult)}</a></nav>
      <span class="grow"></span>
      <div class="site-lang">${SITE_LANGS.map(([k, l]) => `<button data-lang="${k}" class="${k === lang ? 'on' : ''}" lang="${k}">${esc(l)}</button>`).join('')}</div>
      <a href="/portal" class="site-signin">${esc(t.signin)}</a></header>
    ${inner}
    <footer class="site-foot"><div class="site-wrap row wrap"><span>© ${new Date().getFullYear()} ${esc(t.footer)}</span><span class="grow"></span>
      <a href="${RECRUIT}" data-ext>${esc(t.donorLink)} ↗</a><a href="/portal">${esc(t.signin)}</a><a href="/ivf">${esc(t.staff)}</a></div></footer></div>`;
}

export async function render() {
  const lang = getLang();
  const t = T[lang];
  document.title = t.title;
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
  const path = currentPath();
  const m = path.match(/^\/consult(?:\/([a-z_]+))?\/?$/);
  root().innerHTML = frame(m ? consultPage(t, lang, m[1]) : homePage(t, lang), t, lang);
  bindFrame(t);
  if (m) bindConsult(t, lang);
  window.scrollTo?.(0, 0);
}

function bindFrame() {
  const r = root();
  r.querySelector('.site-lang').onclick = (e) => { const b = e.target.closest('[data-lang]'); if (b) { setLang(b.dataset.lang); render(); } };
  r.querySelectorAll('[data-jump]').forEach((a) => {
    a.onclick = (e) => {
      e.preventDefault(); e.stopPropagation();
      const go2 = () => document.getElementById(a.dataset.jump)?.scrollIntoView({ behavior: 'smooth' });
      if (document.getElementById(a.dataset.jump)) go2(); else { nav('/'); setTimeout(go2, 50); }
    };
  });
}

function homePage(t, lang) {
  return `<section class="site-hero"><div class="site-wrap">
      <div class="eyebrow">${esc(t.heroEyebrow)}</div><h1>${esc(t.heroTitle)}</h1><p>${esc(t.heroBody)}</p>
      <div class="row wrap" style="gap:12px"><a href="/consult" class="btn gold lg">${esc(t.heroCta)}</a><a href="/" data-jump="services" class="btn ghost lg on-dark">${esc(t.heroCta2)}</a></div></div></section>
    <section class="site-sec" id="services"><div class="site-wrap">
      <h2>${esc(t.servicesTitle)}</h2><p class="lead">${esc(t.servicesBody)}</p>
      <div class="svc-grid">${SERVICES.map((s) => { const x = s[lang]; return `<article class="svc"><div class="svc-ico">${s.icon}</div><h3>${esc(x.name)}</h3><div class="svc-short">${esc(x.short)}</div>
        <p>${esc(x.body)}</p><ul>${x.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul><a href="/consult/${s.key}" class="btn ghost">${esc(t.ask)} →</a></article>`; }).join('')}</div></div></section>
    <section class="site-sec alt" id="how"><div class="site-wrap"><h2>${esc(t.howTitle)}</h2>
      <ol class="how">${t.how.map(([h, b], i) => `<li><span class="n">${i + 1}</span><b>${esc(h)}</b><span>${esc(b)}</span></li>`).join('')}</ol></div></section>
    <section class="site-sec"><div class="site-wrap"><h2>${esc(t.whyTitle)}</h2>
      <div class="why">${t.why.map(([h, b]) => `<div><b>${esc(h)}</b><p>${esc(b)}</p></div>`).join('')}</div>
      <div class="site-band"><span>${esc(t.formBody)}</span><a href="/consult" class="btn gold">${esc(t.heroCta)}</a></div>
      <div class="site-donor"><span>${esc(t.donorBand)}</span> <a href="${RECRUIT}" data-ext>${esc(t.donorLink)} ↗</a></div></div></section>`;
}

const radios = (name, opts, sel = '') => `<div class="chips">${opts.map(([v, l]) => `<label class="chip"><input type="radio" name="${name}" value="${v}" ${v === sel ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`;

function consultPage(t, lang, pre) {
  const tz = myTz();
  const tzs = TZS.includes(tz) ? TZS : [tz, ...TZS];
  const countries = COUNTRY_LIST.map((c) => [c.code, regionName(c.code, lang)]).sort((a, b) => a[1].localeCompare(b[1], lang));
  const defaultCountry = tz.startsWith('Asia/Shanghai') ? 'CN' : tz.startsWith('America/') ? (tz.includes('Mexico') || tz.includes('Tijuana') ? 'MX' : 'US') : '';
  const langs = ['zh', 'yue', 'en', 'es'].filter((k) => LANGUAGES[k]);
  const langLabel = { zh: { zh: '普通话', en: 'Mandarin', es: 'Mandarín' }, yue: { zh: '粤语', en: 'Cantonese', es: 'Cantonés' }, en: { zh: '英语', en: 'English', es: 'Inglés' }, es: { zh: '西班牙语', en: 'Spanish', es: 'Español' } };
  return `<section class="site-sec"><div class="site-wrap narrow">
    <h1 class="site-h1">${esc(t.formTitle)}</h1><p class="lead">${esc(t.formBody)}</p>
    <form id="cf" class="site-form" novalidate>
      <input type="text" name="website" tabindex="-1" autocomplete="off" class="hp" aria-hidden="true">
      <fieldset><legend>1 · ${esc(t.s1)}</legend><div class="svc-pick">${SERVICES.map((s) => `<label class="pick"><input type="checkbox" name="services" value="${s.key}" ${s.key === pre ? 'checked' : ''}>
        <span><b>${esc(s[lang].name)}</b><small>${esc(s[lang].short)}</small></span></label>`).join('')}</div></fieldset>
      <fieldset><legend>2 · ${esc(t.s2)}</legend>
        <div class="g3">${(() => {
          const zh = `<label class="field"><span>${esc(t.name_zh)}</span><input class="input" name="name_zh"></label>`;
          const en = `<label class="field"><span>${esc(t.en_first)}</span><input class="input" name="en_first" autocomplete="given-name"></label>
          <label class="field"><span>${esc(t.en_last)}</span><input class="input" name="en_last" autocomplete="family-name"></label>`;
          return lang === 'zh' ? zh + en : en + zh; // 中文页中文姓名在前
        })()}</div>
        <div class="g3"><div class="field"><span>${esc(t.sex)}</span>${radios('sex', [['F', t.female], ['M', t.male]])}</div>
          <label class="field"><span>${esc(t.country)}</span><select class="input" name="country"><option value="">—</option>${countries.map(([c, n]) => `<option value="${c}" ${c === defaultCountry ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
          <div class="field"><span>${esc(t.languages)}</span><div class="chips">${langs.map((k) => `<label class="chip"><input type="checkbox" name="languages" value="${k}" ${k === (lang === 'zh' ? 'zh' : lang) ? 'checked' : ''}><span>${esc(langLabel[k][lang])}</span></label>`).join('')}</div></div></div>
        <div class="muted small">${esc(t.contactHint)}</div>
        <div class="g2"><label class="field"><span>${esc(t.email)}</span><input class="input" name="email" type="email" autocomplete="email"></label>
          <label class="field"><span>${esc(t.phone)}</span><input class="input" name="phone" type="tel" autocomplete="tel" placeholder="${lang === 'zh' ? '+86 138 0000 0000' : '+1 619 555 0100'}"></label></div>
        <div class="g2"><label class="field"><span>${esc(t.wechat)}</span><input class="input" name="wechat"></label>
          <label class="field"><span>${esc(t.whatsapp)}</span><input class="input" name="whatsapp" type="tel"></label></div></fieldset>
      <fieldset><legend>3 · ${esc(t.s3)}</legend>
        <div class="g2"><label class="field"><span>${esc(t.age)}</span><input class="input" name="age" type="number" min="18" max="70" inputmode="numeric"></label>
          <div class="field"><span>${esc(t.ivf_before)}</span>${radios('ivf_before', [['yes', t.yes], ['no', t.no]])}</div></div>
        <div class="g2"><div class="field"><span>${esc(t.frozen)}</span>${radios('frozen', [['none', t.none], ['eggs', t.eggs], ['embryos', t.embryos]])}</div>
          <div class="field"><span>${esc(t.start)}</span>${radios('start', [['asap', t.asap], ['3m', t.m3], ['6m', t.m6], ['later', t.later]])}</div></div>
        <label class="field"><span>${esc(t.note)}</span><textarea class="input" name="note" rows="3" maxlength="2000" placeholder="${esc(t.notePh)}"></textarea></label></fieldset>
      <fieldset><legend>4 · ${esc(t.s4)}</legend>
        <div class="g2"><div class="field"><span>${esc(t.method)}</span>${radios('method', MEETING_METHODS.map((k) => [k, t.methods[k]]), lang === 'zh' ? 'wechat' : 'zoom')}</div>
          <label class="field"><span>${esc(t.tz)}</span><select class="input" name="tz">${tzs.map((z) => `<option value="${z}" ${z === tz ? 'selected' : ''}>${esc(z.replace(/_/g, ' '))}</option>`).join('')}</select></label></div>
        <div class="field"><span>${esc(t.slots)}</span><div class="g3">${[0, 1, 2].map((i) => `<input class="input" type="datetime-local" name="slot${i}" step="900">`).join('')}</div></div>
        <label class="row small" style="gap:8px"><input type="checkbox" name="any_time"> ${esc(t.anyTime)}</label>
        <label class="field"><span>${esc(t.topic)}</span><input class="input" name="topic" maxlength="200"></label></fieldset>
      <label class="row small consent" style="gap:8px"><input type="checkbox" name="consent"> ${esc(t.consent)}</label>
      <div class="notice red" id="cf-err" hidden></div>
      <button class="btn gold lg" id="cf-go">${esc(t.submit)}</button>
    </form></div></section>`;
}

function bindConsult(t, lang) {
  const f = root().querySelector('#cf');
  // 最早只能选现在之后的时间
  const now = new Date(Date.now() + 3600_000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  f.querySelectorAll('[type=datetime-local]').forEach((x) => { x.min = now; });
  f.onsubmit = async (e) => {
    e.preventDefault();
    const err = root().querySelector('#cf-err');
    const show = (code) => { err.textContent = t.errors[code] || code; err.hidden = false; err.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
    err.hidden = true;
    const all = (n) => [...f.querySelectorAll(`[name=${n}]:checked`)].map((x) => x.value);
    const one = (n) => f.querySelector(`[name=${n}]:checked`)?.value || undefined;
    if (!f.consent.checked) return show('consent');
    const tz = f.tz.value;
    const body = {
      website: f.website.value, services: all('services'), name_zh: f.name_zh.value, en_first: f.en_first.value, en_last: f.en_last.value, sex: one('sex'),
      country: f.country.value, languages: all('languages'), email: f.email.value, phone: f.phone.value, wechat: f.wechat.value, whatsapp: f.whatsapp.value,
      about: { age: f.age.value ? Number(f.age.value) : undefined, ivf_before: one('ivf_before'), frozen: one('frozen'), start: one('start'), note: f.note.value },
      meeting: { method: one('method'), timezone: tz, any_time: f.any_time.checked, topic: f.topic.value,
        slots: [0, 1, 2].map((i) => f[`slot${i}`].value).filter(Boolean).map((v) => zonedToIso(v, tz)) },
    };
    const btn = root().querySelector('#cf-go');
    btn.disabled = true; btn.textContent = t.sending;
    try {
      const r = await api.post('/public/inquiries', body);
      root().querySelector('.site-sec').innerHTML = `<div class="site-wrap narrow"><div class="site-done"><div class="tick">✓</div><h1 class="site-h1">${esc(t.doneTitle)}</h1>
        <p class="lead">${esc(t.doneBody(r.ref))}</p><div class="row wrap" style="gap:10px;justify-content:center"><a href="/" class="btn">${esc(t.back)}</a><a href="/consult" class="btn ghost" id="again">${esc(t.again)}</a></div></div></div>`;
      root().querySelector('#again').onclick = (ev) => { ev.preventDefault(); render(); };
      window.scrollTo?.(0, 0);
    } catch (ex) {
      btn.disabled = false; btn.textContent = t.submit;
      if (t.errors[ex.message]) show(ex.message); else toast(ex.message, true);
    }
  };
  void SERVICE;
}
