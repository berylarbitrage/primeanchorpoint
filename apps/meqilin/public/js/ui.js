// 小工具：转义、时间（北京 + 当地）、金额、弹窗、提示、文件选择。
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const parts = (d, tz) => {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' });
  const o = Object.fromEntries(f.formatToParts(d).map((p) => [p.type, p.value]));
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(o.weekday);
  return { y: o.year, m: o.month, d: o.day, hh: o.hour, mm: o.minute, wd };
};
export const BJ = 'Asia/Shanghai';
export const TZ_NAME = { 'America/Los_Angeles': '圣地亚哥', 'America/Tijuana': '蒂华纳', 'Asia/Shanghai': '北京' };

/** 12/16 周三 00:00 */
export function fmt(iso, tz = BJ, { time = true, week = true } = {}) {
  if (!iso) return '';
  const p = parts(new Date(iso), tz);
  return `${+p.m}/${+p.d}${week ? ' ' + WEEK[p.wd] : ''}${time ? ` ${p.hh}:${p.mm}` : ''}`;
}
/** 北京 12/16 00:00 · 当地 12/15 08:00 */
export function dual(iso, tz = 'America/Los_Angeles') {
  if (!iso) return '';
  if (tz === BJ) return `北京 ${fmt(iso)}`;
  return `北京 ${fmt(iso)} <span class="muted">· ${esc(TZ_NAME[tz] || '当地')} ${fmt(iso, tz, { week: false })}</span>`;
}
export const dateStr = (d, tz = BJ) => { const p = parts(d, tz); return `${p.y}-${p.m}-${p.d}`; };
export const fmtDate = (s) => (s ? `${+String(s).slice(5, 7)}/${+String(s).slice(8, 10)}` : '');
export const money = (cents) => (cents == null ? '' : `$${(cents / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })}`);
export function ago(iso) {
  const m = Math.round((Date.now() - new Date(iso)) / 6e4);
  if (m < 60) return `${m} 分钟前`;
  if (m < 60 * 24) return `${Math.round(m / 60)} 小时前`;
  return `${Math.round(m / 1440)} 天前`;
}
export function daysLate(iso) {
  const d = Math.floor((Date.now() - new Date(iso)) / 864e5);
  return d >= 1 ? d : 0;
}

export function toast(msg, err = false) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = `toast${err ? ' err' : ''}`;
  el.textContent = msg;
  document.body.append(el);
  setTimeout(() => el.remove(), err ? 5200 : 2600);
}

/** 弹窗。body 是 HTML；返回 { el, close }。onSubmit(form) 返回 false 不关。 */
export function modal({ title, body, submit = '确定', wide = false, onSubmit, footer = true }) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<form class="modal${wide ? ' wide' : ''}"><div class="hd"><h2>${esc(title)}</h2><button type="button" data-x>×</button></div>
    <div class="bd">${body}</div>${footer ? `<div class="ft"><button type="button" class="btn ghost" data-x>取消</button><button class="btn">${esc(submit)}</button></div>` : ''}</form>`;
  const close = () => bg.remove();
  bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-x]')) close(); });
  bg.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      if ((await onSubmit?.(e.target)) !== false) close();
    } catch (err) { toast(err.message, true); }
  });
  document.body.append(bg);
  bg.querySelector('input,select,textarea')?.focus();
  return { el: bg, close };
}

/** 选文件（隐藏的 input），返回 File 或 null */
export function pickFile(accept = '') {
  return new Promise((resolve) => {
    const input = document.getElementById('file-picker');
    input.value = '';
    input.accept = accept;
    input.onchange = () => resolve(input.files[0] || null);
    input.click();
  });
}

export const opts = (map, sel) => Object.entries(map).map(([k, v]) => `<option value="${esc(k)}"${k === sel ? ' selected' : ''}>${esc(v)}</option>`).join('');

/** 某个时区的本地时间（2026-12-16T09:30）→ ISO（UTC） */
export function zonedToIso(local, tz) {
  const guess = new Date(`${local}:00Z`);
  const g = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(guess).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+g.year, +g.month - 1, +g.day, +g.hour, +g.minute);
  return new Date(guess.getTime() - (asUtc - guess.getTime())).toISOString();
}
