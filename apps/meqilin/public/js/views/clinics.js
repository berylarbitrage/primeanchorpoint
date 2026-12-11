// 对接诊所（和其他合作机构）：联系人信息必填；看哪些案例 / 周期在这家诊所。
import { api } from '../api.js';
import { can } from '../session.js';
import { esc, toast, modal, opts, TZ_NAME } from '../ui.js';
import { ORG_KINDS, CASE_TYPES, CASE_STATUS, CYCLE_STATUS } from '../categories.js';
import { normalizeOrg } from '../validate.js';
import { COUNTRY_NAMES as COUNTRIES, LANGUAGES, prettyPhone, whatsappLink, formatAddress, splitNameEn } from '../intl.js';
import { phoneField, readPhone, addressFields, readAddress, bindAddresses, langSelect } from './fields.js';

const TZS = { 'America/Los_Angeles': '美西（圣地亚哥 / 洛杉矶）', 'America/Tijuana': '蒂华纳', 'America/New_York': '美东', 'Asia/Shanghai': '北京' };

const cName = (c) => (c.first_name || c.last_name
  ? `${c.prefix ? `<span class="muted">${esc(c.prefix)}</span> ` : ''}${esc(c.first_name || '')} <b>${esc(c.last_name || '')}</b>` : esc(c.name || ''));
const contactTable = (contacts) => (contacts?.length ? `<table class="tbl contacts"><thead><tr><th>联系人（名 姓）</th><th>职位</th><th>电话</th><th>WhatsApp</th><th>邮箱</th><th>微信</th><th>语言</th></tr></thead><tbody>
  ${contacts.map((c) => `<tr><td class="nowrap">${c.primary ? '<span class="pill gold" title="主联系人">主</span> ' : ''}${cName(c)}</td><td class="small">${esc(c.title || '')}</td>
    <td class="small nowrap">${c.phone ? `<a href="tel:${esc(c.phone.replace(/[^\d+]/g, ''))}">${esc(prettyPhone(c.phone))}</a>` : '—'}</td>
    <td class="small nowrap">${c.whatsapp ? `<a href="${esc(whatsappLink(c.whatsapp))}" target="_blank" rel="noopener">${esc(prettyPhone(c.whatsapp))}</a>` : '—'}</td>
    <td class="small">${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : '—'}</td><td class="small">${esc(c.wechat || '—')}</td>
    <td class="small">${esc(LANGUAGES[c.language] || '')}</td></tr>`).join('')}</tbody></table>`
  : '<div class="notice red" style="margin:12px 16px">还没有联系人，请补上</div>');

export async function renderList(view, _p, ctx) {
  ctx.crumbs(`${ctx.portal}.meqilin`, '对接诊所');
  const state = { kind: 'clinic', q: '', country: '', status: 'on' };
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Partners</div><h1>对接诊所</h1>
    <div class="sub">合作诊所和机构的联系人、地址、时区。案例和捐卵周期按诊所关联，案例页上直接显示主联系人</div></div>
    <div class="actions">${can('clinic.edit') ? '<button class="btn" id="new-org">＋ 新增诊所</button>' : ''}</div></div>
    <div class="filters"><div class="seg" id="kind"><button data-k="clinic" class="on">诊所</button><button data-k="">全部机构</button></div>
      <input class="input" id="f-q" placeholder="搜名称、编号、联系人、电话、邮箱" style="width:260px">
      <select class="input" id="f-country"><option value="">全部国家</option>${opts(COUNTRIES)}</select>
      <select class="input" id="f-status"><option value="on">在用</option><option value="">全部（含停用）</option><option value="off">已停用</option></select></div>
    <div id="orgs" class="stack"></div>`;
  const draw = async () => {
    const all = await api.get(`/orgs${state.kind ? `?kind=${state.kind}` : ''}`);
    const q = state.q.toLowerCase(); const qd = q.replace(/\D/g, '');
    const rows = all.filter((o) => (!state.country || o.country === state.country)
      && (!state.status || (state.status === 'on' ? o.active !== false : o.active === false))
      && (!q || [o.name, o.code, o.city, ...o.contacts.flatMap((c) => [c.name, c.email, c.wechat])].some((x) => String(x || '').toLowerCase().includes(q))
        || (qd.length >= 4 && o.contacts.some((c) => `${c.phone} ${c.whatsapp}`.replace(/\D/g, '').includes(qd)))));
    view.querySelector('#orgs').innerHTML = rows.map((o) => `<div class="card org ${o.active === false ? 'off' : ''}">
      <div class="hd"><div>${o.code ? `<span class="code small" style="margin-right:8px">${esc(o.code)}</span>` : ''}<a href="/${ctx.portal}/clinics/${o.id}"><h2 style="display:inline">${esc(o.name)}</h2></a>
        <span class="pill outline" style="margin-left:8px">${esc(ORG_KINDS[o.kind])}</span>${o.active === false ? ' <span class="pill grey">已停用</span>' : ''}
        <div class="small muted" style="margin-top:4px">${esc(o.addr ? formatAddress(o.addr) : [o.address, o.city, COUNTRIES[o.country]].filter(Boolean).join(', '))} · ${esc(TZ_NAME[o.timezone] || o.timezone)}时间 · ${esc(LANGUAGES[o.language] || '')}</div></div>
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
  let t;
  view.querySelector('#f-q').oninput = (e) => { clearTimeout(t); t = setTimeout(() => { state.q = e.target.value.trim(); draw(); }, 200); };
  view.querySelector('#f-country').onchange = (e) => { state.country = e.target.value; draw(); };
  view.querySelector('#f-status').onchange = (e) => { state.status = e.target.value; draw(); };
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
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">${esc(ORG_KINDS[o.kind])}${o.code ? ` · ${esc(o.code)}` : ''}</div><h1>${esc(o.name)}</h1>
    <div class="sub">${esc([o.city, COUNTRIES[o.country]].filter(Boolean).join(' · '))} · ${esc(TZ_NAME[o.timezone] || o.timezone)}时间 · ${esc(LANGUAGES[o.language] || '')}${o.active === false ? ' · <b>已停用</b>' : ''}</div></div>
    <div class="actions">${can('clinic.edit') ? '<button class="btn ghost" id="edit">编辑</button>' : ''}</div></div>
    <div class="grid g-main">
      <div class="card"><div class="hd"><h2>联系人</h2><span class="muted small">${o.contacts.length} 位</span></div>${contactTable(o.contacts)}</div>
      <div class="card"><div class="hd"><h2>基本信息</h2></div><div class="bd stack small">
        <div><div class="muted">编号</div><span class="code">${esc(o.code || '—')}</span></div>
        <div><div class="muted">地址</div>${esc(o.addr ? formatAddress(o.addr) : o.address || '—')}${o.addr?.verified ? ' <span class="pill">✓ 已验证</span>' : ''}</div>
        <div><div class="muted">沟通语言</div>${esc(LANGUAGES[o.language] || '—')}</div>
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

const contactRow = (c = {}, i = 0, country = 'US') => {
  const sp = !('first_name' in c) && c.name ? splitNameEn(c.name) : { prefix: c.prefix, first: c.first_name, last: c.last_name };
  return `<div class="contact-card" data-row>
  <div class="grid g4">
    <label class="field"><span>称谓</span><select class="input" name="c_prefix">${['', 'Dr.', 'Mr.', 'Ms.', 'Mrs.'].map((x) => `<option ${x === (sp.prefix || '') ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
    <label class="field"><span>名 First *</span><input class="input" name="c_first" value="${esc(sp.first || '')}"></label>
    <label class="field"><span>姓 Last *</span><input class="input" name="c_last" value="${esc(sp.last || '')}"></label>
    <label class="field"><span>职位</span><input class="input" name="c_title" placeholder="如 IVF 协调护士" value="${esc(c.title || '')}"></label></div>
  <div class="grid g4">
    ${phoneField(`c${i}_phone`, '电话', c.phone, { country })}
    ${phoneField(`c${i}_whatsapp`, 'WhatsApp', c.whatsapp, { country })}
    <label class="field"><span>邮箱</span><input class="input" name="c_email" value="${esc(c.email || '')}"></label>
    <label class="field"><span>微信（可选）</span><input class="input" name="c_wechat" value="${esc(c.wechat || '')}"></label></div>
  <div class="row small"><label class="row nowrap">语言 <select class="input" name="c_language" style="width:auto"><option value="">同机构</option>${Object.entries(LANGUAGES).map(([k, v]) => `<option value="${k}" ${c.language === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
    <label class="row nowrap" title="主联系人：案例页上显示这位"><input type="radio" name="c_primary" value="${i}" ${c.primary ? 'checked' : ''}> 主联系人</label>
    <span class="grow"></span><button type="button" class="btn link sm" data-del title="删除这位">删除这位</button></div></div>`;
};

function orgForm(o, done) {
  const isNew = !o;
  o = o || { kind: 'clinic', country: 'US', timezone: 'America/Los_Angeles', language: 'en', contacts: [{ primary: true }], active: true };
  const addr = o.addr || (o.address ? { country: o.country, line1: o.address, city: o.city } : null);
  let n = 0;
  const { el, close } = modal({
    title: isNew ? '新增对接诊所' : `编辑 · ${o.name}`, wide: true, submit: '保存',
    body: `<div class="stack">
      <div class="grid g2">
        <label class="field"><span>名称 *</span><input class="input" name="name" value="${esc(o.name || '')}" required></label>
        <label class="field"><span>类型</span><select class="input" name="kind">${opts(ORG_KINDS, o.kind)}</select></label></div>
      ${addressFields('o_', addr, { country: o.country || 'US', title: '地址（国家决定编号里的国家代码）' })}
      <div class="grid g3">
        <label class="field"><span>时区（截止时间按这个换算）</span><select class="input" name="timezone">${opts(TZS, o.timezone)}</select></label>
        <label class="field"><span>沟通语言</span>${langSelect('language', o.language || 'en')}</label>
        <label class="field"><span>网址</span><input class="input" name="website" value="${esc(o.website || '')}"></label></div>
      ${o.code ? `<div class="small muted">编号 <span class="code">${esc(o.code)}</span>（建档时生成，不会变）</div>` : '<div class="small muted">编号保存后自动生成：CL-国家-日期-序号（机构是 OR-）</div>'}
      <div><div class="row" style="justify-content:space-between;margin-bottom:6px"><b>联系人</b><span class="small muted">诊所至少一位；名和姓分开填，电话和邮箱至少一个，电话选国家区号</span></div>
        <div id="contacts" class="stack" style="gap:10px">${o.contacts.map((c) => contactRow(c, n++, o.country || 'US')).join('')}</div>
        <button type="button" class="btn ghost sm" id="add-contact" style="margin-top:8px">＋ 再加一位联系人</button></div>
      <label class="field"><span>备注</span><textarea class="input" name="notes" rows="2">${esc(o.notes || '')}</textarea></label>
      ${isNew ? '' : `<label class="row small"><input type="checkbox" name="active" ${o.active !== false ? 'checked' : ''}> 在用（取消勾选 = 停用，新建案例时不再出现）</label>`}
    </div>`,
    onSubmit: async (f) => {
      const rows = [...f.querySelectorAll('[data-row]')];
      const primaryIdx = rows.findIndex((r) => r.querySelector('[name=c_primary]').checked);
      const val = (r, k) => r.querySelector(`[name=${k}]`).value;
      const contacts = rows.map((r, i) => {
        const ph = r.querySelector('[data-phone$="_phone"]').dataset.phone; const wa = r.querySelector('[data-phone$="_whatsapp"]').dataset.phone;
        return { prefix: val(r, 'c_prefix'), first_name: val(r, 'c_first'), last_name: val(r, 'c_last'), title: val(r, 'c_title'),
          phone: readPhone(r, ph) || '', whatsapp: readPhone(r, wa) || '', email: val(r, 'c_email'), wechat: val(r, 'c_wechat'), language: val(r, 'c_language'), primary: i === primaryIdx };
      });
      const a = readAddress(f, 'o_');
      const body = { name: f.name.value, kind: f.kind.value, addr: a, country: a.country, timezone: f.timezone.value, language: f.language.value,
        website: f.website.value, notes: f.notes.value, contacts, ...(isNew ? {} : { active: f.active.checked }) };
      const { error } = normalizeOrg(body);
      if (error) { toast(error, true); return false; }
      if (isNew) await api.post('/orgs', body); else await api.patch(`/orgs/${o.id}`, body);
      toast(isNew ? '已新增' : '已保存');
      done?.();
    },
  });
  const box = el.querySelector('#contacts');
  const renumber = () => box.querySelectorAll('[name=c_primary]').forEach((r, i) => { r.value = i; });
  bindAddresses(el);
  el.querySelector('#add-contact').onclick = () => { box.insertAdjacentHTML('beforeend', contactRow({}, n++, el.querySelector('[name=o_country]').value)); box.lastElementChild.querySelector('input').focus(); };
  box.addEventListener('click', (e) => { if (e.target.closest('[data-del]')) { e.target.closest('[data-row]').remove(); renumber(); } });
  void close;
}
