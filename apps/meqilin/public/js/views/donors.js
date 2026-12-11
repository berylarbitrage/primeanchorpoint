// donor 门户：招募漏斗、捐献者库、捐献者档案、周期详情；ivf 门户：捐献者目录（去身份化）。
import { api } from '../api.js';
import { can } from '../session.js';
import { esc, dual, fmt, fmtDate, money, toast, modal, opts } from '../ui.js';
import { DONOR_STATUS, CYCLE_STATUS, ALL_CATEGORIES, PROFILE_FIELDS } from '../categories.js';
import { RECRUIT_LABELS } from '../recruit.js';
import { renderSteps, bindSteps } from './steps.js';
import { renderMailPanel } from './mail.js';
import { renderMedsPanel } from './meds.js';
import { renderCallsPanel } from './calls.js';
import { portalStatus, inviteModal } from './people-form.js';
import { COUNTRY_NAMES, LANGUAGES, prettyPhone, whatsappLink, formatAddress, langsOf, langNames } from '../intl.js';
import { phoneField, readPhone, addressFields, readAddress, bindAddresses, langPick, nameFields } from './fields.js';

/** 捐献者真实身份表单：名 / 姓分开、电话和 WhatsApp 带区号、地址分字段 */
const identityFields = (idn = {}, country = 'US', language = 'en') => `
  ${nameFields(idn, { prefix: 'i_', zh: false })}
  <div class="grid g4">
    ${phoneField('i_phone', '电话', idn.phone, { country })}
    ${phoneField('i_whatsapp', 'WhatsApp', idn.whatsapp, { country })}
    <label class="field"><span>邮箱</span><input class="input" name="i_email" value="${esc(idn.email || '')}"></label>
    <div class="field" style="grid-column:1/-1"><span>沟通语言 <span class="muted small">可多选，先点的是主要语言</span></span>${langPick('language', language)}</div></div>
  ${addressFields('i_addr_', idn.addr, { country, title: '住址' })}`;
const readIdentity = (f) => {
  const addr = readAddress(f, 'i_addr_');
  return { first_name: f.i_first_name.value, last_name: f.i_last_name.value, phone: readPhone(f, 'i_phone') || '', whatsapp: readPhone(f, 'i_whatsapp') || '',
    email: f.i_email.value, addr, language: f.language.value, country: addr?.country };
};

const kindPill = (k) => `<span class="pill ${k === 'egg' ? 'gold' : 'blue'}">${k === 'egg' ? '卵' : '精'}</span>`;
const dStatus = (s) => `<span class="pill ${s === 'Candidate' ? '' : s === 'Active Donor' ? 'gold' : ['Disqualified', 'Paused', 'Retired'].includes(s) ? 'red' : 'grey'}">${esc(DONOR_STATUS[s] || s)}</span>`;
const attrs = (p, kind) => [
  ['年龄', p.age], ['身高', p.height_cm && `${p.height_cm} cm`], ['体重', p.weight_kg && `${p.weight_kg} kg`], ['BMI', p.bmi], ['血型', p.blood], ['学历', p.education], ['学校', p.school], ['职业', p.occupation], ['族裔', p.ethnicity],
  ['眼 / 发', (p.eyes || p.hair) && `${p.eyes || '—'} / ${p.hair || '—'}`],
  ...(kind === 'sperm' ? [['活力', p.motility], ['密度', p.count]] : [['AMH', p.amh], ['AFC', p.afc]]),
].filter(([, v]) => v).map(([k, v]) => `<span class="k">${k}</span><span>${esc(v)}</span>`).join('');

// ───────── 捐献者档案表单（去身份化：客户在目录里看到）和对接人 ─────────
const profileFields = (p = {}, kind = 'egg') => `<div class="grid g3">${PROFILE_FIELDS.filter((f) => !f.kind || f.kind === kind).filter((f) => f.type !== 'textarea').map((f) => `<label class="field" data-kind="${f.kind || ''}"><span>${esc(f.label)}</span>${
  f.type === 'select' ? `<select class="input" name="p_${f.k}"><option value=""></option>${f.options.map((o) => `<option${p[f.k] === o ? ' selected' : ''}>${esc(o)}</option>`).join('')}${p[f.k] && !f.options.includes(p[f.k]) ? `<option selected>${esc(p[f.k])}</option>` : ''}</select>`
  : `<input class="input" name="p_${f.k}" type="${f.type === 'number' ? 'number' : 'text'}"${f.step ? ` step="${f.step}"` : ''} value="${esc(p[f.k] ?? '')}"${f.hint ? ` placeholder="${esc(f.hint)}"` : ''}>`}</label>`).join('')}</div>
  ${PROFILE_FIELDS.filter((f) => f.type === 'textarea').map((f) => `<label class="field"><span>${esc(f.label)}</span><textarea class="input" name="p_${f.k}" rows="3">${esc(p[f.k] || '')}</textarea></label>`).join('')}`;
const readProfile = (f) => Object.fromEntries(PROFILE_FIELDS.filter((x) => f[`p_${x.k}`]).map((x) => [x.k, f[`p_${x.k}`].value]));
/** 对接人下拉：只列开了这一类"对接"权限的员工，带上她们正在对接几位 */
async function ownerSelect(kind, cur) {
  const list = await api.get(`/donor-coordinators?kind=${kind}`).catch(() => []);
  return `<select class="input" name="owner_id"><option value="">（暂不指定）</option>${list.map((u) => `<option value="${u.id}"${u.id === cur ? ' selected' : ''}>${esc(u.display_name)} · 对接中 ${u.active_donors}</option>`).join('')}</select>`;
}

// ───────── ivf：捐献者目录 ─────────
export async function renderCatalog(view, _p, ctx) {
  ctx.crumbs('ivf.meqilin', '捐献者目录');
  const list = await api.get('/catalog?kind=all');
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Donor Catalog</div><h1>捐献者目录</h1>
    <div class="sub">从 donor 库读取已上架的捐献者，只显示编号和去身份化资料。捐卵者和捐精者都在这里。客户在客户门户的"捐献者库"里也能看（去身份化）、收藏，收藏的客户编号显示在卡片下面。到案例详情的"匹配"里给客户选定。</div></div></div>
    <div class="dcards">${list.map((x) => `<div class="dcard"><div class="ph"><span class="code">${esc(x.code)}</span><span class="k">${kindPill(x.kind)} ${x.proven ? `<span class="pill gold">Proven · ${x.cycles_done} 次</span>` : '<span class="pill outline" style="color:#fff">首次</span>'}</span></div>
      <div class="bd"><div class="attrs">${attrs(x.profile, x.kind)}<span class="k">地区</span><span>${esc(x.region || '')}</span><span class="k">报价</span><span>${money(x.fee_cents)}</span></div>
      ${x.favorited_by?.length ? `<div class="small" style="margin-top:8px">♥ 客户收藏：${x.favorited_by.map((c) => `<span class="code">${esc(c)}</span>`).join(' ')}</div>` : ''}</div></div>`).join('') || '<div class="empty">目前没有上架的捐献者</div>'}</div>`;
}

// ───────── 招募漏斗 ─────────
// 和招募网站后台的状态一一对应（括号里是招募网站的状态）
const FUNNEL_COLS = [['lead', '预审（New / Contacted）'], ['application', '完整申请（Full app pending / submitted）'], ['interview', '视频面试（Screening）'], ['aspirant', 'Aspirant · 建档中'], ['candidate', 'Candidate（Active / Matched）']];
export const recruitPill = (st) => (st ? `<span class="pill outline tiny" title="美麒麟招募网站上的状态">招募网站 · ${esc(RECRUIT_LABELS[st] || st)}</span>` : '');
export async function renderFunnel(view, _p, ctx) {
  ctx.crumbs('donor.meqilin', '招募漏斗');
  const rows = await api.get('/funnel');
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Recruiting</div><h1>招募漏斗</h1><div class="sub">线索 → 预审 → 完整申请 → 视频面试 → Aspirant → Candidate。和美麒麟招募网站同步：那边交预审、改状态，这边自动建档、往前推。</div></div>
    <div class="actions">${can('donor.create') ? '<button class="btn" id="new-donor">＋ 新建捐献者档案</button>' : ''}</div></div>
    <div class="board">${FUNNEL_COLS.map(([k, name]) => {
      const list = rows.filter((r) => r.funnel_stage === k || (k === 'lead' && r.funnel_stage === 'prescreen'));
      return `<div class="col"><h3>${name}<span class="n">${list.length}</span></h3>${list.map((r) => `<div class="kcard" data-href="/donor/donors/${r.id}">
        <div class="t"><span class="code">${esc(r.code)}</span>${kindPill(r.kind)}${dStatus(r.status)}${recruitPill(r.recruit_status)}</div>
        <div class="nm">${esc(r.legal_name || '')} · ${esc(r.region || '')} · ${esc(r.profile.age || '')} 岁</div>
        <div class="nx">${r.next_step ? `下一步：${esc(r.next_step)}` : '<span class="muted">建档完成</span>'} · 对接：${r.owner_name ? esc(r.owner_name) : '<span style="color:var(--red)">未分配</span>'}</div></div>`).join('')}</div>`;
    }).join('')}</div>`;
  view.addEventListener('click', (e) => { const h = e.target.closest('[data-href]'); if (h) ctx.nav(h.dataset.href); });
  const nb = view.querySelector('#new-donor');
  if (nb) nb.onclick = async () => {
    const owners = { egg: await ownerSelect('egg', ctx.me.id), sperm: await ownerSelect('sperm', ctx.me.id) };
    const { el } = modal({ title: '新建捐献者档案', submit: '建档', wide: true,
      body: `<div class="stack"><div class="grid g3"><label class="field"><span>类型</span><select class="input" name="kind">${opts({ egg: '捐卵', sperm: '捐精' })}</select></label>
        <label class="field"><span>对接人</span><span id="owner-box">${owners.egg}</span></label>
        <div class="field"><span>编号</span><div class="small muted" style="padding-top:8px">保存后生成 D-国家-日期-序号</div></div></div>
        <h3>档案（客户在目录里看到，不含真实身份）</h3><div id="prof-box">${profileFields({}, 'egg')}</div>
        <h3>真实身份</h3>
        <div class="small muted">真实身份只有捐献者团队能看；客户只看到编号和去身份化资料。地址的国家决定编号里的国家代码。</div>
        ${identityFields({}, 'US', 'en')}
        <div class="muted small">招募网站上交的预审会自动进来，不用手抄；这里只建网站以外来的线索。</div></div>`,
      onSubmit: async (f) => {
        const idn = readIdentity(f);
        if (!idn.first_name.trim() || !idn.last_name.trim()) { toast('名和姓都要填', true); return false; }
        const d = await api.post('/donors', { kind: f.kind.value, ...idn, region: idn.addr?.state || '', profile: readProfile(f), owner_id: f.owner_id.value || null });
        toast(`已建档 ${d.code}`); ctx.nav(`/donor/donors/${d.id}`);
      } });
    bindAddresses(el);
    el.querySelector('[name=kind]').onchange = (e) => {
      const keep = readProfile(el.querySelector('form') || el);
      el.querySelector('#owner-box').innerHTML = owners[e.target.value];
      el.querySelector('#prof-box').innerHTML = profileFields(keep, e.target.value);
    };
  };
}

// ───────── 捐献者库 ─────────
export async function renderLibrary(view, _p, ctx) {
  ctx.crumbs('donor.meqilin', '捐献者库');
  const state = { kind: '', status: '', q: '', owner: '' };
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Donor Masterlist</div><h1>捐献者库</h1><div class="sub">所有捐献者；真实姓名只在 donor 门户显示</div></div></div>
    <div class="filters"><select class="input" id="f-kind"><option value="">卵 + 精</option>${opts({ egg: '捐卵', sperm: '捐精' })}</select>
      <select class="input" id="f-status"><option value="">全部状态</option>${opts(DONOR_STATUS)}</select>
      <select class="input" id="f-owner"><option value="">全部对接人</option><option value="${ctx.me.id}">我对接的</option><option value="none">未分配</option></select>
      <input class="input" id="f-q" placeholder="搜编号、学历、族裔…" style="width:220px"></div>
    <div class="card"><table class="tbl"><thead><tr><th>编号</th><th>类型</th><th>姓名</th><th>年龄</th><th>身高</th><th>血型</th><th>学历</th><th>AMH / 精液</th><th>状态</th><th>对接人</th><th>周期</th><th>上架</th></tr></thead><tbody id="rows"></tbody></table></div>`;
  const draw = async () => {
    const rows = await api.get(`/donors?${new URLSearchParams(Object.fromEntries(Object.entries(state).filter(([, v]) => v)))}`);
    view.querySelector('#rows').innerHTML = rows.map((r) => `<tr class="click" data-href="/donor/donors/${r.id}"><td class="code">${esc(r.code)}</td><td>${kindPill(r.kind)}</td>
      <td>${esc(r.legal_name || '')}</td><td>${esc(r.profile.age || '')}</td><td>${esc(r.profile.height_cm || '')}</td><td>${esc(r.profile.blood || '')}</td><td class="small">${esc(r.profile.education || '')}</td>
      <td>${esc(r.kind === 'egg' ? r.profile.amh || '' : r.profile.motility || '')}</td><td>${dStatus(r.status)}${r.proven ? ' <span class="pill gold">Proven</span>' : ''}</td><td class="small">${r.owner_name ? esc(r.owner_name) : '<span class="muted">未分配</span>'}</td>
      <td class="small">${r.cycles_done} 次${r.active_cycle ? ` · 进行中 ${esc(r.active_cycle)}` : ''}</td><td>${r.listed ? '✓' : ''}</td></tr>`).join('') || '<tr><td colspan="12" class="empty">没有符合条件的</td></tr>';
  };
  view.querySelector('#f-kind').onchange = (e) => { state.kind = e.target.value; draw(); };
  view.querySelector('#f-status').onchange = (e) => { state.status = e.target.value; draw(); };
  view.querySelector('#f-owner').onchange = (e) => { state.owner = e.target.value; draw(); };
  view.querySelector('#f-q').oninput = (e) => { state.q = e.target.value.trim(); clearTimeout(state.t); state.t = setTimeout(draw, 250); };
  view.addEventListener('click', (e) => { const h = e.target.closest('[data-href]'); if (h) ctx.nav(h.dataset.href); });
  await draw();
}

// ───────── 捐献者档案 ─────────
const DONOR_FLOW = ['Lead', 'Qualified', 'Aspirant', 'Candidate', 'Active Donor'];
export async function renderDonor(view, [id], ctx) {
  const d = await api.get(`/donors/${id}`);
  const x = d.donor;
  ctx.crumbs('donor.meqilin', '<a href="/donor/donors">捐献者库</a>', esc(x.code));
  const reload = async () => { const y = window.scrollY; await renderDonor(view, [id], ctx); window.scrollTo(0, y); };
  const cur = DONOR_FLOW.indexOf(x.status);
  const root = document.createElement('div');
  root.innerHTML = `
  <div class="card" style="margin-bottom:18px"><div class="summary">
    <div class="who"><div class="eyebrow">${x.kind === 'egg' ? 'Egg Donor' : 'Sperm Donor'}</div><div class="code">${esc(x.code)}</div>
      <div class="name">${d.identity ? (d.identity.first_name ? `${esc(d.identity.first_name)} <b>${esc(d.identity.last_name || '')}</b>` : esc(d.identity.legal_name)) : '（身份不可见）'}</div><div class="small muted">${esc(x.region || '')} · 已完成 ${x.cycles_done} 个周期</div></div>
    <div><div class="k">状态</div><div class="v">${dStatus(x.status)} ${d.recruit?.url ? `<a href="${esc(d.recruit.url)}" target="_blank" rel="noopener" data-sso title="在招募后台打开这个申请（直接登录）">${recruitPill(x.recruit_status)} ↗</a>` : recruitPill(x.recruit_status)} ${x.proven ? '<span class="pill gold">Proven</span>' : ''}</div><div class="k" style="margin-top:10px">目录</div><div class="v small">${x.listed ? '已上架' : '未上架'}</div></div>
    <div class="grow" style="grid-column: span 2"><div class="k">档案（客户看到的去身份化部分）${can('donor.edit') ? ' <button class="btn link sm" id="edit-profile">编辑档案</button>' : ''}</div><div class="attrs" style="margin-top:6px">${attrs(x.profile, x.kind) || '<span class="muted">还没填</span>'}</div>
      ${x.profile.bio ? `<div class="small" style="margin-top:6px">${esc(x.profile.bio)}</div>` : ''}
      <div class="k" style="margin-top:10px">对接人</div><div class="v small">${d.owner ? esc(d.owner.display_name) : '<span style="color:var(--red)">未分配</span>'}${can('donor.edit') ? ' <button class="btn link sm" id="edit-owner">换人</button>' : ''}${x.fee_cents ? ` · 报价 ${money(x.fee_cents)}` : ''}</div></div>
    <div><div class="k">身份（敏感）${d.identity ? ' <button class="btn link sm" id="edit-identity">编辑</button>' : ''}</div><div class="v small">${d.identity ? [
      d.identity.phone && `<a href="tel:${esc(d.identity.phone.replace(/\s/g, ''))}">${esc(prettyPhone(d.identity.phone))}</a>`,
      d.identity.whatsapp && `<a href="${esc(whatsappLink(d.identity.whatsapp))}" target="_blank" rel="noopener">WhatsApp ${esc(prettyPhone(d.identity.whatsapp))}</a>`,
      d.identity.email && esc(d.identity.email), d.identity.addr && esc(formatAddress(d.identity.addr)),
      `${esc(COUNTRY_NAMES[x.country] || '')} · ${esc(langNames(langsOf(x)))}`].filter(Boolean).join('<br>') : '—'}</div>
      ${d.identity ? `<div class="k" style="margin-top:10px">捐献者门户</div><div class="v small">${portalStatus(d, '捐献者')}
        <div class="row wrap" style="gap:6px;margin-top:6px"><button class="btn sm ghost" id="donor-invite">${d.portal?.activated_at ? '重设密码链接' : d.portal ? '重新生成链接' : '生成邀请链接'}</button>
        ${d.portal ? `<button class="btn sm ghost" id="donor-portal-active" data-on="${d.portal.active === false ? 1 : 0}">${d.portal.active === false ? '恢复' : '停用'}</button>` : ''}</div></div>` : ''}</div>
  </div><div style="padding:4px 22px 18px"><div class="stepper">${DONOR_FLOW.map((s, i) => `<div class="s ${i < cur ? 'done' : i === cur ? 'cur' : ''}">${esc(DONOR_STATUS[s])}<span class="en">${s}</span></div>`).join('')}</div></div></div>
  <div class="grid g-main"><div><h2 style="margin-bottom:10px">建档流程 <span class="muted small" style="font-family:var(--sans);font-weight:400">每人一次 · SOP 第 1–11 步</span></h2>
    <div id="steps">${renderSteps({ steps: d.steps, stages: [['recruit', '招募'], ['onboard', '建档']], tz: 'America/Los_Angeles', me: ctx.me })}</div></div>
  <div class="stack"><div class="card"><div class="hd"><h2>周期历史</h2></div><div class="list">${d.cycles.length ? d.cycles.map((y) => `<a class="item click" href="/donor/cycles/${y.id}">
    <span class="code">${esc(y.code)}</span><div class="grow small">${y.match_target === 'ip' ? `IP 案例 ${esc(y.case_code)}` : y.match_target === 'bank' ? `蛋库 · ${esc(y.bank)}` : '入库'}<div class="muted">${fmtDate(String(y.opened_at).slice(0, 10))} 开始</div></div>
    <span class="pill ${y.status === 'Closed' ? '' : y.status === 'Cancelled' ? 'grey' : 'gold'}">${esc(CYCLE_STATUS[y.status])}</span></a>`).join('') : '<div class="empty">还没有周期</div>'}</div></div>
    <div class="card"><div class="hd"><h2>文件</h2><span class="muted small">${d.docs.length}</span></div><div class="list">${d.docs.slice(0, 12).map((f) => `<a class="item click" href="/api/documents/${f.id}/download" target="_blank"><span class="mono grow small">${esc(f.file_name)}</span>${f.sensitive ? '<span class="pill red tiny">敏感</span>' : ''}</a>`).join('') || '<div class="empty">暂无</div>'}</div></div></div></div>`;
  root.insertAdjacentHTML('beforeend', panels());
  view.replaceChildren(root);
  bindSteps(root.querySelector('#steps'), { me: ctx.me, reload });
  root.querySelector('#edit-identity')?.addEventListener('click', () => {
    const { el: m } = modal({ title: `${x.code} 真实身份`, submit: '保存', wide: true, body: `<div class="stack">${identityFields(d.identity, d.identity.addr?.country || x.country || 'US', langsOf(x).length ? langsOf(x) : ['en'])}</div>`,
      onSubmit: async (f) => { await api.patch(`/donors/${x.id}/identity`, readIdentity(f)); toast('已保存'); reload(); } });
    bindAddresses(m);
  });
  root.querySelector('#edit-profile')?.addEventListener('click', () => modal({ title: `${x.code} 档案`, submit: '保存', wide: true,
    body: `<div class="stack"><div class="small muted">客户在捐献者目录里看到的就是这份（不含姓名、联系方式）。</div>${profileFields(x.profile, x.kind)}
      <div class="grid g3"><label class="field"><span>地区（州）</span><input class="input" name="region" value="${esc(x.region || '')}"></label>
      <label class="field"><span>报价（美元）</span><input class="input" name="fee" type="number" value="${x.fee_cents ? x.fee_cents / 100 : ''}"></label></div></div>`,
    onSubmit: async (f) => { await api.patch(`/donors/${x.id}/profile`, { profile: readProfile(f), region: f.region.value, fee: f.fee.value }); toast('档案已保存'); reload(); } }));
  root.querySelector('#edit-owner')?.addEventListener('click', async () => modal({ title: `${x.code} 对接人`, submit: '保存',
    body: `<div class="stack"><div class="small muted">只列开了"${x.kind === 'sperm' ? '对接捐精者' : '对接捐卵者'}"权限的员工（管理员在"员工与权限"里开）。</div>
      <label class="field"><span>对接人</span>${await ownerSelect(x.kind, d.owner?.id)}</label></div>`,
    onSubmit: async (f) => { await api.patch(`/donors/${x.id}/profile`, { owner_id: f.owner_id.value || null }); toast('已更换对接人'); reload(); } }));
  root.querySelector('#donor-invite')?.addEventListener('click', () => inviteModal({ url: `/donors/${x.id}/invite`, donor: true }, d.identity.email, reload));
  root.querySelector('#donor-portal-active')?.addEventListener('click', async (e) => {
    const on = e.target.dataset.on === '1';
    if (!on && !confirm('停用后这位捐献者马上退出、不能再登录门户。确定？')) return;
    try { await api.patch(`/donors/${x.id}/portal`, { active: on }); toast(on ? '已恢复' : '已停用'); reload(); } catch (err) { toast(err.message, true); }
  });
  mountPanels(root, { donor_id: Number(id) });
}

// 诊所邮件 + 打针日历（捐献者页包含她所有周期的）
const panels = () => `<div class="tabs" id="ptabs" style="margin-top:26px"><button data-p="mail" class="on">邮件（诊所 / 捐献者）</button><button data-p="meds">打针日历</button><button data-p="calls">视频通话</button></div><div id="panel"></div>`;
function mountPanels(root, owner) {
  const el = root.querySelector('#panel');
  const show = (p) => {
    root.querySelectorAll('#ptabs button').forEach((b) => b.classList.toggle('on', b.dataset.p === p));
    el.onclick = null;
    ({ mail: renderMailPanel, meds: renderMedsPanel, calls: renderCallsPanel }[p])(el, owner).catch((e) => toast(e.message, true));
  };
  root.querySelector('#ptabs').onclick = (e) => { const b = e.target.closest('button'); if (b) show(b.dataset.p); };
  show('mail');
}

// ───────── 周期详情 ─────────
export async function renderCycle(view, [id], ctx) {
  const d = await api.get(`/cycles/${id}`);
  const y = d.cycle;
  ctx.crumbs('donor.meqilin', `<a href="/donor/donors/${y.donor_id}">${esc(y.donor_code)}</a>`, `周期 ${esc(y.code)}`);
  const reload = async () => { const s = window.scrollY; await renderCycle(view, [id], ctx); window.scrollTo(0, s); };
  const flow = y.kind === 'egg' ? ['Proposed', 'Matched', 'Cleared', 'In Cycle', 'Retrieved', 'Closed'] : ['Proposed', 'Collecting', 'Quarantine', 'Released', 'Closed'];
  const cur = flow.indexOf(y.status);
  const stages = d.stages.filter(([k]) => d.steps.some((s) => s.stage === k));
  const root = document.createElement('div');
  root.innerHTML = `
  <div class="card" style="margin-bottom:18px"><div class="summary">
    <div class="who"><div class="eyebrow">${y.kind === 'egg' ? 'Egg Cycle' : 'Sperm Cycle'}</div><div class="code">${esc(y.code)}</div>
      <div class="name"><a href="/donor/donors/${y.donor_id}">捐献者 ${esc(y.donor_code)}</a></div></div>
    <div><div class="k">匹配对象</div><div class="v">${y.match_target === 'ip' ? `<a href="/ivf/cases/${y.case_id}" class="code">${esc(y.case_code)}</a> <span class="tag-side ivf">ivf</span>` : y.match_target === 'bank' ? esc(y.bank) : '捐精入库'}</div>
      ${y.match_target === 'ip' ? `<div class="small muted">IP 协调员：${esc(y.ip_coordinator || '')}</div><div class="small muted">不显示客户隐私信息</div>` : ''}</div>
    <div><div class="k">诊所</div><div class="v small">${y.clinic_id ? `<a href="/donor/clinics/${y.clinic_id}">${esc(y.clinic)}</a>` : '—'}</div><div class="k" style="margin-top:10px">设置</div><div class="v small">${y.settings.travel === 'yes' ? '需要出行' : y.kind === 'egg' ? '本地' : '—'}</div></div>
    <div><div class="k">状态</div><div class="v"><span class="pill ${y.status === 'Cancelled' ? 'grey' : 'gold'}">${esc(CYCLE_STATUS[y.status])}</span></div></div>
    <div><div class="k">进度 ${d.progress.done}/${d.progress.total}</div><div class="progress" style="margin-top:6px"><i style="width:${(d.progress.done / d.progress.total) * 100}%"></i></div></div>
  </div><div style="padding:4px 22px 18px"><div class="stepper">${flow.map((s, i) => `<div class="s ${i < cur ? 'done' : i === cur ? 'cur' : ''}">${esc(CYCLE_STATUS[s])}<span class="en">${s}</span></div>`).join('')}</div></div></div>
  <div class="grid g-main"><div><div class="muted small" style="margin-bottom:10px">带 <span class="tag-side ivf">ivf</span> 标记的是和客户案例共享的步骤：由 IP 那边勾完自动同步过来，这里只读。</div>
    <div id="steps">${renderSteps({ steps: d.steps, stages, tz: 'America/Los_Angeles', me: ctx.me })}</div></div>
  <div class="stack">
    <div class="card"><div class="hd"><h2>预约</h2></div><div class="list">${d.appts.map((a) => `<div class="item"><div class="grow"><div style="${a.key_day ? 'font-weight:700' : ''}">${esc(a.title)}</div><div class="small">${dual(a.starts_at, a.timezone)}</div></div></div>`).join('') || '<div class="empty">暂无</div>'}</div></div>
    <div class="card"><div class="hd"><h2>补偿与报销</h2></div><div class="list">${d.payments.map((p) => `<div class="item"><div class="grow">${esc(p.label)}<div class="small muted">到期 ${fmtDate(p.due_on)}</div></div><div class="num">${money(p.amount_cents)}<br>${p.paid_on ? '<span class="pill">已付</span>' : '<span class="pill amber">待付</span>'}</div></div>`).join('') || '<div class="empty">暂无</div>'}</div></div>
    ${y.kind === 'sperm' ? `<div class="card"><div class="hd"><h2>精子库存</h2></div><table class="tbl"><thead><tr><th>取精日</th><th class="num">份数</th><th class="num">已分配</th><th>状态</th></tr></thead><tbody>
      ${d.lots.map((l) => `<tr><td>${fmtDate(l.collected_on)}</td><td class="num">${l.vials}</td><td class="num">${l.allocated}</td><td><span class="pill ${l.status === 'quarantine' ? 'amber' : ''}">${{ quarantine: '隔离中', released: '已放行', allocated: '已分配', used: '已使用', discarded: '已销毁' }[l.status]}</span></td></tr>`).join('')}</tbody></table></div>` : ''}
  </div></div>`;
  root.insertAdjacentHTML('beforeend', panels());
  view.replaceChildren(root);
  bindSteps(root.querySelector('#steps'), { me: ctx.me, reload });
  mountPanels(root, { donor_cycle_id: Number(id) });
}
void fmt; void ALL_CATEGORIES;
