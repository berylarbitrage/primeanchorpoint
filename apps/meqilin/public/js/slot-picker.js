// 选顾问空闲时段的小部件：日期一排 + 时间格子，按对方时区显示。客户网站约会议、状态页改时间、客户门户约会议共用。
import { esc } from './ui.js';

const fmtAt = (iso, tz, locale, o) => new Intl.DateTimeFormat(locale, { timeZone: tz, ...o }).format(new Date(iso));
const dayKey = (iso, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

/**
 * box 里画出时段；选中后在 box 上触发 'picked' 事件。
 * opts: { locale, tz, selected, noSlots: 没空时段时的提示, chosen: "已选" }
 * 返回 { get(): iso|null, setTz(tz), clear() }
 */
export function slotPicker(box, slots, { locale = 'zh-CN', tz: tz0 = 'Asia/Shanghai', selected = null, noSlots = '', chosen = '已选' } = {}) {
  let tz = tz0; let pick = selected; let day = null;
  const draw = () => {
    if (!slots.length) { box.innerHTML = `<div class="notice">${esc(noSlots)}</div>`; return; }
    const days = [...new Set(slots.map((s) => dayKey(s, tz)))];
    if (!day || !days.includes(day)) day = pick && days.includes(dayKey(pick, tz)) ? dayKey(pick, tz) : days[0];
    const first = (k) => slots.find((s) => dayKey(s, tz) === k);
    box.innerHTML = `<div class="slot-days">${days.map((k) => { const s = first(k); return `<button type="button" data-day="${k}" class="${k === day ? 'on' : ''}">
        <small>${esc(fmtAt(s, tz, locale, { weekday: 'short' }))}</small><b>${esc(fmtAt(s, tz, locale, { month: 'numeric', day: 'numeric' }))}</b></button>`; }).join('')}</div>
      <div class="slot-times">${slots.filter((s) => dayKey(s, tz) === day).map((s) => `<button type="button" data-slot="${s}" class="${s === pick ? 'on' : ''}">${esc(fmtAt(s, tz, locale, { hour: 'numeric', minute: '2-digit' }))}</button>`).join('')}</div>
      <div class="slot-chosen">${pick ? `${esc(chosen)}：<b>${esc(fmtAt(pick, tz, locale, { dateStyle: 'full', timeStyle: 'short' }))}</b>` : ''}</div>`;
  };
  box.onclick = (e) => {
    const d = e.target.closest('[data-day]'); const s = e.target.closest('[data-slot]');
    if (d) { day = d.dataset.day; draw(); }
    if (s) { pick = s.dataset.slot; draw(); box.dispatchEvent(new Event('picked', { bubbles: true })); }
  };
  draw();
  return { get: () => pick, setTz: (z) => { tz = z; draw(); }, clear: () => { pick = null; draw(); } };
}
