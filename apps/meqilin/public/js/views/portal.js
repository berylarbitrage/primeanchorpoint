// 客户门户（/portal）。和员工系统分开：客户不能自己注册，只能用客服发的链接开通（每个家庭成员一个账号）。
//   /portal/invite/<链接>  设登录名和密码（重设密码也是这个页面）
//   /portal               登录后：进度、我的打针日历（复制、上传照片 / 视频）、要传的文件、我的资料
import { api } from '../api.js';
import { esc, toast, fmtDate, pickFile, fmt, zonedToIso } from '../ui.js';
import { MEETING_METHODS, METHOD_ZH, INQUIRY_STATUS } from '../services.js';
import { currentPath, go } from '../router.js';
import { groupDosesByDay, dayCopyText, doseWhen, doseWhat } from '../med-text.js';
import { LANGUAGES, personNames, langsOf, langNames } from '../intl.js';
import { phoneField, readPhone, addressFields, readAddress, bindAddresses, langPick } from './fields.js';
import { copy } from './people-form.js';
import { donorHome } from './portal-donor.js';
import { library } from './portal-library.js';
import { slotPicker, tzLabel } from '../slot-picker.js';

const STAGE_ZH = { consult: '咨询签约', testing: '检查', retrieval: '取卵周期', donor_egg: '捐卵', freezing: '冻卵', embryo: '胚胎', surrogacy: '代孕', transfer: '移植怀孕', birth: '出生回家', closing: '结案' };
const STATUS_ZH = { Lead: '咨询中', Client: '已签约', Matched: '已匹配', Pregnant: '已怀孕', Delivered: '已出生', 'Baby Home': '已回家', Closed: '已结案', 'On Hold': '暂停' };
const root = () => document.getElementById('root');
const nav = (p) => { if (go(p)) render(); };

/** 门户入口：app.js 看到路径以 /portal 开头就交给这里 */
export async function render() {
  document.title = '美麒麟 · 客户门户';
  const path = currentPath();
  const m = path.match(/^\/portal\/invite\/(.+)$/);
  if (m) return invitePage(window.MQ_DEMO ? m[1].replaceAll('/', '-') : m[1]);
  const r = await api.get('/portal/me');
  const me = r.account;
  if (!me) return loginPage(r.recruit_url);
  me.recruit_url = r.recruit_url;
  if (me.kind === 'donor') { document.title = 'Donor Portal'; return donorHome(me, { root, frame, again: render }); }
  return home(me);
}

const frame = (inner, me) => `<div class="portal-shell"><div class="portal-top"><b>美麒麟</b><span class="small" style="opacity:.7">${esc(me?.portalName || '客户门户 · Portal')}</span><span class="grow"></span>
  ${me ? `<span class="small">${esc(me.name_zh)} · ${esc(me.client_code)}</span><button class="btn sm ghost" id="p-logout" style="border-color:#5d7a6a;color:#fff">${esc(me.logout || '退出')}</button>` : ''}</div>${inner}</div>`;

async function invitePage(token) {
  let info;
  try { info = await api.get(`/portal/invite/${encodeURIComponent(token)}`); } catch (err) {
    root().innerHTML = frame(`<div class="portal-auth card"><div class="bd stack"><h2>链接不能用</h2><div class="notice red">${esc(err.message)}</div>
      <div class="small muted">已经设置过的请直接 <a href="/portal">登录</a>。</div></div></div>`);
    return;
  }
  if (info.kind === 'donor') return donorInvite(token, info);
  root().innerHTML = frame(`<form class="portal-auth card" id="f"><div class="bd stack">
    <div><div class="eyebrow">${info.reset ? 'Reset password' : 'Welcome'}</div><h2>${info.reset ? '重新设置密码' : '开通客户门户'}</h2>
      <div class="small muted">${esc(info.name)}（${esc(info.family)}）您好。${info.reset ? '设置新密码后旧密码作废。' : '设置登录名和密码，以后用它登录查看进度、打针日历、上传文件。'}</div></div>
    <label class="field"><span>登录名（邮箱或手机号）</span><input class="input" name="login" value="${esc(info.login || '')}" autocomplete="username" required></label>
    <label class="field"><span>密码（至少 8 位，要有字母和数字）</span><input class="input" type="password" name="password" autocomplete="new-password" required></label>
    <label class="field"><span>再输一次</span><input class="input" type="password" name="password2" autocomplete="new-password" required></label>
    <button class="btn" style="justify-content:center">${info.reset ? '保存新密码' : '开通'}</button></div></form>`);
  root().querySelector('#f').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.password.value !== f.password2.value) return toast('两次密码不一样', true);
    try {
      await api.post(`/portal/invite/${encodeURIComponent(token)}`, { login: f.login.value, password: f.password.value });
      toast(info.reset ? '密码已更新' : '开通成功');
      nav('/portal');
    } catch (err) { toast(err.message, true); }
  };
}

// 捐献者开通页：英文为主，西语附在下面
function donorInvite(token, info) {
  root().innerHTML = frame(`<form class="portal-auth card" id="f"><div class="bd stack">
    <div><div class="eyebrow">${info.reset ? 'Reset password · Restablecer contraseña' : 'Welcome · Bienvenida'}</div><h2>${info.reset ? 'Set a new password' : 'Activate your Donor Portal'}</h2>
      <div class="small muted">Hi ${esc(info.name)} (<span class="code">${esc(info.donor_code || '')}</span>). Choose a login and password to see your schedule, medications and upload documents.<br>
      Elija usuario y contraseña para ver su agenda, medicamentos y subir documentos.</div></div>
    <label class="field"><span>Login (email or phone) · Usuario</span><input class="input" name="login" value="${esc(info.login || '')}" autocomplete="username" required></label>
    <label class="field"><span>Password (8+ characters, letters and numbers) · Contraseña</span><input class="input" type="password" name="password" autocomplete="new-password" required></label>
    <label class="field"><span>Repeat password · Repetir</span><input class="input" type="password" name="password2" autocomplete="new-password" required></label>
    <button class="btn" style="justify-content:center">${info.reset ? 'Save · Guardar' : 'Activate · Activar'}</button></div></form>`);
  root().querySelector('#f').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.password.value !== f.password2.value) return toast('Passwords do not match · Las contraseñas no coinciden', true);
    try { await api.post(`/portal/invite/${encodeURIComponent(token)}`, { login: f.login.value, password: f.password.value }); toast('OK ✓'); nav('/portal'); } catch (err) { toast(err.message, true); }
  };
}

function loginPage(recruitUrl) {
  root().innerHTML = frame(`<form class="portal-auth card" id="f"><div class="bd stack">
    <div><div class="eyebrow">Client &amp; Donor Sign-in</div><h2>客户 / 捐献者登录</h2><div class="small muted">第一次使用请点客服发给您的链接开通。忘记密码请联系客服发重设链接。<br>Donors: use the link your coordinator sent to activate. Donantes: use el enlace que le envió su coordinadora.</div></div>
    <label class="field"><span>登录名 · Login</span><input class="input" name="login" autocomplete="username" required></label>
    <label class="field"><span>密码 · Password</span><input class="input" type="password" name="password" autocomplete="current-password" required></label>
    <button class="btn" style="justify-content:center">登录 · Sign in</button>
    ${window.MQ_DEMO ? '<div class="notice gold-note" style="margin:0">在线演示：客户账号 <b>demo</b> / <b>meqilin2026</b>（登录后看"捐卵者库"）</div>' : ''}
    ${recruitUrl ? `<div class="notice" style="margin:0">Applied to be a donor on <b>${esc(recruitUrl.replace(/^https?:\/\//, ''))}</b>? <a href="${esc(recruitUrl)}/portal/login" data-ext>Sign in there</a> — your donor portal opens from your application, no second password.</div>` : ''}
    <div class="small muted">员工请走 <a href="/ivf">员工系统</a>。</div></div></form>`);
  root().querySelector('#f').onsubmit = async (e) => {
    e.preventDefault();
    try { await api.post('/portal/login', { login: e.target.login.value, password: e.target.password.value }); render(); } catch (err) { toast(err.message, true); }
  };
}

let tab = 'progress';
async function home(me) {
  const [h, d] = await Promise.all([api.get('/portal/home'), api.get('/portal/doses')]);
  const n = personNames(h.me);
  const todo = h.cases.flatMap((c) => c.steps.filter((s) => s.mine && s.missing.length).map((s) => ({ ...s, case: c })));
  const upcoming = d.doses.filter((x) => x.on_date >= d.today && x.status === 'planned');
  const tabs = [['progress', '进度'], ['meds', `打针日历${upcoming.length ? ` · ${upcoming.length}` : ''}`], ['upload', `要传的文件${todo.length ? ` · ${todo.length}` : ''}`], ['donors', '捐献者库'], ['meet', '会议'], ['me', '我的资料']];
  root().innerHTML = frame(`<div class="portal-main">
    <div><h1 style="font-size:24px">${esc(n.zh)} ${n.en ? `<span class="muted" style="font-size:16px">${esc(n.en)}</span>` : ''}</h1>
      <div class="small muted">${esc(h.account.family_name)} · 客户编号 <span class="code">${esc(h.account.client_code)}</span>${h.people.length > 1 ? ' · 每位家庭成员各自一个账号，这里只显示您自己的打针和要传的文件' : ''}</div></div>
    <div class="seg portal-tabs">${tabs.map(([k, l]) => `<button data-t="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div id="pv"></div></div>`, me);
  root().querySelector('#p-logout').onclick = async () => { await api.post('/portal/logout'); render(); };
  root().querySelector('.portal-tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) { tab = b.dataset.t; home(me); } };
  const pv = root().querySelector('#pv');
  const again = () => home(me);
  if (tab === 'progress') pv.innerHTML = progress(h);
  if (tab === 'meds') meds(pv, d, h.me, again);
  if (tab === 'upload') uploads(pv, h, todo, again);
  if (tab === 'donors') library(pv).catch((err) => toast(err.message, true));
  if (tab === 'meet') meetings(pv, again).catch((err) => toast(err.message, true));
  if (tab === 'me') profile(pv, h.me, again);
}

function progress(h) {
  return h.cases.map((c) => {
    const steps = c.steps;
    const stages = [...new Set(steps.map((s) => s.stage))];
    const done = steps.filter((s) => s.status !== 'todo').length;
    return `<div class="card"><div class="hd"><div><div class="eyebrow">${esc(c.type_name || '')}</div><h2><span class="code">${esc(c.code)}</span></h2></div>
      <span class="pill">${esc(STATUS_ZH[c.status] || c.status)}</span></div><div class="bd stack">
      <div class="small muted">${esc(c.clinic || '')} · 进度 ${done}/${steps.length}</div>
      ${c.updates?.length ? `<div class="updates"><b class="small">最新进展</b>${c.updates.slice(0, 8).map((u) => `<div class="update-row"><span class="muted small">${esc(fmtDate(u.created_at))}</span>
        <span class="grow">${esc(u.text)}${u.document_id ? ` <a href="/api/portal/documents/${u.document_id}" target="_blank">⎙ ${esc(u.file || '文件')}</a>` : ''}</span></div>`).join('')}</div>` : ''}<div class="progress"><i style="width:${steps.length ? (done / steps.length) * 100 : 0}%"></i></div>
      <div class="stack small">${stages.map((st) => { const ss = steps.filter((s) => s.stage === st); if (!ss.length) return ''; const dn = ss.filter((s) => s.status !== 'todo').length;
        return `<div class="row"><b style="min-width:80px">${esc(STAGE_ZH[st] || st)}</b><span class="grow muted">${ss.map((s) => `${s.status === 'done' ? '✓' : s.status === 'na' ? '–' : '○'} ${esc(s.name)}`).slice(0, 8).join('　')}</span><span class="pill ${dn === ss.length ? '' : 'grey'}">${dn}/${ss.length}</span></div>`; }).join('')}</div>
    </div></div>`;
  }).join('') || '<div class="empty card">还没有案例</div>';
}

function meds(pv, d, me, again) {
  const groups = groupDosesByDay(d.doses);
  pv.innerHTML = `<div class="card"><div class="hd"><h2>我的打针日历</h2><span class="muted small">时间按诊所当地时间，括号里是北京时间。打完请拍照或录视频上传。</span></div>
    ${groups.map((g) => `<div class="p-day ${g.day === d.today ? 'today' : ''}">${fmtDate(g.day)}${g.day === d.today ? ' · 今天' : ''}<span class="grow"></span>
        <button class="btn sm ghost" data-copy="${esc(g.key)}">⧉ 复制当天用药</button></div>
      ${g.doses.map((x) => `<div class="p-dose ${x.proofs?.length ? 'proof' : ''}"><div class="grow"><b>${esc(doseWhat(x))}</b><div class="small muted">${esc(doseWhen(x))}${x.notes ? ` · ${esc(x.notes)}` : ''}</div>
          ${x.proofs?.length ? `<div class="small">${x.proofs.map((f) => `<a href="/api/portal/documents/${f.id}" target="_blank">${/^video/.test(f.mime) ? '▶' : '▣'} 已上传</a>`).join(' ')}</div>` : ''}</div>
        ${x.proofs?.length ? '<span class="pill green">✓ 已上传</span>' : x.status === 'done' ? '<span class="pill">已打</span>' : x.status === 'missed' ? '<span class="pill red">漏打</span>' : ''}
        <button class="btn sm ${x.proofs?.length ? 'ghost' : ''}" data-up="${x.id}">⬆ ${x.proofs?.length ? '再传' : '上传照片 / 视频'}</button></div>`).join('')}`).join('')
      || '<div class="empty">还没有用药安排</div>'}</div>`;
  pv.onclick = async (e) => {
    const c = e.target.closest('[data-copy]'); const u = e.target.closest('[data-up]');
    try {
      if (c) await copy(dayCopyText(groups.find((g) => g.key === c.dataset.copy).doses, me));
      if (u) {
        const file = await pickFile('image/*,video/*'); if (!file) return;
        if (!/^(image|video)\//.test(file.type)) return toast('只能上传照片或视频', true);
        const form = new FormData(); form.append('file', file);
        u.disabled = true; u.textContent = '上传中…';
        await api.upload(`/portal/doses/${u.dataset.up}/proof`, form);
        toast('已上传，谢谢！'); again();
      }
    } catch (err) { toast(err.message, true); }
  };
}

function uploads(pv, h, todo, again) {
  const recent = h.cases.flatMap((c) => c.uploads.map((u) => ({ ...u, code: c.code })));
  pv.innerHTML = `<div class="card"><div class="hd"><h2>需要您传的文件</h2><span class="muted small">传上来后客服核对再归档</span></div><div class="list">
    ${todo.map((s) => `<div class="item"><div class="grow"><b>${esc(s.name)}</b><div class="small muted"><span class="code">${esc(s.case.code)}</span>${s.due_at ? ` · ${fmtDate(String(s.due_at).slice(0, 10))} 前` : ''}</div>
      <div class="row wrap small" style="gap:6px;margin-top:4px">${s.missing.map((m) => `<button class="btn sm ghost" data-case="${s.case.id}" data-label="${esc(m)}">⬆ ${esc(m)}</button>`).join('')}</div></div></div>`).join('')
      || '<div class="empty">现在没有要传的 ✓</div>'}</div></div>
    <div class="card"><div class="hd"><h2>其他文件</h2>${h.cases.length ? `<button class="btn sm ghost" data-case="${h.cases[0].id}" data-label="">⬆ 传一个文件</button>` : ''}</div><div class="list">
      ${recent.map((u) => `<div class="item small"><span class="code">${esc(u.code)}</span><span class="grow">${esc(u.label)} <span class="muted">${esc(u.original_name)}</span></span><span class="pill ${u.status === 'unfiled' ? 'amber' : ''}">${u.status === 'unfiled' ? '客服核对中' : '已归档'}</span></div>`).join('') || '<div class="empty">还没有上传过</div>'}</div></div>`;
  pv.onclick = async (e) => {
    const b = e.target.closest('[data-case]'); if (!b) return;
    const file = await pickFile(); if (!file) return;
    const form = new FormData(); form.append('file', file); form.append('label', b.dataset.label || file.name);
    try { b.disabled = true; await api.upload(`/portal/cases/${b.dataset.case}/upload`, form); toast('已上传，客服会核对'); again(); } catch (err) { toast(err.message, true); b.disabled = false; }
  };
}

// 会议：客服排好的会议（点链接进会），自己提的约会议请求（客服确认时间后排上）
const REQ_ZH = { ...INQUIRY_STATUS, new: '等客服确认', contacted: '客服在确认时间', converted: '等客服确认' };
async function meetings(pv, again) {
  const r = await api.get('/portal/meetings');
  let tz = 'Asia/Shanghai';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || tz; } catch { /* 用北京时间 */ }
  const when = (iso, z) => `${fmt(iso, z)}${z !== 'Asia/Shanghai' ? `（北京 ${fmt(iso, 'Asia/Shanghai', { week: false })}）` : ''}`;
  pv.innerHTML = `<div class="card"><div class="hd"><h2>已排的会议</h2><span class="muted small">通话会录像并生成文字记录，方便之后查</span></div><div class="list">
    ${r.meetings.map((m) => `<div class="item"><div class="grow"><b>${esc(m.topic)}</b><div class="small muted">${esc(when(m.starts_at, m.timezone))} · ${m.duration_min} 分钟${m.passcode ? ` · 密码 ${esc(m.passcode)}` : ''}</div></div>
      ${m.join_url ? `<a class="btn sm" href="${esc(m.join_url)}" target="_blank" rel="noopener">▶ 进入会议</a>` : ''}</div>`).join('') || '<div class="empty">还没有排好的会议</div>'}</div></div>
    <form class="card" id="mf"><div class="hd"><h2>约一次会议</h2><span class="muted small">直接选顾问的空闲时间，约好后链接会出现在上面</span></div><div class="bd stack">
      <label class="field"><span>想聊什么</span><input class="input" name="topic" maxlength="200" placeholder="比如：看一下检查结果、下一步怎么安排" required></label>
      <div class="grid g2"><label class="field"><span>方式</span><select class="input" name="method">${MEETING_METHODS.map((k) => `<option value="${k}" ${k === 'wechat' ? 'selected' : ''}>${esc(METHOD_ZH[k])}</option>`).join('')}</select></label>
        <div class="field"><span>时区（按您的手机 / 电脑）</span><input type="hidden" name="tz" value="${esc(tz)}"><div class="input tz-show">${esc(tzLabel(tz))}</div></div></div>
      <div class="field"><span>选一个顾问有空的时间 <small class="muted">已换算成您的时区，每次约 30 分钟。</small></span><div class="slots" id="m-slots"><div class="muted">正在加载顾问的空闲时间…</div></div></div>
      <details class="small"><summary>这些时间都不合适？自己提时间</summary><div class="grid g3" style="margin-top:8px">${[0, 1, 2].map((i) => `<input class="input" type="datetime-local" name="slot${i}" step="900">`).join('')}</div></details>
      <label class="row small" style="gap:6px"><input type="checkbox" name="any_time"> 什么时候都行，客服来约</label>
      <div><button class="btn">提交</button></div></div></form>
    ${r.requests.length ? `<div class="card"><div class="hd"><h2>我提过的请求</h2></div><div class="list">${r.requests.map((q) => `<div class="item small"><span class="code">${esc(q.ref)}</span>
      <span class="grow">${esc(q.meeting?.topic || '')} · ${esc(METHOD_ZH[q.meeting?.method] || '')}${(q.meeting?.slots || []).length ? ` · ${q.meeting.slots.map((s) => esc(when(s, q.meeting.timezone || tz))).join(' / ')}` : ''}</span>
      <span class="pill ${q.status === 'scheduled' ? 'green' : q.status === 'closed' ? 'grey' : 'amber'}">${esc(REQ_ZH[q.status] || q.status)}</span></div>`).join('')}</div></div>` : ''}`;
  const f = pv.querySelector('#mf');
  let pick = null;
  api.get('/public/slots').then((x) => { pick = slotPicker(pv.querySelector('#m-slots'), x.slots, { tz, noSlots: '最近两周顾问的时间都约满了，请自己提时间或勾"什么时候都行"。' }); }).catch(() => {});
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const slots = [0, 1, 2].map((i) => f[`slot${i}`].value).filter(Boolean).map((v) => zonedToIso(v, f.tz.value));
      const slotAt = f.any_time.checked || slots.length ? null : pick?.get();
      const res = await api.post('/portal/meeting-request', { topic: f.topic.value, method: f.method.value, timezone: f.tz.value, any_time: f.any_time.checked, slots, slot_at: slotAt || undefined });
      toast(res.slot_at ? `已约好 ${fmt(res.slot_at, f.tz.value)}，会议链接稍后出现在上面` : '已提交，客服会尽快确认'); again();
    } catch (err) { toast(err.message, true); }
  };
}

function profile(pv, p, again) {
  const n = personNames(p);
  pv.innerHTML = `<form class="card" id="pf"><div class="hd"><h2>我的资料</h2><span class="muted small">姓名、身份信息要改请联系客服</span></div><div class="bd stack">
    <div class="grid g2"><div><div class="muted small">中文姓名</div>${esc(n.zh)}</div><div><div class="muted small">英文名（护照）</div>${esc(n.en || '—')}</div></div>
    <div class="grid g2">
      <label class="field"><span>微信</span><input class="input" name="wechat" value="${esc(p.wechat || '')}"></label>
      <label class="field"><span>邮箱</span><input class="input" name="email" type="email" value="${esc(p.email || '')}"></label></div>
    <div class="grid g2">${phoneField('phone', '电话', p.phone)}${phoneField('whatsapp', 'WhatsApp', p.whatsapp)}</div>
    ${addressFields('a_', p.address, { title: '住址' })}
    <div class="grid g2"><div class="field"><span>沟通语言 <span class="muted small">可多选</span></span>${langPick('language', langsOf(p).length ? langsOf(p) : ['zh'])}</div>
      <div class="field"><span>打针微信提醒</span><label class="row small" style="padding:8px 0;gap:6px"><input type="checkbox" name="remind" ${p.remind ? 'checked' : ''}> 提前
        <select class="input sm" name="remind_lead_min" style="width:auto">${[0, 15, 30, 60, 90, 120, 180].map((m) => `<option value="${m}" ${Number(p.remind_lead_min) === m ? 'selected' : ''}>${m >= 60 ? `${m / 60} 小时` : `${m} 分钟`}</option>`).join('')}</select> 提醒我</label></div></div>
    <div><button class="btn">保存</button></div></div></form>`;
  bindAddresses(pv);
  pv.querySelector('#pf').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api.patch('/portal/me', { wechat: f.wechat.value, email: f.email.value, phone: readPhone(f, 'phone'), whatsapp: readPhone(f, 'whatsapp'),
        address: readAddress(f, 'a_'), language: f.language.value, remind: f.remind.checked, remind_lead_min: Number(f.remind_lead_min.value) });
      toast('已保存'); again();
    } catch (err) { toast(err.message, true); }
  };
  void LANGUAGES;
}
