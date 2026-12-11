// 发邮件：SMTP（配了 SMTP_URL）或本地发件箱 data/outbox/*.eml（没配时不真发，方便测试）。
// 每封都记进 emails 表，后台申请人详情的时间线里能看到发过什么。
import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { config } from '../config.js';
import { query } from '../db/index.js';

let transport;
function getTransport() {
  if (transport) return transport;
  transport = config.mail.smtpUrl
    ? nodemailer.createTransport(config.mail.smtpUrl)
    : nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });
  return transport;
}
export const mailMode = () => (config.mail.smtpUrl ? 'smtp' : 'outbox');

/** 发一封。applicationId 有的话记到这个申请人名下。返回 { mode, ok, error } */
export async function sendMail({ to, subject, text, applicationId = null, kind = 'notice' }, q) {
  let ok = true;
  let error = null;
  try {
    const r = await getTransport().sendMail({ from: config.mail.from, to, subject, text });
    if (mailMode() === 'outbox') {
      const dir = path.join(config.dataDir, 'outbox');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${Date.now()}-${kind}.eml`), r.message);
    }
  } catch (e) {
    ok = false;
    error = String(e.message).slice(0, 300);
  }
  await query(`INSERT INTO emails(application_id, kind, to_addr, subject, body, mode, ok, error) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [applicationId, kind, to, subject, text, mailMode(), ok, error], q);
  return { mode: mailMode(), ok, error };
}
