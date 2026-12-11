// 招募后台（中文）：申请（阶段、筛选、分页）、申请详情（决定、消息、笔记、资料、时间线、同步美麒麟）、团队、推荐人、发件记录。
import { api, fileUrl } from '../api.js';
import { esc, toast, modal, opts, fmt, ago, size, pickFiles } from '../ui.js';
import { currentQuery } from '../router.js';
import {
  STATUSES, STATUS_ZH, STAGES, stageOf, DECISIONS, ROLES, DONOR_TYPE, DECLINE_TEMPLATES, NEXT_STEP_NOTE, SCREENING_TEMPLATE, MESSAGE_TEMPLATES,
  DOC_TYPES, BRAND, can, fillTemplate,
} from '../constants.js';
import { FAIL_ZH } from '../eligibility.js';
import { SECTIONS, fieldsFor, RELATIVES, RELATIVE_COLS } from '../full-app.js';
import { US_STATES, placeOf, heightText, COUNTRY_NAME } from '../geo.js';
import { LOGO } from './site.js';

const NAV = [['applications', '◈', '申请'], ['referrals', '❖', '推荐人'], ['emails', '✉', '发件记录'], ['team', '⚿', '团队与权限']];
const STATUS_PILL = { new: 'gold', contacted: 'amber', full_app_pending: 'blue', full_app_submitted: 'gold', screening: 'green', active: 'green', matched: 'green', completed: '', rejected: 'grey', withdrawn: 'grey' };
const pill = (s) => `<span class="pill ${STATUS_PILL[s] || ''}">${STATUS_ZH[s] || s}</span>`;
const typePill = (t) => `<span class="pill ${t === 'egg' ? 'red' : 'blue'} tiny">${DONOR_TYPE[t]}</span>`;

function shell(root, path, ctx) {
  const cur = path.split('/')[2] || 'applications';
  root.innerHTML = `<div class="app">
    <aside class="side">
      <div class="brand"><div class="mark">${LOGO}<div><div class="cn">美麒麟招募</div><div class="en">RECRUITING</div></div></div></div>
      <nav class="nav">${NAV.map(([k, ico, l]) => `<a href="/admin/${k}" class="${cur === k ? 'on' : ''}"><span class="ico">${ico}</span>${l}</a>`).join('')}
        <div class="sep">网站</div><a href="/" target="_blank"><span class="ico">↗</span>打开网站</a>
        ${ctx.meta?.links?.meqilin ? '<a href="/api/sso/meqilin?to=/donor" target="_blank" rel="noopener" data-sso="演示版：正式环境点这里直接登录美麒麟内部门户（捐献者那边），不用再输密码"><span class="ico">↗</span>美麒麟内部门户</a>' : ''}</nav>
      <div class="me"><div class="avatar">${esc((ctx.me.first_name || ctx.me.email).slice(0, 1))}</div><div><div>${esc(ctx.me.first_name || ctx.me.email)}</div><div class="small" style="opacity:.55">${ctx.roleName}</div></div><button id="logout">退出</button></div>
    </aside>
    <div class="main"><header class="topbar"><div class="crumbs" id="crumbs"></div><span class="grow"></span><span class="small muted">美麒麟招募后台 · 进入筛查后自动同步到美麒麟内部门户</span></header>
      <main class="content" id="view"><div class="empty">加载中…</div></main></div></div>`;
  root.querySelector('#logout').onclick = ctx.logout;
  return root.querySelector('#view');
}
const crumbs = (...p) => { const el = document.getElementById('crumbs'); if (el) el.innerHTML = p.map((x, i) => (i === p.length - 1 ? `<b>${x}</b>` : x)).join(' &nbsp;/&nbsp; '); };

// ───────── 申请列表 ─────────
async function list(view, ctx) {
  crumbs('申请');
  const qs = currentQuery();
  const f = Object.fromEntries(['q', 'type', 'status', 'eligible', 'state', 'stage', 'ref', 'page'].map((k) => [k, qs.get(k) || '']));
  const query = (over = {}) => { const o = { ...f, ...over }; const s = new URLSearchParams(Object.entries(o).filter(([, v]) => v)).toString(); return `/admin/applications${s ? `?${s}` : ''}`; };
  const [d, stats] = await Promise.all([api.get(`/admin/applications?${new URLSearchParams(Object.entries(f).filter(([, v]) => v))}`), api.get('/admin/stats')]);
  const b = d.banners;
  view.innerHTML = `
    <div class="page-head"><div><div class="eyebrow">Applications</div><h1>申请</h1><div class="sub">${stats.total} 个申请 · 本周新增 ${stats.new_week}（上周 ${stats.new_prev_week}）· 预审符合率 ${stats.prequal_rate}% · 已批准 ${stats.approved}</div></div>
      <div class="actions">${can(ctx.me.role, 'export') ? `<a class="btn ghost" href="${window.RECRUIT_DEMO ? '#' : `/api/admin/export.csv?${new URLSearchParams(Object.entries(f).filter(([k, v]) => v && k !== 'page'))}`}" id="exp" download>导出 CSV（不含病史）</a>` : ''}
        ${can(ctx.me.role, 'team') ? '<button class="btn ghost" id="rem">发今天的提醒</button>' : ''}</div></div>
    ${b.unread_threads ? `<div class="banner blue">✉ ${b.unread_threads} 个申请人发来的消息还没回 <a href="${query({ stage: '' })}" class="small">（列表里标着"未读"）</a></div>` : ''}
    ${b.to_review ? `<div class="banner">◎ ${b.to_review} 份完整申请等你审核 <a href="${query({ stage: 'review', page: '' })}">去看</a></div>` : ''}
    ${b.stale_new ? `<div class="banner">⏱ ${b.stale_new} 个预审超过 3 天没处理</div>` : ''}
    ${b.sync_failing ? `<div class="banner red">⚠ ${b.sync_failing} 条推给美麒麟的同步失败，正在自动重试</div>` : ''}
    ${!d.meqilin ? '<div class="banner red">还没接美麒麟：设置 MEQILIN_URL 和 MEQILIN_SYNC_SECRET 后，预审和状态会自动同步到捐献者门户</div>' : ''}
    <div class="stage-tiles">${STAGES.map((s) => { const n = d.stages.find((x) => x.id === s.id)?.n || 0; return `<a class="stage-tile${s.urgent && n ? ' urgent' : ''}${f.stage === s.id ? ' on' : ''}" href="${query({ stage: f.stage === s.id ? '' : s.id, page: '' })}"><div class="n">${n}</div><div class="l">${s.zh}</div></a>`; }).join('')}</div>
    <form class="filters" id="flt">
      <input class="input" name="q" placeholder="搜名字、邮箱、电话、编号" value="${esc(f.q)}" style="width:220px">
      <select class="input" name="type">${opts([['egg', '捐卵'], ['sperm', '捐精']], f.type, '全部类型')}</select>
      <select class="input" name="status">${opts(STATUSES.map((s) => [s, STATUS_ZH[s]]), f.status, '全部状态')}</select>
      <select class="input" name="eligible">${opts([['yes', '符合标准'], ['no', '不符合标准']], f.eligible, '是否符合')}</select>
      <select class="input" name="state">${opts(Object.keys(US_STATES), f.state, '全部州')}</select>
      <select class="input" name="ref">${opts([['any', '有推荐人']], f.ref, '推荐')}</select>
      <button class="btn ghost">筛选</button>${Object.values(f).some(Boolean) ? `<a href="/admin/applications" class="btn link">清空</a>` : ''}</form>
    <div class="card"><div class="tbl-wrap" style="overflow-x:auto"><table class="tbl">
      <tr><th></th><th>申请人</th><th>类型</th><th>状态</th><th>年龄</th><th>BMI</th><th>身高</th><th>学历</th><th>地区</th><th>预审</th><th>完整申请</th><th>美麒麟</th><th>推荐</th><th>交来</th></tr>
      ${d.rows.map((r) => `<tr class="click" data-id="${r.public_id}">
        <td>${r.photo_id ? `<img class="thumb" src="${fileUrl(r.photo_id)}" alt="">` : ''}</td>
        <td><b>${esc(r.first_name)} ${esc(r.last_name)}</b> ${r.unread ? `<span class="pill gold tiny">未读 ${r.unread}</span>` : ''}<div class="small muted">${esc(r.email)}</div></td>
        <td>${typePill(r.donor_type)}</td><td>${pill(r.status)}</td><td>${r.age ?? ''}</td><td>${r.bmi ?? ''}</td><td>${heightText(r.height_in)}</td><td class="small">${esc(r.education)}</td>
        <td class="small">${esc(placeOf(r))}</td>
        <td>${r.eligible ? '<span class="pill green tiny">符合</span>' : `<span class="pill amber tiny" title="${esc(r.fail_reasons.map((x) => FAIL_ZH[x]).join('、'))}">不符合 · ${esc(r.fail_reasons.map((x) => FAIL_ZH[x]).join('、'))}</span>`}</td>
        <td>${r.submitted_at ? '<span class="pill green tiny">已交</span>' : r.progress !== null ? `<span class="small">${r.progress}%</span>` : '<span class="muted small">—</span>'}</td>
        <td>${r.meqilin_code ? `<span class="code small">${esc(r.meqilin_code)}</span>` : '<span class="muted small">—</span>'}</td>
        <td class="small">${esc(r.referral_code || '')}</td><td class="small muted">${ago(r.created_at)}</td></tr>`).join('') || '<tr><td colspan="14"><div class="empty">没有符合条件的申请</div></td></tr>'}
    </table></div></div>
    <div class="row" style="margin-top:12px"><span class="small muted">共 ${d.total} 条 · 第 ${d.page} / ${d.pages} 页</span><span class="grow"></span>
      ${d.page > 1 ? `<a class="btn ghost sm" href="${query({ page: d.page - 1 })}">上一页</a>` : ''}${d.page < d.pages ? `<a class="btn ghost sm" href="${query({ page: d.page + 1 })}">下一页</a>` : ''}</div>
    <div class="grid g2" style="margin-top:20px"><div class="card"><div class="hd"><h2>来源</h2></div><div class="list">${stats.sources.map((s) => `<div class="item"><span class="grow">${esc(s.source)}</span><b>${s.n}</b></div>`).join('')}</div></div>
      <div class="card"><div class="hd"><h2>类型</h2></div><div class="list"><div class="item"><span class="grow">捐卵</span><b>${stats.egg}</b></div><div class="item"><span class="grow">捐精</span><b>${stats.sperm}</b></div></div></div></div>`;
  view.querySelector('#flt').onsubmit = (e) => { e.preventDefault(); const fd = Object.fromEntries(new FormData(e.target)); ctx.nav(query({ ...fd, page: '' })); };
  view.querySelectorAll('tr[data-id]').forEach((tr) => tr.addEventListener('click', () => ctx.nav(`/admin/applications/${tr.dataset.id}`)));
  view.querySelector('#rem')?.addEventListener('click', async () => {
    try { const r = await api.post('/admin/reminders/run'); toast(`发了：建账号提醒 ${r.register} · 填完申请提醒 ${r.finish} · 团队早报 ${r.digest}`); } catch (err) { toast(err.message, true); }
  });
  if (window.RECRUIT_DEMO) view.querySelector('#exp')?.addEventListener('click', (e) => { e.preventDefault(); toast('演示版不导出文件'); });
}

// ───────── 申请详情 ─────────
function answerText(f, v) {
  if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return '<span class="muted">—</span>';
  if (f.type === 'yesno') return v === 'yes' ? '是' : '否';
  if (f.type === 'relatives') return RELATIVES.map(([rk, rl]) => `${rl}：${RELATIVE_COLS.map((c) => v[rk]?.[c.k]).filter(Boolean).join(' · ') || '—'}`).map(esc).join('<br>');
  if (f.type === 'siblings') return v.map((s) => esc(Object.values(s).filter(Boolean).join(' · '))).join('<br>');
  if (Array.isArray(v)) return esc(v.join('、'));
  return esc(v);
}

async function detail(view, id, ctx) {
  const d = await api.get(`/admin/applications/${id}`);
  const a = d.application;
  const canEdit = d.can.edit;
  crumbs('<a href="/admin/applications">申请</a>', `${esc(a.first_name)} ${esc(a.last_name)}`);
  const det = a.prescreen_details || {};
  const unread = d.messages.filter((m) => m.direction === 'inbound' && !m.read_at && !m.no_reply_needed_at).length;
  const media = (k) => d.files.filter((f) => f.kind === k);
  const decisions = Object.entries(DECISIONS).filter(([, x]) => x.from.includes(a.status)).map(([k]) => k);
  const DLABEL = { next_step: ['进入下一步（发注册链接）', 'btn'], screening: ['批准，进入筛查', 'btn gold'], decline: ['拒绝', 'btn ghost'] };

  view.innerHTML = `
    <div class="page-head"><div><div class="eyebrow">${a.donor_type === 'egg' ? 'Egg donor' : 'Sperm donor'} · ${esc(a.public_id)}</div>
      <h1>${esc(a.first_name)} ${esc(a.last_name)} ${typePill(a.donor_type)} ${pill(a.status)}</h1>
      <div class="sub">${a.age} 岁 · ${heightText(a.height_in)} · ${a.weight_lb} lb · BMI ${a.bmi} · ${esc(a.education)} · ${esc(placeOf(a))} · ${fmt(a.created_at)} 交的预审</div></div>
      <div class="actions">${canEdit ? `<select class="input" id="st" style="width:auto">${opts(STATUSES.map((s) => [s, `状态：${STATUS_ZH[s]}`]), a.status)}</select>` : ''}</div></div>
    <div class="grid g-main">
      <div class="stack">
        ${canEdit && decisions.length ? `<div class="card decision-box"><div class="hd"><h2>${STAGES.find((s) => s.id === stageOf(a.status))?.zh || '决定'}</h2>
          <span class="small muted">${a.eligible ? '预审：符合标准' : `预审：不符合（${a.fail_reasons.map((x) => FAIL_ZH[x]).join('、')}），不会自动拒绝，由你决定`}</span></div>
          <div class="bd row">${decisions.map((k) => `<button class="${DLABEL[k][1]}" data-dec="${k}">${DLABEL[k][0]}</button>`).join('')}
          ${a.status === 'full_app_pending' ? '<button class="btn ghost" id="resend">重发链接</button>' : ''}</div></div>` : ''}

        <div class="card"><div class="hd"><h2>消息</h2>${unread ? `<span class="pill gold">${unread} 条没回</span>` : ''}<span class="grow"></span>
          ${unread && canEdit ? '<button class="btn ghost sm" id="noreply">不用回</button>' : ''}${canEdit ? '<button class="btn sm" id="msg">发消息</button>' : ''}</div>
          <div class="thread">${d.messages.map((m) => `<div class="mail${m.direction === 'inbound' ? ' in' : ''}"><div class="mh"><b>${m.direction === 'inbound' ? esc(a.first_name) : esc(m.author || BRAND)}</b>
            <span class="pill tiny ${m.direction === 'inbound' ? 'gold' : ''}">${m.direction === 'inbound' ? '来信' : '发出'}</span>
            ${m.direction === 'outbound' ? `<span class="small muted">${m.email_status === 'sent' ? '邮件已发' : m.email_status === 'failed' ? '邮件没发出去' : ''}${m.read_at ? ' · 申请人在门户看过' : ''}</span>` : ''}
            <span class="grow"></span><span class="small muted">${fmt(m.created_at)}</span></div>
            ${m.subject ? `<div><b>${esc(m.subject)}</b></div>` : ''}<pre class="mbody">${esc(m.body)}</pre>
            ${d.files.filter((f) => f.message_id === m.id).map((f) => `<a class="doc have" href="${fileUrl(f.id)}" target="_blank">📎 ${esc(f.file_name)}</a>`).join(' ')}</div>`).join('') || '<div class="empty">还没有消息</div>'}</div></div>

        <div class="card"><div class="hd"><h2>预审</h2></div><div class="bd"><div class="kv">
          <div class="k">邮箱</div><div>${esc(a.email)}</div><div class="k">电话</div><div>${esc(a.phone)} ${a.sms_consent ? '<span class="pill tiny">同意短信</span>' : ''}</div>
          <div class="k">生日</div><div>${esc(a.date_of_birth)}（${a.age} 岁）</div><div class="k">地区</div><div>${esc(placeOf(a))}${a.country !== 'US' ? '' : ` · ${esc(US_STATES[a.state] || '')}`} · ${esc(COUNTRY_NAME[a.country] || a.country)}</div>
          <div class="k">身高 / 体重</div><div>${heightText(a.height_in)} · ${a.weight_lb} lb · BMI ${a.bmi}</div>
          <div class="k">吸烟</div><div>${a.smoker ? '<span class="pill amber tiny">是</span>' : '否'}</div>
          ${a.donor_type === 'egg' ? `<div class="k">月经规律</div><div>${a.regular_cycles ? '是' : '<span class="pill amber tiny">否</span>'}</div><div class="k">避孕</div><div>${esc(a.birth_control || '')}</div>` : ''}
          <div class="k">学历</div><div>${esc(a.education)}${(det.schools || []).map((s) => ` · ${esc(s.name)}${s.level ? `（${esc(s.level)}）` : ''}`).join('')}</div>
          <div class="k">职业</div><div>${esc(det.occupation || '')}</div>
          <div class="k">以前捐过</div><div>${a.previous_donation ? `是 · ${esc(det.previousDonation?.count || '')} 次 · ${esc(det.previousDonation?.year || '')} · ${esc(det.previousDonation?.agency || '')}` : '否'}</div>
          <div class="k">来源</div><div>${esc(a.how_heard || '—')}${d.referrer ? ` · 推荐人 ${esc(d.referrer.name)}（${esc(d.referrer.code)}）` : ''}</div>
          <div class="k">自我介绍</div><div class="answer">${esc(det.aboutMe || '—')}</div></div></div></div>

        <div class="card"><div class="hd"><h2>照片和视频</h2><span class="small muted">${media('photo').length} 张照片</span></div><div class="bd stack">
          <div class="media-row">${[...media('photo'), ...media('childhood')].map((f) => `<a href="${fileUrl(f.id)}" target="_blank"><img src="${fileUrl(f.id)}" alt=""></a>`).join('') || '<span class="muted">没有</span>'}</div>
          ${[...media('video'), ...media('audio')].map((f) => `<div class="row"><span class="pill tiny">${f.kind === 'video' ? '视频' : '录音'}</span><a href="${fileUrl(f.id)}" target="_blank">${esc(f.file_name)}</a><span class="small muted">${size(f.size_bytes)}</span></div>`).join('')}</div></div>

        ${d.full ? `<div class="card"><div class="hd"><h2>完整申请</h2><span class="small muted">${d.progress.done}/${d.progress.total} · ${d.full.submitted_at ? `${fmt(d.full.submitted_at)} 提交` : '还没提交'}</span></div>
          <div class="tabs" style="padding:0 12px;margin:0">${SECTIONS.map((s, i) => `<button type="button" data-tab="${s.k}" class="${i ? '' : 'on'}">${s.zh}${d.full.completed_sections.includes(s.k) ? ' ✓' : ''}</button>`).join('')}</div>
          ${SECTIONS.map((s, i) => { const ans = d.full.sections[s.k] || {}; return `<div class="answers" data-pane="${s.k}"${i ? ' hidden' : ''}>${fieldsFor(s, a.donor_type, ans).map((f) => `<div class="q">${esc(f.label)}</div><div class="answer">${answerText(f, ans[f.k])}</div>`).join('')}</div>`; }).join('')}
          ${d.full.signed_at ? `<div class="sync-box">✍ 签名：<b>${esc(d.full.signed_name)}</b> · ${fmt(d.full.signed_at)} · 声明版本 ${esc(d.full.attestation?.disclosure_version || '')}</div>` : ''}</div>` : ''}

        <div class="card"><div class="hd"><h2>证件 / 报告</h2></div><div class="list">${media('document').map((f) => `<div class="item"><span class="grow"><a href="${fileUrl(f.id)}" target="_blank">${esc(f.file_name)}</a></span><span class="pill tiny">${esc(DOC_TYPES.find((x) => x.k === f.doc_type)?.label || f.doc_type)}</span><span class="small muted">${size(f.size_bytes)}</span></div>`).join('') || '<div class="empty">申请人还没传（可选）</div>'}</div></div>
      </div>

      <div class="stack">
        <div class="card"><div class="hd"><h2>美麒麟</h2>${a.meqilin_code ? `<span class="code">${esc(a.meqilin_code)}</span>` : ''}</div><div class="bd stack small">
          ${a.meqilin_code ? `<div>捐献者档案 <b class="code">${esc(a.meqilin_code)}</b> · 状态 ${esc(a.meqilin_status || '')} · ${a.meqilin_synced_at ? `${ago(a.meqilin_synced_at)}同步` : ''}</div>` : '<div class="muted">还没在美麒麟建档（交预审后自动推过去）</div>'}
          ${(a.meqilin_donor_id || a.meqilin_code) && ctx.meta?.links?.meqilin ? `<a class="btn ghost sm" style="align-self:flex-start" href="/api/sso/meqilin?to=${encodeURIComponent(a.meqilin_donor_id ? `/donor/donors/${a.meqilin_donor_id}` : '/donor/donors')}" target="_blank" rel="noopener" data-sso="演示版：正式环境点这里直接登录美麒麟，打开这位捐献者的档案">在美麒麟打开档案 ↗</a>` : ''}
          <div class="muted">${d.sync.enabled ? `同步：${d.sync.pending ? `<span style="color:var(--amber)">有 ${d.sync.pending} 条等着发</span>${d.sync.last_error ? ` · ${esc(d.sync.last_error)}` : ''}` : '已同步'}${d.sync.last_sent ? ` · 最近一次 ${fmt(d.sync.last_sent)}` : ''}` : '没配置美麒麟地址 / 密钥，先存在发件箱'}</div>
          ${canEdit && d.sync.enabled ? '<button class="btn ghost sm" id="sync">现在同步</button>' : ''}</div></div>

        <div class="card"><div class="hd"><h2>账号</h2></div><div class="bd small">${d.account ? (d.account.activated_at ? `已建账号（${fmt(d.account.activated_at)}）` : `已发注册链接，还没建账号${d.account.setup_expires_at ? ` · 链接 ${fmt(d.account.setup_expires_at)} 过期` : ''}`) : '<span class="muted">还没发注册链接</span>'}</div></div>

        <div class="card"><div class="hd"><h2>笔记</h2><span class="small muted">只有团队看得到</span></div>
          ${canEdit ? '<form class="bd" id="nf"><textarea class="input" name="body" rows="2" placeholder="电话聊了什么、要注意什么……"></textarea><div class="row" style="margin-top:6px"><span class="grow"></span><button class="btn sm">保存笔记</button></div></form>' : ''}
          <div class="list">${d.notes.map((n) => `<div class="item"><div class="grow"><pre class="mbody" style="margin:0">${esc(n.body)}</pre><div class="small muted">${esc(n.author || '')} · ${fmt(n.created_at)}</div></div></div>`).join('') || '<div class="empty">没有笔记</div>'}</div></div>

        <div class="card"><div class="hd"><h2>时间线</h2></div><div class="list tl">${d.timeline.map((t) => `<div class="item"><span class="small muted" style="min-width:86px">${fmt(t.at)}</span><span class="grow">${timelineText(t)}</span></div>`).join('')}</div></div>

        ${d.can.delete ? '<div class="card"><div class="bd"><button class="btn ghost sm" id="del" style="color:var(--red)">删除这个申请人的全部数据（CCPA）</button></div></div>' : ''}
      </div></div>`;

  const reload = () => detail(view, id, ctx);
  view.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
    view.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b));
    view.querySelectorAll('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== b.dataset.tab; });
  }));
  view.querySelector('#st')?.addEventListener('change', async (e) => {
    try { await api.patch(`/admin/applications/${id}/status`, { status: e.target.value }); toast('状态已改，已排队同步美麒麟'); reload(); } catch (err) { toast(err.message, true); reload(); }
  });
  view.querySelectorAll('[data-dec]').forEach((b) => b.addEventListener('click', () => decide(b.dataset.dec, a, reload)));
  view.querySelector('#resend')?.addEventListener('click', async () => { try { const r = await api.post(`/admin/applications/${id}/resend-invite`); toast('已重发'); if (r.link) showLink(r.link); reload(); } catch (err) { toast(err.message, true); } });
  view.querySelector('#msg')?.addEventListener('click', () => compose(a, reload));
  view.querySelector('#noreply')?.addEventListener('click', async () => { await api.post(`/admin/applications/${id}/no-reply`); reload(); });
  view.querySelector('#sync')?.addEventListener('click', async () => { try { const r = await api.post(`/admin/applications/${id}/sync`); toast(r.pending ? `还没发出去：${r.last_error || ''}` : '已同步'); reload(); } catch (err) { toast(err.message, true); } });
  view.querySelector('#nf')?.addEventListener('submit', async (e) => { e.preventDefault(); try { await api.post(`/admin/applications/${id}/notes`, { body: e.target.body.value }); reload(); } catch (err) { toast(err.message, true); } });
  view.querySelector('#del')?.addEventListener('click', () => modal({ title: '删除申请人数据', danger: true, submit: '永久删除',
    body: `<div class="stack"><div class="notice red">会删除 ${esc(a.first_name)} ${esc(a.last_name)} 的预审、完整申请、照片、文件、消息和账号，不能恢复。美麒麟那边的档案不受影响。</div><label class="field"><span>输入 DELETE 确认</span><input class="input" name="confirm"></label></div>`,
    onSubmit: async (f) => { await api.del(`/admin/applications/${id}`, { confirm: f.confirm.value }); toast('已删除'); ctx.nav('/admin/applications'); } }));
  if (unread) api.post(`/admin/applications/${id}/read`).catch(() => {});
}

const AUDIT_ZH = { prescreen: '交了预审', status: '状态', registered: '申请人建了账号', signed: '申请人签名', upload: '上传', meqilin_update: '美麒麟更新', delete_applicant: '删除' };
const EMAIL_ZH = { confirmation: '预审确认信', next_step: '下一步链接', decline: '拒绝信', screening: '批准信', message: '消息', reminder: '提醒', submitted: '完整申请确认', team: '团队通知', reset: '重设密码' };
function timelineText(t) {
  if (t.t === 'email') return `✉ ${EMAIL_ZH[t.what] || t.what}：${esc(t.meta?.subject || '')}${t.meta?.ok === false ? ' <span class="pill red tiny">没发出去</span>' : ''}`;
  const m = t.meta || {};
  if (t.what === 'status') return `${esc(t.who || (m.source === 'meqilin' ? '美麒麟' : '系统'))}：${STATUS_ZH[m.from] || m.from} → <b>${STATUS_ZH[m.to] || m.to}</b>${m.reason && m.reason !== 'manual' ? ` <span class="muted">（${esc(m.reason)}）</span>` : ''}`;
  if (t.what === 'upload') return `申请人上传：${esc(m.file || '')}`;
  if (t.what === 'prescreen') return `交了预审（${m.eligible ? '符合标准' : '不符合标准'}）`;
  return `${esc(t.who || '')} ${AUDIT_ZH[t.what] || esc(t.what)}`;
}

function showLink(link) {
  modal({ title: '链接（本地没接邮件，手动发给申请人）', footer: false, body: `<div class="stack"><div class="small muted">接了 SMTP 后会自动发邮件，这里不再显示。</div><input class="input" readonly value="${esc(link)}" onclick="this.select()"></div>` });
}

function decide(kind, a, reload) {
  const vars = { firstName: a.first_name, brand: BRAND };
  if (kind === 'next_step') {
    return modal({ title: '进入下一步', submit: '发链接', body: `<div class="stack"><div class="small muted">会给 ${esc(a.first_name)} 发一封邮件，里面有建账号的链接（14 天有效），状态改成"等完整申请"。</div>
      <label class="field"><span>邮件里加一句话</span><textarea class="input" name="note" rows="3">${esc(NEXT_STEP_NOTE)}</textarea></label></div>`,
    onSubmit: async (f) => { const r = await api.post(`/admin/applications/${a.public_id}/decision`, { kind, note: f.note.value }); toast('已发链接'); reload(); if (r.link) showLink(r.link); } });
  }
  if (kind === 'screening') {
    return modal({ title: '批准，进入筛查', submit: '批准并发邮件', wide: true, body: `<div class="stack"><div class="small muted">状态改成"筛查中"，同步到美麒麟（捐献者漏斗进到面试 / Aspirant）。</div>
      <label class="field"><span>主题</span><input class="input" name="subject" value="${esc(fillTemplate(SCREENING_TEMPLATE.subject, vars))}"></label>
      <label class="field"><span>内容</span><textarea class="input" name="body" rows="10">${esc(fillTemplate(SCREENING_TEMPLATE.body, vars))}</textarea></label></div>`,
    onSubmit: async (f) => { await api.post(`/admin/applications/${a.public_id}/decision`, { kind, subject: f.subject.value, body: f.body.value }); toast('已批准'); reload(); } });
  }
  const m = modal({ title: '拒绝', submit: '拒绝', wide: true, danger: true, body: `<div class="stack">
    <label class="field"><span>模板</span><select class="input" name="tpl">${opts(DECLINE_TEMPLATES.map((t) => [t.k, t.label]))}</select></label>
    <label class="checkline"><input type="checkbox" name="send" checked><span>给申请人发邮件</span></label>
    <label class="field"><span>主题</span><input class="input" name="subject"></label><label class="field"><span>内容</span><textarea class="input" name="body" rows="10"></textarea></label></div>`,
  onSubmit: async (f) => { await api.post(`/admin/applications/${a.public_id}/decision`, { kind, send_email: f.send.checked, subject: f.subject.value, body: f.body.value, reason: f.tpl.value }); toast('已拒绝'); reload(); } });
  const f = m.el.querySelector('form');
  const fill = () => { const t = DECLINE_TEMPLATES.find((x) => x.k === f.tpl.value); f.subject.value = fillTemplate(t.subject, vars); f.body.value = fillTemplate(t.body, vars); };
  f.tpl.onchange = fill;
  fill();
}

function compose(a, reload) {
  let files = [];
  const m = modal({ title: `发消息给 ${a.first_name}`, submit: '发送', wide: true, body: `<div class="stack">
    <label class="field"><span>模板</span><select class="input" name="tpl">${opts(MESSAGE_TEMPLATES.map((t) => [t.k, t.label]))}</select></label>
    <label class="field"><span>主题</span><input class="input" name="subject"></label><label class="field"><span>内容（英文，会发邮件，也会出现在申请人门户里）</span><textarea class="input" name="body" rows="10"></textarea></label>
    <div class="row"><button type="button" class="btn ghost sm" data-att>加附件</button><span class="small muted" data-attn></span></div></div>`,
  onSubmit: async (f) => {
    const fd = new FormData();
    fd.append('subject', f.subject.value);
    fd.append('body', f.body.value);
    files.forEach((x) => fd.append('files', x));
    await api.upload(`/admin/applications/${a.public_id}/messages`, fd);
    toast('已发送');
    reload();
  } });
  const f = m.el.querySelector('form');
  const fill = () => { const t = MESSAGE_TEMPLATES.find((x) => x.k === f.tpl.value); const v = { firstName: a.first_name, brand: BRAND }; f.subject.value = fillTemplate(t.subject, v); f.body.value = fillTemplate(t.body, v); };
  f.tpl.onchange = fill;
  fill();
  m.el.querySelector('[data-att]').onclick = async () => { files = (await pickFiles('application/pdf,image/*', true)).slice(0, 5); m.el.querySelector('[data-attn]').textContent = files.map((x) => x.name).join('、'); };
}

// ───────── 团队 ─────────
async function team(view, ctx) {
  crumbs('团队与权限');
  const { users } = await api.get('/admin/team');
  const mayTeam = can(ctx.me.role, 'team');
  const MATRIX = [['看申请（含联系方式、照片、病史）', 'view'], ['做决定、改状态、发消息、记笔记', 'edit'], ['导出 CSV', 'export'], ['删除申请人数据', 'delete'], ['邀请成员、改角色', 'team'], ['给 / 收管理员', 'grant_admin']];
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Team</div><h1>团队与权限</h1><div class="sub">按角色分权限；申请人账号不在这里</div></div>
      <div class="actions">${mayTeam ? '<button class="btn" id="inv">邀请成员</button>' : ''}</div></div>
    <div class="card"><table class="tbl"><tr><th>成员</th><th>邮箱</th><th>角色</th><th>状态</th><th></th></tr>
      ${users.map((u) => `<tr><td><b>${esc(u.first_name || '')} ${esc(u.last_name || '')}</b></td><td>${esc(u.email)}</td>
        <td>${mayTeam && u.role !== 'owner' && u.id !== ctx.me.id ? `<select class="input" data-role="${u.id}" style="width:auto">${opts(['admin', 'coordinator', 'viewer'].map((r) => [r, ROLES[r]]), u.role)}</select>` : `<span class="pill">${ROLES[u.role]}</span>`}</td>
        <td>${!u.active ? '<span class="pill grey">停用</span>' : u.activated_at ? '<span class="pill green">在用</span>' : '<span class="pill amber">等设密码</span>'}</td>
        <td>${mayTeam && u.role !== 'owner' && u.id !== ctx.me.id ? `<button class="btn ghost sm" data-act="${u.id}" data-on="${u.active}">${u.active ? '停用' : '恢复'}</button>` : ''}</td></tr>`).join('')}</table></div>
    <div class="card" style="margin-top:18px"><div class="hd"><h2>各角色能做的事</h2></div><table class="tbl"><tr><th></th>${['owner', 'admin', 'coordinator', 'viewer'].map((r) => `<th>${ROLES[r]}</th>`).join('')}</tr>
      ${MATRIX.map(([l, k]) => `<tr><td>${l}</td>${['owner', 'admin', 'coordinator', 'viewer'].map((r) => `<td>${can(r, k) ? '✓' : '<span class="muted">—</span>'}</td>`).join('')}</tr>`).join('')}</table></div>`;
  view.querySelector('#inv')?.addEventListener('click', () => modal({ title: '邀请成员', submit: '发邀请', body: `<div class="fgrid">
      <label class="field"><span>名</span><input class="input" name="first_name"></label><label class="field"><span>姓</span><input class="input" name="last_name"></label>
      <label class="field full"><span>邮箱</span><input class="input" name="email" type="email" required></label>
      <label class="field full"><span>角色</span><select class="input" name="role">${opts(['coordinator', 'viewer', ...(can(ctx.me.role, 'grant_admin') ? ['admin'] : [])].map((r) => [r, ROLES[r]]))}</select></label></div>`,
  onSubmit: async (f) => { const r = await api.post('/admin/team', Object.fromEntries(new FormData(f))); toast('已邀请'); team(view, ctx); if (r.link) showLink(r.link); } }));
  view.querySelectorAll('[data-role]').forEach((s) => s.addEventListener('change', async () => { try { await api.patch(`/admin/team/${s.dataset.role}`, { role: s.value }); toast('已改'); } catch (err) { toast(err.message, true); team(view, ctx); } }));
  view.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', async () => { try { await api.patch(`/admin/team/${b.dataset.act}`, { active: b.dataset.on !== 'true' }); team(view, ctx); } catch (err) { toast(err.message, true); } }));
}

async function referrals(view) {
  crumbs('推荐人');
  const d = await api.get('/admin/referrals');
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Referrals</div><h1>推荐人</h1><div class="sub">推荐的人完成捐献，推荐人拿 $${d.bonus}</div></div></div>
    <div class="card"><table class="tbl"><tr><th>推荐码</th><th>推荐人</th><th>邮箱</th><th>推荐了</th><th>已批准</th><th>已完成</th><th>应付奖励</th><th></th></tr>
    ${d.rows.map((r) => `<tr><td class="code">${esc(r.code)}</td><td>${esc(r.name)}</td><td>${esc(r.email)}</td><td>${r.referred}</td><td>${r.approved}</td><td>${r.completed}</td><td><b>$${r.bonus.toLocaleString()}</b></td>
      <td>${r.referred ? `<a href="/admin/applications?ref=${esc(r.code)}" class="small">看申请</a>` : ''}</td></tr>`).join('') || '<tr><td colspan="8"><div class="empty">还没有推荐人</div></td></tr>'}</table></div>`;
}

async function emails(view) {
  crumbs('发件记录');
  const [{ emails: list }, { contacts }] = await Promise.all([api.get('/admin/emails'), api.get('/admin/contacts')]);
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Outbox</div><h1>发件记录</h1><div class="sub">系统发出的最近 100 封邮件（没接 SMTP 时只记在这里和 data/outbox，不真发）</div></div></div>
    <div class="grid g-main"><div class="card"><div class="list">${list.map((e) => `<div class="item click" data-e="${e.id}"><span class="small muted" style="min-width:86px">${fmt(e.at)}</span><span class="pill tiny">${EMAIL_ZH[e.kind] || esc(e.kind)}</span>
      <span class="grow">${esc(e.subject)} <span class="small muted">→ ${esc(e.to_addr)}</span></span>${e.ok ? '' : '<span class="pill red tiny">失败</span>'}${e.public_id ? `<a href="/admin/applications/${esc(e.public_id)}" class="small">申请</a>` : ''}</div>`).join('') || '<div class="empty">还没发过邮件</div>'}</div></div>
      <div class="card"><div class="hd"><h2>联系表单</h2></div><div class="list">${contacts.map((c) => `<div class="item"><div class="grow"><b>${esc(c.name)}</b> <span class="small muted">${esc(c.email)} · ${esc(c.topic)} · ${fmt(c.created_at)}</span><pre class="mbody" style="margin:4px 0 0">${esc(c.message)}</pre></div></div>`).join('') || '<div class="empty">没有</div>'}</div></div></div>`;
  view.querySelectorAll('[data-e]').forEach((el) => el.addEventListener('click', (ev) => {
    if (ev.target.closest('a')) return;
    const e = list.find((x) => x.id === Number(el.dataset.e));
    modal({ title: e.subject, footer: false, wide: true, body: `<div class="small muted">→ ${esc(e.to_addr)} · ${fmt(e.at)}</div><pre class="mbody">${esc(e.body)}</pre>` });
  }));
}

export async function render(root, path, ctx) {
  const view = shell(root, path, ctx);
  try {
    const m = path.match(/^\/admin\/applications\/([A-Za-z0-9]+)$/);
    if (m) return await detail(view, m[1], ctx);
    if (path === '/admin/team') return await team(view, ctx);
    if (path === '/admin/referrals') return await referrals(view);
    if (path === '/admin/emails') return await emails(view);
    return await list(view, ctx);
  } catch (err) {
    if (err.status === 401) throw err;
    view.innerHTML = `<div class="notice red">${esc(err.message)}</div>`;
  }
}
