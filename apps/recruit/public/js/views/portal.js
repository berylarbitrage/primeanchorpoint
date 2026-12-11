// 申请人门户（英文）：概览、6 个部分（自动保存）、照片和视频、证件、签名提交、消息。
import { api, fileUrl } from '../api.js';
import { esc, toast, opts, fmtDateEn, size, pickFiles } from '../ui.js';
import { BRAND, STATUS_APPLICANT, DOC_TYPES } from '../constants.js';
import { SECTIONS, fieldsFor, validateSection, RELATIVES, RELATIVE_COLS, DISCLOSURE_TEXT, CERTIFY_TEXT } from '../full-app.js';
import { LOGO } from './site.js';

let data;
let saveTimer;

function shell(root, path, ctx, inner) {
  const done = new Set(data.full.completed_sections);
  const photos = data.files.filter((f) => f.kind === 'photo').length;
  const unread = data.messages.filter((m) => m.direction === 'outbound' && !m.read_at).length;
  const link = (h, label, ok) => `<a href="${h}" class="${path === h ? 'on' : ''}"><span class="st${ok ? ' ok' : ''}">${ok ? '✓' : ''}</span>${label}</a>`;
  root.innerHTML = `<div class="portal-shell">
    <div class="portal-top"><a href="/" style="display:flex;gap:10px;align-items:center;color:#fff">${LOGO}<b>${BRAND}</b></a><span class="grow"></span>
      <span class="small" style="opacity:.75">${esc(data.application.first_name)} ${esc(data.application.last_name)}</span><button id="lo">Sign out</button></div>
    <div class="portal-main">
      <nav class="portal-nav">
        <a href="/portal" class="${path === '/portal' ? 'on' : ''}"><span class="st">◈</span>Overview</a><div class="sep"></div>
        ${SECTIONS.map((s) => link(`/portal/section/${s.k}`, s.title, done.has(s.k))).join('')}
        ${link('/portal/photos', 'Photos & media', photos >= 3)}
        <a href="/portal/documents" class="${path === '/portal/documents' ? 'on' : ''}"><span class="st">＋</span>Documents <span class="small muted">optional</span></a>
        ${link('/portal/sign', 'Review & sign', Boolean(data.full.signed_at))}
        <div class="sep"></div><a href="/portal/messages" class="${path === '/portal/messages' ? 'on' : ''}"><span class="st">✉</span>Messages ${unread ? `<span class="pill gold tiny">${unread}</span>` : ''}</a>
      </nav>
      <div class="stack" id="pv">${inner}</div></div></div>`;
  root.querySelector('#lo').onclick = ctx.logout;
}

const locked = () => Boolean(data.full.submitted_at);

// ───────── 概览 ─────────
function overview() {
  const p = data.progress;
  const a = data.application;
  return `<div class="card"><div class="bd" style="padding:24px">
      <div class="eyebrow">Your application</div><h1 style="font-size:30px;font-weight:500">Hi ${esc(a.first_name)}!</h1>
      <div class="row" style="margin-top:8px"><span class="pill ${['rejected', 'withdrawn'].includes(a.status) ? 'grey' : 'gold'}">${esc(STATUS_APPLICANT[a.status])}</span><span class="small muted">${a.donor_type === 'egg' ? 'Egg donor' : 'Sperm donor'} · applied ${fmtDateEn(a.created_at)}</span></div>
      ${locked() ? `<div class="notice green" style="margin-top:16px">Thank you — your full application was submitted on ${fmtDateEn(data.full.submitted_at)}. We'll be in touch soon. You can still add documents and message us anytime.</div>`
    : `<div style="margin-top:18px"><div class="row small"><b>${p.done} of ${p.total} steps complete</b><span class="grow"></span>${p.pct}%</div><div class="progress" style="margin-top:6px"><i style="width:${p.pct}%"></i></div></div>
         <p class="muted" style="margin-top:14px">It takes about 30–45 minutes in total, and everything saves as you go — you can finish over a few sittings.</p>`}
    </div></div>
    ${data.donor_portal ? `<div class="journey"><div class="grow"><div class="eyebrow" style="color:var(--gold)">Your donor journey</div><h2>Your donor portal is ready</h2>
      <p>Appointments, video calls, your medication calendar, to-dos and documents for screening and your donation cycle. Same sign-in — no second password.</p></div>
      <a class="btn" href="/api/portal/donor-portal" data-sso="Demo: on the live site this opens your MeQilin donor portal, already signed in.">Open my donor portal ↗</a></div>` : ''}
    <div class="card"><div class="hd"><h2>Checklist</h2></div><div class="list">
      ${SECTIONS.map((s) => `<a class="item click" href="/portal/section/${s.k}"><span class="st">${data.full.completed_sections.includes(s.k) ? '✓' : '○'}</span><span class="grow">${s.title}</span><span class="small muted">${s.intro}</span></a>`).join('')}
      <a class="item click" href="/portal/photos"><span>${data.files.filter((f) => f.kind === 'photo').length >= 3 ? '✓' : '○'}</span><span class="grow">Photos & media</span><span class="small muted">3–5 photos, optional video and voice note</span></a>
      <a class="item click" href="/portal/sign"><span>${data.full.signed_at ? '✓' : '○'}</span><span class="grow">Review & sign</span><span class="small muted">Then submit</span></a></div></div>`;
}

// ───────── 一个部分 ─────────
const fieldId = (k) => `f_${k}`;
function control(f, v, dis) {
  const d = dis ? ' disabled' : '';
  if (f.type === 'textarea') return `<textarea class="input" name="${f.k}" rows="3" maxlength="${f.max || 1500}"${d}>${esc(v ?? '')}</textarea>`;
  if (f.type === 'select') return `<select class="input" name="${f.k}"${d}>${opts(f.options, v, 'Choose…')}</select>`;
  if (f.type === 'number') return `<input class="input" type="number" name="${f.k}" min="${f.min ?? ''}" max="${f.max ?? ''}" value="${esc(v ?? '')}" style="max-width:140px"${d}>`;
  if (f.type === 'yesno') return `<div class="choices">${['yes', 'no'].map((o) => `<label class="choice"><input type="radio" name="${f.k}" value="${o}"${v === o ? ' checked' : ''}${d}>${o === 'yes' ? 'Yes' : 'No'}</label>`).join('')}</div>`;
  if (f.type === 'multi') return `<div class="choices">${f.options.map((o) => `<label class="choice"><input type="checkbox" name="${f.k}" value="${esc(o)}"${(v || []).includes(o) ? ' checked' : ''}${d}>${esc(o)}</label>`).join('')}</div>`;
  if (f.type === 'school') {
    const list = [...(v || []), ''].slice(0, 4);
    return `<div class="stack">${list.map((s, i) => `<input class="input" name="${f.k}" data-i="${i}" value="${esc(s)}" placeholder="${i ? 'Another school (optional)' : 'College or university'}"${d}>`).join('')}</div>`;
  }
  if (f.type === 'relatives') {
    return `<div style="overflow-x:auto"><table class="rel-table"><tr><th></th>${RELATIVE_COLS.map((c) => `<th>${c.label}</th>`).join('')}</tr>
      ${RELATIVES.map(([rk, rl]) => `<tr><td class="nowrap"><b>${rl}</b></td>${RELATIVE_COLS.map((c) => `<td>${c.type === 'select'
    ? `<select class="input" data-rel="${rk}" data-col="${c.k}"${d}>${opts(c.options, v?.[rk]?.[c.k], '—')}</select>`
    : `<input class="input" data-rel="${rk}" data-col="${c.k}" value="${esc(v?.[rk]?.[c.k] || '')}" placeholder="${esc(c.hint || '')}"${d}>`}</td>`).join('')}</tr>`).join('')}</table></div>`;
  }
  if (f.type === 'siblings') {
    const n = Math.min(Number(data._answers.sibling_count) || 0, 4);
    const rows = Array.from({ length: n }, (_, i) => (v || [])[i] || {});
    return `<table class="rel-table"><tr><th>Relation</th><th>Living?</th><th>Age</th><th>Health notes</th></tr>${rows.map((r, i) => `<tr>
      <td><select class="input" data-sib="${i}" data-col="relation"${d}>${opts(['Sister', 'Brother', 'Half-sister', 'Half-brother'], r.relation, '—')}</select></td>
      <td><select class="input" data-sib="${i}" data-col="living"${d}>${opts(['Living', 'Deceased'], r.living, '—')}</select></td>
      <td><input class="input" data-sib="${i}" data-col="age" value="${esc(r.age || '')}" style="max-width:80px"${d}></td>
      <td><input class="input" data-sib="${i}" data-col="health" value="${esc(r.health || '')}"${d}></td></tr>`).join('')}</table>`;
  }
  return `<input class="input" name="${f.k}" value="${esc(v ?? '')}" maxlength="${f.max || 300}"${d}>`;
}

function readAnswers(form, section, type) {
  const a = { ...data._answers };
  for (const f of fieldsFor(section, type, a)) {
    if (f.type === 'multi') {
      let vals = [...form.querySelectorAll(`[name="${f.k}"]:checked`)].map((i) => i.value);
      if (vals.length > 1 && vals.includes('None of these')) vals = data._last?.[f.k]?.includes('None of these') ? vals.filter((x) => x !== 'None of these') : ['None of these'];
      a[f.k] = vals;
    } else if (f.type === 'yesno') a[f.k] = form.querySelector(`[name="${f.k}"]:checked`)?.value;
    else if (f.type === 'school') a[f.k] = [...form.querySelectorAll(`[name="${f.k}"]`)].map((i) => i.value.trim()).filter(Boolean);
    else if (f.type === 'relatives') {
      a[f.k] = {};
      form.querySelectorAll('[data-rel]').forEach((i) => { (a[f.k][i.dataset.rel] ||= {})[i.dataset.col] = i.value; });
    } else if (f.type === 'siblings') {
      a[f.k] = [];
      form.querySelectorAll('[data-sib]').forEach((i) => { (a[f.k][i.dataset.sib] ||= {})[i.dataset.col] = i.value; });
    } else {
      const el = form.querySelector(`[name="${f.k}"]`);
      if (el) a[f.k] = f.type === 'number' ? (el.value === '' ? undefined : Number(el.value)) : el.value;
    }
  }
  return a;
}

function sectionView(pv, k, ctx) {
  const section = SECTIONS.find((s) => s.k === k);
  if (!section) { pv.innerHTML = '<div class="card"><div class="bd">Not found</div></div>'; return; }
  const type = data.application.donor_type;
  data._answers = { ...(data.full.sections[k] || {}) };
  let errors = {};
  const idx = SECTIONS.indexOf(section);
  const next = SECTIONS[idx + 1] ? `/portal/section/${SECTIONS[idx + 1].k}` : '/portal/photos';

  const draw = () => {
    const fields = fieldsFor(section, type, data._answers);
    pv.innerHTML = `<form class="card" id="sf"><div class="hd"><div><div class="eyebrow">Part ${idx + 1} of ${SECTIONS.length}</div><h2 style="font-size:24px;font-weight:500">${section.title}</h2>
        <div class="small muted">${section.intro}</div></div><span class="grow"></span><span class="saving" id="saving">${locked() ? 'Submitted — read only' : data.full.completed_sections.includes(k) ? '✓ Complete' : ''}</span></div>
      <div class="bd stack">${fields.map((f) => `<div class="field${errors[f.k] ? ' err' : ''}" id="${fieldId(f.k)}"${f.follow ? ' style="margin-left:18px"' : ''}>
          <span>${esc(f.label)}${f.optional || f.follow ? ' <span class="muted small">(optional)</span>' : ''}</span>${control(f, data._answers[f.k], locked())}${errors[f.k] ? `<span class="msg">${esc(errors[f.k])}</span>` : ''}</div>`).join('')}
        ${locked() ? '' : `<div class="row" style="padding-top:10px"><span class="small muted">Saves automatically.</span><span class="grow"></span><button class="btn lg">Mark complete & continue</button></div>`}</div></form>`;
    const form = pv.querySelector('#sf');
    if (locked()) return;
    // 改了会影响"哪些题要显示"的答案（是 / 否、选项、数字、多选）→ 重画；打字只保存
    const sync = (target) => {
      data._last = data._answers;
      const before = fieldsFor(section, type, data._answers).map((f) => f.k).join();
      data._answers = readAnswers(form, section, type);
      const after = fieldsFor(section, type, data._answers).map((f) => f.k).join();
      queueSave(k);
      if (target && (before !== after || target.type === 'checkbox' || target.name === 'sibling_count')) {
        const y = window.scrollY;
        draw();
        window.scrollTo(0, y);
      }
    };
    form.addEventListener('input', (e) => { if (!['radio', 'checkbox'].includes(e.target.type) && e.target.tagName !== 'SELECT') sync(null); });
    form.addEventListener('change', (e) => sync(e.target));
    form.onsubmit = async (e) => {
      e.preventDefault();
      data._answers = readAnswers(form, section, type);
      errors = validateSection(k, data._answers, type);
      if (Object.keys(errors).length) {
        draw();
        pv.querySelector('.field.err')?.scrollIntoView({ block: 'center' });
        return toast('Please complete the highlighted questions.', true);
      }
      try {
        clearTimeout(saveTimer);
        const r = await api.post(`/portal/sections/${k}/complete`, { answers: data._answers });
        data.full.sections[k] = data._answers;
        data.full.completed_sections = r.completed_sections;
        data.progress = r.progress;
        toast('Saved ✓');
        ctx.nav(next);
      } catch (err) {
        if (err.detail) { errors = err.detail; draw(); }
        toast(err.message, true);
      }
    };
  };
  draw();
}

function queueSave(k) {
  clearTimeout(saveTimer);
  const el = document.getElementById('saving');
  if (el) el.textContent = 'Saving…';
  const answers = data._answers;
  saveTimer = setTimeout(async () => {
    try {
      const r = await api.put(`/portal/sections/${k}`, { answers });
      data.full.sections[k] = answers;
      data.full.completed_sections = r.completed_sections;
      const s = document.getElementById('saving');
      if (s) s.textContent = `Saved ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    } catch (err) { toast(err.message, true); }
  }, 700);
}

// ───────── 照片 / 视频 / 录音 ─────────
async function upload(kind, file, docType) {
  const fd = new FormData();
  fd.append('kind', kind);
  if (docType) fd.append('doc_type', docType);
  fd.append('file', file);
  const r = await api.upload('/portal/files', fd);
  data.files.push(r.file);
  return r.file;
}
function mediaView(pv, ctx) {
  const by = (k) => data.files.filter((f) => f.kind === k);
  const grid = (kind, max, label, hint) => `<div class="card"><div class="hd"><div><h2>${label}</h2><div class="small muted">${hint}</div></div></div><div class="bd">
    <div class="photo-grid">${by(kind).map((f) => `<div class="ph"><img src="${fileUrl(f.id)}" alt="">${locked() ? '' : `<button type="button" data-del="${f.id}">×</button>`}</div>`).join('')}
      ${!locked() && by(kind).length < max ? `<div class="ph add" data-up="${kind}">+ Add photo</div>` : ''}</div></div></div>`;
  const one = (kind, label, hint, accept) => `<div class="card"><div class="hd"><div><h2>${label}</h2><div class="small muted">${hint}</div></div></div><div class="bd">
    ${by(kind).map((f) => `<div class="row"><a href="${fileUrl(f.id)}" target="_blank">${esc(f.file_name)}</a><span class="small muted">${size(f.size_bytes)}</span>${locked() ? '' : `<button class="btn link" data-del="${f.id}">Remove</button>`}</div>`).join('')
      || (locked() ? '<span class="muted small">None</span>' : `<button class="btn ghost" data-up="${kind}" data-accept="${accept}">Upload</button>`)}</div></div>`;
  pv.innerHTML = `${grid('photo', 5, 'Photos <span class="req" style="color:var(--red)">*</span>', '3–5 recent photos, including a clear, smiling face photo. Intended parents never see these without your permission.')}
    ${grid('childhood', 5, 'Childhood photos', 'Optional, but families love them.')}
    ${one('video', 'Video introduction', 'Optional · up to 100 MB · 1–2 minutes is perfect.', 'video/*')}
    ${one('audio', 'Voice note', 'Optional · say hello in your own voice.', 'audio/*')}
    ${locked() ? '' : `<div class="row"><span class="grow"></span><a class="btn lg" href="/portal/sign">Continue to review & sign</a></div>`}`;
  pv.querySelectorAll('[data-up]').forEach((b) => b.addEventListener('click', async () => {
    const kind = b.dataset.up;
    const files = await pickFiles(b.dataset.accept || 'image/jpeg,image/png,image/webp,image/heic', kind === 'photo' || kind === 'childhood');
    try {
      for (const f of files) await upload(kind, f);
      mediaView(pv, ctx);
    } catch (err) { toast(err.message, true); mediaView(pv, ctx); }
  }));
  pv.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await api.del(`/portal/files/${b.dataset.del}`);
      data.files = data.files.filter((f) => f.id !== Number(b.dataset.del));
      if (data.full.signed_at && b.closest('.photo-grid')) data.full.signed_at = null;
      mediaView(pv, ctx);
    } catch (err) { toast(err.message, true); }
  }));
}

function docsView(pv) {
  const type = data.application.donor_type;
  const types = DOC_TYPES.filter((d) => !d.type || d.type === type);
  const docs = data.files.filter((f) => f.kind === 'document');
  pv.innerHTML = `<div class="card"><div class="hd"><div><h2>Documents</h2><div class="small muted">Optional — sharing these early can speed up screening. PDF or photo, up to 15 MB.</div></div></div>
    <div class="list">${types.map((d) => {
    const mine = docs.filter((f) => f.doc_type === d.k);
    return `<div class="item"><span class="grow">${esc(d.label)} ${d.rec ? '<span class="pill gold tiny">recommended</span>' : ''}<br>${mine.map((f) => `<a href="${fileUrl(f.id)}" target="_blank" class="small">${esc(f.file_name)}</a> <button class="btn link small" data-del="${f.id}">Remove</button>`).join(' · ')}</span>
        <button class="btn ghost sm" data-up="${d.k}">Upload</button></div>`;
  }).join('')}</div></div>`;
  pv.querySelectorAll('[data-up]').forEach((b) => b.addEventListener('click', async () => {
    const [f] = await pickFiles('application/pdf,image/*');
    if (!f) return;
    try { await upload('document', f, b.dataset.up); toast('Uploaded ✓'); docsView(pv); } catch (err) { toast(err.message, true); }
  }));
  pv.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    try { await api.del(`/portal/files/${b.dataset.del}`); data.files = data.files.filter((f) => f.id !== Number(b.dataset.del)); docsView(pv); } catch (err) { toast(err.message, true); }
  }));
}

// ───────── 签名 + 提交 ─────────
function signView(pv, ctx) {
  const missing = SECTIONS.filter((s) => !data.full.completed_sections.includes(s.k)).map((s) => `<a href="/portal/section/${s.k}">${s.title}</a>`);
  if (data.files.filter((f) => f.kind === 'photo').length < 3) missing.push('<a href="/portal/photos">Photos (at least 3)</a>');
  const signed = data.full.signed_at;
  pv.innerHTML = `<div class="card"><div class="hd"><div><div class="eyebrow">Last step</div><h2 style="font-size:24px;font-weight:500">Review & sign</h2></div></div><div class="bd stack">
    ${locked() ? `<div class="notice green">Signed by <b>${esc(data.full.signed_name)}</b> on ${fmtDateEn(signed)} and submitted ${fmtDateEn(data.full.submitted_at)}.</div>`
    : `${missing.length ? `<div class="notice">Before you submit, please finish: ${missing.join(', ')}</div>` : '<div class="notice green">Everything is complete — sign below and submit.</div>'}
      <div class="side-note small">${esc(DISCLOSURE_TEXT)}</div>
      <form id="sg" class="stack">
        <label class="checkline"><input type="checkbox" name="disclosure"${signed ? ' checked' : ''}><span>I have read and understand the information above.</span></label>
        <label class="checkline"><input type="checkbox" name="certify"${signed ? ' checked' : ''}><span>${esc(CERTIFY_TEXT)}</span></label>
        <label class="field"><span>Type your full legal name as your signature</span><input class="input" name="signed_name" value="${esc(data.full.signed_name || '')}" style="font-family:var(--latin-serif);font-size:20px;max-width:420px"></label>
        <div class="row">${signed ? `<span class="pill green">Signed ${fmtDateEn(signed)}</span>` : '<button class="btn ghost">Sign</button>'}<span class="grow"></span>
          <button type="button" class="btn gold lg" id="submit"${missing.length || !signed ? ' disabled' : ''}>Submit my application</button></div></form>`}</div></div>`;
  if (locked()) return;
  pv.querySelector('#sg').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const r = await api.post('/portal/sign', { signed_name: f.signed_name.value, disclosure: f.disclosure.checked, certify: f.certify.checked });
      Object.assign(data.full, r);
      signView(pv, ctx);
    } catch (err) { toast(err.message, true); }
  };
  pv.querySelector('#submit').onclick = async () => {
    try {
      await api.post('/portal/submit');
      toast('Submitted — thank you!');
      data = null;
      ctx.nav('/portal');
    } catch (err) { toast(err.message, true); }
  };
}

// ───────── 消息 ─────────
function messagesView(pv) {
  const atts = (id) => data.files.filter((f) => f.kind === 'attachment' && f.message_id === id);
  pv.innerHTML = `<div class="card"><div class="hd"><h2>Messages</h2><span class="small muted">with the ${BRAND} team</span></div><div class="bd">
    <div class="msg-thread">${data.messages.map((m) => `<div class="bubble${m.direction === 'inbound' ? ' me' : ''}"><div class="meta">${m.direction === 'inbound' ? 'You' : esc(m.author || BRAND)} · ${fmtDateEn(m.created_at)}</div>
      ${m.subject && m.direction === 'outbound' ? `<b>${esc(m.subject)}</b>\n` : ''}${esc(m.body)}${atts(m.id).map((f) => `\n📎 <a href="${fileUrl(f.id)}" target="_blank" style="color:inherit;text-decoration:underline">${esc(f.file_name)}</a>`).join('')}</div>`).join('') || '<div class="empty">No messages yet. Say hello!</div>'}</div></div>
    <form id="mf" class="bd stack" style="border-top:1px solid var(--line)"><textarea class="input" name="body" rows="3" placeholder="Write a message…"></textarea>
      <div class="row"><button type="button" class="btn ghost sm" id="att">Attach files</button><span class="small muted" id="att-n"></span><span class="grow"></span><button class="btn">Send</button></div></form></div>`;
  let files = [];
  pv.querySelector('#att').onclick = async () => { files = (await pickFiles('application/pdf,image/*', true)).slice(0, 5); pv.querySelector('#att-n').textContent = files.map((f) => f.name).join(', '); };
  pv.querySelector('#mf').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData();
    fd.append('body', e.target.body.value);
    files.forEach((f) => fd.append('files', f));
    try {
      const r = await api.upload('/portal/messages', fd);
      data.messages.push(r.message);
      data.files.push(...r.files);
      messagesView(pv);
    } catch (err) { toast(err.message, true); }
  };
}

export async function render(root, path, ctx) {
  data = await api.get('/portal');
  const inner = '<div class="card"><div class="bd">Loading…</div></div>';
  shell(root, path, ctx, inner);
  const pv = root.querySelector('#pv');
  const m = path.match(/^\/portal\/section\/(\w+)$/);
  if (m) return sectionView(pv, m[1], ctx);
  if (path === '/portal/photos') return mediaView(pv, ctx);
  if (path === '/portal/documents') return docsView(pv);
  if (path === '/portal/sign') return signView(pv, ctx);
  if (path === '/portal/messages') return messagesView(pv);
  pv.innerHTML = overview();
}
