// 小工具：转义、时间、弹窗、提示、选文件。
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const pad = (n) => String(n).padStart(2, '0');
/** 12/16 14:05（本地时区） */
export function fmt(iso, { time = true, year = false } = {}) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${year ? `${d.getFullYear()}/` : ''}${d.getMonth() + 1}/${d.getDate()}${time ? ` ${pad(d.getHours())}:${pad(d.getMinutes())}` : ''}`;
}
export const fmtDateEn = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
export function ago(iso, en = false) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 6e4));
  if (en) return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
  if (m < 60) return `${m} 分钟前`;
  if (m < 1440) return `${Math.round(m / 60)} 小时前`;
  return `${Math.round(m / 1440)} 天前`;
}
export const size = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export function toast(msg, err = false) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = `toast${err ? ' err' : ''}`;
  el.textContent = msg;
  document.body.append(el);
  setTimeout(() => el.remove(), err ? 5200 : 2600);
}

/** 弹窗。body 是 HTML；onSubmit(form) 返回 false 不关 */
export function modal({ title, body, submit = '确定', cancel = '取消', wide = false, onSubmit, footer = true, danger = false }) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<form class="modal${wide ? ' wide' : ''}"><div class="hd"><h2>${esc(title)}</h2><button type="button" data-x>×</button></div>
    <div class="bd">${body}</div>${footer ? `<div class="ft"><button type="button" class="btn ghost" data-x>${esc(cancel)}</button><button class="btn${danger ? ' danger' : ''}">${esc(submit)}</button></div>` : ''}</form>`;
  const close = () => bg.remove();
  bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-x]')) close(); });
  bg.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('.ft .btn:last-child');
    if (btn) btn.disabled = true;
    try {
      if ((await onSubmit?.(e.target)) !== false) close();
    } catch (err) { toast(err.message, true); } finally { if (btn) btn.disabled = false; }
  });
  document.body.append(bg);
  bg.querySelector('input:not([type=hidden]),select,textarea')?.focus();
  return { el: bg, close };
}

export function pickFiles(accept = '', multiple = false) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve([...input.files]);
    input.click();
  });
}

export const opts = (list, sel, blank = '') => (blank ? `<option value="">${esc(blank)}</option>` : '')
  + list.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}"${String(v) === String(sel ?? '') ? ' selected' : ''}>${esc(l)}</option>`; }).join('');
