// 在线演示版的 api.js：没有服务器。数据来自 data.json（从本地演示库导出的快照），
// 接口和后端一样（src/routes/*），规则也一样：预审检查、决定只能从对应状态做、完整申请检查必填、提交后锁定、
// 同步美麒麟（这里模拟：交预审就"建档"拿到编号，状态跟着走）。刷新页面恢复原样。
// 由 scripts/build-demo.mjs 复制到 demo-dist/js/api.js。
import { BRAND, STATUSES, STAGES, DECISIONS, NEXT_STEP_NOTE, SCREENING_TEMPLATE, DOC_TYPES, REFERRAL_BONUS, HOW_HEARD, can, fillTemplate } from './constants.js';
import { evaluate, ageOn } from './eligibility.js';
import { SECTIONS, SECTION_KEYS, cleanAnswers, validateSection, progressOf, DISCLOSURE_VERSION } from './full-app.js';
import { COUNTRY_NAME, US_STATES, normalizePhone } from './geo.js';

const DATA = await (await fetch('./data.json')).json();
const T = DATA.tables;
// 快照里的时间整体挪到"现在"，"3 天前交的"永远是 3 天前
const shift = Date.now() - new Date(DATA.exported_at).getTime();
const ISO = /^\d{4}-\d{2}-\d{2}T/;
for (const rows of Object.values(T)) for (const r of rows) for (const [k, v] of Object.entries(r)) if (typeof v === 'string' && ISO.test(v)) r[k] = new Date(new Date(v).getTime() + shift).toISOString();

const PASSWORDS = new Map(T.users.filter((u) => u.has_password).map((u) => [u.id, 'meqilin-demo-2026']));
const URLS = new Map(Object.entries(DATA.blobs).map(([id, b64]) => [Number(id), URL.createObjectURL(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/png' }))]));
window.RECRUIT_DEMO.fileUrl = (id) => URLS.get(Number(id)) || '';
let ME = null;
let nextId = 900000;
const id = () => ++nextId;
const now = () => new Date().toISOString();
const codes = new Map(); // email|purpose → 验证码
const verified = new Set();
const tokens = new Map(); // 设置链接 → user id

class E extends Error { constructor(m, status = 400, detail) { super(m); this.status = status; this.detail = detail; } }
const need = (what) => {
  if (!ME) throw new E('请先登录', 401);
  if (ME.role === 'applicant' || !can(ME.role, what)) throw new E('你的角色不能做这件事，请找管理员', 403);
};
const app = (pid) => { const a = T.applications.find((x) => x.public_id === pid); if (!a) throw new E('找不到这个申请', 404); return a; };
const fullOf = (a) => T.full_applications.find((f) => f.application_id === a.id);
const filesOf = (a) => T.files.filter((f) => f.application_id === a.id);
const user = (uid) => T.users.find((u) => u.id === uid);
const audit = (actor, action, applicationId, meta) => T.audit_log.push({ id: id(), actor_id: actor, action, application_id: applicationId, meta, at: now() });
function mail(to, subject, body, applicationId = null, kind = 'notice') {
  T.emails.push({ id: id(), application_id: applicationId, kind, to_addr: to, subject, body, mode: 'outbox', ok: true, at: now() });
}

// ───────── 模拟美麒麟 ─────────
const MQ_STATUS = { new: 'Lead', contacted: 'Lead', full_app_pending: 'Qualified', full_app_submitted: 'Qualified', screening: 'Aspirant', active: 'Candidate', matched: 'Active Donor', completed: 'Retired', rejected: 'Disqualified', withdrawn: 'Disqualified' };
let mqSeq = 400;
function syncMeqilin(a) {
  if (!a.meqilin_code) a.meqilin_code = `${a.donor_type === 'egg' ? 'E' : 'S'}-${a.country}-${String(++mqSeq).padStart(4, '0')}`;
  const order = ['Lead', 'Qualified', 'Aspirant', 'Candidate', 'Active Donor', 'Retired'];
  const want = MQ_STATUS[a.status];
  if (want === 'Disqualified' || order.indexOf(want) > order.indexOf(a.meqilin_status || 'Lead') || !a.meqilin_status) a.meqilin_status = want;
  a.meqilin_synced_at = now();
}
function setStatus(a, to, actor, reason) {
  if (a.status === to) return;
  audit(actor, 'status', a.id, { from: a.status, to, reason });
  a.status = to;
  a.updated_at = now();
  syncMeqilin(a);
}
function sendToApplicant(a, { subject, body, authorId, kind = 'message' }) {
  const v = { firstName: a.first_name, brand: BRAND, portalUrl: `${location.origin}/portal` };
  const s = fillTemplate(subject, v).trim() || `A message from ${BRAND}`;
  const b = fillTemplate(body, v).trim();
  if (!b) throw new E('消息不能为空');
  const m = { id: id(), application_id: a.id, direction: 'outbound', subject: s, body: b, author_id: authorId, email_status: 'sent', read_at: null, no_reply_needed_at: null, created_at: now() };
  T.messages.push(m);
  mail(a.email, s, b, a.id, kind);
  if (a.status === 'new') setStatus(a, 'contacted', authorId, 'first message');
  return m;
}
const author = (m) => user(m.author_id)?.first_name || null;
function issueToken(u, next) {
  const t = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  tokens.set(t, { uid: u.id, next, until: Date.now() + 14 * 864e5 });
  u.setup_expires_at = new Date(Date.now() + 14 * 864e5).toISOString();
  return t;
}
function addFile(a, kind, file, extra = {}) {
  const f = { id: id(), application_id: a.id, kind, doc_type: null, message_id: null, file_name: file.name, mime: file.type || 'application/octet-stream', size_bytes: file.size, created_at: now(), ...extra };
  T.files.push(f);
  URLS.set(f.id, URL.createObjectURL(file));
  return f;
}
const publicFile = (f) => ({ id: f.id, kind: f.kind, doc_type: f.doc_type, message_id: f.message_id, file_name: f.file_name, mime: f.mime, size_bytes: f.size_bytes, created_at: f.created_at });

// ───────── 账号 ─────────
const routes = [];
const on = (method, re, fn) => routes.push([method, re, fn]);

// 演示：当作接了美麒麟（登录页、后台、门户都显示连过去的按钮，点了提示"正式环境会直接登录"）
const LINKS = { meqilin: 'https://ivf.meiqilin.com' };
on('GET', /^\/me$/, () => {
  if (!ME) return { user: null, links: LINKS, dev: true };
  const a = ME.role === 'applicant' ? T.applications.find((x) => x.user_id === ME.id) : null;
  return { user: { id: ME.id, email: ME.email, first_name: ME.first_name, last_name: ME.last_name, role: ME.role, application: a && { public_id: a.public_id, status: a.status } }, links: LINKS, dev: true };
});
// 一次性登录链接：演示版不发邮件，直接把链接给页面（和后端没配邮件时一样）
const signinLinks = new Map(); // token → { uid, until }
on('POST', /^\/auth\/magic-link$/, (b) => {
  const email = String(b.email || '').trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new E('Please enter a valid email');
  const u = T.users.find((x) => x.email.toLowerCase() === email && x.active);
  if (!u) return { ok: true };
  const t = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  signinLinks.set(t, { uid: u.id, until: Date.now() + 3600e3 });
  const area = b.area === 'admin' ? '/admin' : '/portal';
  const next = String(b.next || '').startsWith(area) ? b.next : area;
  const a = T.applications.find((y) => y.user_id === u.id);
  mail(u.email, `Your ${BRAND} sign-in link`, 'Click the link below to sign in. This link can only be used once and expires soon.', a?.id ?? null, 'signin');
  return { ok: true, dev_link: `#auth.confirm?t=${t}&next=${encodeURIComponent(next)}` };
});
on('POST', /^\/auth\/confirm$/, (b) => {
  const x = signinLinks.get(String(b.t || ''));
  signinLinks.delete(String(b.t || ''));
  if (!x || x.until < Date.now()) throw new E('link', 401);
  const u = user(x.uid);
  if (!u.activated_at) { u.activated_at = now(); const a = T.applications.find((y) => y.user_id === u.id); if (a) audit(u.id, 'registered', a.id, { via: 'link' }); }
  ME = u;
  const staff = u.role !== 'applicant';
  const next = String(b.next || '');
  return { ok: true, next: staff ? (next.startsWith('/admin') ? next : '/admin') : (next.startsWith('/portal') ? next : '/portal') };
});
on('POST', /^\/login$/, (b) => {
  const u = T.users.find((x) => x.email.toLowerCase() === String(b.email || '').trim().toLowerCase() && x.active);
  if (!u || PASSWORDS.get(u.id) !== b.password) throw new E('Wrong email or password.', 401);
  ME = u;
  return { ok: true, role: u.role, next: u.role === 'applicant' ? '/portal' : '/admin' };
});
on('POST', /^\/logout$/, () => { ME = null; return { ok: true }; });
on('GET', /^\/setup\/(.+)$/, (_b, [t]) => {
  const x = tokens.get(t);
  if (!x || x.until < Date.now()) throw new E('This link has expired or was already used. Ask us for a new one, or use "Forgot password".', 404);
  const u = user(x.uid);
  return { email: u.email, first_name: u.first_name, staff: u.role !== 'applicant', reset: PASSWORDS.has(u.id) };
});
on('POST', /^\/setup\/(.+)$/, (b, [t]) => {
  const x = tokens.get(t);
  if (!x) throw new E('This link has expired or was already used.', 404);
  const u = user(x.uid);
  const pw = String(b.password || '');
  if (pw.length < 10) throw new E('Use at least 10 characters.');
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) throw new E('Include at least one letter and one number.');
  PASSWORDS.set(u.id, pw);
  tokens.delete(t);
  if (!u.activated_at) { u.activated_at = now(); const a = T.applications.find((y) => y.user_id === u.id); if (a) audit(u.id, 'registered', a.id); }
  u.setup_expires_at = null;
  ME = u;
  return { ok: true, next: x.next };
});
on('POST', /^\/forgot$/, (b) => {
  const u = T.users.find((x) => x.email.toLowerCase() === String(b.email || '').trim().toLowerCase());
  if (u) mail(u.email, `Reset your ${BRAND} password`, `Use this link to set a new password:\n${location.origin}${location.pathname}#register?t=${issueToken(u, u.role === 'applicant' ? '/portal' : '/admin')}`, null, 'reset');
  return { ok: true };
});

// ───────── 网站 ─────────
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
on('POST', /^\/email-code$/, (b) => {
  const email = String(b.email || '').trim().toLowerCase();
  if (!EMAIL.test(email)) throw new E('Please enter a valid email address.');
  const code = String(Math.floor(100000 + Math.random() * 900000));
  codes.set(`${email}|${b.purpose}`, code);
  mail(email, `Your ${BRAND} verification code: ${code}`, `Your verification code is ${code}`, null, 'code');
  return { ok: true, dev_code: code };
});
on('POST', /^\/email-code\/verify$/, (b) => {
  const k = `${String(b.email || '').trim().toLowerCase()}|${b.purpose}`;
  if (!codes.has(k)) throw new E('That code has expired. Please request a new one.');
  if (codes.get(k) !== String(b.code || '').trim()) throw new E("That code doesn't match. Please check and try again.");
  verified.add(k);
  return { ok: true };
});
on('GET', /^\/ref\/(\w+)$/, (_b, [c]) => {
  const r = T.referrers.find((x) => x.code === c.toUpperCase());
  if (!r) throw new E('Unknown referral code', 404);
  return { code: r.code, first_name: r.name.split(' ')[0] };
});
on('POST', /^\/apply$/, (fd) => {
  const d = JSON.parse(fd.get('data') || '{}');
  if (d.website) return { ok: true, public_id: 'thanks', eligible: true };
  const photos = fd.getAll('photos');
  const email = String(d.email || '').trim().toLowerCase();
  if (!d.first_name || !d.last_name) throw new E('Please enter your first and last name.');
  const age = ageOn(d.date_of_birth);
  if (age === null) throw new E('Please enter your date of birth.');
  if (age < 18) throw new E('You must be at least 18 years old to apply.');
  const phone = normalizePhone(d.phone, d.country || 'US');
  if (!phone) throw new E('Please enter a valid phone number.');
  if (photos.length < 3 || photos.length > 5) throw new E('Please add 3 to 5 photos.');
  if (!verified.has(`${email}|apply`)) throw new E('Please verify your email address first.');
  if (T.applications.some((a) => a.email.toLowerCase() === email && Date.now() - new Date(a.created_at) < 864e5)) throw new E("We've already received an application from this email in the last 24 hours. We'll be in touch soon!", 409);
  const ev = evaluate(d);
  const ref = d.ref && T.referrers.find((r) => r.code === d.ref);
  const a = {
    id: id(), public_id: Math.random().toString(36).slice(2, 12).toUpperCase(), user_id: null, donor_type: d.donor_type, first_name: d.first_name.trim(), last_name: d.last_name.trim(), email, phone,
    sms_consent: Boolean(d.sms_consent), date_of_birth: d.date_of_birth, country: d.country || 'US', state: d.state || null, zip: d.zip || null, region: d.region || null, city: d.city || null,
    postal_code: d.postal_code || null, education: d.education, how_heard: HOW_HEARD.includes(d.how_heard) ? d.how_heard : null, height_in: d.height_in, weight_lb: d.weight_lb, bmi: ev.bmi,
    smoker: Boolean(d.smoker), regular_cycles: d.donor_type === 'egg' ? Boolean(d.regular_cycles) : null, birth_control: d.donor_type === 'egg' ? d.birth_control || 'None' : null,
    previous_donation: Boolean(d.previous_donation), prescreen_details: d.details || {}, eligible: ev.eligible, fail_reasons: ev.reasons, referral_code: ref ? ref.code : null,
    status: 'new', meqilin_donor_id: null, meqilin_code: null, meqilin_status: null, meqilin_synced_at: null, invited_at: null, created_at: now(), updated_at: now(),
  };
  T.applications.push(a);
  photos.forEach((p) => addFile(a, 'photo', p));
  if (fd.get('video')) addFile(a, 'video', fd.get('video'));
  audit(null, 'prescreen', a.id, { eligible: a.eligible });
  syncMeqilin(a);
  mail(a.email, `We've received your application — ${BRAND}`, `Hi ${a.first_name},\n\nThank you for applying to ${BRAND}! Our team reviews every application personally.`, a.id, 'confirmation');
  return { ok: true, public_id: a.public_id, eligible: a.eligible, donor_type: a.donor_type, first_name: a.first_name };
});
on('POST', /^\/refer$/, (b) => {
  const email = String(b.email || '').trim().toLowerCase();
  if (!b.name) throw new E('Please enter your name.');
  if (!verified.has(`${email}|refer`)) throw new E('Please verify your email address first.');
  let r = T.referrers.find((x) => x.email.toLowerCase() === email);
  if (!r) { r = { code: Math.random().toString(36).slice(2, 10).toUpperCase().replace(/[01OI]/g, 'X'), name: b.name, email, created_at: now() }; T.referrers.push(r); }
  return { ok: true, code: r.code, link: `${location.origin}${location.pathname}#apply?ref=${r.code}` };
});
on('POST', /^\/contact$/, (b) => {
  const email = String(b.email || '').trim().toLowerCase();
  if (!b.name || !b.message) throw new E('Please fill in your name, email and message.');
  if (!verified.has(`${email}|contact`)) throw new E('Please verify your email address first.');
  T.contacts.unshift({ id: id(), name: b.name, email, topic: b.topic, message: b.message, created_at: now() });
  return { ok: true };
});

// ───────── 申请人门户 ─────────
function mine() {
  if (!ME) throw new E('Please sign in.', 401);
  if (ME.role !== 'applicant') throw new E('This page is for applicants.', 403);
  const a = T.applications.find((x) => x.user_id === ME.id);
  if (!a) throw new E('No application found for this account.', 404);
  let full = fullOf(a);
  if (!full) { full = { application_id: a.id, sections: {}, completed_sections: [], signed_name: null, signed_at: null, attestation: null, submitted_at: null }; T.full_applications.push(full); }
  return { a, full };
}
const photoCount = (a) => filesOf(a).filter((f) => f.kind === 'photo').length;
on('GET', /^\/portal$/, () => {
  const { a, full } = mine();
  const messages = T.messages.filter((m) => m.application_id === a.id).sort((x, y) => x.created_at.localeCompare(y.created_at)).map((m) => ({ ...m, author: author(m) }));
  const out = {
    application: { public_id: a.public_id, donor_type: a.donor_type, first_name: a.first_name, last_name: a.last_name, email: a.email, status: a.status, created_at: a.created_at },
    full: { sections: structuredClone(full.sections), completed_sections: [...full.completed_sections], signed_name: full.signed_name, signed_at: full.signed_at, submitted_at: full.submitted_at },
    files: filesOf(a).map(publicFile), messages: structuredClone(messages), progress: progressOf(full, photoCount(a)), disclosure_version: DISCLOSURE_VERSION,
    donor_portal: Boolean(a.meqilin_code) && ['screening', 'active', 'matched', 'completed'].includes(a.status),
  };
  T.messages.forEach((m) => { if (m.application_id === a.id && m.direction === 'outbound' && !m.read_at) m.read_at = now(); });
  return out;
});
on('PUT', /^\/portal\/sections\/(\w+)$/, (b, [k]) => {
  const { a, full } = mine();
  if (!SECTION_KEYS.includes(k)) throw new E('Unknown section', 404);
  if (full.submitted_at) throw new E('Your application was already submitted and can no longer be changed.', 409);
  const answers = cleanAnswers(k, b.answers || {}, a.donor_type);
  full.sections[k] = answers;
  if (Object.keys(validateSection(k, answers, a.donor_type)).length) full.completed_sections = full.completed_sections.filter((x) => x !== k);
  return { saved: true, completed_sections: [...full.completed_sections] };
});
on('POST', /^\/portal\/sections\/(\w+)\/complete$/, (b, [k]) => {
  const { a, full } = mine();
  if (full.submitted_at) throw new E('Your application was already submitted.', 409);
  const answers = cleanAnswers(k, b.answers || {}, a.donor_type);
  const errors = validateSection(k, answers, a.donor_type);
  if (Object.keys(errors).length) throw new E('Please complete the highlighted questions.', 422, errors);
  full.sections[k] = answers;
  full.completed_sections = [...new Set([...full.completed_sections, k])];
  return { completed_sections: [...full.completed_sections], progress: progressOf(full, photoCount(a)) };
});
const MAX = { photo: 5, childhood: 5, video: 1, audio: 1, document: 20 };
on('POST', /^\/portal\/files$/, (fd) => {
  const { a, full } = mine();
  const kind = fd.get('kind');
  const file = fd.get('file');
  if (!file) throw new E('Please choose a file.');
  if (full.submitted_at && kind !== 'document') throw new E('Your application was already submitted — photos can no longer be changed.', 409);
  if (filesOf(a).filter((f) => f.kind === kind).length >= MAX[kind]) throw new E(kind === 'photo' ? 'You can upload up to 5 photos. Remove one to add another.' : "You've reached the limit for this kind of file.", 409);
  if (kind === 'document' && !DOC_TYPES.some((d) => d.k === fd.get('doc_type'))) throw new E('Please choose the document type.');
  const f = addFile(a, kind, file, { doc_type: kind === 'document' ? fd.get('doc_type') : null });
  audit(ME.id, 'upload', a.id, { kind, file: f.file_name });
  return { file: publicFile(f) };
});
on('DELETE', /^\/portal\/files\/(\d+)$/, (_b, [fid]) => {
  const { a, full } = mine();
  const f = T.files.find((x) => x.id === Number(fid) && x.application_id === a.id);
  if (!f) throw new E('File not found', 404);
  if (full.submitted_at && f.kind !== 'document') throw new E('Your application was already submitted.', 409);
  T.files.splice(T.files.indexOf(f), 1);
  if (f.kind === 'photo') { full.signed_at = null; full.signed_name = null; }
  return { ok: true };
});
on('POST', /^\/portal\/sign$/, (b) => {
  const { a, full } = mine();
  const name = String(b.signed_name || '').trim();
  if (name.length < 4 || !name.includes(' ')) throw new E('Please type your full legal name (first and last).');
  if (b.disclosure !== true || b.certify !== true) throw new E('Please check both boxes to sign.');
  Object.assign(full, { signed_name: name, signed_at: now(), attestation: { disclosure_version: DISCLOSURE_VERSION } });
  audit(ME.id, 'signed', a.id);
  return { signed_name: full.signed_name, signed_at: full.signed_at };
});
on('POST', /^\/portal\/submit$/, () => {
  const { a, full } = mine();
  if (full.submitted_at) throw new E('Your application was already submitted.', 409);
  const missing = SECTIONS.filter((s) => !full.completed_sections.includes(s.k)).map((s) => s.title);
  if (photoCount(a) < 3) missing.push('Photos (at least 3)');
  if (!full.signed_at) missing.push('Review & sign');
  if (missing.length) throw new E(`Please finish: ${missing.join(', ')}`, 409);
  full.submitted_at = now();
  setStatus(a, 'full_app_submitted', ME.id, 'full application submitted');
  mail(a.email, `Your full application is in — ${BRAND}`, `Hi ${a.first_name},\n\nThank you — we've received your full application!`, a.id, 'submitted');
  return { ok: true, status: a.status };
});
on('POST', /^\/portal\/messages$/, (fd) => {
  const { a } = mine();
  const body = String(fd.get('body') || '').trim();
  if (!body) throw new E('Please write a message.');
  const m = { id: id(), application_id: a.id, direction: 'inbound', subject: null, body, author_id: ME.id, read_at: null, no_reply_needed_at: null, created_at: now() };
  T.messages.push(m);
  const files = fd.getAll('files').map((f) => addFile(a, 'attachment', f, { message_id: m.id }));
  return { message: m, files: files.map(publicFile) };
});

// ───────── 后台 ─────────
function filtered(q) {
  let rows = T.applications;
  if (q.get('q')) { const s = q.get('q').toLowerCase(); rows = rows.filter((a) => `${a.first_name} ${a.last_name} ${a.email} ${a.phone} ${a.public_id}`.toLowerCase().includes(s)); }
  if (q.get('type')) rows = rows.filter((a) => a.donor_type === q.get('type'));
  if (q.get('status')) rows = rows.filter((a) => a.status === q.get('status'));
  if (q.get('eligible')) rows = rows.filter((a) => a.eligible === (q.get('eligible') === 'yes'));
  if (q.get('state')) rows = rows.filter((a) => a.state === q.get('state') || a.country === q.get('state'));
  if (q.get('ref') === 'any') rows = rows.filter((a) => a.referral_code);
  else if (q.get('ref')) rows = rows.filter((a) => a.referral_code === q.get('ref'));
  return rows;
}
const unreadOf = (a) => T.messages.filter((m) => m.application_id === a.id && m.direction === 'inbound' && !m.read_at && !m.no_reply_needed_at).length;
on('GET', /^\/admin\/applications$/, (_b, _m, q) => {
  need('view');
  const base = filtered(q);
  const stage = STAGES.find((s) => s.id === q.get('stage'));
  const stages = STAGES.map((s) => ({ id: s.id, n: base.filter((a) => s.statuses.includes(a.status)).length }));
  const all = (stage ? base.filter((a) => stage.statuses.includes(a.status)) : base)
    .sort((x, y) => (['new', 'full_app_submitted'].includes(x.status) ? 0 : 1) - (['new', 'full_app_submitted'].includes(y.status) ? 0 : 1) || y.created_at.localeCompare(x.created_at));
  const page = Math.max(1, Number(q.get('page')) || 1);
  const rows = all.slice((page - 1) * 25, page * 25).map((a) => {
    const full = fullOf(a);
    const photos = filesOf(a).filter((f) => f.kind === 'photo');
    return { ...a, age: ageOn(a.date_of_birth), unread: unreadOf(a), submitted_at: full?.submitted_at || null, photos: photos.length, photo_id: photos[0]?.id || null,
      progress: full ? progressOf({ completed_sections: full.completed_sections, signed_at: full.submitted_at }, photos.length).pct : null };
  });
  const banners = {
    unread_threads: T.applications.filter((a) => unreadOf(a)).length,
    stale_new: T.applications.filter((a) => a.status === 'new' && Date.now() - new Date(a.created_at) > 3 * 864e5).length,
    to_review: T.applications.filter((a) => a.status === 'full_app_submitted').length, sync_failing: 0,
  };
  return { rows: structuredClone(rows), total: all.length, page, pages: Math.max(1, Math.ceil(all.length / 25)), stages, banners, meqilin: true };
});
on('GET', /^\/admin\/stats$/, () => {
  need('view');
  const A = T.applications;
  const week = (from, to) => A.filter((a) => { const d = Date.now() - new Date(a.created_at); return d < to * 864e5 && d >= from * 864e5; }).length;
  const src = {};
  for (const a of A) { const k = a.referral_code ? 'Referral' : a.how_heard || 'Unknown'; src[k] = (src[k] || 0) + 1; }
  const eligible = A.filter((a) => a.eligible).length;
  return { new_week: week(0, 7), new_prev_week: week(7, 14), total: A.length, eligible, egg: A.filter((a) => a.donor_type === 'egg').length, sperm: A.filter((a) => a.donor_type === 'sperm').length,
    approved: A.filter((a) => ['screening', 'active', 'matched', 'completed'].includes(a.status)).length, prequal_rate: A.length ? Math.round((eligible / A.length) * 100) : 0,
    sources: Object.entries(src).map(([source, n]) => ({ source, n })).sort((x, y) => y.n - x.n) };
});
on('GET', /^\/admin\/applications\/(\w+)$/, (_b, [pid]) => {
  need('view');
  const a = app(pid);
  const full = fullOf(a) || null;
  const files = filesOf(a).map(publicFile);
  const timeline = [
    ...T.audit_log.filter((l) => l.application_id === a.id).map((l) => ({ t: 'audit', what: l.action, meta: l.meta, at: l.at, who: user(l.actor_id)?.first_name || null })),
    ...T.emails.filter((e) => e.application_id === a.id).map((e) => ({ t: 'email', what: e.kind, meta: { subject: e.subject, ok: e.ok }, at: e.at, who: null })),
  ].sort((x, y) => y.at.localeCompare(x.at));
  const u = a.user_id && user(a.user_id);
  return structuredClone({
    application: { ...a, age: ageOn(a.date_of_birth) }, full, files,
    messages: T.messages.filter((m) => m.application_id === a.id).sort((x, y) => x.created_at.localeCompare(y.created_at)).map((m) => ({ ...m, author: author(m) })),
    notes: T.notes.filter((n) => n.application_id === a.id).sort((x, y) => y.created_at.localeCompare(x.created_at)).map((n) => ({ ...n, author: user(n.author_id)?.first_name })),
    timeline, account: u ? { email: u.email, activated_at: u.activated_at, setup_expires_at: u.setup_expires_at } : null,
    referrer: a.referral_code ? T.referrers.find((r) => r.code === a.referral_code) : null,
    progress: full ? progressOf(full, files.filter((f) => f.kind === 'photo').length) : null,
    sync: { enabled: true, url: 'donor.meiqilin.com（演示：模拟）', pending: 0, last_error: null, last_sent: a.meqilin_synced_at },
    can: { edit: can(ME.role, 'edit'), delete: can(ME.role, 'delete') },
  });
});
on('POST', /^\/admin\/applications\/(\w+)\/decision$/, (b, [pid]) => {
  need('edit');
  const a = app(pid);
  const d = DECISIONS[b.kind];
  if (!d) throw new E('不认识的决定');
  if (!d.from.includes(a.status)) throw new E('现在的状态不能做这个决定', 409);
  if (b.kind === 'next_step') {
    let u = a.user_id ? user(a.user_id) : T.users.find((x) => x.email.toLowerCase() === a.email.toLowerCase());
    if (!u) { u = { id: id(), email: a.email, first_name: a.first_name, last_name: a.last_name, role: 'applicant', active: true, activated_at: null, created_at: now() }; T.users.push(u); }
    a.user_id = u.id;
    a.invited_at = now();
    setStatus(a, 'full_app_pending', ME.id, 'next step');
    const link = PASSWORDS.has(u.id) ? `${location.origin}${location.pathname}#portal.login` : `${location.origin}${location.pathname}#register?t=${issueToken(u, '/portal')}`;
    sendToApplicant(a, { subject: "You're invited to the next step — {brand}", body: `Hi {firstName},\n\nGreat news — we'd love to move forward with your application to {brand}!\n\n${b.note ?? NEXT_STEP_NOTE}\n\nCreate your account to start your full application:\n${link}\n\nWarmly,\nThe {brand} team`, authorId: ME.id, kind: 'next_step' });
    return { status: a.status, link };
  }
  if (b.kind === 'decline') {
    setStatus(a, 'rejected', ME.id, b.reason || 'declined');
    if (b.send_email !== false && String(b.body || '').trim()) sendToApplicant(a, { subject: b.subject, body: b.body, authorId: ME.id, kind: 'decline' });
    return { status: a.status };
  }
  setStatus(a, 'screening', ME.id, 'approved for screening');
  sendToApplicant(a, { subject: b.subject || SCREENING_TEMPLATE.subject, body: b.body || SCREENING_TEMPLATE.body, authorId: ME.id, kind: 'screening' });
  return { status: a.status };
});
on('PATCH', /^\/admin\/applications\/(\w+)\/status$/, (b, [pid]) => {
  need('edit');
  if (!STATUSES.includes(b.status)) throw new E('不认识的状态');
  const a = app(pid);
  setStatus(a, b.status, ME.id, 'manual');
  return { status: a.status };
});
on('POST', /^\/admin\/applications\/(\w+)\/resend-invite$/, (_b, [pid]) => {
  need('edit');
  const a = app(pid);
  const u = a.user_id && user(a.user_id);
  if (!u || a.status !== 'full_app_pending') throw new E('只有"等完整申请"的申请人可以重发链接', 409);
  const link = `${location.origin}${location.pathname}#register?t=${issueToken(u, '/portal')}`;
  sendToApplicant(a, { subject: 'Your link to continue — {brand}', body: `Hi {firstName},\n\nHere's a fresh link to start your full application:\n${link}`, authorId: ME.id, kind: 'next_step' });
  return { link };
});
on('POST', /^\/admin\/applications\/(\w+)\/messages$/, (fd, [pid]) => {
  need('edit');
  const a = app(pid);
  const m = sendToApplicant(a, { subject: fd.get('subject'), body: fd.get('body'), authorId: ME.id });
  const files = fd.getAll('files').map((f) => addFile(a, 'attachment', f, { message_id: m.id }));
  T.messages.forEach((x) => { if (x.application_id === a.id && x.direction === 'inbound' && !x.read_at) x.read_at = now(); });
  return { message: m, files: files.map(publicFile) };
});
on('POST', /^\/admin\/applications\/(\w+)\/read$/, (_b, [pid]) => { need('view'); const a = app(pid); T.messages.forEach((m) => { if (m.application_id === a.id && m.direction === 'inbound' && !m.read_at) m.read_at = now(); }); return { ok: true }; });
on('POST', /^\/admin\/applications\/(\w+)\/no-reply$/, (_b, [pid]) => { need('edit'); const a = app(pid); T.messages.forEach((m) => { if (m.application_id === a.id && m.direction === 'inbound' && !m.no_reply_needed_at) { m.no_reply_needed_at = now(); m.read_at ||= now(); } }); return { ok: true }; });
on('POST', /^\/admin\/applications\/(\w+)\/notes$/, (b, [pid]) => {
  need('edit');
  if (!String(b.body || '').trim()) throw new E('笔记不能为空');
  const n = { id: id(), application_id: app(pid).id, author_id: ME.id, body: b.body.trim(), created_at: now() };
  T.notes.push(n);
  return { note: { ...n, author: ME.first_name } };
});
on('POST', /^\/admin\/applications\/(\w+)\/sync$/, (_b, [pid]) => { need('edit'); const a = app(pid); syncMeqilin(a); return { pending: 0, last_error: null, last_sent: now(), meqilin_code: a.meqilin_code, meqilin_status: a.meqilin_status }; });
on('DELETE', /^\/admin\/applications\/(\w+)$/, (b, [pid]) => {
  need('delete');
  if (b?.confirm !== 'DELETE') throw new E('请输入 DELETE 确认');
  const a = app(pid);
  for (const t of ['full_applications', 'messages', 'files', 'notes', 'audit_log', 'emails']) T[t] = T[t].filter((r) => r.application_id !== a.id);
  T.applications.splice(T.applications.indexOf(a), 1);
  if (a.user_id) T.users = T.users.filter((u) => !(u.id === a.user_id && u.role === 'applicant'));
  audit(ME.id, 'delete_applicant', null, { public_id: a.public_id });
  return { ok: true };
});
on('GET', /^\/admin\/team$/, () => { need('view'); return { users: structuredClone(T.users.filter((u) => u.role !== 'applicant')) }; });
on('POST', /^\/admin\/team$/, (b) => {
  need('team');
  const email = String(b.email || '').trim().toLowerCase();
  if (!EMAIL.test(email)) throw new E('邮箱不对');
  if (!['admin', 'coordinator', 'viewer'].includes(b.role)) throw new E('请选角色');
  if (b.role === 'admin' && !can(ME.role, 'grant_admin')) throw new E('只有所有者能加管理员', 403);
  if (T.users.some((u) => u.email.toLowerCase() === email)) throw new E('这个邮箱已经有账号了', 409);
  const u = { id: id(), email, first_name: b.first_name, last_name: b.last_name, role: b.role, active: true, activated_at: null, created_at: now() };
  T.users.push(u);
  return { id: u.id, link: `${location.origin}${location.pathname}#register?t=${issueToken(u, '/admin')}` };
});
on('PATCH', /^\/admin\/team\/(\d+)$/, (b, [uid]) => {
  need('team');
  const u = user(Number(uid));
  if (!u || u.role === 'applicant') throw new E('找不到这个成员', 404);
  if (u.role === 'owner') throw new E('所有者不能被改', 409);
  if (u.id === ME.id) throw new E('不能改自己的角色', 409);
  const role = b.role ?? u.role;
  if ((role === 'admin' || u.role === 'admin') && role !== u.role && !can(ME.role, 'grant_admin')) throw new E('只有所有者能给 / 收管理员', 403);
  Object.assign(u, { role, active: b.active ?? u.active });
  return { id: u.id, role: u.role, active: u.active };
});
on('GET', /^\/admin\/referrals$/, () => {
  need('view');
  const rows = T.referrers.map((r) => {
    const apps = T.applications.filter((a) => a.referral_code === r.code);
    const completed = apps.filter((a) => a.status === 'completed').length;
    return { ...r, referred: apps.length, approved: apps.filter((a) => ['screening', 'active', 'matched', 'completed'].includes(a.status)).length, completed, bonus: completed * REFERRAL_BONUS };
  }).sort((x, y) => y.referred - x.referred);
  return { rows, bonus: REFERRAL_BONUS };
});
on('GET', /^\/admin\/emails$/, () => { need('view'); return { emails: [...T.emails].sort((x, y) => y.at.localeCompare(x.at)).slice(0, 100).map((e) => ({ ...e, public_id: T.applications.find((a) => a.id === e.application_id)?.public_id })) }; });
on('GET', /^\/admin\/contacts$/, () => { need('view'); return { contacts: [...T.contacts] }; });
on('POST', /^\/admin\/reminders\/run$/, () => {
  need('team');
  let register = 0;
  let finish = 0;
  for (const a of T.applications.filter((x) => x.status === 'full_app_pending' && x.user_id)) {
    const u = user(a.user_id);
    if (!u?.activated_at) { register++; mail(a.email, `Reminder: create your ${BRAND} account`, `Hi ${a.first_name}, …`, a.id, 'reminder'); } else { finish++; mail(a.email, 'Reminder: finish your full application', `Hi ${a.first_name}, …`, a.id, 'reminder'); }
  }
  const team = T.users.filter((u) => ['owner', 'admin', 'coordinator'].includes(u.role) && u.active);
  team.forEach((u) => mail(u.email, '美麒麟招募早报', '今天要处理的……', null, 'digest'));
  return { register, finish, digest: team.length };
});

// ───────── 对外 ─────────
async function request(method, url, body) {
  await new Promise((r) => setTimeout(r, 60));
  const [p, qs] = url.split('?');
  for (const [m, re, fn] of routes) {
    const hit = m === method && p.match(re);
    if (!hit) continue;
    try {
      return structuredClone(fn(body instanceof FormData ? body : structuredClone(body ?? {}), hit.slice(1).map(decodeURIComponent), new URLSearchParams(qs || '')));
    } catch (err) {
      if (err instanceof E) { const e = new Error(err.message); e.status = err.status; e.detail = err.detail; throw e; }
      throw err;
    }
  }
  const e = new Error(`演示版没有这个接口：${method} ${p}`);
  e.status = 404;
  throw e;
}

export const api = {
  get: (u) => request('GET', u),
  post: (u, b = {}) => request('POST', u, b),
  put: (u, b = {}) => request('PUT', u, b),
  patch: (u, b = {}) => request('PATCH', u, b),
  del: (u, b) => request('DELETE', u, b),
  upload: (u, form) => request('POST', u, form),
};
export const fileUrl = (fid) => window.RECRUIT_DEMO.fileUrl(fid);
export { COUNTRY_NAME, US_STATES };
