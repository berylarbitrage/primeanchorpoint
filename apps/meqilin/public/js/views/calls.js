// 视频通话（Zoom）+ 给客户看的进展。案例页、捐献者页、周期页都用。
import { api } from '../api.js';
import { can } from '../session.js';
import { esc, fmt, toast, modal, TZ_NAME, pickFile } from '../ui.js';
import { copy } from './people-form.js';

const WITH = { client: '客户', donor: '捐献者', clinic: '诊所', other: '其他' };
const STATUS = { scheduled: ['已约', 'amber'], recorded: ['已录像，等文字记录', 'gold'], transcribed: ['文字记录已保存', 'green'], cancelled: ['已取消', 'grey'] };
const ZONES = ['Asia/Shanghai', 'America/Los_Angeles', 'America/Tijuana'];
const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v)).toString();

/** "2026-12-14T20:00" 在 tz 当地 → ISO */
export function zonedToIso(local, tz) {
  const guess = new Date(`${local}:00Z`);
  const g = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(guess).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+g.year, +g.month - 1, +g.day, +g.hour, +g.minute);
  return new Date(guess.getTime() - (asUtc - guess.getTime())).toISOString();
}
const when = (m) => `${TZ_NAME[m.timezone] || m.timezone} ${fmt(m.starts_at, m.timezone)}${m.timezone !== 'Asia/Shanghai' ? ` · 北京 ${fmt(m.starts_at, 'Asia/Shanghai', { week: false })}` : ''}`;
const inviteText = (m) => `【美麒麟视频通话】${m.topic}\n时间：${when(m)}（${m.duration_min} 分钟）\n链接：${m.join_url}${m.passcode ? `\n密码：${m.passcode}` : ''}\n\nMeQilin video call: ${m.topic}\n${new Date(m.starts_at).toLocaleString('en-US', { timeZone: m.timezone, dateStyle: 'medium', timeStyle: 'short' })} (${m.timezone})\nJoin: ${m.join_url}${m.passcode ? `\nPasscode: ${m.passcode}` : ''}\n\n通话会录像并自动生成文字记录 / The call is recorded and transcribed.`;

export async function renderCallsPanel(el, owner) {
  const r = await api.get(`/meetings?${qs(owner)}`);
  const work = can('step.work');
  el.innerHTML = `<div class="card"><div class="hd"><h2>视频通话</h2><span class="muted small">${r.zoom
    ? 'Zoom 已接好：新约的通话自动开 Zoom 会议、云录像；结束后讲话和聊天自动转成文字，存进沟通记录和文件'
    : '还没接 Zoom：贴会议链接；通话后上传 Zoom 导出的文字记录（.vtt）或直接粘贴文字。接好 Zoom 后会自动'}${r.ai ? '；AI 会写中文摘要' : ''}</span>
    <span class="grow"></span>${work ? '<button class="btn sm" data-new>+ 约视频</button>' : ''}</div>
    <div class="list">${r.meetings.map((m) => {
      const [st, color] = STATUS[m.status] || [m.status, ''];
      return `<div class="item call-row" data-id="${m.id}"><div class="grow">
        <div><b>${esc(m.topic)}</b> <span class="pill">${esc(WITH[m.with_whom] || '')}</span> <span class="pill ${color}">${esc(st)}</span> <span class="muted small">${m.provider === 'zoom' ? 'Zoom' : '手动'} · ${esc(m.by_name || '')}</span></div>
        <div class="small muted">${esc(when(m))} · ${m.duration_min} 分钟${m.join_url ? ` · <a href="${esc(m.join_url)}" target="_blank" rel="noopener">会议链接</a>` : ''}${m.recording_url ? ` · <a href="${esc(m.recording_url)}" target="_blank" rel="noopener">录像</a>` : ''}${m.recording_doc_id ? ' · 录像已存档' : ''}${m.zoom_deleted_at ? '（Zoom 云端已删）' : ''}</div>
        ${m.summary ? `<div class="small call-summary">${esc(m.summary).replace(/\n/g, '<br>')}</div>` : ''}</div>
        <div class="row wrap" style="gap:6px">
          ${m.join_url && m.status === 'scheduled' ? '<button class="btn sm ghost" data-copy>复制邀请</button>' : ''}
          ${m.start_url && m.status === 'scheduled' ? `<a class="btn sm ghost" href="${esc(m.start_url)}" target="_blank" rel="noopener">主持人开会</a>` : ''}
          ${m.join_url && m.status === 'scheduled' && can('mail.send') ? '<button class="btn sm ghost" data-mail>邮件邀请</button>' : ''}
          ${m.recording_doc_id ? `<a class="btn sm" href="/api/documents/${m.recording_doc_id}/download" target="_blank" rel="noopener">▶ 看录像</a>` : ''}
          ${work && m.status !== 'cancelled' && !m.recording_doc_id ? '<button class="btn sm ghost" data-rec>⬆ 上传录像</button>' : ''}
          ${m.transcript_len ? '<button class="btn sm" data-view>看文字记录</button>' : ''}
          ${work && m.status !== 'cancelled' ? `<button class="btn sm ghost" data-up>${m.transcript_len ? '重新上传' : '上传文字记录'}</button>` : ''}
          ${work && m.status === 'scheduled' ? '<button class="btn link sm" data-cancel>取消</button>' : ''}</div></div>`;
    }).join('') || '<div class="empty">还没有视频通话。点"约视频"开一个，结束后文字记录会存在这里</div>'}</div></div>`;

  const reload = () => renderCallsPanel(el, owner).catch((e) => toast(e.message, true));
  const byId = (id) => r.meetings.find((m) => m.id === Number(id));
  el.onclick = async (e) => {
    const row = e.target.closest('[data-id]');
    const m = row && byId(row.dataset.id);
    try {
      if (e.target.closest('[data-new]')) newMeeting(owner, r.zoom, reload);
      else if (!m) return;
      else if (e.target.closest('[data-copy]')) await copy(inviteText(m));
      else if (e.target.closest('[data-mail]')) { const x = await api.post(`/meetings/${m.id}/invite`, {}); toast(`已发给 ${x.sent.join('、')}`); }
      else if (e.target.closest('[data-cancel]')) { if (confirm('取消这次通话？')) { await api.patch(`/meetings/${m.id}`, { status: 'cancelled' }); reload(); } }
      else if (e.target.closest('[data-up]')) uploadTranscript(m, reload);
      else if (e.target.closest('[data-rec]')) {
        const f = await pickFile('video/*,audio/*,.mp4,.m4a,.mov');
        if (!f) return;
        const form = new FormData(); form.append('file', f);
        toast(`上传中…（${(f.size / 1048576).toFixed(1)} MB）`);
        await api.upload(`/meetings/${m.id}/recording`, form);
        toast('录像已存进档案'); reload();
      }
      else if (e.target.closest('[data-view]')) viewTranscript(m.id);
    } catch (err) { toast(err.message, true); }
  };
}

function newMeeting(owner, zoom, onDone) {
  const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  modal({
    title: '约视频通话', submit: zoom ? '开 Zoom 会议' : '保存',
    body: `<div class="stack">
      <label class="field"><span>主题</span><input class="input" name="topic" required placeholder="${owner.case_id ? '比如：签约说明 / 取卵前沟通' : '比如：视频面试 / 周期说明'}"></label>
      <div class="grid g3">
        <label class="field"><span>和谁</span><select class="input" name="with_whom">${Object.entries(WITH).map(([k, v]) => `<option value="${k}" ${k === (owner.case_id ? 'client' : 'donor') ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="field"><span>时间（下面选的时区）</span><input class="input" type="datetime-local" name="at" required value="${tomorrow}T10:00"></label>
        <label class="field"><span>时区</span><select class="input" name="tz">${ZONES.map((z) => `<option value="${z}" ${z === (owner.case_id ? 'Asia/Shanghai' : 'America/Los_Angeles') ? 'selected' : ''}>${TZ_NAME[z]}</option>`).join('')}</select></label>
      </div>
      <div class="grid g3">
        <label class="field"><span>时长（分钟）</span><input class="input" type="number" name="duration" value="30" min="10" max="240" step="5"></label>
        <label class="field" style="grid-column:span 2"><span>会议链接 ${zoom ? '<span class="muted small">（留空 = 系统自动开 Zoom 会议）</span>' : '<span class="muted small">（Zoom / 腾讯会议 / Google Meet 的链接）</span>'}</span>
          <input class="input" name="join_url" placeholder="https://zoom.us/j/…"></label>
      </div>
      <label class="field"><span>会议密码（选填）</span><input class="input" name="passcode"></label>
      <div class="muted small">建议在会议软件里打开"云录像"和"音频转文字"，通话后文字记录${zoom ? '会自动存进来' : '可以导出后上传'}。录像前请告知对方。</div></div>`,
    onSubmit: async (f) => {
      await api.post('/meetings', { ...owner, topic: f.topic.value, with_whom: f.with_whom.value, starts_at: zonedToIso(f.at.value, f.tz.value), timezone: f.tz.value,
        duration_min: Number(f.duration.value), join_url: f.join_url.value.trim(), passcode: f.passcode.value.trim() });
      toast('已约好');
      onDone();
    },
  });
}

function uploadTranscript(m, onDone) {
  modal({
    title: `上传文字记录 · ${m.topic}`, submit: '保存', wide: true,
    body: `<div class="stack">
      <label class="field"><span>文字记录文件（Zoom 的 .vtt、或 .txt）</span><input class="input" type="file" name="file" accept=".vtt,.txt,text/vtt,text/plain"></label>
      <label class="field"><span>或者直接粘贴</span><textarea class="input" name="text" rows="8" placeholder="WEBVTT … 或者一段段的对话文字"></textarea></label>
      <label class="field"><span>会议聊天（选填）</span><textarea class="input" name="chat" rows="3"></textarea></label>
      <label class="field"><span>录像链接（选填）</span><input class="input" name="recording_url" placeholder="https://"></label></div>`,
    onSubmit: async (f) => {
      const form = new FormData();
      if (f.file.files[0]) form.append('file', f.file.files[0]);
      for (const k of ['text', 'chat', 'recording_url']) if (f[k].value.trim()) form.append(k, f[k].value.trim());
      await api.upload(`/meetings/${m.id}/transcript`, form);
      toast('文字记录已保存，也记进了沟通记录');
      onDone();
    },
  });
}

async function viewTranscript(id) {
  const m = await api.get(`/meetings/${id}`);
  modal({
    title: `${m.topic} · 文字记录`, wide: true, footer: false,
    body: `<div class="stack">
      <div class="small muted">${esc(when(m))}${m.recording_url ? ` · <a href="${esc(m.recording_url)}" target="_blank" rel="noopener">看录像</a>` : ''}${m.transcript_doc_id ? ` · <a href="/api/documents/${m.transcript_doc_id}/download" target="_blank">下载 .txt</a>` : ''}</div>
      ${m.summary ? `<div class="notice"><b>AI 摘要</b><br>${esc(m.summary).replace(/\n/g, '<br>')}</div>` : ''}
      <pre class="transcript">${esc(m.transcript || '')}</pre>
      ${m.chat ? `<h3>会议聊天</h3><pre class="transcript">${esc(m.chat)}</pre>` : ''}</div>`,
  });
}

// ───────── 给客户看的进展 ─────────
const SOURCE = { donor: ['捐献者那边', 'red'], clinic: ['诊所', 'blue'], staff: ['客服', ''] };
export async function renderUpdatesPanel(el, caseId) {
  const rows = await api.get(`/cases/${caseId}/updates`);
  el.innerHTML = `<div class="card"><div class="hd"><h2>客户看到的进展</h2><span class="muted small">这里的每一条，客户在门户的"进度"里都能看到。捐献者的文件在归档时也可以"同步给客户"。</span></div>
    ${can('step.work') ? `<form class="share-form" id="share-form"><textarea class="input" name="text" rows="2" required placeholder="写给客户的一句话，比如：捐卵者的体检全部通过，诊所安排 12/18 开始打针"></textarea>
      <div class="row"><label class="row small"><input type="checkbox" name="notify" checked> 同时发邮件通知家里登记了邮箱的人</label><span class="grow"></span><button class="btn sm">发给客户</button></div></form>` : ''}
    <div class="list">${rows.map((u) => `<div class="item"><div class="grow">
      <div>${esc(u.text)}</div>
      <div class="small muted">${fmt(u.created_at)} · <span class="pill ${SOURCE[u.source]?.[1] || ''}">${SOURCE[u.source]?.[0] || ''}${u.donor_code ? ` ${esc(u.donor_code)}` : ''}</span> · ${esc(u.by_name || '')}
        ${u.document_id ? ` · 附件 <a href="/api/documents/${u.document_id}/download" target="_blank">${esc(u.file || '文件')}</a>` : ''}${u.notified?.length ? ` · 已邮件通知 ${u.notified.length} 人` : ''}</div></div></div>`).join('') || '<div class="empty">还没有同步给客户的进展</div>'}</div></div>`;
  el.querySelector('#share-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const r = await api.post(`/cases/${caseId}/updates`, { text: f.text.value, notify: f.notify.checked });
      toast(r.notified?.length ? `已同步，邮件通知了 ${r.notified.length} 人` : '已同步给客户');
      renderUpdatesPanel(el, caseId);
    } catch (err) { toast(err.message, true); }
  });
}
