// 流程步骤清单：按阶段折叠；每步显示必传文件（缺的点一下就上传）、关卡、共享标记；完成 / 不适用。
// 案例、捐献者建档、捐献周期三处共用。
import { api } from '../api.js';
import { can } from '../session.js';
import { esc, dual, fmt, toast, modal, pickFile, daysLate } from '../ui.js';
import { GATES, ALL_CATEGORIES } from '../categories.js';

const STATUS_ICON = { done: '✓', na: '–' };

export function renderSteps({ steps, stages, tz, me, openStage }) {
  const byStage = new Map(stages.map(([k, name]) => [k, { name, steps: [] }]));
  for (const s of steps) byStage.get(s.stage)?.steps.push(s);
  const current = steps.find((s) => s.status === 'todo' && !s.mirror) || steps.find((s) => s.status === 'todo');
  return [...byStage.entries()].filter(([, v]) => v.steps.length).map(([key, { name, steps: list }]) => {
    const done = list.filter((s) => s.status !== 'todo').length;
    const open = openStage ? key === openStage || list.includes(current) : done < list.length;
    return `<section class="stage${open ? '' : ' closed'}">
      <div class="stage-hd" data-toggle><h3>${esc(name)}</h3><span class="cnt">${done} / ${list.length}</span>
        ${done === list.length ? '<span class="pill">已完成</span>' : ''}<span class="chev">▾</span></div>
      <div class="stage-bd">${list.map((s) => stepRow(s, s === current, tz, me)).join('')}</div>
    </section>`;
  }).join('');
}

function stepRow(s, isCurrent, tz, me) {
  const cls = ['step', s.status, s.mirror ? 'mirror' : '', isCurrent ? 'cur' : ''].join(' ');
  const late = s.status === 'todo' && s.due_at && new Date(s.due_at) < new Date();
  const side = s.mirror ? `<span class="tag-side ${s.mirror.side}" title="由 ${s.mirror.side} 那边完成，这里只读">${s.mirror.side} · ${esc(s.mirror.code || '')}</span>`
    : s.shared ? `<span class="tag-side ${s.shared.owner === 'ivf' ? 'ivf' : 'donor'}" title="两边共享，以这边为准">共享</span>` : '';
  const attempt = s.attempt_no && s.attempt_no > 1 && ['transfer_schedule', 'transfer', 'beta'].includes(s.key) ? `<span class="pill gold">第 ${s.attempt_no} 次移植</span>` : '';
  const gates = s.status === 'todo' && s.gates.length
    ? s.gates.map((g) => `<span class="gate" title="关卡未通过">⚑ ${GATES[g]}</span>`).join('')
    : s.status === 'done' && s.gate_override ? `<span class="gate" title="${esc(s.gate_override)}">管理员强制放行</span>` : '';
  const docs = s.mirror ? '' : [
    ...s.docs.map((d) => `<a class="doc have" href="/api/documents/${d.id}/download" target="_blank" title="${esc(d.file_name)}"><span class="ic">▣</span>${esc(d.label)}${d.sensitive ? ' <span class="pill red tiny" title="敏感文件，查看留痕">敏感</span>' : ''}</a>`),
    ...(s.status === 'todo' && can('step.work') ? s.missing.map((m) => `<button class="doc miss" data-upload="${s.id}" data-label="${esc(m.label)}" title="放到：${esc(ALL_CATEGORIES[m.cat])}"><span class="ic">＋</span>${esc(m.label)}</button>`) : []),
  ].join('');
  const meta = [
    s.status === 'todo' && s.due_at ? `<span class="${late ? 'pill red' : ''}">截止 ${dual(s.due_at, tz)}${late ? ` · 逾期 ${daysLate(s.due_at) || '<1'} 天` : ''}</span>` : '',
    s.status === 'done' && s.done_at ? `<span>${esc(s.done_by || '')} 完成于 ${fmt(s.done_at)}</span>` : '',
    s.status === 'na' ? `<span>不适用：${esc(s.na_reason)}</span>` : '',
    s.note ? `<span>${esc(s.note)}</span>` : '',
    s.status === 'todo' && s.missing.length ? `<span style="color:var(--red)">缺 ${s.missing.length} 个文件</span>` : '',
  ].filter(Boolean).join('');
  const acts = s.status === 'todo' && !s.mirror && !can('step.work') ? '<span class="small muted">没有推进权限</span>'
    : s.status === 'todo' && !s.mirror
    ? `<button class="btn sm ${s.missing.length || s.gates.length ? 'ghost' : ''}" data-complete="${s.id}" data-outcome="${s.outcome || ''}" data-missing="${s.missing.length}" data-gates="${s.gates.join(',')}">完成</button>
       <button class="btn link sm" data-na="${s.id}" title="标为不适用（要写原因）">不适用</button>`
    : s.mirror && s.status === 'todo' ? '<span class="small muted">等另一边完成</span>' : '';
  return `<div class="${cls}" id="step-${s.id}">
    <div class="dot">${STATUS_ICON[s.status] || s.seq}</div>
    <div><div class="title"><span class="nm">${esc(s.name)}</span>${side}${attempt}${gates}</div>
      ${meta ? `<div class="meta">${meta}</div>` : ''}
      ${docs ? `<div class="docs">${docs}</div>` : ''}</div>
    <div class="acts">${acts}</div>
  </div>`;
}

/** 绑定步骤清单上的点击：折叠、上传、完成、不适用。reload() 刷新当前页。 */
export function bindSteps(root, { me, reload }) {
  root.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-toggle],[data-upload],[data-complete],[data-na]');
    if (!t) return;
    e.preventDefault();
    if (t.dataset.toggle !== undefined) return t.closest('.stage').classList.toggle('closed');

    if (t.dataset.upload) {
      const file = await pickFile();
      if (!file) return;
      const form = new FormData();
      form.append('file', file);
      form.append('step_id', t.dataset.upload);
      form.append('label', t.dataset.label);
      try {
        const doc = await api.upload('/documents', form);
        toast(`已上传并归档：${doc.file_name}`);
        reload();
      } catch (err) { toast(err.message, true); }
      return;
    }

    if (t.dataset.na) {
      modal({ title: '标为不适用', submit: '确定',
        body: `<label class="field"><span>原因（必填，会写进日志）</span><textarea class="input" name="reason" rows="3" required></textarea></label>`,
        onSubmit: async (f) => { await api.post(`/steps/${t.dataset.na}/na`, { reason: f.reason.value }); toast('已标为不适用'); reload(); } });
      return;
    }

    if (t.dataset.complete) {
      const id = t.dataset.complete;
      const done = async (body = {}) => {
        await api.post(`/steps/${id}/complete`, body);
        toast('这一步已完成');
        reload();
      };
      try {
        if (t.dataset.outcome === 'beta' && t.dataset.missing === '0') {
          modal({ title: '验孕结果', submit: '保存',
            body: `<div class="stack"><label class="row"><input type="radio" name="o" value="positive" required> 阳性 —— 案例进入 Pregnant</label>
              <label class="row"><input type="radio" name="o" value="negative"> 阴性 —— 自动新建下一次移植，从"移植日程"重新开始，旧记录保留</label></div>`,
            onSubmit: (f) => done({ outcome: f.o.value }) });
          return;
        }
        await done();
      } catch (err) {
        if (err.detail?.gates) {
          const names = err.detail.gates.map((g) => GATES[g]).join('、');
          if (me.role !== 'admin') return toast(`关卡未通过：${names}。需要管理员强制放行`, true);
          modal({ title: '关卡未通过', submit: '强制放行',
            body: `<div class="notice red" style="margin-bottom:12px">还没通过：${esc(names)}</div>
              <label class="field"><span>强制放行的理由（必填，写进操作日志）</span><textarea class="input" name="r" rows="3" required></textarea></label>`,
            onSubmit: (f) => done({ override: f.r.value }) });
          return;
        }
        toast(err.message, true);
        document.getElementById(`step-${id}`)?.querySelector('.doc.miss')?.focus();
      }
    }
  });
}
