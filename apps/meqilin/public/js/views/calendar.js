// 日历：两个门户共用。周视图，按北京时间排。
// 两种看法：分类（每类一行：客户日程、捐献者日程、打针用药、付款、上传 / 文件截止、出行）和混排（每天一列全放一起）。
// 筛选：类别、搜编号 / 姓名 / 药名、诊所、负责人、打针状态（待打 / 已打 / 有凭证 / 漏打）。
// 打针的可以一键复制（一个人一天的药合成一段）、上传打针照片 / 视频；上传后变绿。
import { api } from '../api.js';
import { can } from '../session.js';
import { esc, fmt, dateStr, TZ_NAME, toast, pickFile } from '../ui.js';
import { groupDosesByDay, dayCopyText } from '../med-text.js';
import { copy } from './people-form.js';
import { composeFor } from './mail.js';

const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
export const LANES = [
  ['client', '客户日程', 'B 超、取卵、移植、验孕、产检'],
  ['donor', '捐献者日程', '捐献者的预约'],
  ['med', '打针用药', '按人按天；可复制、上传凭证'],
  ['monitor', '监测 / 抽血 / B 超', '诊所监测；可问诊所要结果、上传报告'],
  ['call', '视频通话', 'Zoom；结束后文字记录自动存档'],
  ['payment', '付款', '到期的款项'],
  ['deadline', '上传 / 文件截止', '步骤到期要传的文件、证件过期'],
  ['travel', '出行', '航班、酒店、接送'],
];
const DOSE_STATUS = { planned: '待打', done: '已打', proof: '有凭证', missed: '漏打', noproof: '打了没凭证' };
const state = { offset: 0, mode: 'lanes', cats: new Set(LANES.map((l) => l[0])), q: '', clinic: '', owner: '', dose: '' };

export async function render(view, _p, ctx) {
  ctx.crumbs(`${ctx.portal}.meqilin`, '日历');
  if (ctx.portal === 'donor' && !state._donorInit) { state.cats.delete('client'); state._donorInit = true; }
  const todayStr = dateStr(new Date());
  const today = new Date(`${todayStr}T00:00:00+08:00`);
  const dow = (new Date(`${todayStr}T12:00:00Z`).getUTCDay() + 6) % 7;
  const monday = new Date(today.getTime() - dow * 864e5 + state.offset * 7 * 864e5);
  const days = [...Array(7)].map((_, i) => dateStr(new Date(monday.getTime() + i * 864e5)));
  const data = await api.get(`/calendar?from=${monday.toISOString()}&to=${new Date(monday.getTime() + 7 * 864e5).toISOString()}`);
  // 待上传的步骤也当作"上传 / 文件截止"这一类
  // 用药说明里的"到诊所监测 / 抽血 / B 超"单独一栏，和打针分开
  const all = [...data.events.map((e) => (e.color === 'med' && e.dose_kind === 'appointment' ? { ...e, color: 'monitor' } : e)), ...data.due.map((s) => ({ ...s, id: `due-${s.id}`, color: 'deadline', at: s.due_at, title: `待上传：${s.name}`, upload: true, timezone: 'Asia/Shanghai' }))];
  const clinics = [...new Map(all.filter((e) => e.clinic_id).map((e) => [e.clinic_id, e.clinic])).entries()].filter(([, n]) => n);
  const owners = [...new Set(all.map((e) => e.owner).filter(Boolean))];
  const doseState = (e) => (e.proof_count ? 'proof' : e.dose_status);

  const match = (e) => {
    if (!state.cats.has(e.color)) return false;
    if (state.clinic && String(e.clinic_id) !== state.clinic) return false;
    if (state.owner && e.owner !== state.owner) return false;
    if (state.dose) {
      if (e.color !== 'med') return false;
      if (state.dose === 'noproof' ? !(e.dose_status === 'done' && !e.proof_count) : state.dose === 'proof' ? !e.proof_count : e.dose_status !== state.dose || (state.dose === 'done' && e.proof_count)) return false;
    }
    if (state.q) {
      const hay = [e.ref, e.title, e.client_name, e.person_name, e.drug, e.clinic, e.owner, e.name].join(' ').toLowerCase();
      if (!hay.includes(state.q.toLowerCase())) return false;
    }
    return true;
  };
  const shown = all.filter(match);
  const key = (iso) => dateStr(new Date(iso));
  const link = (e) => (e.case_id ? `/ivf/cases/${e.case_id}` : e.donor_cycle_id ? `/donor/cycles/${e.donor_cycle_id}` : e.donor_id ? `/donor/donors/${e.donor_id}` : '#');
  const when = (e) => {
    if (e.upload) return '今天要传';
    if (e.color === 'call') return `${TZ_NAME[e.timezone] || '当地'} ${fmt(e.at, e.timezone, { week: false })}${e.call_status === 'transcribed' ? ' · 已存文字记录' : ''}`;
    if (e.color === 'client' || e.color === 'donor') return e.timezone === 'Asia/Shanghai' ? `北京 ${fmt(e.at, 'Asia/Shanghai', { week: false }).split(' ')[1]}` : `${TZ_NAME[e.timezone] || '当地'} ${fmt(e.at, e.timezone, { week: false })}`;
    if (e.color === 'med' || e.color === 'monitor') return `${TZ_NAME[e.timezone] || '当地'} ${fmt(e.at, e.timezone, { week: false }).split(' ')[1] || ''} · 北京 ${fmt(e.at, 'Asia/Shanghai', { week: false }).split(' ')[1] || ''}`;
    return { payment: '付款到期', deadline: '文件到期', travel: '出行' }[e.color] || '';
  };
  const ev = (e) => {
    if (e.color === 'med') return '';
    return `<a class="ev ${e.color} ${e.key_day ? 'key' : ''}" href="${link(e)}"><b>${e.color === 'call' ? '▶ ' : ''}${esc(e.ref || '')} ${esc(e.title)}</b><span>${esc(when(e))}${e.clinic ? ` · ${esc(e.clinic)}` : ''}</span></a>`;
  };
  // 打针：一个人一天一张卡，里面每针一行；颜色：待打紫、已打灰绿、有凭证绿、漏打红
  const medCards = (list) => groupDosesByDay(list.map((e) => ({ ...e, starts_at: e.starts_at || e.at, timezone: e.timezone, person_id: e.person_id || `${e.ref}` , on_date: key(e.at) })))
    .map((g) => {
      const e0 = g.doses[0];
      const allProof = g.doses.every((d) => d.proof_count);
      const anyMissed = g.doses.some((d) => d.dose_status === 'missed');
      return `<div class="ev med ${allProof ? 'proof' : anyMissed ? 'missed' : g.doses.every((d) => d.dose_status === 'done') ? 'done' : ''}">
        <a href="${link(e0)}"><b>${esc(e0.ref || '')} ${esc(e0.person_name || e0.client_name || '')}</b></a><span class="tzl">${esc(TZ_NAME[e0.timezone] || '当地')}时间</span>
        ${g.doses.map((d) => `<div class="mdose ${doseState(d) || ''}"><span>${esc(d.at_time || fmt(d.at, d.timezone, { week: false }).split(' ')[1] || '')}</span> ${esc(d.drug || d.title)} ${esc(d.dose || '')}
          ${d.proof_count ? '<i title="已上传凭证">✓凭证</i>' : d.dose_status === 'done' ? '<i title="已打">✓</i>' : d.dose_status === 'missed' ? '<i title="漏打">✗</i>' : ''}
          ${can('step.work') && d.dose_id ? `<button class="btn link sm" data-up="${d.dose_id}" title="上传打针照片 / 视频">⬆凭证</button>` : ''}</div>`).join('')}
        <div class="ev-actions"><button class="btn sm ghost" data-copy="${esc(g.key)}" title="复制这个人当天的用药">⧉ 复制</button></div></div>`;
    }).join('');
  // 监测：每次一张卡；可以问诊所要结果、上传报告、勾已做
  const monitorCard = (e) => `<div class="ev monitor ${e.dose_status === 'done' ? 'done' : ''}">
      <a href="${link(e)}"><b>${esc(e.ref || '')} ${esc(e.person_name || e.client_name || '')}</b></a>
      <div class="mdose ${e.dose_status || ''}"><span>${esc(e.at_time || '')}</span> ${esc(e.drug || e.title)} ${e.dose_status === 'done' ? '<i title="已做">✓</i>' : e.dose_status === 'missed' ? '<i>✗</i>' : ''}</div>
      <span class="tzl">${esc(when(e))}${e.clinic ? ` · ${esc(e.clinic)}` : ''}</span>
      <div class="ev-actions">${can('mail.send') ? `<button class="btn sm ghost" data-mon-mail="${esc(e.id)}" title="给诊所发邮件：问结果、要报告">✉ 诊所</button>` : ''}
        ${can('step.work') ? `<button class="btn sm ghost" data-mon-up="${esc(e.id)}" title="上传这次监测的报告 / 结果">⬆ 报告</button>
        ${e.dose_id && e.dose_status !== 'done' ? `<button class="btn sm ghost" data-mon-done="${e.dose_id}" title="记为已做">✓</button>` : ''}` : ''}</div></div>`;
  const cellFor = (cat, k) => {
    const list = shown.filter((e) => e.color === cat && key(e.at) === k);
    if (cat === 'med') return medCards(list);
    if (cat === 'monitor') return list.map(monitorCard).join('');
    if (cat === 'deadline') {
      const ups = list.filter((e) => e.upload);
      const rest = list.filter((e) => !e.upload);
      return `${ups.length ? `<div class="ev upload" title="${esc(ups.map((u) => `${u.ref} ${u.name}`).join('\n'))}"><b>今日上传 ${ups.length} 项</b><span>${esc(ups.slice(0, 4).map((u) => u.ref).join(' · '))}</span></div>` : ''}${rest.map(ev).join('')}`;
    }
    return list.map(ev).join('');
  };
  const dayHead = (k) => { const p = k.split('-'); return `${WD[new Date(`${k}T12:00:00Z`).getUTCDay()]} ${+p[1]}/${+p[2]}`; };
  // 捐献者门户：没有"客户日程"这一类
  const LN = ctx.portal === 'donor' ? LANES.filter(([c]) => c !== 'client') : LANES;
  const lanes = LN.filter(([c]) => state.cats.has(c));
  const counts = Object.fromEntries(LANES.map(([c]) => [c, all.filter((e) => e.color === c).length]));

  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Calendar</div><h1>日历</h1><div class="sub">按北京时间排，每个预约同时标当地时间。大部分日程从流程步骤自动生成。</div></div>
    <div class="actions"><div class="seg" id="mode"><button data-m="lanes" class="${state.mode === 'lanes' ? 'on' : ''}">分类</button><button data-m="mixed" class="${state.mode === 'mixed' ? 'on' : ''}">混排</button></div>
      <button class="btn ghost" data-w="-1">‹ 上周</button><button class="btn ghost" data-w="0">本周</button><button class="btn ghost" data-w="1">下周 ›</button></div></div>
  <div class="filters cal-filters">
    <div class="chips">${LN.map(([c, l]) => `<label class="chip ${c} ${state.cats.has(c) ? 'on' : ''}"><input type="checkbox" data-cat="${c}" ${state.cats.has(c) ? 'checked' : ''}> ${l} <span class="muted">${counts[c]}</span></label>`).join('')}</div>
    <input class="input" id="f-q" placeholder="搜编号、姓名、药名" value="${esc(state.q)}" style="width:180px">
    <select class="input" id="f-clinic"><option value="">全部诊所</option>${clinics.map(([id, n]) => `<option value="${id}" ${String(id) === state.clinic ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
    <select class="input" id="f-owner"><option value="">全部负责人</option>${owners.map((o) => `<option ${o === state.owner ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>
    <select class="input" id="f-dose"><option value="">打针：全部</option>${Object.entries(DOSE_STATUS).map(([k, v]) => `<option value="${k}" ${k === state.dose ? 'selected' : ''}>${v}</option>`).join('')}</select>
    ${state.q || state.clinic || state.owner || state.dose || LN.some(([c]) => !state.cats.has(c)) ? '<button class="btn sm ghost" id="f-clear">清除筛选</button>' : ''}
    <span class="muted small">显示 ${shown.length} / ${all.length}</span></div>
  ${state.mode === 'lanes' ? `<div class="cal-lanes" style="--days:7">
      <div class="lh corner"></div>${days.map((k) => `<div class="lh ${k === todayStr ? 'today' : ''}">${dayHead(k)}</div>`).join('')}
      ${lanes.map(([c, l, hint]) => `<div class="lane-name ${c}"><b>${l}</b><span>${hint}</span></div>${days.map((k) => `<div class="lane-cell ${k === todayStr ? 'today' : ''}">${cellFor(c, k)}</div>`).join('')}`).join('')}
    </div>`
    : `<div class="cal">${days.map((k) => `<div class="day ${k === todayStr ? 'today' : ''}"><div class="dh">${dayHead(k)}</div>${lanes.map(([c]) => cellFor(c, k)).join('')}</div>`).join('')}</div>`}
  <div class="legend">${ctx.portal === 'donor' ? '' : '<span><i style="border-color:#8db0c9;background:var(--blue-100)"></i>客户日程</span>'}<span><i style="border-color:#e0a690;background:var(--coral-100)"></i>捐献者日程</span>
    <span><i style="border-color:#b59ad6;background:#f3edfa"></i>打针待打</span><span><i style="border-color:#3f8f63;background:#e4f3ea"></i>打针已上传凭证</span><span><i style="border-color:#5b9bb5;background:#e8f3f7"></i>监测 / 抽血 / B 超</span><span><i style="border-color:#c0504d;background:#fbe9e7"></i>漏打</span>
    <span><i style="border-color:#8fc4ad;background:var(--pay-100)"></i>付款</span><span><i style="border-color:#e7c36f;background:var(--amber-100)"></i>上传和文件截止</span>
    <span><i style="border-color:#7f8ea6;background:var(--navy-100)"></i>出行</span></div>`;

  const again = () => render(view, _p, ctx);
  view.querySelectorAll('[data-w]').forEach((b) => { b.onclick = () => { state.offset = b.dataset.w === '0' ? 0 : state.offset + Number(b.dataset.w); again(); }; });
  view.querySelector('#mode').onclick = (e) => { const b = e.target.closest('button'); if (b) { state.mode = b.dataset.m; again(); } };
  view.querySelectorAll('[data-cat]').forEach((x) => { x.onchange = () => { if (x.checked) state.cats.add(x.dataset.cat); else state.cats.delete(x.dataset.cat); again(); }; });
  let t;
  view.querySelector('#f-q').oninput = (e) => { clearTimeout(t); t = setTimeout(() => { state.q = e.target.value.trim(); again().then(() => { const i = view.querySelector('#f-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 300); };
  for (const k of ['clinic', 'owner', 'dose']) view.querySelector(`#f-${k}`).onchange = (e) => { state[k] = e.target.value; if (k === 'dose' && e.target.value) state.cats.add('med'); again(); };
  view.querySelector('#f-clear')?.addEventListener('click', () => { Object.assign(state, { q: '', clinic: '', owner: '', dose: '', cats: new Set(LN.map((l) => l[0])) }); again(); });
  view.onclick = async (e) => {
    const c = e.target.closest('[data-copy]');
    const u = e.target.closest('[data-up]');
    const mon = e.target.closest('[data-mon-mail],[data-mon-up],[data-mon-done]');
    try {
      if (mon) {
        e.preventDefault();
        if (mon.dataset.monDone) { await api.post(`/med-doses/${mon.dataset.monDone}`, { status: 'done' }); toast('已记为做完'); again(); return; }
        const x = all.find((y) => y.id === (mon.dataset.monMail || mon.dataset.monUp));
        const owner = x.case_id ? { case_id: x.case_id } : x.donor_cycle_id ? { donor_cycle_id: x.donor_cycle_id } : { donor_id: x.donor_id };
        const day = key(x.at);
        if (mon.dataset.monMail) {
          await composeFor(owner, { kind: 'request_docs', person_id: x.person_id, subject: `[MeQilin {ref}] ${x.drug || x.title} results – ${day}`,
            line: `Could you please send us the results of the ${x.drug || 'monitoring'} on ${day}?` }, again);
        } else {
          const file = await pickFile(); if (!file) return;
          const form = new FormData();
          for (const [k, v] of Object.entries(owner)) form.append(k, v);
          form.append('file', file);
          form.append('category', owner.case_id ? 'clinic' : 'medical');
          form.append('label', `监测报告${day.slice(5).replace('-', '')}`);
          if (x.person_id) form.append('person_id', x.person_id);
          mon.textContent = '…';
          const doc = await api.upload('/documents', form);
          toast(`已存为 ${doc.file_name}`);
          again();
        }
        return;
      }
      if (c) {
        const meds = all.filter((x) => x.color === 'med').map((x) => ({ ...x, starts_at: x.starts_at || x.at, kind: x.dose_kind || 'injection', person_id: x.person_id || `${x.ref}`, on_date: key(x.at) }));
        const g = groupDosesByDay(meds).find((x) => x.key === c.dataset.copy);
        await copy(dayCopyText(g.doses, { name_zh: g.doses[0].person_name || '' }));
      }
      if (u) {
        e.preventDefault();
        const file = await pickFile('image/*,video/*');
        if (!file) return;
        if (!/^(image|video)\//.test(file.type)) { toast('只能上传照片或视频', true); return; }
        const form = new FormData(); form.append('file', file);
        u.textContent = '…';
        await api.upload(`/med-doses/${u.dataset.up}/proof`, form);
        toast('已上传，这一针记为已打'); again();
      }
    } catch (err) { toast(err.message, true); }
  };
}
