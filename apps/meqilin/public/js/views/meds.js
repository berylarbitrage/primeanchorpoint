// 打针日历：客户案例、捐献者、周期共用。
// 诊所发来的用药说明（邮件正文或附件，或者粘贴的文字）→ AI 解析成草稿 → 人工核对、可改 → 导入。
// 导入后每一针一条，按诊所当地时区记时间，出现在日历里；打完可以勾"已打"。
import { api } from '../api.js';
import { can } from '../session.js';
import { esc, toast, modal, fmtDate } from '../ui.js';

const KINDS = { injection: '打针', oral: '口服', patch: '贴片', appointment: '就诊', other: '其他' };
const WD = ['日', '一', '二', '三', '四', '五', '六'];
const ownerQS = (o) => Object.entries(o).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('&');

export async function renderMedsPanel(el, owner, { onChange } = {}) {
  const { doses, parses, today, ai } = await api.get(`/med-doses?${ownerQS(owner)}`);
  const drafts = parses.filter((p) => p.status === 'draft');
  const days = [...new Set(doses.map((d) => d.on_date))];
  const upcoming = doses.filter((d) => d.on_date >= today && d.status === 'planned');
  const missed = doses.filter((d) => d.on_date < today && d.status === 'planned');
  el.innerHTML = `
  <div class="row" style="margin-bottom:12px;gap:10px;flex-wrap:wrap">
    <span class="muted small grow">诊所的用药说明可以直接从"诊所邮件"里一键解析，也可以在这里粘贴文字或选一个文件。${ai ? 'AI 解析' : '自动解析（规则版，配置 AI 后更准）'}出来的是草稿，核对后才进日历。</span>
    ${can('step.work') ? '<button class="btn sm" data-new>＋ 解析用药说明</button>' : ''}</div>
  ${drafts.map((p) => `<div class="notice green" style="margin-bottom:10px"><b>待核对</b>：${esc(p.result.summary_zh || '')}（${p.result.items.length} 项）
    ${can('step.work') ? `<button class="btn sm" style="margin-left:8px" data-open-parse="${p.id}">核对并导入</button>` : ''}</div>`).join('')}
  ${missed.length ? `<div class="notice red" style="margin-bottom:10px">有 ${missed.length} 项过了日期还没确认是否打了，请向${owner.case_id ? '客户' : '捐献者'}或诊所确认</div>` : ''}
  <div class="grid g-main">
    <div class="card"><div class="hd"><h2>打针日历</h2><span class="muted small">${doses.length} 项 · 还剩 ${upcoming.length}</span></div>
      ${days.length ? days.map((day) => {
        const list = doses.filter((d) => d.on_date === day);
        const dd = new Date(`${day}T12:00:00Z`);
        return `<div class="med-day ${day === today ? 'today' : day < today ? 'past' : ''}"><div class="md">${fmtDate(day)}<span>周${WD[dd.getUTCDay()]}${day === today ? ' · 今天' : ''}</span></div>
          <div class="grow">${list.map((d) => `<div class="dose ${d.status}">
            <span class="pill ${d.kind === 'injection' ? 'gold' : d.kind === 'appointment' ? 'outline' : 'grey'}">${esc(KINDS[d.kind] || d.kind)}</span>
            <span class="mono small nowrap">${esc(d.at_time || '—')}</span>
            <div class="grow"><b>${esc(d.drug)}</b> ${esc(d.dose || '')} ${d.route ? `<span class="muted small">${esc(d.route)}</span>` : ''}${d.notes ? `<div class="small muted">${esc(d.notes)}</div>` : ''}</div>
            ${d.status === 'done' ? `<span class="pill" title="${esc(d.done_by_name || '')}">已打</span>` : d.status === 'missed' ? '<span class="pill red">漏打</span>' : ''}
            ${can('step.work') ? `<span class="acts">${d.status === 'planned' ? `<button class="btn sm ghost" data-dose="${d.id}" data-s="done">✓ 已打</button><button class="btn sm ghost" data-dose="${d.id}" data-s="missed">漏打</button>`
              : `<button class="btn sm ghost" data-dose="${d.id}" data-s="planned">撤销</button>`}<button class="btn sm ghost" data-dose="${d.id}" data-s="delete" title="删除这一项">×</button></span>` : ''}
          </div>`).join('')}</div></div>`;
      }).join('') : '<div class="empty" style="padding:30px">还没有用药安排。诊所发来用药说明后，点"解析用药说明"导入</div>'}
    </div>
    <div class="card"><div class="hd"><h2>解析记录</h2></div><div class="list">${parses.map((p) => `<div class="item"><div class="grow small">
        <div>${esc(p.result.summary_zh || '（无摘要）')}</div>
        <div class="muted">${p.engine === 'claude' ? 'AI' : '规则'} · ${p.result.items.length} 项 · ${esc(String(p.created_at).slice(0, 10))}</div></div>
        <span class="pill ${p.status === 'draft' ? 'amber' : p.status === 'imported' ? '' : 'grey'}">${{ draft: '草稿', imported: '已导入', discarded: '已放弃' }[p.status]}</span></div>`).join('') || '<div class="empty">暂无</div>'}</div></div>
  </div>`;
  el.onclick = async (e) => {
    const t = e.target.closest('[data-new],[data-open-parse],[data-dose]');
    if (!t) return;
    try {
      if (t.dataset.new !== undefined) newParse(owner, done);
      if (t.dataset.openParse) openParse(Number(t.dataset.openParse), done);
      if (t.dataset.dose) {
        if (t.dataset.s === 'delete' && !confirm('删除这一项？')) return;
        await api.post(`/med-doses/${t.dataset.dose}`, { status: t.dataset.s });
        done();
      }
    } catch (err) { toast(err.message, true); }
  };
  async function done() { await renderMedsPanel(el, owner, { onChange }); onChange?.(); }
}

/** 粘贴文字或选文件 → 解析 → 打开核对 */
async function newParse(owner, done) {
  const ctx = await api.get(`/clinic-mail/context?${ownerQS(owner)}`);
  const docs = ctx.docs.filter((d) => /\.(pdf|txt|eml|html?)$/i.test(d.file_name));
  modal({
    title: '解析用药说明', submit: '解析', wide: true,
    body: `<div class="stack">
      <label class="field"><span>粘贴诊所的说明（英文、中文都可以）</span><textarea class="input mono" name="text" rows="9" placeholder="例如：Start Gonal-F 225 IU SC every evening at 8pm from Dec 14 to Dec 18…"></textarea></label>
      <label class="field"><span>或者选一个已有的文件</span><select class="input" name="document_id"><option value="">—</option>${docs.map((d) => `<option value="${d.id}">${esc(d.file_name)}</option>`).join('')}</select></label>
      <div class="small muted">时间按${esc(ctx.clinic?.name || '诊所')}当地时区（${esc(ctx.clinic?.timezone || 'America/Los_Angeles')}）。解析结果是草稿，下一步核对后才进日历。</div></div>`,
    onSubmit: async (f) => {
      if (!f.text.value.trim() && !f.document_id.value) { toast('请粘贴文字或选一个文件', true); return false; }
      const btn = f.querySelector('.ft .btn:not(.ghost)'); btn.disabled = true; btn.textContent = '解析中…';
      try {
        const p = await api.post('/instructions/parse', { ...owner, text: f.text.value, document_id: Number(f.document_id.value) || null });
        setTimeout(() => openParse(p.id, done), 0);
      } finally { btn.disabled = false; btn.textContent = '解析'; }
    },
  });
}

/** 核对草稿：可以改日期、时间、药名、剂量，删掉不要的行，加行；然后导入打针日历 */
export async function openParse(id, done) {
  const p = await api.get(`/instructions/${id}`);
  const items = p.result.items.map((x) => ({ ...x }));
  const editable = p.status === 'draft' && can('step.work');
  const row = (x, i) => `<tr data-i="${i}">
    <td><input class="input" type="date" name="date" value="${esc(x.date || '')}" ${editable ? '' : 'disabled'}></td>
    <td><input class="input" type="time" name="time" value="${esc(x.time || '')}" ${editable ? '' : 'disabled'}></td>
    <td><select class="input" name="kind" ${editable ? '' : 'disabled'}>${Object.entries(KINDS).map(([k, l]) => `<option value="${k}" ${x.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
    <td><input class="input" name="drug" value="${esc(x.drug || '')}" ${editable ? '' : 'disabled'}></td>
    <td><input class="input" name="dose" value="${esc(x.dose || '')}" style="width:90px" ${editable ? '' : 'disabled'}></td>
    <td><input class="input" name="notes_zh" value="${esc(x.notes_zh || '')}" ${editable ? '' : 'disabled'}></td>
    <td><input type="hidden" name="route" value="${esc(x.route || '')}">${editable ? '<button type="button" class="btn sm ghost" data-del>×</button>' : ''}</td></tr>`;
  const { el, close } = modal({
    title: p.status === 'draft' ? '核对用药安排，确认后导入打针日历' : '用药安排', wide: true, submit: `导入 ${items.length} 项`, footer: editable,
    body: `<div class="stack">
      <div class="notice ${p.engine === 'claude' ? 'green' : ''}"><b>${p.engine === 'claude' ? 'AI 解析' : '规则解析'}</b>：${esc(p.result.summary_zh || '')}
        <div class="small muted" style="margin-top:4px">时区：${esc(p.timezone)}${p.engine === 'claude' ? ` · ${esc(p.model || '')}` : ''} · 请对照原文核对每一行</div></div>
      ${(p.result.warnings || []).length ? `<div class="notice red"><b>请注意</b><ul style="margin:4px 0 0 18px">${p.result.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
      <div class="tbl-wrap"><table class="tbl parse-tbl"><thead><tr><th>日期</th><th>时间</th><th>类型</th><th>药 / 事项</th><th>剂量</th><th>备注</th><th></th></tr></thead>
        <tbody>${items.map(row).join('')}</tbody></table></div>
      ${editable ? '<div class="row"><button type="button" class="btn sm ghost" data-add>＋ 加一行</button><span class="grow"></span><button type="button" class="btn sm ghost" data-discard>放弃这份草稿</button></div>' : ''}
    </div>`,
    onSubmit: async (f) => {
      const rows = [...f.querySelectorAll('tbody tr')].map((tr) => Object.fromEntries([...tr.querySelectorAll('[name]')].map((x) => [x.name, x.value.trim()])));
      const bad = rows.findIndex((r) => !r.date || !r.drug);
      if (bad >= 0) { toast(`第 ${bad + 1} 行缺日期或药名`, true); return false; }
      if (!rows.length) { toast('没有可导入的行', true); return false; }
      const r = await api.post(`/instructions/${id}/import`, { items: rows.map((x) => ({ ...x, time: x.time || null, route: x.route || null })) });
      toast(`已导入 ${r.imported} 项到打针日历`);
      done?.();
    },
  });
  const tbody = el.querySelector('tbody');
  const count = () => { const b = el.querySelector('.ft .btn:not(.ghost)'); if (b) b.textContent = `导入 ${tbody.children.length} 项`; };
  el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-del]')) { e.target.closest('tr').remove(); count(); }
    if (e.target.closest('[data-add]')) {
      const last = tbody.lastElementChild;
      tbody.insertAdjacentHTML('beforeend', row({ date: last?.querySelector('[name=date]').value || '', kind: 'injection' }, tbody.children.length));
      count();
    }
    if (e.target.closest('[data-discard]') && confirm('放弃这份解析草稿？')) {
      await api.post(`/instructions/${id}/discard`);
      close(); toast('已放弃'); done?.();
    }
  });
}
