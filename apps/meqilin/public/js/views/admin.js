// 管理员：缺件看板（谁的档案没跟上）、待归档。
import { api } from '../api.js';
import { esc, fmt, toast } from '../ui.js';
import { can } from '../session.js';
import { fileDoc } from './mail.js';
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
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Inbox</div><h1>待归档</h1><div class="sub">诊所邮件发来的附件、不确定放哪的文件都在这里，点"归档"放进对应的步骤或类别</div></div></div>
  <div class="card"><table class="tbl"><thead><tr><th>文件</th><th>编号</th><th>来源</th><th>时间</th><th></th></tr></thead><tbody>
  ${rows.map((r) => `<tr><td class="mono"><a href="/api/documents/${r.id}/download" target="_blank">${esc(r.file_name)}</a></td><td class="code">${esc(r.case_code || '')}</td>
    <td class="small">${r.source_org ? `诊所邮件 · ${esc(r.source_org)}` : '手动上传'}</td><td>${fmt(r.uploaded_at)}</td>
    <td>${can('step.work') ? `<button class="btn sm" data-file="${r.id}">归档</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">没有待归档的文件</td></tr>'}
  </tbody></table></div>`;
  view.onclick = async (e) => {
    const b = e.target.closest('[data-file]'); if (!b) return;
    const r = rows.find((x) => x.id === Number(b.dataset.file));
    const owner = { case_id: r.case_id, donor_id: r.donor_id, donor_cycle_id: r.donor_cycle_id };
    try {
      const mctx = await api.get(`/clinic-mail/context?${Object.entries(owner).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('&')}`);
      fileDoc(r.id, mctx, () => renderUnfiled(view, _p, ctx));
    } catch (err) { toast(err.message, true); }
  };
}
