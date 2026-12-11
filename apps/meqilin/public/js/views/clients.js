// 全部客户：基本信息一览 + 名下案例；点一行看详情、改资料。
import { api } from '../api.js';
import { can } from '../session.js';
import { esc, fmt, fmtDate, toast, modal, opts } from '../ui.js';
import { CASE_TYPES, CASE_STATUS, CLIENT_SOURCES } from '../categories.js';
import { newCaseModal } from './cases.js';
import { personCard, readPeople, bindPeople, sexShort, inviteModal } from './people-form.js';
import { COUNTRY_NAMES as COUNTRY, LANGUAGES as LANG, personNames, prettyPhone, whatsappLink, langsOf, langNames } from '../intl.js';
import { langPick } from './fields.js';

const casePill = (c) => `<a class="pill ${c.status === 'Lead' ? 'grey' : c.status === 'Pregnant' ? 'gold' : ''}" href="/ivf/cases/${c.id}" title="${esc(CASE_TYPES[c.case_type])} · ${esc(CASE_STATUS[c.status] || c.status)}">${esc(c.code)}</a>`;

// 表格里每位成员的门户状态，一个小标签
const portalChip = (p) => {
  const a = p.portal;
  if (!a) return '<span class="pill grey">未开通</span>';
  if (a.active === false) return '<span class="pill red">已停用</span>';
  if (a.activated_at) return '<span class="pill">已开通</span>';
  return a.expires && new Date(a.expires) < new Date() ? '<span class="pill red">链接过期</span>' : '<span class="pill amber">已发链接</span>';
};

export async function render(view, [openId], ctx) {
  window.__mqctx = ctx;
  ctx.crumbs('ivf.meqilin', '全部客户');
  const state = { q: '', type: '', country: '', lang: '', portal: '', status: '' };
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Clients</div><h1>全部客户</h1>
    <div class="sub">每位客户一行：基本信息、联系方式、名下所有案例。点一行看详情${can('client.edit') ? '、改资料' : ''}</div></div>
    <div class="actions">${can('client.edit') ? '<button class="btn" id="new-client">＋ 新建客户</button>' : ''}</div></div>
    ${can('client.contact') ? '' : '<div class="notice" style="margin-bottom:14px">你的账号没有"看客户联系方式"权限，微信、电话、邮箱显示为 ***。需要的话请找管理员开通。</div>'}
    <div class="grid g4" id="stats" style="margin-bottom:18px"></div>
    <div class="filters"><input class="input" id="f-q" placeholder="搜编号、中英文姓名、电话、微信、WhatsApp" style="width:280px" value="${esc(state.q)}">
      <select class="input" id="f-type"><option value="">全部案例类型</option>${opts(CASE_TYPES)}</select>
      <select class="input" id="f-status"><option value="">全部状态</option>${opts(CASE_STATUS)}</select>
      <select class="input" id="f-country"><option value="">全部国家</option>${opts(COUNTRY)}</select>
      <select class="input" id="f-lang"><option value="">全部语言</option>${opts(LANG)}</select>
      <select class="input" id="f-portal"><option value="">客户门户：全部</option><option value="on">已开通</option><option value="invited">发了链接未开通</option><option value="none">没开通</option></select></div>
    <div class="card table-scroll"><table class="tbl clients"><thead><tr><th>客户</th><th>家庭</th><th>成员（中文 / 英文）</th><th>客户门户</th><th>邮箱</th><th>微信</th><th>电话 / WhatsApp</th><th>国家 · 语言</th><th>来源</th><th>负责人</th><th>案例</th><th>最近沟通</th><th>建档</th></tr></thead>
    <tbody id="rows"></tbody></table></div>`;
  let rows = [];
  const draw = async () => {
    rows = await api.get(`/clients${state.q ? `?q=${encodeURIComponent(state.q)}` : ''}`);
    const portalOf = (p) => (p.portal?.activated_at && p.portal.active !== false ? 'on' : p.portal ? 'invited' : 'none');
    const shown = rows.filter((r) => (!state.type || r.cases.some((c) => c.case_type === state.type))
      && (!state.status || r.cases.some((c) => c.status === state.status))
      && (!state.country || r.country === state.country) && (!state.lang || langsOf(r).includes(state.lang) || r.people.some((p) => langsOf(p).includes(state.lang)))
      && (!state.portal || r.people.some((p) => portalOf(p) === state.portal)));
    const active = rows.filter((r) => r.cases.some((c) => !['Closed', 'Withdrawn'].includes(c.status)));
    view.querySelector('#stats').innerHTML = [
      ['客户', rows.length], ['进行中', active.length], ['案例', rows.reduce((n, r) => n + r.cases.length, 0)],
      ['已怀孕', rows.filter((r) => r.cases.some((c) => c.status === 'Pregnant')).length],
    ].map(([k, v]) => `<div class="card kpi"><div class="n">${v}</div><div class="l">${k}</div></div>`).join('');
    view.querySelector('#rows').innerHTML = shown.map((r) => `<tr class="click" data-id="${r.id}">
      <td class="code">${esc(r.code)}</td>
      <td><div>${esc(r.name_zh)}</div>${r.name_en ? `<div class="small muted">${esc(r.name_en)}</div>` : ''}</td>
      <td class="small">${r.people.map((p) => { const n = personNames(p); return `<div class="nowrap">${esc(n.zh)}${n.en ? ` <span class="muted">${esc(n.en)}</span>` : ''}${p.sex ? `<span class="muted">（${sexShort(p.sex)}）</span>` : ''}${p.remind ? ' <span title="开了打针微信提醒">⏰</span>' : ''}</div>`; }).join('') || '—'}</td>
      <td class="small">${r.people.map((p) => `<div class="row portal-cell">${portalChip(p)}${can('client.edit') ? `<button class="btn link sm" data-invite="${p.id}" data-email="${esc(p.email || '')}">${p.portal?.activated_at ? '重设密码' : p.portal ? '重发链接' : '邀请'}</button>` : ''}</div>`).join('') || '—'}</td>
      <td class="small">${r.people.map((p) => `<div>${esc(p.email || '—')}</div>`).join('') || '—'}</td>
      <td class="small">${r.people.map((p) => `<div>${esc(p.wechat || '—')}</div>`).join('') || '—'}</td>
      <td class="small nowrap">${r.people.map((p) => `<div>${esc(p.phone === '***' ? '***' : prettyPhone(p.phone) || '—')}${p.whatsapp && p.whatsapp !== '***' ? ` <a href="${esc(whatsappLink(p.whatsapp))}" target="_blank" rel="noopener" title="WhatsApp ${esc(prettyPhone(p.whatsapp))}">WA</a>` : ''}</div>`).join('') || '—'}</td>
      <td class="small nowrap">${esc(COUNTRY[r.country] || r.country || '—')} · ${esc(langNames(langsOf(r), '/') || '—')}</td>
      <td class="small">${esc(r.source || '—')}</td><td class="small">${esc(r.owner || '—')}</td>
      <td><div class="row wrap" style="gap:4px">${r.cases.map(casePill).join('') || '<span class="muted small">—</span>'}</div></td>
      <td class="small nowrap">${r.last_contact ? fmt(r.last_contact) : '—'}</td><td class="small nowrap">${fmtDate(r.created_at.slice(0, 10))}</td></tr>`).join('')
      || '<tr><td colspan="13" class="empty">没有找到客户</td></tr>';
  };
  let t;
  view.querySelector('#f-q').oninput = (e) => { clearTimeout(t); t = setTimeout(() => { state.q = e.target.value.trim(); draw(); }, 250); };
  for (const k of ['type', 'status', 'country', 'lang', 'portal']) view.querySelector(`#f-${k}`).onchange = (e) => { state[k] = e.target.value; draw(); };
  // 新建客户 = 建客户档案 + 第一个案例（和案例看板的"新建案例"同一个表单）
  view.querySelector('#new-client')?.addEventListener('click', () => newCaseModal(ctx));
  view.addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    const inv = e.target.closest('[data-invite]');
    if (inv) { inviteModal(Number(inv.dataset.invite), inv.dataset.email, draw); return; }
    const tr = e.target.closest('tr[data-id]');
    if (tr) detail(rows.find((r) => r.id === Number(tr.dataset.id)), draw, reopen);
  });
  await draw();
  // 从案例页点客户编号进来：直接打开这位客户
  const hit = openId && rows.find((r) => r.id === Number(openId));
  if (hit) detail(hit, draw, reopen);
  async function reopen(id) { await draw(); const r = rows.find((x) => x.id === id); if (r) detail(r, draw, reopen); }
}

function detail(r, redraw, reopen) {
  const editable = can('client.edit');
  const contactLocked = !can('client.contact');
  const dis = editable ? '' : 'disabled';
  const field = (name, label, val, attrs = '') => `<label class="field"><span>${label}</span><input class="input" name="${name}" value="${esc(val || '')}" ${dis} ${attrs}></label>`;
  const opt = { editable, contactLocked };
  const { el } = modal({
    title: `${r.code} · ${r.name_zh}`, wide: true, submit: '保存', footer: editable,
    body: `<div class="stack">
      <div class="grid g3">
        ${field('name_zh', '家庭称呼', r.name_zh, 'required placeholder="如：吴先生 & 郑女士"')}
        ${field('name_en', '英文名（家庭）', r.name_en)}
        <label class="field"><span>来源</span><select class="input" name="source" ${dis}>${opts(CLIENT_SOURCES, r.source || '网站')}</select></label></div>
      <div class="grid g3">
        <label class="field"><span>国家</span><select class="input" name="country" ${dis}>${opts(COUNTRY, r.country || 'CN')}</select></label>
        <div class="field"><span>沟通语言 <span class="muted small">可多选，先点的是主要语言</span></span>${langPick('language', langsOf(r).length ? langsOf(r) : ['zh'], dis)}</div>
        ${field('notes', '备注', r.notes)}</div>
      <div class="row" style="justify-content:space-between;margin-top:6px"><h2>家庭成员 <span class="muted small" style="font-family:var(--sans);font-weight:400">每人一份资料；检查、知情同意书、用药、提醒按人分开</span></h2>
        ${editable ? '<button type="button" class="btn ghost sm" id="add-person">＋ 添加成员</button>' : ''}</div>
      ${contactLocked ? '<div class="notice">你的账号没有"看客户联系方式"权限，微信、电话、邮箱显示为 ***，也不能修改。</div>' : ''}
      <div id="people" class="stack">${r.people.map((p, i) => personCard(p, i, { ...opt, country: r.country || 'CN', removable: r.people.length > 1 })).join('')}</div>
      <div class="card"><div class="hd"><h2>名下案例</h2><span class="muted small">负责人 ${esc(r.owner || '—')}</span>
        ${editable ? '<button type="button" class="btn ghost sm" id="another-case" style="margin-left:auto">＋ 再开一个案例</button>' : ''}</div>
      <div class="list">${r.cases.map((c) => `<a class="item click" href="/ivf/cases/${c.id}"><span class="code" style="min-width:64px">${esc(c.code)}</span>
        <span class="grow">${esc(CASE_TYPES[c.case_type])}<span class="small muted"> · ${esc(c.clinic || '未定诊所')}</span></span>
        <span class="pill">${esc(CASE_STATUS[c.status] || c.status)}</span></a>`).join('') || '<div class="empty">还没有案例</div>'}</div></div></div>`,
    onSubmit: async (f) => {
      const body = Object.fromEntries(['name_zh', 'name_en', 'country', 'language', 'source', 'notes'].map((k) => [k, f[k].value]));
      body.people = readPeople(f, { contactLocked });
      if (body.people.some((p) => !p.cn_last.trim() && !p.name_zh)) { toast('每位成员都要填中文姓', true); return false; }
      await api.patch(`/clients/${r.id}`, body);
      toast('客户资料已保存');
      redraw();
    },
  });
  const box = el.querySelector('#people');
  bindPeople(el, { onChange: () => { el.remove(); reopen(r.id); } });
  el.querySelector('#add-person')?.addEventListener('click', () => {
    box.insertAdjacentHTML('beforeend', personCard({}, box.children.length, { ...opt, country: r.country || 'CN' }));
    box.lastElementChild.querySelector('input').focus();
  });
  el.querySelector('#another-case')?.addEventListener('click', () => { el.remove(); newCaseModal(window.__mqctx, r); });
  box.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-remove-person]'); if (!b) return;
    const card = b.closest('[data-person]');
    if (!card.dataset.id) { card.remove(); return; }
    if (!confirm('删除这位家庭成员？')) return;
    try { await api.del(`/people/${card.dataset.id}`); card.remove(); toast('已删除'); redraw(); } catch (err) { toast(err.message, true); }
  });
}
