// 视频通话：用 Zoom 开会（自动云录像），结束后 Zoom 回调，系统把讲话转成的文字、会议聊天存进沟通记录和文件。
// 没配 Zoom：客服手动贴会议链接，会后上传文字记录（Zoom / 腾讯会议导出的 .vtt / .txt 都行，或直接粘贴）。
import { Router } from 'express';
import crypto from 'node:crypto';
import multer from 'multer';
import Anthropic from '@anthropic-ai/sdk';
import { one, many, tx, query } from '../db/index.js';
import { requirePerm } from '../auth.js';
import { audit } from '../domain/audit.js';
import { config } from '../config.js';
import { storage, standardName, saveDocument } from '../domain/documents.js';
import os from 'node:os';
import fs from 'node:fs';
import { ownerOf, hasOwner, directRecipients, sendNotice } from '../domain/mail.js';
import { createZoomMeeting, verifyZoomSignature, urlValidation, downloadRecordingFile, downloadRecordingToFile, trashZoomRecording, vttToText } from '../domain/zoom.js';
import { prefersChinese } from '../../public/js/intl.js';
import { markScheduled } from './inquiries.js';
import { after } from '../after.js';

export const router = Router();
const bad = (res, msg, status = 400) => res.status(status).json({ error: msg });
const WITH = { client: 'client', donor: 'donor', clinic: 'clinic', other: 'other' };
const OWNER_SQL = (o) => (o.case_id ? 'm.case_id=$1' : o.donor_cycle_id ? 'm.donor_cycle_id=$1'
  : '(m.donor_id=$1 OR m.donor_cycle_id IN (SELECT id FROM donor_cycles WHERE donor_id=$1))');

router.get('/meetings', async (req, res) => {
  const o = ownerOf(req.query);
  if (!hasOwner(o)) return bad(res, '缺少客户或捐献者');
  const rows = await many(
    `SELECT m.id, m.case_id, m.donor_id, m.donor_cycle_id, m.topic, m.with_whom, m.starts_at, m.duration_min, m.timezone, m.provider, m.zoom_id, m.join_url, m.start_url,
            m.passcode, m.status, m.recording_url, m.summary, m.transcript_doc_id, m.recording_doc_id, m.zoom_deleted_at, length(m.transcript) AS transcript_len, length(m.chat) AS chat_len, u.display_name AS by_name
     FROM meetings m LEFT JOIN users u ON u.id=m.created_by WHERE ${OWNER_SQL(o)} ORDER BY m.starts_at DESC`, [o.case_id || o.donor_cycle_id || o.donor_id]);
  res.json({ meetings: rows, zoom: config.zoom.enabled, ai: config.ai.enabled });
});

router.get('/meetings/:id', async (req, res) => {
  const m = await one('SELECT * FROM meetings WHERE id=$1', [Number(req.params.id)]);
  if (!m) return bad(res, '不存在', 404);
  res.json(m);
});

// 约一次视频：配了 Zoom 就直接开 Zoom 会议，否则用客服贴的链接
/** 排一次会议（配了 Zoom 就自动建 Zoom 会议）。员工"视频通话"里排、咨询转客户时按访客选的时段排都用这个。返回 { meeting } 或 { error } */
export async function createMeeting(b, user, q0 = null) {
  const o = ownerOf(b);
  if (!hasOwner(o)) return { error: '缺少客户或捐献者' };
  const topic = String(b.topic || '').trim();
  const at = new Date(b.starts_at);
  const duration = Math.min(Math.max(Number(b.duration_min) || 30, 10), 240);
  if (!topic) return { error: '写一下这次通话的主题' };
  if (Number.isNaN(at.getTime())) return { error: '时间不对' };
  const tz = String(b.timezone || 'Asia/Shanghai');
  let z = { zoom_id: null, join_url: String(b.join_url || '').trim() || null, start_url: null, passcode: String(b.passcode || '').trim() || null };
  const useZoom = config.zoom.enabled && !z.join_url && b.provider !== 'manual';
  if (useZoom) z = await createZoomMeeting({ topic, starts_at: at, duration_min: duration, timezone: tz });
  if (z.join_url && !/^https:\/\//.test(z.join_url)) return { error: '会议链接要以 https:// 开头' };
  const run = async (q) => {
    const m = await one(
      `INSERT INTO meetings(case_id, donor_id, donor_cycle_id, topic, with_whom, starts_at, duration_min, timezone, provider, zoom_id, join_url, start_url, passcode, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [o.case_id, o.donor_id, o.donor_cycle_id, topic, WITH[b.with_whom] || (o.case_id ? 'client' : 'donor'), at, duration, tz, useZoom ? 'zoom' : 'manual',
        z.zoom_id, z.join_url, z.start_url, z.passcode, user.id], q);
    await audit(q, user.id, 'create', 'meetings', m.id, { topic, provider: m.provider });
    if (m.case_id && m.with_whom === 'client') await markScheduled(q, m.case_id, m.id); // 客户约过会议的，咨询变"已约会议"
    return m;
  };
  return { meeting: q0 ? await run(q0) : await tx(run) };
}

router.post('/meetings', requirePerm('step.work'), async (req, res) => {
  const r = await createMeeting(req.body || {}, req.user);
  if (r.error) return bad(res, r.error);
  res.json(r.meeting);
});

router.patch('/meetings/:id', requirePerm('step.work'), async (req, res) => {
  const m = await one(`UPDATE meetings SET status='cancelled' WHERE id=$1 AND status='scheduled' RETURNING *`, [Number(req.params.id)]);
  if (!m) return bad(res, '只有还没开始的通话能取消', 400);
  res.json(m);
});

// 把会议链接发邮件给本人（捐献者 / 客户家庭成员），按各自语言
router.post('/meetings/:id/invite', requirePerm('mail.send'), async (req, res) => {
  const m = await one('SELECT * FROM meetings WHERE id=$1', [Number(req.params.id)]);
  if (!m?.join_url) return bad(res, m ? '这次通话还没有会议链接' : '不存在', m ? 400 : 404);
  const kind = m.case_id ? 'client' : 'donor';
  const people = await directRecipients(ownerOf(m), kind, req.user);
  if (!people.length) return bad(res, kind === 'donor' ? '这位捐献者没有登记邮箱' : '这个家庭没有登记邮箱的成员');
  const sent = [];
  for (const p of people) {
    const zh = prefersChinese(p);
    const when = new Intl.DateTimeFormat(zh ? 'zh-CN' : 'en-US', { timeZone: m.timezone, dateStyle: 'full', timeStyle: 'short' }).format(m.starts_at);
    await sendNotice({
      to: p.email,
      subject: zh ? `美麒麟视频通话：${m.topic}` : `MeQilin video call: ${m.topic}`,
      text: zh ? `${p.name}您好：\n\n我们约了视频通话「${m.topic}」\n时间：${when}\n链接：${m.join_url}${m.passcode ? `\n密码：${m.passcode}` : ''}\n\n通话会录像并自动生成文字记录，方便双方核对。\n\n美麒麟`
        : `Hi ${p.name_en || p.name},\n\nYour video call "${m.topic}" is scheduled for ${when}.\nJoin: ${m.join_url}${m.passcode ? `\nPasscode: ${m.passcode}` : ''}\n\nThe call will be recorded and transcribed so we both have a record.\n\nMeQilin`,
    });
    sent.push(p.email);
  }
  await query(`INSERT INTO communications(case_id, donor_id, donor_cycle_id, channel, counterparty, summary_zh, created_by) VALUES ($1,$2,$3,'email',$4,$5,$6)`,
    [m.case_id, m.donor_id, m.donor_cycle_id, kind, `发了视频通话邀请「${m.topic}」给 ${sent.length} 人`, req.user.id]);
  res.json({ sent });
});

// 手动上传 / 粘贴文字记录（.vtt / .txt），没配 Zoom 或者用别的会议软件时用
const up = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
router.post('/meetings/:id/transcript', requirePerm('step.work'), up.single('file'), async (req, res) => {
  const m = await one('SELECT * FROM meetings WHERE id=$1', [Number(req.params.id)]);
  if (!m) return bad(res, '不存在', 404);
  const raw = req.file ? req.file.buffer.toString('utf8') : String(req.body?.text || '');
  if (!raw.trim()) return bad(res, '请上传文字记录文件，或粘贴文字');
  const row = await tx((q) => saveTranscript(q, m, { transcript: raw, chat: req.body?.chat || null, recording_url: req.body?.recording_url || null }, req.user));
  summarizeLater(row.id);
  res.json(row);
});

/** 存文字记录：更新会议、存一份 .txt 文件、记一笔沟通记录 */
export async function saveTranscript(q, m, { transcript, chat, recording_url }, user = null) {
  const text = vttToText(transcript);
  const chatText = chat ? String(chat).trim() : null;
  const { code } = await one(`SELECT COALESCE(c.code, d.code, yd.code) AS code FROM meetings x LEFT JOIN cases c ON c.id=x.case_id LEFT JOIN donors d ON d.id=x.donor_id
    LEFT JOIN donor_cycles y ON y.id=x.donor_cycle_id LEFT JOIN donors yd ON yd.id=y.donor_id WHERE x.id=$1`, [m.id], q);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: m.timezone }).format(m.starts_at);
  // 和捐献者的面试：文字记录直接算进"视频面试"那一步的"面试记录"
  const iv = await interviewStep(q, m);
  const category = iv ? 'comms' : m.case_id ? 'comms' : 'video';
  const label = iv ? '面试记录' : `视频通话文字记录_${m.topic}`;
  const content = `${m.topic}\n${day} · ${m.provider === 'zoom' ? 'Zoom' : '视频通话'}${recording_url || m.recording_url ? `\n录像：${recording_url || m.recording_url}` : ''}\n\n── 讲话 ──\n${text}${chatText ? `\n\n── 会议聊天 ──\n${chatText}` : ''}\n`;
  const buf = Buffer.from(content, 'utf8');
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  const key = `${code}/meeting-${m.id}-${sha.slice(0, 8)}.txt`;
  await storage.put(key, buf);
  const doc = await one(
    `INSERT INTO documents(case_id, donor_id, donor_cycle_id, category, label, file_name, original_name, storage_key, mime, size_bytes, sha256, status, uploaded_by, step_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'text/plain; charset=utf-8',$9,$10,'filed',$11,$12) RETURNING id`,
    [iv ? null : m.case_id, iv ? iv.donor_id : m.donor_id, iv ? null : m.donor_cycle_id, category, label, standardName({ code, category, label, original: `transcript-${day}.txt` }).replace(/_\d{4}-\d{2}-\d{2}(?=\.txt$)/, `_${day}`),
      `transcript-${day}.txt`, key, buf.length, sha, user?.id || null, iv?.id || null], q);
  const row = await one(
    `UPDATE meetings SET transcript=$2, chat=COALESCE($3, chat), recording_url=COALESCE($4, recording_url), status='transcribed', transcript_doc_id=$5 WHERE id=$1 RETURNING *`,
    [m.id, text, chatText, recording_url || null, doc.id], q);
  await query(`INSERT INTO communications(case_id, donor_id, donor_cycle_id, channel, counterparty, summary_zh, created_by) VALUES ($1,$2,$3,'meeting',$4,$5,$6)`,
    [m.case_id, m.donor_id, m.donor_cycle_id, m.with_whom, `视频通话「${m.topic}」的文字记录已保存（${text.length} 字${chatText ? '，含会议聊天' : ''}），见文件 ${label}`, user?.id || null], q);
  await audit(q, user?.id || null, 'transcript', 'meetings', m.id, { chars: text.length, doc: doc.id });
  return row;
}

/** 和捐献者本人的视频（面试）：找她建档里还没做完的"视频面试"步骤 */
async function interviewStep(q, m) {
  if (m.with_whom !== 'donor' || m.case_id) return null;
  const donorId = m.donor_id || (await one('SELECT donor_id FROM donor_cycles WHERE id=$1', [m.donor_cycle_id], q))?.donor_id;
  if (!donorId) return null;
  return one(`SELECT id, donor_id FROM steps WHERE donor_id=$1 AND step_key='interview' AND status='todo' ORDER BY id LIMIT 1`, [donorId], q);
}

/**
 * 存录像（MP4 / M4A / MOV）：进这个案例 / 捐献者的文件（类别"视频与回访"或"沟通记录"），和捐献者的面试就算进"视频面试 · 面试录像"。
 * file：{ path | buffer, originalname, mimetype, size }
 */
export async function saveRecording(q, m, file, user = null) {
  const { code } = await one(`SELECT COALESCE(c.code, d.code, yd.code) AS code FROM meetings x LEFT JOIN cases c ON c.id=x.case_id LEFT JOIN donors d ON d.id=x.donor_id
    LEFT JOIN donor_cycles y ON y.id=x.donor_cycle_id LEFT JOIN donors yd ON yd.id=y.donor_id WHERE x.id=$1`, [m.id], q);
  const iv = await interviewStep(q, m);
  const owner = iv ? { donor_id: iv.donor_id, step_id: iv.id } : { case_id: m.case_id, donor_id: m.donor_id, donor_cycle_id: m.donor_cycle_id };
  const category = iv || !m.case_id ? 'video' : 'comms';
  const label = iv ? '面试录像' : `视频通话录像_${m.topic}`;
  const doc = await saveDocument(q, user || { id: null }, { owner, code, category, label, file });
  const row = await one(`UPDATE meetings SET recording_doc_id=$2, status=CASE WHEN status='scheduled' THEN 'recorded' ELSE status END WHERE id=$1 RETURNING *`, [m.id, doc.id], q);
  await query(`INSERT INTO communications(case_id, donor_id, donor_cycle_id, channel, counterparty, summary_zh, created_by) VALUES ($1,$2,$3,'meeting',$4,$5,$6)`,
    [m.case_id, m.donor_id, m.donor_cycle_id, m.with_whom, `视频通话「${m.topic}」的录像已保存（${(file.size / 1048576).toFixed(1)} MB），见文件 ${doc.file_name}`, user?.id || null], q);
  return { meeting: row, doc };
}

// 手动上传录像：从 Zoom 下载的 MP4，或者别的会议软件录的。最大 2 GB，先落临时文件
const videoUp = multer({ storage: multer.diskStorage({ destination: os.tmpdir() }), limits: { fileSize: 2 * 1024 * 1024 * 1024 } });
router.post('/meetings/:id/recording', requirePerm('step.work'), videoUp.single('file'), async (req, res) => {
  const m = await one('SELECT * FROM meetings WHERE id=$1', [Number(req.params.id)]);
  if (!m) { if (req.file) fs.rmSync(req.file.path, { force: true }); return bad(res, '不存在', 404); }
  if (!req.file) return bad(res, '请选录像文件');
  req.file.originalname = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
  if (!/^(video|audio)\//.test(req.file.mimetype) && !/\.(mp4|m4a|mov|webm)$/i.test(req.file.originalname)) { fs.rmSync(req.file.path, { force: true }); return bad(res, '只能上传录像或录音（MP4 / M4A / MOV）'); }
  const r = await tx((q) => saveRecording(q, m, req.file, req.user));
  res.json({ ...r.meeting, recording: { id: r.doc.id, file_name: r.doc.file_name } });
});

/** Zoom 录像：下载到临时文件 → 存进我们的存储 → 核对大小 → 把 Zoom 云端那份移到回收站。在回调返回之后慢慢做 */
async function fetchZoomVideo(m, files, token, uuid) {
  const v = files.find((f) => f.file_type === 'MP4' && f.status !== 'processing') || files.find((f) => f.file_type === 'M4A' && f.status !== 'processing');
  if (!v || (await one('SELECT recording_doc_id FROM meetings WHERE id=$1', [m.id]))?.recording_doc_id) return;
  const tmp = await downloadRecordingToFile(v.download_url, token, v.file_type === 'M4A' ? '.m4a' : '.mp4');
  const size = fs.statSync(tmp).size;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: m.timezone }).format(m.starts_at);
  const r = await tx((q) => saveRecording(q, m, { path: tmp, originalname: `zoom-${day}${v.file_type === 'M4A' ? '.m4a' : '.mp4'}`, mimetype: v.file_type === 'M4A' ? 'audio/mp4' : 'video/mp4', size }));
  const whole = !v.file_size || Number(v.file_size) === size;
  const trash = Boolean(config.zoom.enabled && config.zoom.trashAfterSave && whole && uuid);
  if (trash) {
    await trashZoomRecording(uuid);
    await query('UPDATE meetings SET zoom_deleted_at=now() WHERE id=$1', [m.id]);
  }
  await audit(null, null, 'recording', 'meetings', m.id, { doc: r.doc.id, bytes: size, zoom_trashed: trash });
}

/** 配了 AI：把文字记录总结成中文要点（谁说了什么、答应了什么、下一步），存进会议和沟通记录。失败不影响记录本身 */
function summarizeLater(id) {
  if (!config.ai.enabled) return;
  (async () => {
    const m = await one('SELECT * FROM meetings WHERE id=$1', [id]);
    const client = new Anthropic();
    const msg = await client.beta.messages.create({
      model: config.ai.model, max_tokens: 4000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', output_config: { effort: 'low' },
      system: '你是辅助生殖机构的客服助理。把下面的视频通话文字记录总结成简体中文要点，给同事看：1) 谈了什么 2) 对方的问题和顾虑 3) 双方答应的事和截止时间 4) 下一步。不要编造记录里没有的内容；医疗信息照原文写。只输出要点。',
      messages: [{ role: 'user', content: `通话主题：${m.topic}\n\n${m.transcript.slice(0, 400_000)}${m.chat ? `\n\n会议聊天：\n${m.chat.slice(0, 50_000)}` : ''}` }],
    });
    if (msg.stop_reason === 'refusal') return;
    const summary = msg.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
    if (!summary) return;
    await query('UPDATE meetings SET summary=$2 WHERE id=$1', [id, summary]);
    await query(`INSERT INTO communications(case_id, donor_id, donor_cycle_id, channel, counterparty, summary_zh) VALUES ($1,$2,$3,'meeting',$4,$5)`,
      [m.case_id, m.donor_id, m.donor_cycle_id, m.with_whom, `视频通话「${m.topic}」AI 摘要：\n${summary}`]);
  })().catch((e) => console.error('[meetings] 摘要失败', e.message));
}

// ───────── Zoom 回调（不需要员工登录；靠签名校验） ─────────
export const zoomWebhook = Router();
zoomWebhook.post('/zoom/webhook', async (req, res) => {
  const raw = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body || {});
  if (!verifyZoomSignature(raw, req.headers)) return res.status(401).json({ error: 'bad signature' });
  const { event, payload = {} } = req.body || {};
  if (event === 'endpoint.url_validation') return res.json(urlValidation(payload.plainToken));
  if (event !== 'recording.completed' && event !== 'recording.transcript_completed') return res.json({ ignored: event });
  const obj = payload.object || {};
  const m = await one('SELECT * FROM meetings WHERE zoom_id=$1 ORDER BY id DESC LIMIT 1', [String(obj.id)]);
  if (!m) return res.json({ matched: false });
  const files = obj.recording_files || [];
  const token = req.body.download_token;
  if (obj.uuid) await query('UPDATE meetings SET zoom_uuid=$2 WHERE id=$1', [m.id, String(obj.uuid)]);
  // 录像可能很大：回调先返回，后台下载
  if (event === 'recording.completed') after(() => fetchZoomVideo(m, files, token, obj.uuid).catch((e) => console.error('[zoom] 录像保存失败', e.message)));
  const pick = (type) => files.find((f) => f.file_type === type && f.status !== 'processing');
  const tr = pick('TRANSCRIPT');
  const chat = pick('CHAT');
  if (!tr && !chat) {
    // 录像好了、文字记录还在生成：先记下录像链接，等 transcript_completed
    await query(`UPDATE meetings SET recording_url=COALESCE($2, recording_url), status=CASE WHEN status='scheduled' THEN 'recorded' ELSE status END WHERE id=$1`, [m.id, obj.share_url || null]);
    return res.json({ matched: true, transcript: false });
  }
  const transcript = tr ? await downloadRecordingFile(tr.download_url, token) : '';
  const chatText = chat ? await downloadRecordingFile(chat.download_url, token) : null;
  const row = await tx((q) => saveTranscript(q, m, { transcript: transcript || '(这次没有讲话文字记录)', chat: chatText, recording_url: obj.share_url || null }));
  summarizeLater(row.id);
  res.json({ matched: true, transcript: Boolean(tr), chat: Boolean(chat) });
});
