// ivf 门户：案例看板、新建案例、案例详情（流程 / 文件 / 沟通 / 财务 / 匹配 / 胚胎）。
import { api } from '../api.js';
import { takeStepTarget } from '../router.js';
import { esc, dual, fmt, fmtDate, money, toast, modal, opts, pickFile } from '../ui.js';
import { CLIENT_SOURCES, CASE_TYPES, CASE_STATUS, CLIENT_CATEGORIES, CHANNELS, COUNTERPARTIES, CYCLE_STATUS } from '../categories.js';
import { renderSteps, bindSteps } from './steps.js';
import { can } from '../session.js';
import { renderMailPanel } from './mail.js';
import { renderMedsPanel } from './meds.js';
import { renderCallsPanel, renderUpdatesPanel } from './calls.js';
import { personCard, readPeople, peopleLine, bindPeople, personContact } from './people-form.js';
import { COUNTRY_NAMES, LANGUAGES, prettyPhone, whatsappLink } from '../intl.js';
import { langPick } from './fields.js';

const STAGE_COLS = [
  ['consult', '咨询签约'], ['testing', '检查'], ['retrieval', '取卵周期'], ['donor_egg', '捐卵'], ['freezing', '冻卵'], ['embryo', '胚胎'],
  ['surrogacy', '代孕'], ['transfer', '移植怀孕'], ['birth', '出生回家'], ['closing', '结案'],
];
const statusPill = (s) => `<span class="pill ${s === 'Lead' ? 'grey' : s === 'Pregnant' ? 'gold' : ['On Hold', 'Withdrawn'].includes(s) ? 'red' : ''}">${esc(CASE_STATUS[s] || s)}</span>`;

/** 诊所的主联系人：一行小字，案例页上直接能看到找谁 */
const primary = (contacts) => {
  const p = (contacts || []).find((x) => x.primary) || contacts?.[0];
  return p ? `<div class="small muted" title="${esc(p.title || '')}">${esc(p.name)}${p.phone ? ` · ${esc(prettyPhone(p.phone))}` : ''}${p.whatsapp ? ` · <a href="${esc(whatsappLink(p.whatsapp))}" target="_blank" rel="noopener">WhatsApp</a>` : ''}</div>` : '';
};

// ───────── 看板 ─────────
export async function renderBoard(view, _p, ctx) {
  ctx.crumbs('ivf.meqilin', '案例看板');
  const state = { type: '', q: '', mode: 'board' };
  const draw = async () => {
    const rows = await api.get(`/cases?${new URLSearchParams({ ...(state.type && { type: state.type }), ...(state.q && { q: state.q }) })}`);
    const body = state.mode === 'board'
      ? `<div class="board">${STAGE_COLS.map(([k, name]) => {
          const list = rows.filter((r) => (r.current_stage || 'consult') === k);
          return `<div class="col"><h3>${name}<span class="n">${list.length}</span></h3>${list.map(card).join('')}</div>`;
        }).join('')}</div>`
      : `<div class="card"><table class="tbl"><thead><tr><th>编号</th><th>客户</th><th>类型</th><th>状态</th><th>下一步</th><th>截止</th><th>诊所</th><th>进度</th></tr></thead><tbody>
        ${rows.map((r) => `<tr class="click" data-href="/ivf/cases/${r.id}"><td class="code">${esc(r.code)}</td><td>${esc(r.client_name)}</td><td>${esc(CASE_TYPES[r.case_type])}</td>
          <td>${statusPill(r.status)}</td><td>${esc(r.next_step || '')}</td><td class="nowrap">${r.next_due ? fmt(r.next_due) : ''}</td><td class="small">${esc(r.clinic || '')}</td>
          <td style="width:120px"><div class="progress"><i style="width:${(r.done / r.total) * 100}%"></i></div><span class="small muted">${r.done}/${r.total}</span></td></tr>`).join('')}</tbody></table></div>`;
    view.querySelector('#board-body').innerHTML = body;
  };
  const card = (r) => `<div class="kcard" data-href="/ivf/cases/${r.id}">
    <div class="t"><span class="code">${esc(r.code)}</span>${statusPill(r.status)}${r.settings?.country === 'MX' ? '<span class="pill outline">MX</span>' : ''}</div>
    <div class="nm">${esc(r.client_name)} · ${esc(CASE_TYPES[r.case_type])}</div>
    <div class="progress"><i style="width:${(r.done / r.total) * 100}%"></i></div>
    <div class="nx">下一步：${esc(r.next_step || '—')}${r.next_due ? `<br><span class="${new Date(r.next_due) < new Date() ? 'pill red' : 'muted'}">${fmt(r.next_due)}</span>` : ''}</div></div>`;

  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Cases</div><h1>案例看板</h1><div class="sub">按阶段分列；点卡片进案例详情</div></div>
    <div class="actions">${can('client.edit') ? '<button class="btn" id="new-case">＋ 新建案例</button>' : ''}</div></div>
    <div class="filters"><div class="seg" id="mode"><button data-m="board" class="on">看板</button><button data-m="list">列表</button></div>
      <select class="input" id="f-type"><option value="">全部类型</option>${opts(CASE_TYPES)}</select>
      <input class="input" id="f-q" placeholder="搜编号或客户名" style="width:200px"></div>
    <div id="board-body"></div>`;
  view.querySelector('#mode').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; state.mode = b.dataset.m; view.querySelectorAll('#mode button').forEach((x) => x.classList.toggle('on', x === b)); draw(); };
  view.querySelector('#f-type').onchange = (e) => { state.type = e.target.value; draw(); };
  view.querySelector('#f-q').oninput = (e) => { state.q = e.target.value.trim(); clearTimeout(state.t); state.t = setTimeout(draw, 250); };
  view.addEventListener('click', (e) => { const h = e.target.closest('[data-href]'); if (h) ctx.nav(h.dataset.href); });
  const nb = view.querySelector('#new-case'); if (nb) nb.onclick = () => newCaseModal(ctx);
  await draw();
}

/** 新建案例。client：给已有客户（家庭）再开一个案例；不传就是新家庭，先填家庭成员 */
export async function newCaseModal(ctx, client = null) {
  const orgs = (await api.get('/orgs?kind=clinic')).filter((o) => o.active !== false);
  const { el } = modal({ title: client ? `${client.code} · ${client.name_zh} 再开一个案例` : '新建案例', submit: '建档并生成流程', wide: true,
    body: `<div class="stack">
      ${client ? `<div class="notice">家庭成员：${peopleLine(client.people)}。新案例的步骤按这些成员生成（女方 / 男方各自的检查和知情同意书）。</div>` : `
      <div class="row" style="justify-content:space-between"><b>家庭成员</b>
        <div class="seg" id="n-people"><button type="button" data-n="1">一个人</button><button type="button" data-n="2" class="on">两个人（夫妻 / 伴侣）</button></div></div>
      <div id="people" class="stack">${personCard({ sex: 'F' }, 0, { removable: false })}${personCard({ sex: 'M' }, 1, { removable: false })}</div>
      <div class="muted small">两个人时，女方 / 男方各自的检查（卵子、精子）、知情同意书会分开生成，文件也分开归档；机构协议、付款、代孕是全家一份。</div>
      <div class="grid g3"><label class="field"><span>客户国家（客户编号用）</span><select class="input" name="client_country">${opts(COUNTRY_NAMES, 'CN')}</select></label>
        <div class="field"><span>沟通语言 <span class="muted small">可多选，先点的是主要语言</span></span>${langPick('language', ['zh'])}</div>
        <label class="field"><span>来源</span><select class="input" name="source">${opts(CLIENT_SOURCES)}</select></label></div>`}
      <label class="field"><span>案例类型（决定用哪个流程模板）</span><select class="input" name="case_type">${opts(CASE_TYPES)}</select></label>
      <div class="grid g2"><label class="field"><span>精子来源</span><select class="input" name="sperm_source">${opts({ partner: '伴侣', donor: '捐精' })}</select></label>
        <label class="field"><span>治疗国家（案例编号用）</span><select class="input" name="country">${opts({ US: '美国', MX: '墨西哥' })}</select></label></div>
      <label class="field"><span>诊所</span><select class="input" name="clinic_id">${orgs.map((o) => `<option value="${o.id}">${esc(o.name)} · ${esc(o.city)}</option>`).join('')}</select></label>
      <div class="muted small">系统按模板生成步骤清单：不适用的步骤（比如选了"伴侣"就没有"选用捐精"）不会出现。</div></div>`,
    onSubmit: async (f) => {
      const settings = { country: f.country.value, ...(f.case_type.value !== 'freeze' && { sperm_source: f.sperm_source.value }) };
      const base = { case_type: f.case_type.value, settings, clinic_id: Number(f.clinic_id.value) };
      const body = client ? { ...base, client_id: client.id } : { ...base, source: f.source.value, country: f.client_country.value, language: f.language.value, people: readPeople(f) };
      if (!client && body.people.some((p) => !p.cn_last.trim() && !p.name_zh)) { toast('每位成员都要填中文姓（外国客户填英文姓也可以）', true); return false; }
      const c = await api.post('/cases', body);
      toast(`已建档 ${c.code}`);
      ctx.nav(`/ivf/cases/${c.id}`);
    } });
  bindPeople(el);
  el.querySelector('[name=client_country]')?.addEventListener('change', (e) => {
    // 换国家：成员电话区号、地址国家跟着换（还没填的）
    el.querySelectorAll('[data-person]').forEach((card) => {
      card.querySelectorAll('select[name$="__dial"]').forEach((sel) => { const num = card.querySelector(`[name="${sel.name.replace('__dial', '')}"]`); if (!num.value) { const o = [...sel.options].find((x) => x.value.endsWith(`|${e.target.value}`)); if (o) sel.value = o.value; } });
      const ac = card.querySelector('[data-addr] select[name$="country"]'); const l1 = card.querySelector('[data-addr] input[name$="line1"]');
      if (ac && !l1.value) { ac.value = e.target.value; ac.dispatchEvent(new Event('change', { bubbles: true })); }
    });
  });
  el.querySelector('#n-people')?.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    el.querySelectorAll('#n-people button').forEach((x) => x.classList.toggle('on', x === b));
    const box = el.querySelector('#people');
    if (b.dataset.n === '1') box.querySelectorAll('[data-person]')[1]?.remove();
    else if (box.children.length < 2) box.insertAdjacentHTML('beforeend', personCard({ sex: 'M' }, 1, { removable: false }));
  });
}

// ───────── 案例详情 ─────────
const FLOW = ['Lead', 'Client', 'Matched', 'Pregnant', 'Delivered', 'Baby Home', 'Closed'];

// 从别处进案例时直接打开某个标签（咨询里点"去排会议"→ 视频通话）
let nextTab = null;
export const openCaseTab = (t) => { nextTab = t; };

export async function renderDetail(view, [id], ctx, keep = {}) {
  const d = await api.get(`/cases/${id}`);
  const c = d.case;
  ctx.crumbs('ivf.meqilin', '<a href="/ivf/cases">案例看板</a>', esc(c.code));
  let tab = keep.tab || nextTab || 'flow';
  nextTab = null;
  const flow = c.case_type === 'freeze' ? ['Lead', 'Client', 'Closed'] : FLOW;
  const curIdx = flow.indexOf(c.status);
  const next = d.steps.find((s) => s.status === 'todo');
  const keyDate = Object.entries(c.key_dates || {})[0];
  const endOfToday = new Date(new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })}T00:00:00+08:00`).getTime() + 864e5);
  // 缺件清单：已经到期（含今天）还缺文件的步骤
  const missingAll = d.steps.filter((s) => s.status === 'todo' && !s.mirror && s.missing.length && s.due_at && new Date(s.due_at) < endOfToday);
  const reload = async (t = tab) => {
    const y = window.scrollY;
    await renderDetail(view, [id], ctx, { tab: t });
    window.scrollTo(0, y);
  };

  const root = document.createElement('div');
  root.innerHTML = `
  <div class="card" style="margin-bottom:18px">
    <div class="summary">
      <div class="who"><div class="eyebrow">${esc(CASE_TYPES[c.case_type])}</div><div class="code">${esc(c.code)}</div><div class="name">${esc(c.name_zh)}</div>
        <div class="small muted"><a href="/ivf/clients/${c.client_id}" title="看客户资料和家庭成员">${esc(c.client_code)}</a> · 来源 ${esc(c.source || '—')}</div>
        ${c.people.length ? `<div class="small" style="margin-top:4px">${c.people.map(personContact).join('<br>')}</div>` : ''}</div>
      <div><div class="k">状态</div><div class="v">${statusPill(c.status)}</div><div class="k" style="margin-top:10px">设置</div>
        <div class="v small">${c.settings.sperm_source ? `精子：${c.settings.sperm_source === 'donor' ? '捐精' : '伴侣'} · ` : ''}${c.settings.country === 'MX' ? '墨西哥' : '美国'}</div></div>
      <div><div class="k">诊所</div><div class="v small">${c.clinic_id ? `<a href="/ivf/clinics/${c.clinic_id}">${esc(c.clinic)}</a>` : '—'}</div>${primary(c.clinic_contacts)}<div class="k" style="margin-top:10px">负责人</div><div class="v small">${esc(c.owner || '—')}</div></div>
      <div><div class="k">下一步</div><div class="v">${next ? esc(next.name) : '已全部完成'}</div>
        ${next?.due_at ? `<div class="small">${dual(next.due_at, c.clinic_tz)}</div>` : ''}</div>
      <div><div class="k">关键日期</div><div class="v">${keyDate ? `${{ retrieval: '取卵', beta: '验孕', transfer: '移植', due_date: '预产期' }[keyDate[0]] || keyDate[0]} ${fmtDate(keyDate[1])}` : '—'}</div>
        <div class="k" style="margin-top:10px">进度 ${d.progress.done}/${d.progress.total}</div><div class="progress" style="margin-top:6px"><i style="width:${(d.progress.done / d.progress.total) * 100}%"></i></div></div>
    </div>
    <div style="padding:4px 22px 18px"><div class="stepper">${flow.map((s, i) => `<div class="s ${i < curIdx ? 'done' : i === curIdx ? 'cur' : ''}">${esc(CASE_STATUS[s])}<span class="en">${s}</span></div>`).join('')}</div></div>
  </div>
  ${missingAll.length ? `<div class="notice red" style="margin-bottom:14px"><b>缺件清单</b>（已到期）：${missingAll.map((s) => `<a href="#step-${s.id}" data-goto="${s.id}">${esc(s.name)}（${s.missing.map((m) => esc(m.label)).join('、')}）</a>`).join('；')}</div>` : ''}
  <div class="tabs" id="tabs">${[['flow', '流程', d.steps.length], ['files', '文件', d.docs.length], ['comms', '沟通记录', d.comms.length], ['money', '财务', d.payments.length],
    ['mail', '邮件', d.mail_count ?? ''], ['meds', '打针日历', d.dose_count ?? ''], ['updates', '客户看到的进展', ''], ['calls', '视频通话', ''],
    ['match', '匹配', d.cycles.length + d.surrogates.length], ['embryo', '胚胎', d.batches.length]].map(([k, l, n]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${l}${n === '' ? '' : `<span class="c">${n}</span>`}</button>`).join('')}</div>
  <div id="tab-body"></div>`;
  view.replaceChildren(root);

  const body = root.querySelector('#tab-body');
  const show = (t) => {
    root.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    body.innerHTML = TABS[t](d, ctx);
    tab = t;
    if (t === 'mail') renderMailPanel(body.querySelector('#panel'), { case_id: Number(id) }, { onChange: () => reload('mail') }).catch((e) => toast(e.message, true));
    if (t === 'meds') renderMedsPanel(body.querySelector('#panel'), { case_id: Number(id) }).catch((e) => toast(e.message, true));
    if (t === 'calls') renderCallsPanel(body.querySelector('#panel'), { case_id: Number(id) }).catch((e) => toast(e.message, true));
    if (t === 'updates') renderUpdatesPanel(body.querySelector('#panel'), Number(id)).catch((e) => toast(e.message, true));
  };
  root.querySelector('#tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) show(b.dataset.tab); };
  root.addEventListener('click', (e) => {
    const g = e.target.closest('[data-goto]');
    if (g) { e.preventDefault(); show('flow'); const el = document.getElementById(`step-${g.dataset.goto}`); el?.closest('.stage')?.classList.remove('closed'); el?.scrollIntoView({ block: 'center' }); }
  });
  bindSteps(body, { me: ctx.me, reload });
  bindCaseActions(body, d, ctx, reload);
  show(tab);
  const target = takeStepTarget();
  if (target) {
    const el = document.getElementById(`step-${target}`);
    el?.closest('.stage')?.classList.remove('closed');
    el?.scrollIntoView({ block: 'center' });
  }
}

const TABS = {
  mail: () => '<div id="panel"><div class="empty">加载中…</div></div>',
  meds: () => '<div id="panel"><div class="empty">加载中…</div></div>',
  calls: () => '<div id="panel"><div class="empty">加载中…</div></div>',
  updates: () => '<div id="panel"><div class="empty">加载中…</div></div>',
  flow: (d, ctx) => `<div class="row" style="margin-bottom:10px"><span class="muted small">模板：${esc(d.case.template_name)} v${d.case.template_version} · 必传文件没传齐不能勾完成 · 虚线圆点 = 另一边的共享步骤（只读）</span></div>
    ${renderSteps({ steps: d.steps, stages: d.stages, tz: d.case.clinic_tz, me: ctx.me })}`,

  files: (d) => {
    const groups = Object.entries(CLIENT_CATEGORIES).map(([k, name]) => [k, name, d.docs.filter((x) => x.category === k)]);
    return `<div class="row" style="margin-bottom:12px"><span class="muted small">每个文件按 <span class="mono">编号_类别_说明_日期</span> 自动改名。不确定放哪的先上传到"待归档"。</span>
      ${can('step.work') ? '<button class="btn ghost sm" data-unfiled style="margin-left:auto">＋ 上传到待归档</button>' : ''}</div>
    <div class="grid g2">${groups.map(([, name, list]) => `<div class="card"><div class="hd"><h3>${esc(name)}</h3><span class="muted small">${list.length}</span></div>
      <div class="list">${list.length ? list.map((x) => `<a class="item click" href="/api/documents/${x.id}/download" target="_blank"><span class="mono grow">${esc(x.file_name)}</span>
        ${x.sensitive ? '<span class="pill red tiny" title="敏感：查看下载留痕">敏感</span>' : ''}<span class="small muted nowrap">${esc(x.step_name || '')}</span></a>`).join('') : '<div class="empty">暂无</div>'}</div></div>`).join('')}</div>`;
  },

  comms: (d) => `<div class="grid g-main"><div class="card"><div class="hd"><h2>沟通记录</h2></div><div class="list">
    ${d.comms.length ? d.comms.map((m) => `<div class="item"><div style="min-width:86px"><span class="pill outline">${esc(CHANNELS[m.channel])}</span><div class="small muted" style="margin-top:4px">${esc(COUNTERPARTIES[m.counterparty])}</div></div>
      <div class="grow"><div>${esc(m.summary_zh)}</div><div class="small muted">${fmt(m.occurred_at)} · ${esc(m.by_name || '')}${m.step_name ? ` · 关联：${esc(m.step_name)}` : ''}</div></div>
      ${m.needs_followup ? `<span class="pill amber">跟进 ${fmtDate(m.followup_on)}</span>` : ''}</div>`).join('') : '<div class="empty">还没有沟通记录</div>'}</div></div>
    ${can('step.work') ? `<form class="card" id="comm-form"><div class="hd"><h2>记一笔</h2></div><div class="bd stack">
      <div class="grid g2"><label class="field"><span>渠道</span><select class="input" name="channel">${opts(CHANNELS)}</select></label>
        <label class="field"><span>对方</span><select class="input" name="counterparty">${opts(COUNTERPARTIES)}</select></label></div>
      <label class="field"><span>中文摘要</span><textarea class="input" name="summary_zh" rows="4" required placeholder="说了什么、定了什么"></textarea></label>
      <label class="field"><span>关联到哪一步（可选）</span><select class="input" name="step_id"><option value="">—</option>${d.steps.filter((s) => s.status === 'todo' && !s.mirror).map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></label>
      <div class="row"><label class="row small"><input type="checkbox" name="needs_followup"> 需要跟进</label><input class="input" type="date" name="followup_on" style="width:auto"></div>
      <div class="muted small">截图或邮件附件：在"文件"里上传到"沟通记录"类别。</div>
      <button class="btn">保存</button></div></form>` : ''}</div>`,

  money: (d) => {
    const fmtRow = (t) => `<tr><td>${fmtDate(t.entry_on)}</td><td>${esc(t.memo)}</td><td class="num" style="color:${t.kind === 'deposit' ? 'var(--pay)' : 'var(--red)'}">${t.kind === 'deposit' ? '+' : '−'}${money(t.amount_cents)}</td></tr>`;
    return `<div class="grid g2"><div class="card"><div class="hd"><h2>分期计划</h2><span class="muted small">按"项目 + 期数"命名</span></div>
      <table class="tbl"><thead><tr><th>款项</th><th>到期</th><th class="num">金额</th><th>状态</th></tr></thead><tbody>
      ${d.payments.length ? d.payments.map((p) => `<tr><td>${esc(p.label)}</td><td>${fmtDate(p.due_on)}</td><td class="num">${money(p.amount_cents)}</td>
        <td>${p.paid_on ? `<span class="pill">已到账 ${fmtDate(p.paid_on)}</span>` : `<span class="pill ${new Date(p.due_on) < new Date() ? 'red' : 'amber'}">未到账</span>${can('payment') ? ` <button class="btn sm ghost" data-paid="${p.id}">登记到账</button>` : ''}`}</td></tr>`).join('') : '<tr><td colspan="4" class="empty">暂无</td></tr>'}</tbody></table></div>
    <div class="card"><div class="hd"><h2>信托账</h2><span class="more"><b class="code" style="font-size:18px">${money(d.balance)}</b> <span class="muted small">余额</span></span></div>
      <table class="tbl"><thead><tr><th>日期</th><th>摘要</th><th class="num">金额</th></tr></thead><tbody>
      ${d.trust.length ? d.trust.map(fmtRow).join('') : '<tr><td colspan="3" class="empty">还没开信托（建议在"代孕匹配确认"时开）</td></tr>'}</tbody></table>
      <div class="bd small muted">系统只记账，不转钱。结案时余额必须为 0。</div></div></div>`;
  },

  match: (d) => {
    const canPick = d.case.case_type === 'donor_egg_surrogacy';
    return `<div class="grid g2"><div class="card"><div class="hd"><h2>捐献者</h2>${canPick && can('match') ? '<button class="btn sm more" data-pick-donor>选择 / 更换捐献者</button>' : ''}</div>
      <div class="list">${d.cycles.length ? d.cycles.map((y) => `<a class="item click" href="/donor/cycles/${y.id}">
        <div style="min-width:64px"><div class="code" style="font-size:18px">${esc(y.donor_code)}</div><div class="small muted">周期 ${esc(y.code)}</div></div>
        <div class="grow"><div>${esc(y.profile.age || '')} 岁 · ${esc(y.profile.height_cm || '')} cm · ${esc(y.profile.education || '')}</div>
          <div class="small muted">下一步：${esc(y.next_step || '—')}</div></div>
        <span class="pill ${y.status === 'Cancelled' ? 'grey' : y.status === 'Closed' ? '' : 'gold'}">${esc(CYCLE_STATUS[y.status])}</span></a>`).join('')
        : `<div class="empty">${canPick ? '还没选捐献者' : '这个案例类型不需要捐卵'}</div>`}</div>
      <div class="bd small muted">只显示编号和去身份化资料。捐献者的真实身份只有捐献者团队能看。换人时旧周期记为"已取消"，记录保留。</div></div>
    <div class="card"><div class="hd"><h2>代母</h2><span class="muted small">资料来自合作机构，不招募</span></div>
      <div class="list">${d.surrogates.length ? d.surrogates.map((s) => `<div class="item"><div class="code" style="font-size:18px;min-width:64px">${esc(s.code)}</div>
        <div class="grow"><div>${esc(s.profile.age)} 岁 · ${esc(s.profile.state)} · 分娩 ${esc(s.profile.deliveries)} 次</div><div class="small muted">来自 ${esc(s.source)}</div>
        <div class="row" style="margin-top:6px">${['medical', 'psych', 'background', 'legal'].map((k) => `<span class="gate ${d.clearances.some((c) => c.kind === k && c.result === 'cleared') ? 'ok' : ''}">${{ medical: '医疗', psych: '心理', background: '背景', legal: '法律' }[k]} ${d.clearances.some((c) => c.kind === k && c.result === 'cleared') ? '✓' : '…'}</span>`).join('')}</div></div>
        <span class="pill ${s.status === 'Matched' ? '' : 'amber'}">${s.status === 'Matched' ? '已匹配' : '待确认'}</span></div>`).join('') : '<div class="empty">还没选代母</div>'}</div></div></div>`;
  },

  embryo: (d) => `<div class="card" style="margin-bottom:18px"><div class="hd"><h2>取卵 / 胚胎批次</h2></div><table class="tbl"><thead><tr><th>取卵日</th><th>来源</th><th class="num">取卵</th><th class="num">成熟</th><th class="num">第 5 天胚胎</th><th class="num">PGT 正常</th><th class="num">冷冻</th><th class="num">剩余</th></tr></thead><tbody>
    ${d.batches.length ? d.batches.map((b) => `<tr><td>${fmtDate(b.retrieved_on)}</td><td>${b.donor_cycle_id ? '捐卵' : '准妈妈'}</td><td class="num">${b.eggs_retrieved ?? ''}</td><td class="num">${b.eggs_mature ?? ''}</td><td class="num">${b.embryos_day5 ?? ''}</td><td class="num">${b.pgt_normal ?? ''}</td><td class="num">${b.frozen ?? ''}</td><td class="num"><b>${b.remaining ?? ''}</b></td></tr>`).join('') : '<tr><td colspan="8" class="empty">还没有取卵记录</td></tr>'}</tbody></table></div>
    <div class="card"><div class="hd"><h2>移植记录</h2></div><table class="tbl"><thead><tr><th>第几次</th><th>验孕结果</th></tr></thead><tbody>
    ${d.attempts.length ? d.attempts.map((a) => `<tr><td>第 ${a.attempt_no} 次</td><td>${a.beta_result === 'positive' ? '<span class="pill">阳性</span>' : a.beta_result === 'negative' ? '<span class="pill red">阴性</span>' : '<span class="pill amber">等待</span>'}</td></tr>`).join('') : '<tr><td colspan="2" class="empty">还没有移植</td></tr>'}</tbody></table></div>`,
};

function bindCaseActions(body, d, ctx, reload) {
  body.addEventListener('submit', async (e) => {
    if (e.target.id !== 'comm-form') return;
    e.preventDefault();
    const f = e.target;
    try {
      await api.post('/communications', { case_id: d.case.id, channel: f.channel.value, counterparty: f.counterparty.value, summary_zh: f.summary_zh.value,
        step_id: f.step_id.value || null, needs_followup: f.needs_followup.checked, followup_on: f.followup_on.value || null });
      toast('已记录');
      reload('comms');
    } catch (err) { toast(err.message, true); }
  });
  body.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-paid],[data-pick-donor],[data-unfiled]');
    if (!t) return;
    try {
      if (t.dataset.paid) { await api.post(`/payments/${t.dataset.paid}/paid`); toast('已登记到账'); reload('money'); }
      if (t.dataset.unfiled !== undefined) {
        const file = await pickFile(); if (!file) return;
        const form = new FormData(); form.append('file', file); form.append('case_id', d.case.id);
        const doc = await api.upload('/documents', form); toast(`已放到待归档：${doc.file_name}`); reload('files');
      }
      if (t.dataset.pickDonor !== undefined) pickDonor(d, ctx, reload);
    } catch (err) { toast(err.message, true); }
  });
}

async function pickDonor(d, ctx, reload) {
  const list = await api.get('/catalog');
  const m = modal({ title: '从捐献者目录选择', wide: true, footer: false,
    body: `<div class="muted small" style="margin-bottom:12px">只显示已上架、当前可匹配的捐卵捐献者（去身份化）。选定后系统自动在 donor 门户新建捐献周期，两边共享的步骤自动关联。</div>
      <div class="dcards">${list.map((x) => `<div class="dcard" data-donor="${x.id}"><div class="ph"><span class="code">${esc(x.code)}</span><span class="k">${x.proven ? '<span class="pill gold">Proven</span>' : ''}</span></div>
      <div class="bd"><div class="attrs"><span class="k">年龄</span><span>${esc(x.profile.age)}</span><span class="k">身高</span><span>${esc(x.profile.height_cm)} cm</span>
        <span class="k">血型</span><span>${esc(x.profile.blood || '')}</span><span class="k">AMH</span><span>${esc(x.profile.amh || '')}</span>
        <span class="k">学历</span><span>${esc(x.profile.education || '')}</span><span class="k">报价</span><span>${money(x.fee_cents)}</span></div>
        <button class="btn sm" style="margin-top:10px;width:100%;justify-content:center">选这位</button></div></div>`).join('') || '<div class="empty">目前没有可匹配的捐献者</div>'}</div>` });
  m.el.addEventListener('click', async (e) => {
    const c = e.target.closest('[data-donor]');
    if (!c || !e.target.closest('button')) return;
    try {
      const y = await api.post(`/cases/${d.case.id}/donor`, { donor_id: Number(c.dataset.donor) });
      m.close();
      toast(`已选定，donor 门户自动新建周期 ${y.code}`);
      reload('match');
    } catch (err) { toast(err.message, true); }
  });
}
