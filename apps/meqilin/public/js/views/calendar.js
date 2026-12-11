// 日历：两个门户共用。周视图，按北京时间排；每天最上面是"今日上传"，下面是预约、打针、付款、出行。
import { api } from '../api.js';
import { esc, fmt, dateStr, TZ_NAME } from '../ui.js';

const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export async function render(view, _p, ctx, offset = 0) {
  ctx.crumbs(`${ctx.portal}.meqilin`, '日历');
  // 本周一（北京时间）
  const todayStr = dateStr(new Date());
  const today = new Date(`${todayStr}T00:00:00+08:00`);
  const dow = (new Date(`${todayStr}T12:00:00Z`).getUTCDay() + 6) % 7;
  const monday = new Date(today.getTime() - dow * 864e5 + offset * 7 * 864e5);
  const days = [...Array(7)].map((_, i) => new Date(monday.getTime() + i * 864e5));
  const { events, due } = await api.get(`/calendar?from=${monday.toISOString()}&to=${new Date(monday.getTime() + 7 * 864e5).toISOString()}`);
  const key = (iso) => dateStr(new Date(iso));
  const link = (e) => (e.case_id ? `/ivf/cases/${e.case_id}` : e.donor_cycle_id ? `/donor/cycles/${e.donor_cycle_id}` : e.donor_id ? `/donor/donors/${e.donor_id}` : '#');

  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Calendar</div><h1>日历</h1><div class="sub">按北京时间排列，每个预约同时标当地时间。大部分日程从流程步骤自动生成。</div></div>
    <div class="actions"><button class="btn ghost" data-w="-1">‹ 上周</button><button class="btn ghost" data-w="0">本周</button><button class="btn ghost" data-w="1">下周 ›</button></div></div>
  <div class="cal">${days.map((d) => {
    const k = dateStr(d);
    const ups = due.filter((s) => key(s.due_at) === k);
    const evs = events.filter((e) => key(e.at) === k);
    const p = k.split('-');
    return `<div class="day ${k === todayStr ? 'today' : ''}"><div class="dh">${WD[new Date(`${k}T12:00:00Z`).getUTCDay()]} ${+p[1]}/${+p[2]}</div>
      ${ups.length ? `<div class="ev upload" title="${esc(ups.map((u) => `${u.ref} ${u.name}`).join('\n'))}"><b>今日上传 ${ups.length} 项</b><span>${esc(ups.slice(0, 3).map((u) => u.ref).join(' · '))}</span></div>` : ''}
      ${evs.map((e) => `<a class="ev ${e.color} ${e.key_day ? 'key' : ''}" href="${link(e)}" style="display:block;color:inherit"><b>${esc(e.ref || '')} ${esc(e.title)}</b>
        <span>${e.color === 'client' || e.color === 'donor' ? (e.timezone === 'Asia/Shanghai' ? `北京 ${fmt(e.at, 'Asia/Shanghai', { week: false }).split(' ')[1]}` : `${esc(TZ_NAME[e.timezone] || '当地')} ${fmt(e.at, e.timezone, { week: false })}`) : e.color === 'med' ? `${esc(TZ_NAME[e.timezone] || '当地')} ${fmt(e.at, e.timezone, { week: false }).split(' ')[1] || ''}` : e.color === 'payment' ? '付款到期' : e.color === 'deadline' ? '文件到期' : '出行'}</span></a>`).join('')}</div>`;
  }).join('')}</div>
  <div class="legend"><span><i style="border-color:#8db0c9;background:var(--blue-100)"></i>客户日程</span><span><i style="border-color:#e0a690;background:var(--coral-100)"></i>捐献者日程</span>
    <span><i style="border-color:#8fc4ad;background:var(--pay-100)"></i>付款</span><span><i style="border-color:#e7c36f;background:var(--amber-100)"></i>上传和文件截止</span>
    <span><i style="border-color:#7f8ea6;background:var(--navy-100)"></i>出行</span><span><i style="border-color:#b59ad6;background:#f3edfa"></i>打针用药</span></div>
  <div class="muted small" style="margin-top:8px">第二期：提醒同步到 Google 日历。</div>`;
  view.querySelectorAll('[data-w]').forEach((b) => { b.onclick = () => render(view, _p, ctx, b.dataset.w === '0' ? 0 : offset + Number(b.dataset.w)); });
}
