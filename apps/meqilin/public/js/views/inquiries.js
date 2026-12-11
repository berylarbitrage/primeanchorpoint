// IVF 门户 · 咨询：客户网站（ivf.meiqilin.com/consult）上填的信息和约会议请求，客户门户里已签约客户的约会议请求。
// 员工：标"已联系"、写备注、一键转成客户（建客户 + "线索"案例），到案例的"视频通话"排会议（排好后这里自动变"已约会议"）。
import { api } from '../api.js';
import { esc, toast, fmt, modal, ago } from '../ui.js';
import { can } from '../session.js';
import { SERVICE, CASE_SERVICE_KEYS, INQUIRY_STATUS, METHOD_ZH, caseFromServices } from '../services.js';
import { CASE_TYPES } from '../categories.js';
import { COUNTRY_NAMES, langNames } from '../intl.js';
import { openCaseTab } from './cases.js';

const ABOUT = {
  ivf_before: { yes: '做过试管', no: '没做过试管' }, frozen: { none: '没有冻卵 / 胚胎', eggs: '有冻卵', embryos: '有冻胚胎' },
  start: { asap: '想尽快开始', '3m': '3 个月内开始', '6m': '半年内开始', later: '先了解' },
};
const PILL = { new: 'amber', contacted: '', scheduled: 'green', converted: 'gold', closed: 'grey' };
let filter = 'open';

const futureSlot = (i) => i.slot_at && !i.meeting_id && new Date(i.slot_at) > new Date();
const LANG_ZH = { zh: '中文页', en: '英文页', es: '西语页' };
const name = (i) => [i.name_zh, [i.en_first, i.en_last].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || '—';
const slotText = (iso, tz) => `${fmt(iso, tz)}（${esc(tz.split('/').pop().replace(/_/g, ' '))}）${tz !== 'Asia/Shanghai' ? ` · 北京 ${fmt(iso, 'Asia/Shanghai', { week: false })}` : ''}`;

export async function render(view, _p, ctx) {
  ctx.crumbs('ivf.meqilin', '咨询');
  const r = await api.get('/inquiries');
  const open = r.inquiries.filter((i) => ['new', 'contacted'].includes(i.status));
  const list = filter === 'open' ? open : r.inquiries.filter((i) => i.status === filter);
  const tabs = [['open', `待处理 ${open.length}`], ...Object.entries(INQUIRY_STATUS).filter(([k]) => !['new', 'contacted'].includes(k)).map(([k, l]) => [k, `${l} ${r.counts[k] || 0}`])];
  view.innerHTML = `<div class="row wrap" style="gap:10px;margin-bottom:14px"><div class="seg" id="iq-tabs">${tabs.map(([k, l]) => `<button data-f="${k}" class="${filter === k ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>
      <span class="grow"></span><a href="/" class="small" target="_blank" rel="noopener">客户网站 ↗</a></div>
    <div class="muted small" style="margin-bottom:12px">客户在 ivf.meiqilin.com 填的咨询、在客户门户里约的会议都在这里。确认时间后到案例的"视频通话"排会议，这里自动变"已约会议"。</div>
    <div class="stack">${list.map(card).join('') || '<div class="empty card">没有</div>'}</div>`;
  view.querySelector('#iq-tabs').onclick = (e) => { const b = e.target.closest('[data-f]'); if (b) { filter = b.dataset.f; render(view, _p, ctx); } };
  view.onclick = async (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const i = r.inquiries.find((x) => x.id === Number(b.dataset.id));
    const again = () => render(view, _p, ctx);
    try {
      if (b.dataset.act === 'status') { await api.patch(`/inquiries/${i.id}`, { status: b.dataset.v }); toast('已更新'); again(); }
      if (b.dataset.act === 'note') {
        modal({ title: `备注 · ${i.ref}`, body: `<textarea class="input" name="note" rows="4">${esc(i.staff_note || '')}</textarea>`, submit: '保存',
          onSubmit: async (f) => { await api.patch(`/inquiries/${i.id}`, { staff_note: f.note.value }); toast('已保存'); again(); } });
      }
      if (b.dataset.act === 'convert') {
        const pre = caseFromServices(i.services)?.case_type || 'own_egg_surrogacy';
        modal({ title: `转成客户 · ${name(i)}`, submit: '建客户和案例',
          body: `<div class="stack"><div class="small muted">按咨询里的姓名、联系方式建客户和家庭成员，开一个"线索"状态的案例。之后在案例里排会议、补资料。</div>
            <label class="field"><span>案例类型</span><select class="input" name="case_type">${CASE_SERVICE_KEYS.map((k) => `<option value="${k}" ${k === pre ? 'selected' : ''}>${esc(CASE_TYPES[k])}</option>`).join('')}</select></label>${caseFromServices(i.services)?.settings?.sperm_source === 'donor' ? '<div class="small muted">客户选的是"捐精 + 代孕"：建成自卵 + 代孕案例，精子来源设为"捐精"</div>' : ''}
            ${futureSlot(i) ? `<label class="row small" style="gap:8px"><input type="checkbox" name="schedule" checked> 按客户选的时间排会议：${slotText(i.slot_at, i.meeting?.timezone || 'Asia/Shanghai')}</label>` : ''}</div>`,
          onSubmit: async (f) => {
            const out = await api.post(`/inquiries/${i.id}/convert`, { case_type: f.case_type.value, schedule: Boolean(f.schedule?.checked) });
            toast(out.meeting_id ? `已建案例 ${out.case_code}，会议已排上` : `已建案例 ${out.case_code}`); openCaseTab('calls'); ctx.nav(`/ivf/cases/${out.case_id}`);
          } });
      }
      if (b.dataset.act === 'case') { openCaseTab('calls'); ctx.nav(`/ivf/cases/${i.case_id}`); }
    } catch (err) { toast(err.message, true); }
  };
}

function card(i) {
  const a = i.about || {};
  const m = i.meeting || {};
  const edit = can('client.edit') || can('step.work');
  const about = [a.age ? `${a.age} 岁` : '', ...['ivf_before', 'frozen', 'start'].map((k) => ABOUT[k][a[k]] || '')].filter(Boolean);
  const contact = [['邮箱', i.email], ['电话', i.phone], ['微信', i.wechat], ['WhatsApp', i.whatsapp]].filter(([, v]) => v);
  return `<div class="card"><div class="hd"><div><div class="eyebrow">${i.source === 'portal' ? '客户门户 · 约会议' : '客户网站 · 咨询'} · <span class="code">${esc(i.ref)}</span> · ${esc(ago(i.created_at))}</div>
      <h2>${esc(name(i))}${i.client_code ? ` <span class="code small muted">${esc(i.client_code)}</span>` : ''}</h2></div>
      <span class="pill ${PILL[i.status]}">${esc(INQUIRY_STATUS[i.status])}</span></div>
    <div class="bd stack">
      <div class="row wrap small" style="gap:6px">${i.services.map((k) => `<span class="pill gold">${esc(SERVICE[k]?.zh.name || k)}</span>`).join('')}
        ${i.country ? `<span class="muted">${esc(COUNTRY_NAMES[i.country] || i.country)}</span>` : ''}${i.languages?.length ? `<span class="muted">· ${esc(langNames(i.languages))}</span>` : ''}</div>
      ${contact.length ? `<div class="row wrap small" style="gap:14px">${contact.map(([k, v]) => `<span><span class="muted">${k}</span> ${esc(v)}</span>`).join('')}</div>` : ''}
      ${about.length || a.note ? `<div class="small">${about.map(esc).join(' · ')}${a.note ? `<div class="muted" style="white-space:pre-wrap">${esc(a.note)}</div>` : ''}</div>` : ''}
      ${a.donor ? `<div class="small">✿ 想了解捐卵者 <span class="code">${esc(a.donor)}</span></div>` : ''}
      <div class="notice green small" style="margin:0"><b>约会议</b> · ${esc(METHOD_ZH[m.method] || m.method || '')}${m.topic ? ` · ${esc(m.topic)}` : ''}${i.source === 'site' && i.lang ? ` · <span class="muted">${LANG_ZH[i.lang] || i.lang}提交</span>` : ''}<br>
        ${i.slot_at ? `<b>选了顾问时段：</b>${slotText(i.slot_at, m.timezone || 'Asia/Shanghai')}${!i.meeting_id ? ' <span class="muted">（已为客户留着，别人约不到）</span>' : ''}<br>` : ''}
        ${(m.slots || []).map((s) => slotText(s, m.timezone || 'Asia/Shanghai')).join('<br>')}${m.any_time ? `${m.slots?.length ? '<br>' : ''}什么时候都行（时区 ${esc(m.timezone || '')}）` : ''}
        ${i.meeting_at ? `<br><b>已排：</b>${slotText(i.meeting_at, m.timezone || 'Asia/Shanghai')}` : ''}</div>
      ${i.staff_note ? `<div class="small"><span class="muted">备注${i.handled_by_name ? `（${esc(i.handled_by_name)}）` : ''}：</span>${esc(i.staff_note)}</div>` : ''}
      ${edit ? `<div class="row wrap" style="gap:8px">
        ${i.status === 'new' ? `<button class="btn sm ghost" data-act="status" data-v="contacted" data-id="${i.id}">标为已联系</button>` : ''}
        ${i.case_id ? `<button class="btn sm" data-act="case" data-id="${i.id}">去案例 ${esc(i.case_code || '')} 排会议 →</button>`
          : can('client.edit') ? `<button class="btn sm" data-act="convert" data-id="${i.id}">转成客户并建案例</button>` : ''}
        <button class="btn sm ghost" data-act="note" data-id="${i.id}">备注</button>
        ${i.status !== 'closed' ? `<button class="btn sm ghost" data-act="status" data-v="closed" data-id="${i.id}">关闭</button>` : `<button class="btn sm ghost" data-act="status" data-v="contacted" data-id="${i.id}">重新打开</button>`}</div>` : ''}
    </div></div>`;
}
