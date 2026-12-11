// 管理员：缺件看板（谁的档案没跟上）、待归档。
import { api } from '../api.js';
import { esc, fmt } from '../ui.js';
import { CASE_TYPES } from '../categories.js';

export async function renderBoard(view, _p, ctx) {
  ctx.crumbs(`${ctx.portal}.meqilin`, '缺件看板');
  const rows = await api.get('/admin-board');
  const href = (r) => (r.case_id ? `/ivf/cases/${r.case_id}` : r.donor_cycle_id ? `/donor/cycles/${r.donor_cycle_id}` : `/donor/donors/${r.donor_id}`);
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Admin</div><h1>缺件看板</h1><div class="sub">按客户和捐献者列出逾期步骤、缺件数和逾期天数，一眼看出谁的档案没跟上</div></div></div>
  <div class="card"><table class="tbl"><thead><tr><th>编号</th><th>类型</th><th class="num">逾期步骤</th><th class="num">缺文件</th><th class="num">最多逾期</th><th></th></tr></thead><tbody>
  ${rows.map((r) => `<tr class="click" data-href="${href(r)}"><td class="code">${esc(r.ref)}</td><td>${esc(CASE_TYPES[r.kind] || '捐献者')}</td>
    <td class="num">${r.overdue_steps}</td><td class="num" style="color:${r.missing_docs ? 'var(--red)' : ''}">${r.missing_docs}</td>
    <td class="num"><span class="pill ${r.max_days_late >= 2 ? 'red' : 'amber'}">${r.max_days_late < 1 ? '今天' : `${r.max_days_late} 天`}</span></td><td class="muted small">查看 →</td></tr>`).join('') || '<tr><td colspan="6" class="empty">所有档案都跟上了 ✓</td></tr>'}
  </tbody></table></div>`;
  view.addEventListener('click', (e) => { const h = e.target.closest('[data-href]'); if (h) ctx.nav(h.dataset.href); });
}

export async function renderUnfiled(view, _p, ctx) {
  ctx.crumbs('ivf.meqilin', '待归档');
  const rows = await api.get('/documents/unfiled');
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Inbox</div><h1>待归档</h1><div class="sub">不确定放哪的文件先放这里，由主管归类</div></div></div>
  <div class="card"><table class="tbl"><thead><tr><th>文件</th><th>案例</th><th>上传时间</th></tr></thead><tbody>
  ${rows.map((r) => `<tr><td class="mono"><a href="/api/documents/${r.id}/download" target="_blank">${esc(r.file_name)}</a></td><td class="code">${esc(r.case_code || '')}</td><td>${fmt(r.uploaded_at)}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">没有待归档的文件</td></tr>'}
  </tbody></table></div>`;
}
