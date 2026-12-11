// 工作台：今天要做什么（按北京时间）、今日上传清单、本周日程、到期款项、另一边传来的更新、完成今日。
import { api } from '../api.js';
import { can } from '../session.js';
import { esc, dual, fmtDate, money, ago, toast, modal, daysLate } from '../ui.js';

const UPDATE_TEXT = (u) => {
  const d = u.detail || {};
  if (u.action === 'sync') return `${d.from === 'donor' ? '<span class="tag-side donor">donor</span>' : '<span class="tag-side ivf">ivf</span>'} ${esc(d.step)}`;
  if (u.action === 'status') return `状态 ${esc(d.from || '')} → <b>${esc(d.to)}</b>`;
  if (u.action === 'upload') return `上传 <span class="mono">${esc(d.file_name)}</span>`;
  if (u.action === 'new_transfer_attempt') return `验孕阴性，新建第 ${d.attempt} 次移植`;
  return esc(u.action);
};

const linkFor = (x, portal) => (x.case_id ? `/ivf/cases/${x.case_id}` : x.donor_cycle_id ? `/donor/cycles/${x.donor_cycle_id}` : x.donor_id ? `/donor/donors/${x.donor_id}` : `/${portal}`);

export async function render(view, _params, ctx) {
  const ivf = ctx.portal === 'ivf';
  ctx.crumbs(ivf ? 'ivf.meqilin' : 'donor.meqilin', '工作台');
  const [d, wx] = await Promise.all([api.get('/dashboard'), ivf ? api.get('/wechat-reminders?hours=24').catch(() => null) : null]);
  const todo = [...d.todo.overdue, ...d.todo.today];
  const overdueIds = new Set(d.todo.overdue.map((t) => t.id));
  const otherSide = d.uploads.filter((u) => u.portal !== ctx.portal);
  const kpis = ivf
    ? [[d.counts.active, '进行中的案例'], [d.counts.pregnant, '怀孕中'], [d.counts.leads, '新线索'], [todo.length, '今日待上传 / 待办', todo.length ? 'alert' : '']]
    : [[d.counts.funnel, '招募漏斗中'], [d.counts.listed, '已上架可匹配'], [d.counts.active, '周期进行中'], [todo.length, '今日待上传 / 待办', todo.length ? 'alert' : '']];
  const hour = +new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', hour: 'numeric', hourCycle: 'h23' }).format(new Date());

  view.innerHTML = `
  <div class="page-head"><div><div class="eyebrow">${ivf ? 'IVF · Today' : 'Donor · Today'}</div>
    <h1>${hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好'}，${esc(ctx.me.display_name)}</h1>
    <div class="sub">北京时间 ${esc(d.today)} · 所有截止时间按北京时间排，预约同时标当地时间</div></div>
    <div class="actions">${d.closeout ? `<span class="pill">今日已打卡 ${new Date(d.closeout.closed_at).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit' })}</span>` : ''}
      <button class="btn gold" id="closeout">完成今日</button></div></div>

  <div class="grid g4" style="margin-bottom:18px">${kpis.map(([n, l, c]) => `<div class="card kpi ${c || ''}"><div class="n">${n}</div><div class="l">${l}</div></div>`).join('')}</div>

  <div class="grid g-main">
    <div class="stack">
      <div class="card"><div class="hd"><h2>今日上传清单</h2><span class="muted small">收到就上传，最晚北京时间第二天下班前</span>
        <a class="more" href="/${ctx.portal}/calendar">日历 →</a></div>
        <div class="list">${todo.length ? todo.map((t) => {
          const late = overdueIds.has(t.id);
          return `<a class="item click" href="${linkFor(t, ctx.portal)}#step-${t.id}">
            <span class="code" style="min-width:52px">${esc(t.ref)}</span>
            <div class="grow"><div>${esc(t.name)} ${t.cycle_code ? `<span class="muted small">周期 ${esc(t.cycle_code)}</span>` : ''}</div>
              <div class="small ${t.missing.length ? '' : 'muted'}" style="${t.missing.length ? 'color:var(--red)' : ''}">${t.missing.length ? `缺：${t.missing.map(esc).join('、')}` : '文件已齐，可以勾完成'}</div></div>
            ${late ? `<span class="pill red">逾期 ${daysLate(t.due_at) || 1} 天</span>` : '<span class="pill amber">今天</span>'}</a>`;
        }).join('') : '<div class="empty">今天没有要上传的文件 ✓</div>'}</div>
        ${otherSide.length ? `<div class="bd small muted" style="border-top:1px solid var(--line)">另外 ${ivf ? 'donor' : 'ivf'} 门户今天还有 <a href="/${ivf ? 'donor' : 'ivf'}">${otherSide.length} 项</a>（国内客服两边都管）</div>` : ''}
      </div>

      <div class="card"><div class="hd"><h2>本周日程</h2><span class="muted small">取卵、移植这类关键日加粗</span></div>
        <div class="list">${d.appts.length ? d.appts.map((a) => `<a class="item click" href="${linkFor(a, ctx.portal)}">
          <span class="code" style="min-width:52px">${esc(a.ref || '')}</span>
          <div class="grow"><div style="${a.key_day ? 'font-weight:700' : ''}">${esc(a.title)}${a.key_day ? ' <span class="pill gold">关键日</span>' : ''}</div>
          <div class="small">${dual(a.at, a.timezone)}</div></div>
          <span class="pill ${a.color === 'client' ? 'blue' : a.color === 'travel' ? 'grey' : 'red'}">${{ client: '客户', donor: '捐献者', travel: '出行' }[a.color]}</span></a>`).join('') : '<div class="empty">这周没有预约</div>'}</div></div>
    </div>

    <div class="stack">
      ${wx ? wechatCard(wx) : ''}
      <div class="card"><div class="hd"><h2>${ivf ? '夜间更新' : '更新'}</h2><span class="muted small">${ivf ? '美国白天发生的事 + donor 那边传来的' : 'ivf 那边传来的 + 最近变化'}</span></div>
        <div class="list">${d.updates.length ? d.updates.map((u) => `<div class="item"><span class="code" style="min-width:52px">${esc(u.ref || '')}</span>
          <div class="grow small">${UPDATE_TEXT(u)}<div class="muted">${esc(u.by_name || '')} · ${ago(u.at)}</div></div></div>`).join('') : '<div class="empty">没有新的更新</div>'}</div></div>

      <div class="card"><div class="hd"><h2>${ivf ? '到期款项' : '待付补偿 / 报销'}</h2></div>
        <div class="list">${d.payments.length ? d.payments.map((p) => `<div class="item"><span class="code" style="min-width:52px">${esc(p.ref)}</span>
          <div class="grow"><div>${esc(p.label)}</div><div class="small muted">到期 ${fmtDate(p.due_on)}</div></div>
          <div class="num"><div>${money(p.amount_cents)}</div>${new Date(p.due_on) < new Date() ? '<span class="pill red">逾期</span>' : ''}</div></div>`).join('') : '<div class="empty">没有到期款项</div>'}</div></div>
    </div>
  </div>`;

  view.querySelector('#wx')?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-wx]'); if (!b) return;
    const r = wx.rows.find((x) => x.id === Number(b.dataset.id));
    try {
      if (b.dataset.wx === 'copy') {
        await navigator.clipboard.writeText(r.text);
        b.textContent = '已复制'; toast(`已复制，到微信发给 ${r.person_name}${r.wechat ? `（${r.wechat}）` : ''}，发完点"已发"`);
        return;
      }
      if (b.dataset.wx === 'cancel' && !confirm('这条不发了？')) return;
      await api.post(`/wechat-reminders/${r.id}`, { status: b.dataset.wx === 'sent' ? 'sent' : 'cancelled' });
      toast(b.dataset.wx === 'sent' ? '已记为已发，记进了沟通记录' : '已取消');
      ctx.refresh();
    } catch (err) { toast(err.message, true); }
  });

  view.querySelector('#closeout').onclick = async () => {
    try {
      const s = await api.post('/closeout');
      const li = (a, empty) => (a.length ? `<ul style="margin:6px 0 0;padding-left:18px">${a.slice(0, 12).map((x) => `<li>${esc(x)}</li>`).join('')}${a.length > 12 ? `<li class="muted">…另外 ${a.length - 12} 项</li>` : ''}</ul>` : `<div class="muted small">${empty}</div>`);
      modal({ title: '今日打卡', submit: '好的', body: `<div class="stack">
        <div><h3>今天上传了 ${s.uploaded.length} 个文件</h3>${li(s.uploaded, '今天没有上传文件')}</div>
        <div><h3 style="color:${s.missing.length ? 'var(--red)' : ''}">还缺 ${s.missing.length} 项</h3>${li(s.missing, '都传完了 ✓')}
          ${s.missing.length ? '<div class="notice red small" style="margin-top:8px">没传完的会标红，显示在管理员的缺件看板上。</div>' : ''}</div>
        <div><h3>明天要做</h3>${li(s.tomorrow, '明天没有到期的步骤')}</div></div>`, onSubmit: () => ctx.refresh() });
    } catch (err) { toast(err.message, true); }
  };
}

/** 待发微信提醒：3 小时内到点的、过了点没发的。客服复制 → 在微信里发 → 点已发 */
function wechatCard(wx) {
  const now = Date.now();
  const bj = (t) => new Date(t).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  return `<div class="card" id="wx"><div class="hd"><h2>待发微信提醒</h2>
    <span class="muted small">${wx.mode === 'wecom' ? '企业微信会自动推送；这里是推送失败、需要手动发的' : '24 小时内的打针提醒（北京时间）。一个人一天的药合成一条：复制 → 微信里发给客户 → 点"已发"'}</span></div>
    <div class="list">${wx.rows.length ? wx.rows.map((r) => {
      const late = new Date(r.send_at).getTime() < now;
      return `<div class="item wx-item"><span class="code">${esc(r.case_code || '')}</span>
        <div class="grow"><div><b>${esc(r.person_name)}</b> <span class="pill outline">${esc(String(r.day || '').slice(5).replace('-', '/'))} · ${r.ids?.length || 1} 项</span> <span class="small muted">${r.wechat ? `微信 ${esc(r.wechat)}` : '<span style="color:var(--red)">没登记微信</span>'}</span>
          ${r.status === 'failed' ? `<span class="pill red" title="${esc(r.error || '')}">自动发失败</span>` : late ? '<span class="pill red">该发了</span>' : `<span class="pill amber">北京 ${bj(r.send_at)}</span>`}</div>
          <div class="small wx-text">${esc(r.text)}</div></div>
        ${can('step.work') ? `<div class="stack" style="gap:4px"><button class="btn sm" data-wx="copy" data-id="${r.id}">复制</button>
          <button class="btn sm ghost" data-wx="sent" data-id="${r.id}">已发</button><button class="btn sm ghost" data-wx="cancel" data-id="${r.id}">不发</button></div>` : ''}</div>`;
    }).join('') : '<div class="empty">现在没有要发的提醒 ✓</div>'}</div></div>`;
}
