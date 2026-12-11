import { docEn } from './mail-templates.js';

// 没接真实邮箱时"模拟诊所回信"：后端 simulate-reply 和在线演示共用。
// 要文件 → 回信附上对应的文件；问进展 → 回信里带一份用药说明（日期从 3 天后开始），可以直接试 AI 解析。

const PDF = (title) => `%PDF-1.4\n% MeQilin demo placeholder: ${title}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`;
const md = (iso, add) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + add); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
const fileName = (label) => `${String(label).replace(/[^\w一-龥]+/g, '_').replace(/^_|_$/g, '')}.pdf`;

/** orig：发出去的那封（kind, requested, subject）；contact：回信的联系人；today：诊所当地日期 YYYY-MM-DD */
export function simulatedReply(orig, contact, today) {
  const name = contact?.name || 'Clinic team';
  const sig = `\n\nBest regards,\n${name}${contact?.title ? `\n${contact.title}` : ''}`;
  const requested = Array.isArray(orig.requested) ? orig.requested : [];
  if (orig.kind === 'request_docs' && requested.length) {
    return {
      body: `Hello,\n\nPlease find the requested documents attached:\n${requested.map((r) => `  - ${docEn(r.label)}`).join('\n')}\n\nLet me know if anything is missing.${sig}`,
      files: requested.map((r) => ({ name: fileName(docEn(r.label)), mime: 'application/pdf', content: PDF(r.label) })),
    };
  }
  if (orig.kind === 'progress') {
    const s = 3;
    return {
      body: `Hello,\n\nThanks for checking in. Baseline looked good and we are ready to start stimulation. Medication instructions below — please make sure the patient follows the times exactly.\n\nStimulation Protocol\n${md(today, s)} - ${md(today, s + 3)}: Gonal-F 225 IU subcutaneous at 8:00 PM\n${md(today, s)} - ${md(today, s + 3)}: Menopur 75 IU subcutaneous at 8:00 PM\n${md(today, s + 2)} 7:30 AM: Monitoring ultrasound + bloodwork\n${md(today, s + 4)} - ${md(today, s + 6)}: Cetrotide 0.25 mg subcutaneous at 7:00 AM\n${md(today, s + 7)} 9:30 PM: Trigger – Ovidrel 250 mcg (exactly on time)\n${md(today, s + 9)} 7:00 AM: Egg retrieval (nothing to eat or drink after midnight)\n\nDoses may be adjusted after monitoring; we will send an update.${sig}`,
      files: [{ name: 'Stim_Calendar.pdf', mime: 'application/pdf', content: PDF('Stim calendar') }],
    };
  }
  return { body: `Hello,\n\nReceived, thank you. We will follow up shortly.${sig}`, files: [] };
}
