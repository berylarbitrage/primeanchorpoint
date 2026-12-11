// 对接诊所（和其他合作机构）：联系人信息必填；看哪些案例 / 周期在这家诊所。
import { api } from '../api.js';
import { can } from '../session.js';
import { esc, toast, modal, opts, TZ_NAME } from '../ui.js';
import { ORG_KINDS, COUNTRIES, CASE_TYPES, CASE_STATUS, CYCLE_STATUS } from '../categories.js';
import { normalizeOrg } from '../validate.js';

const TZS = { 'America/Los_Angeles': '美西（圣地亚哥 / 洛杉矶）', 'America/Tijuana': '蒂华纳', 'America/New_York': '美东', 'Asia/Shanghai': '北京' };

const contactTable = (contacts) => (contacts?.length ? `<table class="tbl contacts"><thead><tr><th>联系人</th><th>职位</th><th>电话</th><th>邮箱</th><th>微信</th></tr></thead><tbody>
  ${contacts.map((c) => `<tr><td>${c.primary ? '<span class="pill gold" title="主联系人">主</span> ' : ''}${esc(c.name)}</td><td class="small">${esc(c.title || '')}</td>
    <td class="small nowrap">${c.phone ? `<a href="tel:${esc(c.phone.replace(/[^\d+]/g, ''))}">${esc(c.phone)}</a>` : '—'}</td>
    <td class="small">${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : '—'}</td><td class="small">${esc(c.wechat || '—')}</td></tr>`).join('')}</tbody></table>`
  : '<div class="notice red" style="margin:12px 16px">还没有联系人，请补上</div>');

export async function renderList(view, _p, ctx) {
  ctx.crumbs(`${ctx.portal}.meqilin`, '对接诊所');
  const state = { kind: 'clinic' };
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Partners</div><h1>对接诊所</h1>
    <div class="sub">合作诊所和机构的联系人、地址、时区。案例和捐卵周期按诊所关联，案例页上直接显示主联系人</div></div>
    <div class="actions">${can('clinic.edit') ? '<button class="btn" id="new-org">＋ 新增诊所</button>' : ''}</div></div>
    <div class="filters"><div class="seg" id="kind"><button data-k="clinic" class="on">诊所</button><button data-k="">全部机构</button></div></div>
    <div id="orgs" class="stack"></div>`;
  const draw = async () => {
    const rows = await api.get(`/orgs${state.kind ? `?kind=${state.kind}` : ''}`);
    view.querySelector('#orgs').innerHTML = rows.map((o) => `<div class="card org ${o.active === false ? 'off' : ''}">
      <div class="hd"><div><a href="/${ctx.portal}/clinics/${o.id}"><h2 style="display:inline">${esc(o.name)}</h2></a>
        <span class="pill outline" style="margin-left:8px">${esc(ORG_KINDS[o.kind])}</span>${o.active === false ? ' <span class="pill grey">已停用</span>' : ''}
        <div class="small muted" style="margin-top:4px">${esc([o.city, COUNTRIES[o.country]].filter(Boolean).join(' · '))}${o.address ? ` · ${esc(o.address)}` : ''} · ${esc(TZ_NAME[o.timezone] || o.timezone)}时间</div></div>
        <div class="more row">${o.kind === 'clinic' ? `<span class="small muted">进行中案例 <b>${o.active_cases ?? 0}</b> · 周期 <b>${o.active_cycles ?? 0}</b></span>` : ''}
          ${can('clinic.edit') ? `<button class="btn sm ghost" data-edit="${o.id}">编辑</button>` : ''}</div></div>
      ${contactTable(o.contacts)}</div>`).join('') || '<div class="empty">还没有机构</div>';
    view._rows = rows;
  };
  view.querySelector('#kind').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    view.querySelectorAll('#kind button').forEach((x) => x.classList.toggle('on', x === b));
    state.kind = b.dataset.k; draw();
  };
  view.querySelector('#new-org')?.addEventListener('click', () => orgForm(null, draw));
  view.querySelector('#orgs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-edit]');
    if (b) orgForm(view._rows.find((o) => o.id === Number(b.dataset.edit)), draw);
  });
  await draw();
}

export async function renderDetail(view, [id], ctx) {
  const { org: o, cases, cycles, donors = [], mail = [] } = await api.get(`/orgs/${id}`);
  ctx.crumbs(`${ctx.portal}.meqilin`, `<a href="/${ctx.portal}/clinics">对接诊所</a>`, esc(o.name));
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">${esc(ORG_KINDS[o.kind])}</div><h1>${esc(o.name)}</h1>
    <div class="sub">${esc([o.city, COUNTRIES[o.country]].filter(Boolean).join(' · '))} · ${esc(TZ_NAME[o.timezone] || o.timezone)}时间${o.active === false ? ' · <b>已停用</b>' : ''}</div></div>
    <div class="actions">${can('clinic.edit') ? '<button class="btn ghost" id="edit">编辑</button>' : ''}</div></div>
    <div class="grid g-main">
      <div class="card"><div class="hd"><h2>联系人</h2><span class="muted small">${o.contacts.length} 位</span></div>${contactTable(o.contacts)}</div>
      <div class="card"><div class="hd"><h2>基本信息</h2></div><div class="bd stack small">
        <div><div class="muted">地址</div>${esc(o.address || '—')}</div>
        <div><div class="muted">网址</div>${o.website ? esc(o.website) : '—'}</div>
        <div><div class="muted">备注</div>${esc(o.notes || '—')}</div></div></div>
    </div>
    <div class="grid g2" style="margin-top:18px">
      <div class="card"><div class="hd"><h2>案例</h2><span class="muted small">${cases.length}</span></div><div class="list">
        ${cases.map((c) => `<a class="item click" href="/ivf/cases/${c.id}"><span class="code" style="min-width:64px">${esc(c.code)}</span><span class="grow">${esc(c.client_name)}<span class="small muted"> · ${esc(CASE_TYPES[c.case_type])}</span></span><span class="pill">${esc(CASE_STATUS[c.status] || c.status)}</span></a>`).join('') || '<div class="empty">暂无</div>'}</div></div>
      <div class="card"><div class="hd"><h2>捐卵 / 捐精周期</h2><span class="muted small">${cycles.length}</span></div><div class="list">
        ${cycles.map((y) => `<a class="item click" href="/donor/cycles/${y.id}"><span class="code" style="min-width:64px">${esc(y.code)}</span><span class="grow">捐献者 ${esc(y.donor_code)}</span><span class="pill">${esc(CYCLE_STATUS[y.status] || y.status)}</span></a>`).join('') || '<div class="empty">暂无</div>'}</div></div>
      <div class="card"><div class="hd"><h2>对应的捐献者</h2><span class="muted small">${donors.length}</span></div><div class="list">
        ${donors.map((x) => `<a class="item click" href="/donor/donors/${x.id}"><span class="code" style="min-width:64px">${esc(x.code)}</span><span class="grow small muted">${x.kind === 'egg' ? '捐卵' : '捐精'}</span><span class="pill outline">${esc(x.status)}</span></a>`).join('') || '<div class="empty">暂无</div>'}</div></div>
      <div class="card"><div class="hd"><h2>最近邮件往来</h2><span class="muted small">${mail.length}</span></div><div class="list">
        ${mail.map((m) => `<a class="item click" href="${m.case_id ? `/ivf/cases/${m.case_id}` : m.donor_cycle_id ? `/donor/cycles/${m.donor_cycle_id}` : `/donor/donors/${m.donor_id}`}">
          <span class="pill ${m.direction === 'out' ? 'outline' : 'gold'}">${m.direction === 'out' ? '发出' : '来信'}</span><span class="code" style="min-width:56px">${esc(m.ref || '')}</span>
          <span class="grow small">${esc(m.subject)}</span>${m.unfiled ? `<span class="pill red">${m.unfiled} 个待归档</span>` : ''}<span class="small muted nowrap">${esc(String(m.created_at).slice(5, 10))}</span></a>`).join('') || '<div class="empty">还没有邮件</div>'}</div></div>
    </div>`;
  view.querySelector('#edit')?.addEventListener('click', () => orgForm(o, () => ctx.refresh()));
}

const contactRow = (c = {}, i = 0) => `<div class="contact-row" data-row>
  <input class="input" name="c_name" placeholder="姓名 *" value="${esc(c.name || '')}">
  <input class="input" name="c_title" placeholder="职位，如 IVF 协调护士" value="${esc(c.title || '')}">
  <input class="input" name="c_phone" placeholder="电话" value="${esc(c.phone || '')}">
  <input class="input" name="c_email" placeholder="邮箱" value="${esc(c.email || '')}">
  <input class="input" name="c_wechat" placeholder="微信（可选）" value="${esc(c.wechat || '')}">
  <label class="small row nowrap" title="主联系人：案例页上显示这位"><input type="radio" name="c_primary" value="${i}" ${c.primary ? 'checked' : ''}> 主</label>
  <button type="button" class="btn link sm" data-del title="删除这位">✕</button></div>`;

function orgForm(o, done) {
  const isNew = !o;
  o = o || { kind: 'clinic', country: 'US', timezone: 'America/Los_Angeles', contacts: [{ primary: true }], active: true };
  const { el, close } = modal({
    title: isNew ? '新增对接诊所' : `编辑 · ${o.name}`, wide: true, submit: '保存',
    body: `<div class="stack">
      <div class="grid g2">
        <label class="field"><span>名称 *</span><input class="input" name="name" value="${esc(o.name || '')}" required></label>
        <label class="field"><span>类型</span><select class="input" name="kind">${opts(ORG_KINDS, o.kind)}</select></label></div>
      <div class="grid g3">
        <label class="field"><span>城市</span><input class="input" name="city" value="${esc(o.city || '')}"></label>
        <label class="field"><span>国家</span><select class="input" name="country">${opts(COUNTRIES, o.country)}</select></label>
        <label class="field"><span>时区（截止时间按这个换算）</span><select class="input" name="timezone">${opts(TZS, o.timezone)}</select></label></div>
      <div class="grid g2">
        <label class="field"><span>地址</span><input class="input" name="address" value="${esc(o.address || '')}"></label>
        <label class="field"><span>网址</span><input class="input" name="website" value="${esc(o.website || '')}"></label></div>
      <div><div class="row" style="justify-content:space-between;margin-bottom:6px"><b>联系人</b><span class="small muted">诊所至少一位；每位要有姓名，电话和邮箱至少一个</span></div>
        <div id="contacts" class="stack" style="gap:6px">${o.contacts.map(contactRow).join('')}</div>
        <button type="button" class="btn ghost sm" id="add-contact" style="margin-top:8px">＋ 再加一位联系人</button></div>
      <label class="field"><span>备注</span><textarea class="input" name="notes" rows="2">${esc(o.notes || '')}</textarea></label>
      ${isNew ? '' : `<label class="row small"><input type="checkbox" name="active" ${o.active !== false ? 'checked' : ''}> 在用（取消勾选 = 停用，新建案例时不再出现）</label>`}
    </div>`,
    onSubmit: async (f) => {
      const rows = [...f.querySelectorAll('[data-row]')];
      const primaryIdx = rows.findIndex((r) => r.querySelector('[name=c_primary]').checked);
      const contacts = rows.map((r, i) => ({
        name: r.querySelector('[name=c_name]').value, title: r.querySelector('[name=c_title]').value, phone: r.querySelector('[name=c_phone]').value,
        email: r.querySelector('[name=c_email]').value, wechat: r.querySelector('[name=c_wechat]').value, primary: i === primaryIdx,
      }));
      const body = { name: f.name.value, kind: f.kind.value, city: f.city.value, country: f.country.value, timezone: f.timezone.value,
        address: f.address.value, website: f.website.value, notes: f.notes.value, contacts, ...(isNew ? {} : { active: f.active.checked }) };
      const { error } = normalizeOrg(body);
      if (error) { toast(error, true); return false; }
      if (isNew) await api.post('/orgs', body); else await api.patch(`/orgs/${o.id}`, body);
      toast(isNew ? '已新增' : '已保存');
      done?.();
    },
  });
  const box = el.querySelector('#contacts');
  const renumber = () => box.querySelectorAll('[name=c_primary]').forEach((r, i) => { r.value = i; });
  el.querySelector('#add-contact').onclick = () => { box.insertAdjacentHTML('beforeend', contactRow({}, box.children.length)); box.lastElementChild.querySelector('input').focus(); };
  box.addEventListener('click', (e) => { if (e.target.closest('[data-del]')) { e.target.closest('[data-row]').remove(); renumber(); } });
  void close;
}
