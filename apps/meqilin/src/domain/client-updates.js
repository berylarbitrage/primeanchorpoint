// 给客户看的进展：客服把捐献者那边、诊所那边的进展"同步给客户"，客户在门户的"进度"里看到，可以顺便发邮件通知。
// 捐献者的身份不会给客户：文字由客服写（默认只写捐献者编号），附件要客服勾选才给客户看。
import { one, many, query } from '../db/index.js';
import { audit } from './audit.js';
import { sendNotice } from './mail.js';
import { config } from '../config.js';
import { prefersChinese } from '../../public/js/intl.js';

/**
 * b: { case_id, text, document_id?, attach?, notify?, donor_id?, donor_cycle_id?, source? }
 * 返回 client_updates 行（带 notified）
 */
export async function shareUpdate(q, user, b, origin = '') {
  const caseId = Number(b.case_id);
  const c = await one('SELECT c.id, c.code, c.client_id FROM cases c WHERE c.id=$1', [caseId], q);
  if (!c) throw Object.assign(new Error('客户案例不存在'), { status: 404 });
  const text = String(b.text || '').trim().slice(0, 2000);
  if (!text) throw Object.assign(new Error('写一句给客户看的进展'), { status: 400 });
  let doc = null;
  if (b.document_id) {
    doc = await one('SELECT * FROM documents WHERE id=$1', [Number(b.document_id)], q);
    if (!doc) throw Object.assign(new Error('文件不存在'), { status: 404 });
    if (doc.sensitive && !user.perms.includes('doc.sensitive')) throw Object.assign(new Error('敏感文件需要"打开敏感文件"权限才能给客户'), { status: 403 });
    await query('UPDATE documents SET shared_case_id=$2 WHERE id=$1', [doc.id, caseId], q);
  }
  const source = b.source || (doc?.source_message_id ? 'clinic' : doc?.donor_id || doc?.donor_cycle_id || b.donor_id || b.donor_cycle_id ? 'donor' : 'staff');
  const row = await one(
    `INSERT INTO client_updates(case_id, source, donor_id, donor_cycle_id, text, document_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [caseId, source, Number(b.donor_id || doc?.donor_id) || null, Number(b.donor_cycle_id || doc?.donor_cycle_id) || null, text,
      doc && b.attach ? doc.id : null, user.id], q);
  // 邮件通知：家里登记了邮箱的每个人，按各自语言
  const notified = [];
  if (b.notify) {
    const people = await many('SELECT name_zh, name_en, email, language, languages FROM client_people WHERE client_id=$1 AND email IS NOT NULL', [c.client_id], q);
    const link = `${config.portalBase || origin}/portal`;
    for (const p of people) {
      const zh = prefersChinese(p);
      await sendNotice({
        to: p.email,
        subject: zh ? `美麒麟：您的案例 ${c.code} 有新进展` : `MeQilin: an update on your case ${c.code}`,
        text: zh ? `${p.name_zh}您好：\n\n${text}\n\n登录客户门户查看详情：${link}\n\n美麒麟客服`
          : `Hi ${p.name_en || p.name_zh},\n\n${text}\n\nSee the details in your client portal: ${link}\n\nMeQilin Care Team`,
      });
      notified.push(p.email);
    }
    if (notified.length) await query('UPDATE client_updates SET notified=$2 WHERE id=$1', [row.id, notified], q);
  }
  await query(`INSERT INTO communications(case_id, channel, counterparty, summary_zh, created_by) VALUES ($1,$2,'client',$3,$4)`,
    [caseId, notified.length ? 'email' : 'portal', `同步给客户的进展：${text}${notified.length ? `（已发邮件 ${notified.length} 人）` : ''}`, user.id], q);
  await audit(q, user.id, 'share', 'client_updates', row.id, { case_id: caseId, document_id: row.document_id, notified: notified.length });
  return { ...row, notified };
}

export const listUpdates = (caseId) => many(
  `SELECT u.*, d.original_name AS file, d.file_name, x.display_name AS by_name, dn.code AS donor_code
   FROM client_updates u LEFT JOIN documents d ON d.id=u.document_id LEFT JOIN users x ON x.id=u.created_by LEFT JOIN donors dn ON dn.id=u.donor_id
   WHERE u.case_id=$1 ORDER BY u.created_at DESC`, [caseId]);

/** 捐献者 / 周期对应的客户案例（同步进展时默认选这些） */
export const linkedCases = (owner) => many(
  `SELECT DISTINCT c.id, c.code, cl.name_zh FROM donor_cycles y JOIN cases c ON c.id=y.case_id JOIN clients cl ON cl.id=c.client_id
   WHERE ${owner.donor_cycle_id ? 'y.id=$1' : 'y.donor_id=$1'} ORDER BY c.id`, [owner.donor_cycle_id || owner.donor_id]);
