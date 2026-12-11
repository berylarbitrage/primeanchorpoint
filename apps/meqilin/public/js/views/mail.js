// 诊所邮件面板：案例、捐献者、周期页共用。
// 上面是对接诊所（可更换）和主联系人；下面是往来邮件，按会话排。
// 诊所来件的附件 → "归档到…"（选步骤和必传文件，或选类别）；回信像用药说明 → AI 草稿 → 导入打针日历。
import { api } from '../api.js';
import { can } from '../session.js';
import { esc, fmt, toast, modal, opts, pickFile } from '../ui.js';
import { ALL_CATEGORIES, CLIENT_CATEGORIES, DONOR_CATEGORIES } from '../categories.js';
import { MAIL_KINDS, draftMail, docEn } from '../mail-templates.js';
import { openParse } from './meds.js';
import { portal } from '../router.js';
import { prettyPhone, whatsappLink, prefersChinese } from '../intl.js';
import { personLabel } from './people-form.js';

const ownerQS = (o) => Object.entries(o).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('&');
const STATUS = { sent: ['已发送', ''], outbox: ['已生成（未接邮箱服务器）', 'amber'], failed: ['发送失败', 'red'], received: ['收到', 'gold'] };

/** el：容器；owner：{ case_id } | { donor_id } | { donor_cycle_id }；onChange：数据变了（归档、导入）以后刷新外层 */
export async function renderMailPanel(el, owner, { onChange } = {}) {
  const [ctx, msgs] = await Promise.all([api.get(`/clinic-mail/context?${ownerQS(owner)}`), api.get(`/clinic-messages?${ownerQS(owner)}`)]);
  const clinic = ctx.clinic;
  const p = clinic && (clinic.contacts.find((c) => c.primary) || clinic.contacts[0]);
  for (const m of msgs) if (m.direction === 'out') m.has_reply = msgs.some((x) => x.direction === 'in' && x.thread_id === m.id);
  const threads = [];
  for (const m of msgs) {
    const key = m.thread_id || m.id;
    let t = threads.find((x) => x.key === key);
    if (!t) threads.push((t = { key, items: [] }));
    t.items.push(m);
  }
  const unfiled = msgs.flatMap((m) => m.files.filter((f) => f.status === 'unfiled')).length;
  el.innerHTML = `
  <div class="card" style="margin-bottom:14px"><div class="hd"><div>
      <div class="eyebrow">对接诊所</div>
      <h2 style="margin-top:2px">${clinic ? `<a href="/${portal()}/clinics/${clinic.id}">${esc(clinic.name)}</a>` : '<span style="color:var(--red)">还没设置</span>'}</h2>
      ${p ? `<div class="small muted" style="margin-top:4px">主联系人 ${esc(p.name)}${p.title ? ` · ${esc(p.title)}` : ''}${p.email ? ` · ${esc(p.email)}` : ''}${p.phone ? ` · ${esc(p.phone)}` : ''}</div>` : ''}
    </div><div class="more row">
      ${canChangeClinic(owner) ? `<button class="btn sm ghost" data-clinic>${clinic ? '更换诊所' : '选诊所'}</button>` : ''}
      ${can('mail.send') && ctx.direct?.donor?.length ? '<button class="btn sm ghost" data-compose-org="donor">✉ 给捐献者本人发邮件</button>' : ''}
      ${can('mail.send') && ctx.direct?.client?.length ? '<button class="btn sm ghost" data-compose-org="client">✉ 给客户本人发邮件</button>' : ''}
      ${(clinic || ctx.orgs?.length) && can('mail.send') ? '<button class="btn sm" data-compose>✉ 给诊所 / 机构发消息</button>' : ''}</div></div>
    ${(ctx.orgs || []).filter((o) => o.id !== clinic?.id).length ? `<div class="related-orgs"><span class="small muted">相关机构</span>${ctx.orgs.filter((o) => o.id !== clinic?.id).map((o) => `<span class="rorg">
      <a href="/${portal()}/clinics/${o.id}">${esc(o.name)}</a> <span class="muted small">${esc(o.role)}</span>${can('mail.send') ? ` <button class="btn link sm" data-compose-org="${o.id}">发消息</button>` : ''}</span>`).join('')}</div>` : ''}
    ${ctx.mode === 'outbox' ? '<div class="notice" style="margin:0 16px 14px">还没接邮箱服务器：邮件生成后存在发件箱，不会真的发出。可以点"模拟诊所回信"试整个流程。正式上线配置 SMTP 和收信转发即可。</div>' : ''}
    ${unfiled ? `<div class="notice red" style="margin:0 16px 14px">诊所发来的 ${unfiled} 个文件还没归档，请点"归档到…"放进对应的模块</div>` : ''}
  </div>
  <div class="stack" id="threads">${threads.map((t) => `<div class="card thread">${t.items.map((m) => mailItem(m)).join('')}</div>`).join('')
    || `<div class="empty card" style="padding:30px">还没有和诊所的邮件往来${clinic && can('mail.send') ? '。点上面"给诊所发邮件"问进展、要文件或发附件' : ''}</div>`}</div>`;

  el.onclick = async (e) => {
    const t = e.target.closest('[data-compose],[data-compose-org],[data-clinic],[data-sim],[data-file],[data-parse],[data-open-parse],[data-reply]');
    if (!t) return;
    try {
      if (t.dataset.compose !== undefined) await compose(owner, ctx, null, done);
      if (t.dataset.composeOrg) await compose(owner, ctx, null, done, ['donor', 'client'].includes(t.dataset.composeOrg) ? t.dataset.composeOrg : Number(t.dataset.composeOrg));
      if (t.dataset.reply) await compose(owner, ctx, msgs.find((m) => m.id === Number(t.dataset.reply)), done);
      if (t.dataset.clinic !== undefined) changeClinic(owner, clinic, done);
      if (t.dataset.sim) {
        t.disabled = true;
        const r = await api.post(`/clinic-messages/${t.dataset.sim}/simulate-reply`);
        toast(`诊所回信了${r.attachments ? `，带 ${r.attachments} 个附件` : ''}${r.parse_id ? '，识别出用药说明' : ''}`);
        done();
      }
      if (t.dataset.file) fileDoc(Number(t.dataset.file), ctx, done);
      if (t.dataset.parse) {
        t.disabled = true; t.textContent = 'AI 解析中…';
        const r = await api.post('/instructions/parse', { ...owner, message_id: Number(t.dataset.parse), document_id: Number(t.dataset.doc) || null });
        openParse(r.id, done);
      }
      if (t.dataset.openParse) openParse(Number(t.dataset.openParse), done);
    } catch (err) { toast(err.message, true); t.disabled = false; }
  };
  async function done() { await renderMailPanel(el, owner, { onChange }); onChange?.(); }
}

const greetName = (n = '') => (/^Dr\.?\s/.test(n) ? n.split(/\s+/).slice(0, 2).join(' ') : n.split(/\s+/)[0]);
/** 称呼：Dr. 用姓（Dr. Park），其他用名（Jessica） */
const greet = (c) => (typeof c === 'string' ? greetName(c) : c.prefix === 'Dr.' && c.last_name ? `Dr. ${c.last_name}` : c.first_name || greetName(c.name));
const canChangeClinic = (o) => (o.case_id ? can('client.edit') : o.donor_id ? can('donor.create') : can('step.work'));

function mailItem(m) {
  const [st, cls] = STATUS[m.status] || [m.status, ''];
  const out = m.direction === 'out';
  const files = m.files.map((f) => `<div class="mfile ${f.status}">
      <a href="/api/documents/${f.id}/download" target="_blank" class="mono small">⎙ ${esc(f.status === 'unfiled' ? f.original_name : f.file_name)}</a>
      ${f.status === 'unfiled'
        ? (can('step.work') ? `<button class="btn sm" data-file="${f.id}">归档到…</button>` : '<span class="pill red">待归档</span>')
        : `<span class="small muted">${f.step_name ? `已归到「${esc(f.step_name)}」` : '已归档'}</span>`}
      ${!out && can('step.work') && !m.parse ? `<button class="btn sm ghost" data-parse="${m.id}" data-doc="${f.id}" title="把这个文件当作用药说明，用 AI 解析成打针日历">AI 解析</button>` : ''}</div>`).join('');
  const parse = m.parse ? `<div class="notice ${m.parse.status === 'draft' ? 'green' : ''}" style="margin-top:10px">
      <b>${m.parse.engine === 'claude' ? 'AI' : '规则'}识别出用药说明</b>：${esc(m.parse.summary || '')}
      ${m.parse.status === 'draft' ? `<button class="btn sm" style="margin-left:8px" data-open-parse="${m.parse.id}">核对并导入打针日历</button>` : m.parse.status === 'imported' ? ' <span class="pill">已导入打针日历</span>' : ' <span class="pill grey">已放弃</span>'}</div>` : '';
  return `<div class="mail ${out ? 'out' : 'in'}">
    <div class="mh"><span class="pill ${out ? 'outline' : 'gold'}">${out ? '发出' : '来信'}</span>${m.org_name ? `<span class="small muted nowrap">${esc(m.org_name)}</span>` : ''}
      <b class="grow">${esc(m.subject)}</b>${m.person_name ? `<span class="pill outline">关于 ${esc(m.person_name)}</span>` : ''}<span class="pill ${cls}">${st}</span><span class="small muted nowrap">${fmt(m.created_at)}</span></div>
    <div class="small muted">${out ? `${esc(m.by_name || '')} → ${esc(m.to_addrs.join(', '))}` : `${esc(m.from_addr)}`}${m.kind && out ? ` · ${esc(MAIL_KINDS[m.kind] || '')}` : ''}</div>
    <pre class="mbody">${esc(m.body)}</pre>
    ${files ? `<div class="mfiles">${files}</div>` : ''}
    ${parse}
    <div class="row" style="margin-top:8px;gap:6px">
      ${!out && can('step.work') && !m.parse && !m.files.length ? `<button class="btn sm ghost" data-parse="${m.id}">AI 解析成打针日历</button>` : ''}
      ${out && m.status === 'outbox' && can('mail.send') && !m.has_reply ? `<button class="btn sm ghost" data-sim="${m.id}" title="演示用：生成一封诊所回信">模拟诊所回信</button>` : ''}
      ${!out && can('mail.send') ? `<button class="btn sm ghost" data-reply="${m.thread_id || m.id}">回复</button>` : ''}
    </div></div>`;
}

function changeClinic(owner, clinic, done) {
  api.get('/orgs?kind=clinic').then((orgs) => {
    modal({
      title: clinic ? '更换对接诊所' : '选对接诊所', submit: '保存',
      body: `<label class="field"><span>诊所</span><select class="input" name="clinic_id">${orgs.filter((o) => o.active !== false).map((o) => `<option value="${o.id}" ${clinic?.id === o.id ? 'selected' : ''}>${esc(o.name)} · ${esc(o.city || '')}</option>`).join('')}</select></label>
        <div class="small muted" style="margin-top:8px">以后给诊所的邮件、截止时间的当地时区都按这家诊所。没有的诊所请先在"对接诊所"里新增（要填联系人）。</div>`,
      onSubmit: async (f) => {
        const path = owner.case_id ? `/cases/${owner.case_id}/clinic` : owner.donor_id ? `/donors/${owner.donor_id}/clinic` : `/cycles/${owner.donor_cycle_id}/clinic`;
        await api.patch(path, { clinic_id: Number(f.clinic_id.value) });
        toast('已更换诊所');
        done();
      },
    });
  }).catch((e) => toast(e.message, true));
}

/** 写邮件 / 消息。可以发给对接诊所，也可以选相关的其他诊所、机构（或任何在用的机构）。replyTo：回复某个会话；orgId：指定机构 */
/** 直接发给本人的草稿：会中文用中文，否则英文 */
function draftDirect(kind, { ref, to, donor, sender, docs, files }) {
  const zh = prefersChinese(to);
  const name = zh ? (to.name || '') : (to.name_en || to.name || 'there');
  const list = (xs) => xs.map((x) => `  - ${x}`).join('\n');
  const L = zh ? {
    progress: ['近况确认', '想跟您确认一下最近的情况，有什么问题或需要我们帮忙的，随时告诉我。'],
    request_docs: ['需要您提供的文件', `麻烦您提供以下文件（可以直接回复这封邮件附上，或在${donor ? '捐献者' : '客户'}门户上传）：\n${list(docs)}`],
    send_docs: ['文件', `附上以下文件，请查收：\n${list(files)}`],
    other: ['', ''],
  } : {
    progress: ['Checking in', 'Just checking in on how things are going. Let me know if you have any questions or need anything from us.'],
    request_docs: ['Documents we need', `Could you please send us the following (reply to this email with attachments, or upload them in your ${donor ? 'donor' : 'client'} portal):\n${list(docs)}`],
    send_docs: ['Documents', `Please find the following attached:\n${list(files)}`],
    other: ['', ''],
  };
  const [title, line] = L[kind] || L.other;
  return zh
    ? { subject: `[MeQilin ${ref}] ${title || '美麒麟'}`, body: `${name}您好：\n\n${line}\n\n${sender}\n美麒麟${donor ? '捐献者团队' : '客服'}` }
    : { subject: `[MeQilin ${ref}] ${title || 'MeQilin'}`, body: `Hi ${name},\n\n${line}\n\nBest,\n${sender}\nMeQilin ${donor ? 'Donor Team' : 'Care Team'}` };
}

async function compose(owner, ctx, replyTo, done, orgId = null, preset = null) {
  const all = (await api.get('/orgs')).filter((o) => o.active !== false);
  const related = ctx.orgs || [];
  const others = all.filter((o) => !related.some((r) => r.id === o.id));
  let org = all.find((o) => o.id === (orgId || replyTo?.org_id || ctx.clinic?.id || related[0]?.id)) || related[0] || all[0];
  // 直接发给本人：捐献者 / 客户家庭成员（target = 'donor' | 'client'），其他时候发给机构（target = 'org'）
  const direct = ctx.direct || {};
  let target = ['donor', 'client'].includes(orgId) ? orgId : replyTo?.to_kind && replyTo.to_kind !== 'org' ? replyTo.to_kind : 'org';
  if (!org && target === 'org') return toast('还没有任何诊所或机构，请先在"对接诊所"里新增', true);
  const fresh = [];
  const sender = ctx.sender;
  const people = ctx.people || [];
  const multi = people.length > 1;
  const startWho = replyTo?.person_id || '';
  const contactsOf = (o) => o.contacts || [];
  const directList = (k) => (direct[k] || []).map((x, i) => `<label class="row small"><input type="checkbox" name="to" value="${esc(x.email)}" ${i === 0 ? 'checked' : ''}>
      ${esc(x.full_name || x.name)}${x.name_en ? ` ${esc(x.name_en)}` : ''} <span class="muted">· ${esc(x.email)}</span></label>`).join('') || '<div class="small" style="color:var(--red)">档案里没有登记邮箱</div>';
  const toList = (o) => {
    if (target !== 'org') return directList(target);
    const cs = contactsOf(o);
    const first = cs.find((c) => c.primary && c.email) || cs.find((c) => c.email);
    return cs.length ? cs.map((c) => `<label class="row small"><input type="checkbox" name="to" value="${esc(c.email || '')}" data-wa="${esc(c.whatsapp || '')}" ${c.email ? '' : 'disabled'} ${c === first ? 'checked' : ''}>
      ${esc(c.name)} <span class="muted">${esc(c.title || '')}${c.email ? ` · ${esc(c.email)}` : ' · 没有邮箱'}${c.whatsapp ? ` · WhatsApp ${esc(prettyPhone(c.whatsapp))}` : ''}</span></label>`).join('')
      : '<div class="small" style="color:var(--red)">这家还没有联系人，请先在"对接诊所"里补上</div>';
  };
  const reqRow = (m, i) => `<label class="row small" data-pid="${m.person_id || ''}"><input type="checkbox" name="req" value="${i}"> ${esc(m.label)} <span class="muted">· ${esc(docEn(m.label) !== m.label ? docEn(m.label) : '')} · ${esc(m.step_name)}</span></label>`;
  const { el } = modal({
    title: replyTo ? `回复：${replyTo.subject}` : `发邮件给诊所 / 机构${direct.donor?.length ? ' / 捐献者' : direct.client?.length ? ' / 客户' : ''}`, wide: true, submit: '发邮件',
    body: `<div class="stack">
      <label class="field"><span>发给谁</span><select class="input" name="org_id" ${replyTo ? 'disabled' : ''}>
        ${direct.donor?.length ? `<optgroup label="直接发给本人"><option value="donor" ${target === 'donor' ? 'selected' : ''}>捐献者本人 · ${esc(direct.donor[0].full_name || direct.donor[0].name)}</option></optgroup>` : ''}
        ${direct.client?.length ? `<optgroup label="直接发给本人"><option value="client" ${target === 'client' ? 'selected' : ''}>客户本人（家庭成员）</option></optgroup>` : ''}
        ${related.length ? `<optgroup label="和这个${owner.case_id ? '案例' : '捐献者'}相关">${related.map((o) => `<option value="${o.id}" ${target === 'org' && o.id === org.id ? 'selected' : ''}>${esc(o.name)} · ${esc(o.role)}</option>`).join('')}</optgroup>` : ''}
        <optgroup label="其他机构">${others.map((o) => `<option value="${o.id}" ${target === 'org' && o.id === org?.id ? 'selected' : ''}>${esc(o.name)}${o.city ? ` · ${esc(o.city)}` : ''}</option>`).join('')}</optgroup></select></label>
      <div><div class="small muted" style="margin-bottom:6px" id="to-hint">收件人（只能发给档案里登记的邮箱）</div><div class="row wrap" style="gap:6px 16px" id="to-box">${toList(org)}</div></div>
      ${multi ? `<label class="field"><span>关于谁（诊所那边按病人分开建档，要文件、发报告请选具体的人）</span><select class="input" name="person_id">
        <option value="">全家 / 不针对某一位</option>${people.map((p) => `<option value="${p.id}" ${String(p.id) === String(startWho) ? 'selected' : ''}>${esc(personLabel(p))}</option>`).join('')}</select></label>` : ''}
      ${replyTo ? '' : `<div class="seg" id="kind">${Object.entries(MAIL_KINDS).map(([k, l]) => `<button type="button" data-k="${k}" class="${k === 'progress' ? 'on' : ''}">${l}</button>`).join('')}</div>`}
      <div id="req-box" style="display:none"><div class="small muted" style="margin-bottom:6px">要哪些文件（这个${owner.case_id ? '客户' : '捐献者'}还缺的，诊所回信后可以一键归档到对应步骤）</div>
        <div class="req-list">${ctx.missing.map(reqRow).join('')}<div class="muted small" id="req-none">目前没有缺的文件</div></div></div>
      <label class="field"><span>主题</span><input class="input" name="subject" required></label>
      <label class="field"><span>正文（可以改；发给机构用英文，发给本人按对方语言）</span><textarea class="input mono" name="body" rows="10" required></textarea></label>
      <div><div class="row" style="justify-content:space-between"><span class="small muted">附件</span>
        ${can('step.work') ? '<button type="button" class="btn sm ghost" id="add-file">＋ 从电脑上传</button>' : ''}</div>
        <div class="attach-list" id="attach">${ctx.docs.filter((d) => d.status === 'filed').slice(0, 30).map((d) => `<label class="row small"><input type="checkbox" name="att" value="${d.id}" ${d.sensitive && !can('doc.sensitive') ? 'disabled title="敏感文件需要权限"' : ''}> <span class="mono">${esc(d.file_name)}</span>${d.sensitive ? ' <span class="pill red tiny">敏感</span>' : ''}</label>`).join('') || '<div class="muted small">这个档案里还没有文件</div>'}</div>
        <div id="fresh" class="small"></div></div>
    </div>`,
    onSubmit: async (f) => {
      const kind = replyTo ? 'other' : el.querySelector('#kind .on').dataset.k;
      const requested = kind === 'request_docs' ? [...f.querySelectorAll('[name=req]:checked')].map((x) => ctx.missing[Number(x.value)]).map(({ step_id, label, cat }) => ({ step_id, label, cat })) : [];
      const pid = f.person_id?.value ? Number(f.person_id.value) : (people.length === 1 ? people[0].id : null);
      const data = { ...owner, org_id: target === 'org' ? org.id : null, to_kind: target, person_id: pid, to: [...f.querySelectorAll('[name=to]:checked')].map((x) => x.value).filter(Boolean), kind, requested, subject: f.subject.value, body: f.body.value,
        attach_doc_ids: [...f.querySelectorAll('[name=att]:checked')].map((x) => Number(x.value)), thread_id: replyTo ? (replyTo.thread_id || replyTo.id) : null };
      if (!data.to.length) { toast('请至少选一位收件人', true); return false; }
      const form = new FormData();
      form.append('data', JSON.stringify(data));
      for (const file of fresh) form.append('files', file);
      const m = await api.upload('/clinic-messages', form);
      toast(m.status === 'failed' ? `发送失败：${m.error}` : m.status === 'outbox' ? '已生成邮件（未接邮箱服务器，存在发件箱）' : '已发送', m.status === 'failed');
      done();
    },
  });
  const who = () => el.querySelector('[name=person_id]')?.value || '';
  // 只列这个人的缺件（加上全家共用的步骤）；换人时默认勾前三个
  const showReq = () => {
    const w = who(); let n = 0;
    el.querySelectorAll('[data-pid]').forEach((row) => {
      const show = !w || !row.dataset.pid || row.dataset.pid === w;
      row.style.display = show ? '' : 'none';
      row.querySelector('input').checked = show && n++ < 3;
    });
    el.querySelector('#req-none').style.display = n ? 'none' : '';
  };
  const fill = () => {
    const kind = replyTo ? 'other' : el.querySelector('#kind .on').dataset.k;
    el.querySelector('#req-box').style.display = kind === 'request_docs' ? '' : 'none';
    const cs = contactsOf(org);
    const contact = [...el.querySelectorAll('[name=to]:checked')].map((x) => cs.find((c) => c.email === x.value))[0] || cs.find((c) => c.primary) || cs[0] || { name: 'there' };
    const docs = [...el.querySelectorAll('[name=req]:checked')].map((x) => ctx.missing[Number(x.value)].label);
    const files = [...[...el.querySelectorAll('[name=att]:checked')].map((x) => x.closest('label').textContent.trim()), ...fresh.map((x) => x.name)];
    const d = target === 'org' ? draftMail(kind, { ref: ctx.ref, patient: (who() && ctx.patients?.[who()]) || ctx.patient, contact: greet(contact), sender, docs, files })
      : draftDirect(kind, { ref: ctx.ref, to: (direct[target] || []).find((x) => el.querySelector(`[name=to][value="${CSS.escape(x.email)}"]`)?.checked) || direct[target]?.[0] || {}, donor: target === 'donor', sender, docs, files });
    el.querySelector('[name=subject]').value = replyTo ? (replyTo.subject.startsWith('Re:') ? replyTo.subject : `Re: ${replyTo.subject}`) : d.subject;
    el.querySelector('[name=body]').value = replyTo ? `Hi ${greet(contact)},\n\n\n\nThank you,\n${sender}\nMeQilin Care Team` : d.body;
  };
  el.querySelector('[name=org_id]').addEventListener('change', (e) => {
    target = ['donor', 'client'].includes(e.target.value) ? e.target.value : 'org';
    if (target === 'org') org = all.find((o) => o.id === Number(e.target.value));
    el.querySelector('#to-box').innerHTML = toList(org);
    fill();
  });
  el.querySelector('#to-box').addEventListener('change', fill);
  // WhatsApp：打开 WhatsApp（网页版 / 手机）带上正文，发完在沟通记录里记一笔
  el.querySelector('.ft').insertAdjacentHTML('afterbegin', '<button type="button" class="btn ghost" data-wa-send title="用 WhatsApp 发给勾选的、登记了 WhatsApp 的联系人">用 WhatsApp 发</button><span class="grow"></span>');
  el.querySelector('[data-wa-send]').addEventListener('click', async () => {
    const box = [...el.querySelectorAll('#to-box [name=to]')];
    const pick = box.find((x) => x.checked && x.dataset.wa) || box.find((x) => x.dataset.wa);
    if (!pick) return toast(target === 'org' ? '这家联系人都没有登记 WhatsApp，请先在"对接诊所"里补上' : '本人的 WhatsApp 请在档案里点 WhatsApp 链接发', true);
    const text = `${el.querySelector('[name=subject]').value}\n\n${el.querySelector('[name=body]').value}`;
    window.open(`${whatsappLink(pick.dataset.wa)}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
    if (can('step.work')) {
      await api.post('/communications', { ...owner, channel: 'whatsapp', counterparty: org.kind === 'clinic' ? 'clinic' : org.kind === 'law' ? 'lawyer' : org.kind.includes('bank') ? 'bank' : 'other',
        summary_zh: `WhatsApp 发给 ${org.name}（${pick.closest('label').textContent.trim().split(/\s{2,}/)[0]}）：${el.querySelector('[name=subject]').value}` }).catch(() => {});
      toast('已打开 WhatsApp，已记一笔沟通记录');
    }
  });
  el.querySelector('#kind')?.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    el.querySelectorAll('#kind button').forEach((x) => x.classList.toggle('on', x === b));
    fill();
  });
  el.querySelector('#req-box').addEventListener('change', fill);
  el.querySelector('[name=person_id]')?.addEventListener('change', () => { showReq(); fill(); });
  el.querySelector('#attach').addEventListener('change', () => { if (el.querySelector('#kind .on')?.dataset.k === 'send_docs') fill(); });
  el.querySelector('#add-file')?.addEventListener('click', async () => {
    const file = await pickFile(); if (!file) return;
    fresh.push(file);
    el.querySelector('#fresh').innerHTML = fresh.map((x) => `<div class="mono">⎙ ${esc(x.name)} <span class="muted">（新上传，发出后存进"沟通记录"）</span></div>`).join('');
    if (el.querySelector('#kind .on')?.dataset.k === 'send_docs') fill();
  });
  showReq();
  fill();
  // 从日历等地方直接打开：预选类型、关于谁，正文里加一句
  if (preset) {
    if (preset.kind) el.querySelectorAll('#kind button').forEach((x) => x.classList.toggle('on', x.dataset.k === preset.kind));
    const sel = el.querySelector('[name=person_id]');
    if (sel && preset.person_id && sel.querySelector(`option[value="${preset.person_id}"]`)) { sel.value = String(preset.person_id); showReq(); }
    fill();
    if (preset.subject) el.querySelector('[name=subject]').value = preset.subject.replace('{ref}', ctx.ref || '');
    if (preset.line) { const b = el.querySelector('[name=body]'); b.value = b.value.replace(/\n\n/, `\n\n${preset.line}\n\n`); }
  }
}

/** 在别的页面（比如日历）直接打开写邮件：owner = { case_id | donor_id | donor_cycle_id }，默认发给对接诊所 */
export async function composeFor(owner, preset = {}, done = () => {}) {
  const ctx = await api.get(`/clinic-mail/context?${ownerQS(owner)}`);
  if (!ctx.clinic && !ctx.orgs?.length) return toast('这个案例还没设置对接诊所', true);
  return compose(owner, ctx, null, done, ctx.clinic?.id || null, preset);
}

/** 诊所来件归档：选"哪一步的哪个必传文件"，或者只选类别 */
export function fileDoc(docId, ctx, done) {
  const todo = ctx.steps.filter((s) => s.required.length);
  const cats = ctx.ref.startsWith('C') ? CLIENT_CATEGORIES : DONOR_CATEGORIES;
  const { el } = modal({
    title: '归档到对应的模块', submit: '归档',
    body: `<div class="stack">
      <div class="seg" id="mode"><button type="button" class="on" data-m="step">归到某一步的必传文件</button><button type="button" data-m="cat">只选类别</button></div>
      <div id="m-step" class="stack">
        <label class="field"><span>哪一步</span><select class="input" name="step_id">${todo.map((s) => `<option value="${s.id}" ${s.missing.length ? '' : ''}>${s.status === 'todo' && s.missing.length ? '● ' : ''}${esc(s.name)}${s.missing.length ? `（缺 ${s.missing.length}）` : ''}</option>`).join('')}</select></label>
        <label class="field"><span>对应哪个文件</span><select class="input" name="label"></select></label>
        <div class="small muted">● = 还缺文件的步骤。归档后文件按统一规则重新命名，并算进这一步的"已上传"。</div></div>
      <div id="m-cat" class="stack" style="display:none">
        <label class="field"><span>类别</span><select class="input" name="category">${opts(cats)}</select></label>
        <label class="field"><span>文件名称</span><input class="input" name="free_label" placeholder="如：监测结果 12/15"></label></div>
      ${ctx.share_cases ? `<fieldset class="share-box"><legend><label class="row"><input type="checkbox" name="share" ${ctx.share_cases.length ? 'checked' : ''}> 同步给客户（客户在门户"进度"里看到）</label></legend>
        <div class="stack" id="share-fields">
          <label class="field"><span>哪个客户案例</span><select class="input" name="share_case">${ctx.share_cases.map((c) => `<option value="${c.id}">${esc(c.code)} · ${esc(c.name_zh)}（这个周期匹配的客户）</option>`).join('')}<option value="other">其他案例…</option></select></label>
          <label class="field"><span>给客户看的一句话 <span class="muted small">不会显示捐献者身份，只写编号</span></span><input class="input" name="share_text"></label>
          <label class="row small"><input type="checkbox" name="share_attach"> 把这份文件也给客户看（确认里面没有捐献者的身份信息）</label>
          <label class="row small"><input type="checkbox" name="share_notify" checked> 发邮件通知客户</label></div></fieldset>` : ''}
    </div>`,
    onSubmit: async (f) => {
      const mode = el.querySelector('#mode .on').dataset.m;
      const body = mode === 'step' ? { step_id: Number(f.step_id.value), label: f.label.value } : { category: f.category.value, label: f.free_label.value };
      if (f.share?.checked) {
        if (!Number(f.share_case.value)) { toast('选一个客户案例', true); return false; }
        body.share = { case_id: Number(f.share_case.value), text: f.share_text.value.trim(), attach: f.share_attach.checked, notify: f.share_notify.checked };
      }
      const row = await api.post(`/documents/${docId}/file`, body);
      toast(`已归档：${row.file_name}${row.shared ? `，已同步给客户${row.shared.notified?.length ? `（邮件 ${row.shared.notified.length} 人）` : ''}` : ''}`);
      done();
    },
  });
  const stepSel = el.querySelector('[name=step_id]');
  const firstMissing = todo.find((s) => s.status === 'todo' && s.missing.length);
  if (firstMissing) stepSel.value = firstMissing.id;
  const labels = () => {
    const s = todo.find((x) => x.id === Number(stepSel.value));
    el.querySelector('[name=label]').innerHTML = (s?.required || []).map((r) => `<option value="${esc(r.label)}" ${s.missing.includes(r.label) ? '' : ''}>${esc(r.label)}${s.missing.includes(r.label) ? '（缺）' : '（已有，再传一份）'} · ${esc(ALL_CATEGORIES[r.cat] || '')}</option>`).join('');
    const miss = s?.required.find((r) => s.missing.includes(r.label));
    if (miss) el.querySelector('[name=label]').value = miss.label;
  };
  stepSel.onchange = () => { labels(); shareText(); }; labels();
  // 同步给客户：默认写"捐献者 D-… 的「文件」已收到"，换文件时跟着变（客服改过就不动）
  const st = el.querySelector('[name=share_text]');
  let edited = false;
  const shareText = () => {
    if (!st || edited) return;
    const mode = el.querySelector('#mode .on').dataset.m;
    const label = mode === 'step' ? el.querySelector('[name=label]').value : el.querySelector('[name=free_label]').value || '文件';
    st.value = `捐献者 ${ctx.ref.split('/')[0]} 的「${label}」已收到`;
  };
  if (st) {
    st.addEventListener('input', () => { edited = true; });
    el.querySelector('[name=label]').addEventListener('change', shareText);
    el.querySelector('[name=free_label]').addEventListener('input', shareText);
    el.querySelector('[name=share]').addEventListener('change', (e) => { el.querySelector('#share-fields').style.display = e.target.checked ? '' : 'none'; });
    el.querySelector('#share-fields').style.display = el.querySelector('[name=share]').checked ? '' : 'none';
    el.querySelector('[name=share_case]').addEventListener('change', async (e) => {
      if (e.target.value !== 'other') return;
      const rows = await api.get('/cases').catch(() => []);
      const list = rows.rows || rows;
      e.target.innerHTML = `${ctx.share_cases.map((c) => `<option value="${c.id}">${esc(c.code)} · ${esc(c.name_zh)}（匹配的客户）</option>`).join('')}
        <optgroup label="其他案例">${list.filter((c) => !ctx.share_cases.some((x) => x.id === c.id)).map((c) => `<option value="${c.id}">${esc(c.code)} · ${esc(c.name_zh || c.client_name || '')}</option>`).join('')}</optgroup>`;
      e.target.value = list.find((c) => !ctx.share_cases.some((x) => x.id === c.id))?.id || '';
    });
    shareText();
  }
  el.querySelector('#mode').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    el.querySelectorAll('#mode button').forEach((x) => x.classList.toggle('on', x === b));
    el.querySelector('#m-step').style.display = b.dataset.m === 'step' ? '' : 'none';
    el.querySelector('#m-cat').style.display = b.dataset.m === 'cat' ? '' : 'none';
  };
}
