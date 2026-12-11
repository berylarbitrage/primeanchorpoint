// 申请的公共动作：留痕、改状态（同时排队推给美麒麟）、发消息、存文件。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { one, many, query } from '../db/index.js';
import { sendMail } from './mail.js';
import { queueSync } from './sync.js';
import { BRAND, fillTemplate } from '../../public/js/constants.js';

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 没有 0/O、1/I
export const randomCode = (n = 8) => Array.from(crypto.randomBytes(n), (b) => ALPHA[b % ALPHA.length]).join('');

export async function audit(q, actorId, action, applicationId, meta = null) {
  await query('INSERT INTO audit_log(actor_id, action, application_id, meta) VALUES ($1,$2,$3,$4)', [actorId || null, action, applicationId || null, meta && JSON.stringify(meta)], q);
}

/** 网站地址：配了 SITE_URL 用它，否则用请求的域名 */
export const siteBase = (req) => config.siteUrl || `${req.protocol}://${req.get('host')}`;

/** 改状态：留痕 + 排队同步美麒麟（fromMeqilin = true 时不推回去，免得来回推） */
export async function setStatus(q, app, to, actorId, { reason, fromMeqilin = false } = {}) {
  if (app.status === to) return app;
  const row = await one('UPDATE applications SET status=$2, updated_at=now() WHERE id=$1 RETURNING *', [app.id, to], q);
  await audit(q, actorId, 'status', app.id, { from: app.status, to, reason, source: fromMeqilin ? 'meqilin' : undefined });
  if (!fromMeqilin) await queueSync(q, app.id);
  return row;
}

/** 团队给申请人发消息（门户里看得到，同时发邮件）。第一条发给"新预审"的会把状态改成"已联系" */
export async function sendToApplicant(q, app, { subject, body, authorId, kind = 'message', vars = {} }) {
  const v = { firstName: app.first_name, brand: BRAND, ...vars };
  const s = fillTemplate(subject, v).trim() || `A message from ${BRAND}`;
  const b = fillTemplate(body, v).trim();
  if (!b) throw Object.assign(new Error('消息不能为空'), { status: 400 });
  const msg = await one(`INSERT INTO messages(application_id, direction, subject, body, author_id) VALUES ($1,'outbound',$2,$3,$4) RETURNING *`, [app.id, s, b, authorId || null], q);
  const footer = vars.portalUrl ? `\n\n—\nReply from your portal: ${vars.portalUrl}` : '';
  const r = await sendMail({ to: app.email, subject: s, text: b + footer, applicationId: app.id, kind }, q);
  await query('UPDATE messages SET email_status=$2, email_error=$3 WHERE id=$1', [msg.id, r.ok ? 'sent' : 'failed', r.error], q);
  if (app.status === 'new') await setStatus(q, app, 'contacted', authorId, { reason: 'first message' });
  return { ...msg, email_status: r.ok ? 'sent' : 'failed' };
}

// ───────── 文件（本地磁盘 data/files；线上可以换成对象存储） ─────────
const filesDir = () => path.join(config.dataDir, 'files');
export const LIMITS = {
  photo: { max: 10 * 1024 * 1024, mime: /^image\/(jpeg|png|webp|heic|heif)$/ },
  childhood: { max: 10 * 1024 * 1024, mime: /^image\/(jpeg|png|webp|heic|heif)$/ },
  video: { max: 100 * 1024 * 1024, mime: /^video\// },
  audio: { max: 25 * 1024 * 1024, mime: /^audio\// },
  document: { max: 15 * 1024 * 1024, mime: /^(application\/pdf|image\/(jpeg|png|webp|heic|heif))$/ },
  attachment: { max: 10 * 1024 * 1024, mime: /^(application\/pdf|image\/|text\/plain|application\/(msword|vnd\.openxmlformats))/ },
};

export function checkFile(file, kind) {
  const l = LIMITS[kind];
  if (!l) throw Object.assign(new Error('Unknown file type'), { status: 400 });
  if (!l.mime.test(file.mimetype)) throw Object.assign(new Error(`${file.originalname}: this file type isn't accepted here.`), { status: 400 });
  if (file.size > l.max) throw Object.assign(new Error(`${file.originalname}: the file is too large (max ${Math.round(l.max / 1048576)} MB).`), { status: 400 });
}

export async function saveFile(q, { applicationId, kind, docType = null, messageId = null, file, userId = null }) {
  checkFile(file, kind);
  const key = `${applicationId}/${crypto.randomBytes(12).toString('hex')}${path.extname(file.originalname).toLowerCase().slice(0, 8)}`;
  fs.mkdirSync(path.join(filesDir(), String(applicationId)), { recursive: true });
  fs.writeFileSync(path.join(filesDir(), key), file.buffer);
  return one(`INSERT INTO files(application_id, kind, doc_type, message_id, file_name, storage_key, mime, size_bytes, uploaded_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, kind, doc_type, message_id, file_name, mime, size_bytes, created_at, storage_key`,
  [applicationId, kind, docType, messageId, file.originalname.slice(0, 200), key, file.mimetype, file.size, userId], q);
}
export const filePath = (f) => path.join(filesDir(), f.storage_key);
export function removeStored(keys) {
  for (const k of keys) fs.rmSync(path.join(filesDir(), k), { force: true });
}

export const listFiles = (applicationId, q) =>
  many(`SELECT id, kind, doc_type, message_id, file_name, mime, size_bytes, created_at FROM files WHERE application_id=$1 ORDER BY kind, id`, [applicationId], q);
