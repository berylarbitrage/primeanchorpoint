// 选顾问空闲时段的小部件：上面一排日期（按周排成两行），下面按"凌晨 / 上午 / 下午 / 晚上"分组的时间，
// 全部按对方时区显示；选中后写出完整日期时间和对应的北京时间。客户网站约会议、状态页改时间、客户门户约会议共用。
import { esc } from './ui.js';

const fmtAt = (iso, tz, locale, o) => new Intl.DateTimeFormat(locale, { timeZone: tz, ...o }).format(new Date(iso));
const dayKey = (iso, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const hourIn = (iso, tz) => Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(new Date(iso)));
const lang = (locale) => (locale.startsWith('zh') ? 'zh' : locale.startsWith('es') ? 'es' : 'en');

const PARTS = {
  zh: [['凌晨', 0], ['上午', 6], ['下午', 12], ['晚上', 18]],
  en: [['Early morning', 0], ['Morning', 6], ['Afternoon', 12], ['Evening', 18]],
  es: [['Madrugada', 0], ['Mañana', 6], ['Tarde', 12], ['Noche', 18]],
};
const ADVISOR = { zh: (x) => `（顾问那边是北京时间 ${x}）`, en: (x) => ` (${x} for your advisor in Beijing)`, es: (x) => ` (${x} para su asesora en Pekín)` };
const CHOSEN = { zh: '已选', en: 'Selected', es: 'Elegido' };
const NIGHT = {
  zh: '顾问在北京，换到您的时区有些时段在深夜或凌晨，傍晚和早上的时段通常更方便。都不合适的话，点下面告诉我们您方便的时间。',
  en: 'Our advisors are in Beijing, so some times fall late at night for you — evening and morning slots are usually easier. If none suit you, tell us when you’re free below.',
  es: 'Nuestras asesoras están en Pekín, así que algunos horarios caen de noche para usted; los de la tarde y la mañana suelen ser más cómodos. Si ninguno le conviene, díganos abajo cuándo puede.',
};
const HINT = { zh: '点一个时间', en: 'Tap a time to choose it', es: 'Toque un horario para elegirlo' };

/** 时区的好读名字：如"北美中部时间（Chicago）"、"Central Time (Chicago)" */
export function tzLabel(tz, locale = 'zh-CN') {
  const city = tz.split('/').pop().replace(/_/g, ' ');
  try {
    const name = new Intl.DateTimeFormat(locale, { timeZone: tz, timeZoneName: 'longGeneric' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value;
    if (name && !/^GMT|^UTC/.test(name)) return lang(locale) === 'zh' ? `${name}（${city}）` : `${name} (${city})`;
  } catch { /* 老浏览器 */ }
  return city;
}

/** 时间的写法：中文 24 小时制（分组标题已经说明凌晨 / 上午…），英文、西语 12 小时制 */
const timeOf = (iso, tz, locale) => fmtAt(iso, tz, locale, lang(locale) === 'zh' ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : { hour: 'numeric', minute: '2-digit' });

/**
 * box 里画出时段；选中后在 box 上触发 'picked' 事件。
 * opts: { locale, tz, selected, noSlots: 没空时段时的提示, chosen: "已选" }
 * 返回 { get(): iso|null, setTz(tz), clear() }
 */
export function slotPicker(box, slots, { locale = 'zh-CN', tz: tz0 = 'Asia/Shanghai', selected = null, noSlots = '', chosen } = {}) {
  const L = lang(locale);
  let tz = tz0; let pick = selected; let day = null;
  const partOf = (iso, z) => { const h = hourIn(iso, z); return [...PARTS.zh].reverse().find(([, from]) => h >= from)[0]; };
  const draw = () => {
    if (!slots.length) { box.innerHTML = `<div class="notice">${esc(noSlots)}</div>`; return; }
    const days = [...new Set(slots.map((s) => dayKey(s, tz)))];
    if (!day || !days.includes(day)) day = pick && days.includes(dayKey(pick, tz)) ? dayKey(pick, tz) : days[0];
    const first = (k) => slots.find((s) => dayKey(s, tz) === k);
    const today = slots.filter((s) => dayKey(s, tz) === day);
    const groups = PARTS[L].map(([name, from], i) => [name, today.filter((s) => { const h = hourIn(s, tz); return h >= from && h < (PARTS[L][i + 1]?.[1] ?? 24); })]).filter(([, xs]) => xs.length);
    const showBj = tz !== 'Asia/Shanghai';
    const night = slots.filter((x) => { const h = hourIn(x, tz); return h < 7 || h >= 22; }).length > slots.length / 2;
    box.innerHTML = `${night ? `<div class="slot-night">☾ ${esc(NIGHT[L])}</div>` : ''}<div class="slot-days">${days.map((k) => { const s = first(k); return `<button type="button" data-day="${k}" class="${k === day ? 'on' : ''}">
        <small>${esc(fmtAt(s, tz, locale, { weekday: 'short' }))}</small><b>${esc(fmtAt(s, tz, locale, { month: 'numeric', day: 'numeric' }))}</b></button>`; }).join('')}</div>
      <div class="slot-groups">${groups.map(([name, xs]) => `<div class="slot-group"><div class="slot-part">${esc(name)}</div><div class="slot-times">${xs.map((s) => `<button type="button" data-slot="${s}" class="${s === pick ? 'on' : ''}">${esc(timeOf(s, tz, locale))}</button>`).join('')}</div></div>`).join('')}</div>
      <div class="slot-chosen">${pick ? `<span class="slot-ok">✓</span> ${esc(chosen || CHOSEN[L])}${L === 'zh' ? '：' : ': '}<b>${esc(fmtAt(pick, tz, locale, { dateStyle: 'full' }))} ${L === 'zh' ? `${esc(partOf(pick, tz))} ` : ''}${esc(timeOf(pick, tz, locale))}</b>${showBj ? `<span class="muted">${esc(ADVISOR[L](timeOf(pick, 'Asia/Shanghai', locale)))}</span>` : ''}` : `<span class="muted">${esc(HINT[L])}</span>`}</div>`;
  };
  box.onclick = (e) => {
    const d = e.target.closest('[data-day]'); const s = e.target.closest('[data-slot]');
    if (d) { day = d.dataset.day; draw(); }
    if (s) { pick = s.dataset.slot; draw(); box.dispatchEvent(new Event('picked', { bubbles: true })); }
  };
  draw();
  return { get: () => pick, setTz: (z) => { tz = z; draw(); }, clear: () => { pick = null; draw(); } };
}
