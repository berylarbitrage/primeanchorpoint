// 全部客户：基本信息一览 + 名下案例；点一行看详情、改资料。
import { api } from '../api.js';
import { can } from '../session.js';
import { esc, fmt, fmtDate, toast, modal, opts } from '../ui.js';
import { CASE_TYPES, CASE_STATUS, CLIENT_SOURCES } from '../categories.js';
import { newCaseModal } from './cases.js';

const COUNTRY = { CN: '中国', US: '美国', other: '其他' };
const LANG = { zh: '中文', en: '英文' };
const casePill = (c) => `<a class="pill ${c.status === 'Lead' ? 'grey' : c.status === 'Pregnant' ? 'gold' : ''}" href="/ivf/cases/${c.id}" title="${esc(CASE_TYPES[c.case_type])} · ${esc(CASE_STATUS[c.status] || c.status)}">${esc(c.code)}</a>`;

export async function render(view, [openId], ctx) {
  ctx.crumbs('ivf.meqilin', '全部客户');
  const state = { q: '', type: '' };
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Clients</div><h1>全部客户</h1>
    <div class="sub">每位客户一行：基本信息、联系方式、名下所有案例。点一行看详情${can('client.edit') ? '、改资料' : ''}</div></div>
    <div class="actions">${can('client.edit') ? '<button class="btn" id="new-client">＋ 新建客户</button>' : ''}</div></div>
    ${can('client.contact') ? '' : '<div class="notice" style="margin-bottom:14px">你的账号没有"看客户联系方式"权限，微信、电话、邮箱显示为 ***。需要的话请找管理员开通。</div>'}
    <div class="grid g4" id="stats" style="margin-bottom:18px"></div>
    <div class="filters"><input class="input" id="f-q" placeholder="搜客户编号、姓名、案例编号" style="width:240px" value="${esc(state.q)}">
      <select class="input" id="f-type"><option value="">全部案例类型</option>${opts(CASE_TYPES)}</select></div>
    <div class="card"><table class="tbl clients"><thead><tr><th>客户</th><th>姓名</th><th>微信</th><th>电话</th><th>邮箱</th><th>来源</th><th>负责人</th><th>案例</th><th>最近沟通</th><th>建档</th></tr></thead>
    <tbody id="rows"></tbody></table></div>`;
  let rows = [];
  const draw = async () => {
    rows = await api.get(`/clients${state.q ? `?q=${encodeURIComponent(state.q)}` : ''}`);
    const shown = state.type ? rows.filter((r) => r.cases.some((c) => c.case_type === state.type)) : rows;
    const active = rows.filter((r) => r.cases.some((c) => !['Closed', 'Withdrawn'].includes(c.status)));
    view.querySelector('#stats').innerHTML = [
      ['客户', rows.length], ['进行中', active.length], ['案例', rows.reduce((n, r) => n + r.cases.length, 0)],
      ['已怀孕', rows.filter((r) => r.cases.some((c) => c.status === 'Pregnant')).length],
    ].map(([k, v]) => `<div class="card kpi"><div class="n">${v}</div><div class="l">${k}</div></div>`).join('');
    view.querySelector('#rows').innerHTML = shown.map((r) => `<tr class="click" data-id="${r.id}">
      <td class="code">${esc(r.code)}</td>
      <td><div>${esc(r.name_zh)}</div>${r.name_en ? `<div class="small muted">${esc(r.name_en)}</div>` : ''}</td>
      <td class="small">${esc(r.wechat || '—')}</td><td class="small nowrap">${esc(r.phone || '—')}</td><td class="small">${esc(r.email || '—')}</td>
      <td class="small">${esc(r.source || '—')}</td><td class="small">${esc(r.owner || '—')}</td>
      <td><div class="row wrap" style="gap:4px">${r.cases.map(casePill).join('') || '<span class="muted small">—</span>'}</div></td>
      <td class="small nowrap">${r.last_contact ? fmt(r.last_contact) : '—'}</td><td class="small nowrap">${fmtDate(r.created_at.slice(0, 10))}</td></tr>`).join('')
      || '<tr><td colspan="10" class="empty">没有找到客户</td></tr>';
  };
  let t;
  view.querySelector('#f-q').oninput = (e) => { clearTimeout(t); t = setTimeout(() => { state.q = e.target.value.trim(); draw(); }, 250); };
  view.querySelector('#f-type').onchange = (e) => { state.type = e.target.value; draw(); };
  // 新建客户 = 建客户档案 + 第一个案例（和案例看板的"新建案例"同一个表单）
  view.querySelector('#new-client')?.addEventListener('click', () => newCaseModal(ctx));
  view.addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    const tr = e.target.closest('tr[data-id]');
    if (tr) detail(rows.find((r) => r.id === Number(tr.dataset.id)), draw);
  });
  await draw();
  // 从案例页点客户编号进来：直接打开这位客户
  const hit = openId && rows.find((r) => r.id === Number(openId));
  if (hit) detail(hit, draw);
}

function detail(r, redraw) {
  const editable = can('client.edit');
  const field = (name, label, val, attrs = '') => `<label class="field"><span>${label}</span><input class="input" name="${name}" value="${esc(val || '')}" ${editable ? '' : 'disabled'} ${attrs}></label>`;
  const contactLocked = !can('client.contact');
  const lock = contactLocked ? 'disabled title="没有看联系方式的权限"' : '';
  modal({
    title: `${r.code} · ${r.name_zh}`, wide: true, submit: '保存', footer: editable,
    body: `<div class="grid g2">
      <div class="stack">
        ${field('name_zh', '中文姓名（准父母）', r.name_zh, 'required')}
        ${field('name_en', '英文名', r.name_en)}
        <div class="grid g2">
          <label class="field"><span>国家</span><select class="input" name="country" ${editable ? '' : 'disabled'}>${opts(COUNTRY, r.country || 'CN')}</select></label>
          <label class="field"><span>沟通语言</span><select class="input" name="language" ${editable ? '' : 'disabled'}>${opts(LANG, r.language || 'zh')}</select></label></div>
        <label class="field"><span>来源</span><select class="input" name="source" ${editable ? '' : 'disabled'}>${opts(CLIENT_SOURCES, r.source || '网站')}</select></label>
      </div>
      <div class="stack">
        ${field('wechat', '微信', r.wechat, lock)}
        ${field('phone', '电话', r.phone, lock)}
        ${field('email', '邮箱', r.email, `type="${contactLocked ? 'text' : 'email'}" ${lock}`)}
        <label class="field"><span>备注</span><textarea class="input" name="notes" rows="3" ${editable ? '' : 'disabled'}>${esc(r.notes || '')}</textarea></label>
      </div></div>
      <div class="card" style="margin-top:14px"><div class="hd"><h2>名下案例</h2><span class="muted small">负责人 ${esc(r.owner || '—')}</span></div>
      <div class="list">${r.cases.map((c) => `<a class="item click" href="/ivf/cases/${c.id}"><span class="code" style="min-width:64px">${esc(c.code)}</span>
        <span class="grow">${esc(CASE_TYPES[c.case_type])}<span class="small muted"> · ${esc(c.clinic || '未定诊所')}</span></span>
        <span class="pill">${esc(CASE_STATUS[c.status] || c.status)}</span></a>`).join('') || '<div class="empty">还没有案例</div>'}</div></div>`,
    onSubmit: async (f) => {
      const body = Object.fromEntries(['name_zh', 'name_en', 'country', 'language', 'source', 'notes'].map((k) => [k, f[k].value]));
      if (!contactLocked) Object.assign(body, { wechat: f.wechat.value, phone: f.phone.value, email: f.email.value });
      await api.patch(`/clients/${r.id}`, body);
      toast('客户资料已保存');
      redraw();
    },
  });
}
