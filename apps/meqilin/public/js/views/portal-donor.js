// 捐献者门户：和客户门户同一个登录页，登录后按捐献者的主要语言显示（英文 / 西班牙文 / 中文）。
// 能看：自己的进度（建档 + 每个周期）、要做的事和截止、预约和视频通话（点链接进会）、打针日历（上传照片 / 视频）、自己的文件、改联系方式。
// 看不到：客户是谁、内部备注、补偿以外的财务。
import { api } from '../api.js';
import { esc, toast, pickFile } from '../ui.js';
import { langsOf } from '../intl.js';
import { phoneField, readPhone, addressFields, readAddress, bindAddresses, langPick } from './fields.js';
import { copy } from './people-form.js';
import { DONOR_LANGS, stepName, docName, cycleStatus } from '../donor-i18n.js';

const T = {
  en: {
    portal: 'Donor Portal', hello: 'Hi', progress: 'Progress', todo: 'To-do & schedule', meds: 'Medications', files: 'My files', me: 'My profile', logout: 'Sign out', application: 'My application',
    onboarding: 'Profile & screening', cycle: 'Cycle', clinic: 'Clinic', status: 'Status', due: 'due', upload: 'Upload', uploadAny: 'Upload a file',
    needed: 'Things we need from you', nothingNeeded: 'Nothing needed right now ✓', appts: 'Appointments', calls: 'Video calls', join: 'Join call', passcode: 'Passcode',
    noSchedule: 'Nothing scheduled yet', medsHint: 'Times are clinic local time. After each dose, please upload a photo or short video.', copyDay: 'Copy this day',
    uploadProof: 'Upload photo / video', again: 'Upload again', uploaded: '✓ Uploaded', done: 'Done', missed: 'Missed', noMeds: 'No medications scheduled',
    review: 'Being reviewed', filed: 'Filed', noFiles: 'Nothing uploaded yet', filesHint: 'Our team reviews every file before filing it.',
    profileHint: 'To change your name or ID details, please contact your coordinator.', name: 'Name', email: 'Email', phone: 'Phone', save: 'Save', saved: 'Saved',
    languages: 'Languages (first = preferred)', address: 'Address', thanks: 'Uploaded, thank you!', onlyMedia: 'Photos or videos only', recorded: 'This call is recorded and transcribed.',
    today: 'today', steps: { todo: '○', done: '✓', na: '–' },
  },
  es: {
    portal: 'Portal de donantes', hello: 'Hola', progress: 'Progreso', todo: 'Pendientes y agenda', meds: 'Medicamentos', files: 'Mis archivos', me: 'Mi perfil', logout: 'Salir', application: 'Mi solicitud',
    onboarding: 'Perfil y evaluación', cycle: 'Ciclo', clinic: 'Clínica', status: 'Estado', due: 'vence', upload: 'Subir', uploadAny: 'Subir un archivo',
    needed: 'Lo que necesitamos de usted', nothingNeeded: 'Nada pendiente por ahora ✓', appts: 'Citas', calls: 'Videollamadas', join: 'Unirse', passcode: 'Contraseña',
    noSchedule: 'Nada programado todavía', medsHint: 'Horario local de la clínica. Después de cada dosis, suba una foto o un video corto.', copyDay: 'Copiar este día',
    uploadProof: 'Subir foto / video', again: 'Subir otra vez', uploaded: '✓ Subido', done: 'Hecho', missed: 'No aplicada', noMeds: 'No hay medicamentos programados',
    review: 'En revisión', filed: 'Archivado', noFiles: 'Todavía no ha subido nada', filesHint: 'Nuestro equipo revisa cada archivo antes de archivarlo.',
    profileHint: 'Para cambiar su nombre o identificación, contacte a su coordinadora.', name: 'Nombre', email: 'Correo', phone: 'Teléfono', save: 'Guardar', saved: 'Guardado',
    languages: 'Idiomas (el primero es el preferido)', address: 'Dirección', thanks: '¡Subido, gracias!', onlyMedia: 'Solo fotos o videos', recorded: 'La llamada se graba y se transcribe.',
    today: 'hoy', steps: { todo: '○', done: '✓', na: '–' },
  },
  zh: {
    portal: '捐献者门户', hello: '您好', progress: '进度', todo: '要做的事和日程', meds: '打针日历', files: '我的文件', me: '我的资料', logout: '退出', application: '我的申请',
    onboarding: '建档和筛查', cycle: '周期', clinic: '诊所', status: '状态', due: '截止', upload: '上传', uploadAny: '传一个文件',
    needed: '需要您做的', nothingNeeded: '现在没有要做的 ✓', appts: '预约', calls: '视频通话', join: '进入会议', passcode: '密码',
    noSchedule: '还没有日程', medsHint: '时间是诊所当地时间。每针打完请拍照或录短视频上传。', copyDay: '复制当天用药',
    uploadProof: '上传照片 / 视频', again: '再传', uploaded: '✓ 已上传', done: '已打', missed: '漏打', noMeds: '还没有用药安排',
    review: '核对中', filed: '已归档', noFiles: '还没有上传过', filesHint: '传上来后协调员核对再归档。',
    profileHint: '姓名、证件信息要改请联系协调员。', name: '姓名', email: '邮箱', phone: '电话', save: '保存', saved: '已保存',
    languages: '语言（第一个是主要语言）', address: '地址', thanks: '已上传，谢谢！', onlyMedia: '只能上传照片或视频', recorded: '通话会录像并生成文字记录。',
    today: '今天', steps: { todo: '○', done: '✓', na: '–' },
  },
};
export const donorLang = (x) => { const l = langsOf(x)[0]; return l === 'zh' || l === 'yue' ? 'zh' : l === 'es' ? 'es' : 'en'; };
// 捐献者自己在门户右上角选的语言（存在这台设备上），没选就按档案里的主要语言
const LANG_KEY = 'mq_donor_lang';
const chosenLang = () => { try { const l = localStorage.getItem(LANG_KEY); return DONOR_LANGS.some(([k]) => k === l) ? l : null; } catch { return null; } };
const local = (iso, tz, lang) => new Date(iso).toLocaleString({ zh: 'zh-CN', es: 'es-MX', en: 'en-US' }[lang], { timeZone: tz || 'America/Los_Angeles', month: 'short', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' });
const day = (s, lang) => new Date(`${s}T12:00:00Z`).toLocaleDateString({ zh: 'zh-CN', es: 'es-MX', en: 'en-US' }[lang], { month: 'short', day: 'numeric', weekday: 'short', timeZone: 'UTC' });
const doseLine = (x) => `${x.at_time || ''} ${x.drug}${x.dose ? ` ${x.dose}` : ''}${x.route ? ` (${x.route})` : ''}`.trim();

let tab = 'progress';
export async function donorHome(me, { root, frame, again }) {
  const [h, d] = await Promise.all([api.get('/portal/home'), api.get('/portal/doses')]);
  const lang = chosenLang() || donorLang(h.donor);
  const t = T[lang];
  const todo = h.steps.filter((s) => s.mine);
  const upcoming = d.doses.filter((x) => x.on_date >= d.today && x.status === 'planned');
  const tabs = [['progress', t.progress], ['todo', `${t.todo}${todo.length ? ` · ${todo.length}` : ''}`], ['meds', `${t.meds}${upcoming.length ? ` · ${upcoming.length}` : ''}`], ['files', t.files], ['me', t.me]];
  root().innerHTML = frame(`<div class="portal-main">
    <div><h1 style="font-size:24px">${esc(t.hello)}, ${esc(h.donor.first_name || h.donor.legal_name || '')}</h1>
      <div class="small muted">${esc(t.portal)} · <span class="code">${esc(h.donor.code)}</span>${me.from_recruit && me.recruit_url ? ` · <a href="${esc(me.recruit_url)}/portal" data-ext>${esc(t.application || 'My application')} ↗</a>` : ''}</div></div>
    <div class="row wrap" style="gap:8px"><div class="seg portal-tabs">${tabs.map(([k, l]) => `<button data-t="${k}" class="${tab === k ? 'on' : ''}">${esc(l)}</button>`).join('')}</div><span class="grow"></span>
      <div class="seg" id="p-lang" aria-label="Language">${DONOR_LANGS.map(([k, l]) => `<button data-lang="${k}" class="${lang === k ? 'on' : ''}" lang="${k}">${esc(l)}</button>`).join('')}</div></div>
    <div id="pv"></div></div>`, { ...me, portalName: t.portal, logout: t.logout });
  root().querySelector('#p-logout').onclick = async () => { await api.post('/portal/logout'); again(); };
  root().querySelector('.portal-tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) { tab = b.dataset.t; donorHome(me, { root, frame, again }); } };
  root().querySelector('#p-lang').onclick = (e) => { const b = e.target.closest('[data-lang]'); if (!b) return; try { localStorage.setItem(LANG_KEY, b.dataset.lang); } catch { /* 无痕模式存不了，就只这一次 */ } donorHome(me, { root, frame, again }); };
  const pv = root().querySelector('#pv');
  const reload = () => donorHome(me, { root, frame, again });
  if (tab === 'progress') pv.innerHTML = progress(h, t, lang);
  if (tab === 'todo') schedule(pv, h, t, lang, reload);
  if (tab === 'meds') meds(pv, d, t, lang, reload);
  if (tab === 'files') files(pv, h, t, lang, reload);
  if (tab === 'me') profile(pv, h.donor, t, reload);
}

function stepsBlock(steps, t, lang) {
  const stages = [...new Set(steps.map((s) => s.stage))];
  const done = steps.filter((s) => s.status !== 'todo').length;
  return `<div class="progress"><i style="width:${steps.length ? (done / steps.length) * 100 : 0}%"></i></div>
    <div class="stack small">${stages.map((st) => { const ss = steps.filter((s) => s.stage === st);
      return `<div class="row"><span class="grow">${ss.map((s) => `${t.steps[s.status] || '○'} ${esc(stepName(s, lang))}`).join('　')}</span><span class="pill ${ss.every((s) => s.status !== 'todo') ? '' : 'grey'}">${ss.filter((s) => s.status !== 'todo').length}/${ss.length}</span></div>`; }).join('')}</div>`;
}

function progress(h, t, lang) {
  const base = h.steps.filter((s) => !s.donor_cycle_id);
  return `<div class="card"><div class="hd"><h2>${esc(t.onboarding)}</h2></div><div class="bd stack">${stepsBlock(base, t, lang)}</div></div>
    ${h.cycles.map((y) => `<div class="card"><div class="hd"><div><div class="eyebrow">${esc(t.cycle)}</div><h2><span class="code">${esc(y.code)}</span></h2></div>
      <span class="pill gold">${esc(cycleStatus(y.status, lang))}</span></div><div class="bd stack">
      <div class="small muted">${y.clinic ? `${esc(t.clinic)}: ${esc(y.clinic)}` : ''}${Object.entries(y.key_dates || {}).map(([k, v]) => ` · ${esc(k)} ${esc(day(String(v).slice(0, 10), lang))}`).join('')}</div>
      ${stepsBlock(h.steps.filter((s) => s.donor_cycle_id === y.id), t, lang)}</div></div>`).join('')}`;
}

function schedule(pv, h, t, lang, reload) {
  const todo = h.steps.filter((s) => s.mine);
  pv.innerHTML = `<div class="card"><div class="hd"><h2>${esc(t.needed)}</h2></div><div class="list">
    ${todo.map((s) => `<div class="item"><div class="grow"><b>${esc(stepName(s, lang))}</b>${s.due_at ? ` <span class="pill amber">${esc(t.due)} ${esc(local(s.due_at, 'America/Los_Angeles', lang))}</span>` : ''}
      ${s.missing.length ? `<div class="row wrap small" style="gap:6px;margin-top:4px">${s.missing.map((m) => `<button class="btn sm ghost" data-label="${esc(m)}">⬆ ${esc(docName(m, lang))}</button>`).join('')}</div>` : ''}</div></div>`).join('')
      || `<div class="empty">${esc(t.nothingNeeded)}</div>`}</div></div>
    <div class="card"><div class="hd"><h2>${esc(t.calls)}</h2><span class="muted small">${esc(t.recorded)}</span></div><div class="list">
      ${h.meetings.map((m) => `<div class="item"><div class="grow"><b>${esc(m.topic)}</b><div class="small muted">${esc(local(m.starts_at, m.timezone, lang))} (${m.duration_min} min)${m.passcode ? ` · ${esc(t.passcode)} ${esc(m.passcode)}` : ''}</div></div>
        ${m.join_url ? `<a class="btn sm" href="${esc(m.join_url)}" target="_blank" rel="noopener">▶ ${esc(t.join)}</a>` : ''}</div>`).join('') || `<div class="empty">${esc(t.noSchedule)}</div>`}</div></div>
    <div class="card"><div class="hd"><h2>${esc(t.appts)}</h2></div><div class="list">
      ${h.appts.map((a) => `<div class="item"><div class="grow"><b>${esc(a.title)}</b><div class="small muted">${esc(local(a.starts_at, a.timezone, lang))}${a.place ? ` · ${esc(a.place)}` : ''}</div></div></div>`).join('') || `<div class="empty">${esc(t.noSchedule)}</div>`}</div></div>`;
  pv.onclick = (e) => { const b = e.target.closest('[data-label]'); if (b) uploadFile(b, b.dataset.label, t, reload); };
}

async function uploadFile(btn, label, t, reload) {
  const file = await pickFile(); if (!file) return;
  const form = new FormData(); form.append('file', file); form.append('label', label || file.name);
  try { btn.disabled = true; await api.upload('/portal/donor/upload', form); toast(t.thanks); reload(); } catch (err) { toast(err.message, true); btn.disabled = false; }
}

function meds(pv, d, t, lang, reload) {
  const days = [...new Set(d.doses.map((x) => x.on_date))];
  pv.innerHTML = `<div class="card"><div class="hd"><h2>${esc(t.meds)}</h2><span class="muted small">${esc(t.medsHint)}</span></div>
    ${days.map((dd) => { const list = d.doses.filter((x) => x.on_date === dd); return `<div class="p-day ${dd === d.today ? 'today' : ''}">${esc(day(dd, lang))}${dd === d.today ? ` · ${esc(t.today)}` : ''}<span class="grow"></span>
        <button class="btn sm ghost" data-copy="${dd}">⧉ ${esc(t.copyDay)}</button></div>
      ${list.map((x) => `<div class="p-dose ${x.proofs?.length ? 'proof' : ''}"><div class="grow"><b>${esc(doseLine(x))}</b><div class="small muted">${esc(x.timezone)}${x.notes ? ` · ${esc(x.notes)}` : ''}</div>
          ${x.proofs?.length ? `<div class="small">${x.proofs.map((f) => `<a href="/api/portal/documents/${f.id}" target="_blank">${/^video/.test(f.mime) ? '▶' : '▣'}</a>`).join(' ')}</div>` : ''}</div>
        ${x.proofs?.length ? `<span class="pill green">${esc(t.uploaded)}</span>` : x.status === 'done' ? `<span class="pill">${esc(t.done)}</span>` : x.status === 'missed' ? `<span class="pill red">${esc(t.missed)}</span>` : ''}
        <button class="btn sm ${x.proofs?.length ? 'ghost' : ''}" data-up="${x.id}">⬆ ${esc(x.proofs?.length ? t.again : t.uploadProof)}</button></div>`).join('')}`; }).join('')
      || `<div class="empty">${esc(t.noMeds)}</div>`}</div>`;
  pv.onclick = async (e) => {
    const c = e.target.closest('[data-copy]'); const u = e.target.closest('[data-up]');
    try {
      if (c) await copy(`${day(c.dataset.copy, lang)}\n${d.doses.filter((x) => x.on_date === c.dataset.copy).map(doseLine).join('\n')}`);
      if (u) {
        const file = await pickFile('image/*,video/*'); if (!file) return;
        if (!/^(image|video)\//.test(file.type)) return toast(t.onlyMedia, true);
        const form = new FormData(); form.append('file', file);
        u.disabled = true;
        await api.upload(`/portal/doses/${u.dataset.up}/proof`, form);
        toast(t.thanks); reload();
      }
    } catch (err) { toast(err.message, true); }
  };
}

function files(pv, h, t, lang, reload) {
  pv.innerHTML = `<div class="card"><div class="hd"><h2>${esc(t.files)}</h2><span class="muted small">${esc(t.filesHint)}</span><span class="grow"></span><button class="btn sm ghost" data-any>⬆ ${esc(t.uploadAny)}</button></div><div class="list">
    ${h.uploads.map((u) => `<div class="item small"><span class="grow">${esc(docName(u.label, lang))} <span class="muted">${esc(u.original_name)}</span></span><span class="pill ${u.status === 'unfiled' ? 'amber' : ''}">${esc(u.status === 'unfiled' ? t.review : t.filed)}</span></div>`).join('')
      || `<div class="empty">${esc(t.noFiles)}</div>`}</div></div>`;
  pv.onclick = (e) => { const b = e.target.closest('[data-any]'); if (b) uploadFile(b, '', t, reload); };
}

function profile(pv, x, t, reload) {
  pv.innerHTML = `<form class="card" id="pf"><div class="hd"><h2>${esc(t.me)}</h2><span class="muted small">${esc(t.profileHint)}</span></div><div class="bd stack">
    <div><div class="muted small">${esc(t.name)}</div>${esc(x.first_name || '')} <b>${esc(x.last_name || '')}</b></div>
    <div class="grid g3"><label class="field"><span>${esc(t.email)}</span><input class="input" name="email" type="email" value="${esc(x.email || '')}"></label>
      ${phoneField('phone', t.phone, x.phone, { country: x.country || 'US' })}${phoneField('whatsapp', 'WhatsApp', x.whatsapp, { country: x.country || 'US' })}</div>
    ${addressFields('a_', x.addr, { country: x.country || 'US', title: t.address })}
    <div class="field"><span>${esc(t.languages)}</span>${langPick('language', langsOf(x).length ? langsOf(x) : ['en'])}</div>
    <div><button class="btn">${esc(t.save)}</button></div></div></form>`;
  bindAddresses(pv);
  pv.querySelector('#pf').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api.patch('/portal/me', { email: f.email.value, phone: readPhone(f, 'phone'), whatsapp: readPhone(f, 'whatsapp'), addr: readAddress(f, 'a_'), language: f.language.value });
      toast(t.saved); reload();
    } catch (err) { toast(err.message, true); }
  };
}
