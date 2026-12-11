// 诊所发来的用药 / 日程说明 → 打针日历。
// 有 ANTHROPIC_API_KEY：交给 Claude 读（文字、PDF、图片都行），按固定结构返回；
// 没有、或 AI 出错：退回规则解析（public/js/med-rules.js，只认常见英文格式）。
// 解析结果只是草稿：人核对、改完再导入 med_doses，系统不会自己往日历里写药。
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { one, many, query } from '../db/index.js';
import { storage } from './documents.js';
import { beijingDate } from './time.js';
import { parseInstructionRules } from '../../public/js/med-rules.js';
import { scheduleReminders } from './wechat.js';

const KINDS = ['injection', 'oral', 'patch', 'appointment', 'other'];

const Item = z.object({
  date: z.string().describe('Local calendar date, YYYY-MM-DD'),
  time: z.string().nullable().describe('Local 24h time HH:MM, or null if the instruction gives no time'),
  kind: z.enum(KINDS),
  drug: z.string().describe('Medication or appointment name as written, e.g. "Gonal-F", "Monitoring ultrasound"'),
  dose: z.string().nullable().describe('Dose with unit, e.g. "225 IU"; null for appointments'),
  route: z.string().nullable().describe('e.g. subcutaneous, intramuscular, oral, vaginal; null if not stated'),
  notes_zh: z.string().nullable().describe('Short Chinese note for anything the patient must not miss (fasting, exact timing, mixing), else null'),
});
export const ParseResult = z.object({
  summary_zh: z.string().describe('2-3 sentence Chinese summary for the coordinator'),
  items: z.array(Item),
  warnings: z.array(z.string()).describe('Chinese notes about anything ambiguous or missing (e.g. no year, "continue until told", dose to be adjusted)'),
});

const SYSTEM = `You turn fertility-clinic medication and appointment instructions into a day-by-day schedule for a coordinator.
Rules:
- Output one item per dose per day. Expand date ranges ("12/14-12/17 Gonal-F 225 IU nightly") into one item per day.
- Twice-daily or multi-dose days become separate items with their own times.
- Keep drug names and doses exactly as written; do not convert units or invent doses.
- Appointments (monitoring, ultrasound, bloodwork, retrieval, transfer, beta) are items with kind "appointment".
- Dates are local to the clinic. When the year is missing, pick the year that puts the date nearest to TODAY (instructions are about upcoming days).
- If something is open-ended ("continue until told", "dose may be adjusted after monitoring"), schedule only what is explicit and say so in warnings.
- Never guess a time that is not written: use null.
- warnings and notes_zh are in Simplified Chinese; everything else stays as in the source.`;

const ownerCols = ({ case_id, donor_id, donor_cycle_id }) => [case_id || null, donor_id || null, donor_cycle_id || null];

/** 这个客户 / 捐献者的诊所时区（说明里的时间按诊所当地理解） */
export async function subjectTimezone({ case_id, donor_id, donor_cycle_id }) {
  const row = case_id ? await one('SELECT o.timezone FROM cases c LEFT JOIN organizations o ON o.id=c.clinic_id WHERE c.id=$1', [case_id])
    : donor_cycle_id ? await one('SELECT o.timezone FROM donor_cycles y LEFT JOIN organizations o ON o.id=y.clinic_id WHERE y.id=$1', [donor_cycle_id])
      : await one('SELECT o.timezone FROM donors d LEFT JOIN organizations o ON o.id=d.clinic_id WHERE d.id=$1', [donor_id]);
  return row?.timezone || 'America/Los_Angeles';
}

const localToday = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());

/** 读文件内容，给 Claude 的 content block（PDF / 图片 / 文本） */
async function docBlock(doc) {
  const buf = await storage.get(doc.storage_key);
  if (!buf) throw new Error('文件找不到了');
  const mime = doc.mime || '';
  if (mime === 'application/pdf' || /\.pdf$/i.test(doc.file_name)) {
    return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buf.toString('base64') }, title: doc.original_name };
  }
  if (/^image\/(png|jpeg|gif|webp)$/.test(mime)) return { type: 'image', source: { type: 'base64', media_type: mime, data: buf.toString('base64') } };
  return { type: 'text', text: `File ${doc.original_name}:\n${buf.toString('utf8').slice(0, 200_000)}` };
}

async function parseWithClaude({ text, doc, tz }) {
  const client = new Anthropic();
  const content = [];
  if (doc) content.push(await docBlock(doc));
  content.push({ type: 'text', text: `TODAY (clinic local date): ${localToday(tz)}\nClinic timezone: ${tz}\n\n${text ? `Instruction text:\n${text}` : 'The instruction is the attached file.'}` });
  const msg = await client.beta.messages.parse({
    model: config.ai.model,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',             // 被安全策略误拒时，服务端自动换模型重试
    output_config: { effort: 'medium', format: betaZodOutputFormat(ParseResult) },
    system: SYSTEM,
    messages: [{ role: 'user', content }],
  });
  if (msg.stop_reason === 'refusal') throw new Error('AI 拒绝了这份说明');
  if (msg.stop_reason === 'max_tokens') throw new Error('说明太长，AI 没读完');
  const out = ParseResult.safeParse(msg.parsed_output);
  if (!out.success) throw new Error('AI 返回的格式不对');
  return { result: out.data, model: msg.model };
}

/**
 * 解析一份说明，存成草稿。source: { text } | { document_id } | { message_id }
 * 返回 instruction_parses 行。
 */
export async function parseInstruction(user, owner, source) {
  const tz = await subjectTimezone(owner);
  const personId = await resolvePerson(owner, source);
  let text = source.text || '';
  let doc = null;
  if (source.document_id) doc = await one('SELECT * FROM documents WHERE id=$1', [source.document_id]);
  if (source.message_id && !text) {
    const m = await one('SELECT body FROM clinic_messages WHERE id=$1', [source.message_id]);
    text = m?.body || '';
  }
  // 纯文本附件（.txt / .eml 正文）规则解析也能读
  if (doc && !config.ai.enabled && /^text\//.test(doc.mime || '')) text = (await storage.get(doc.storage_key))?.toString('utf8') || '';

  let engine = 'rules';
  let model = null;
  let result;
  const warnings = [];
  if (config.ai.enabled) {
    try {
      ({ result, model } = await parseWithClaude({ text: doc && /^text\//.test(doc.mime || '') ? (await storage.get(doc.storage_key))?.toString('utf8') || '' : text, doc: doc && !/^text\//.test(doc.mime || '') ? doc : null, tz }));
      engine = 'claude';
    } catch (e) {
      warnings.push(`AI 解析失败，已改用规则解析：${e.message}`);
    }
  }
  if (!result) {
    if (!text.trim()) throw Object.assign(new Error(doc ? '这个文件需要 AI 才能读（PDF / 图片）。没配置 AI 时请把说明文字粘贴进来' : '没有可解析的文字'), { status: 400 });
    result = parseInstructionRules(text, localToday(tz));
    if (!config.ai.enabled) warnings.push('未配置 AI（ANTHROPIC_API_KEY），这次用的是规则解析，只认常见英文格式，请仔细核对');
  }
  result = { ...result, warnings: [...warnings, ...result.warnings] };
  return one(
    `INSERT INTO instruction_parses(case_id, donor_id, donor_cycle_id, document_id, message_id, engine, model, timezone, result, created_by, person_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [...ownerCols(owner), source.document_id || null, source.message_id || null, engine, model, tz, JSON.stringify(result), user?.id || null, personId]);
}

/**
 * 用药是给家里哪个人的：指定了就用；邮件是关于某个人的就是他；否则默认女方（没有女方就第一个人）。
 * 捐献者那边没有家庭成员，返回 null。
 */
export async function resolvePerson(owner, source = {}, q) {
  if (!owner.case_id) return null;
  if (source.person_id) {
    const p = await one(`SELECT p.id FROM client_people p JOIN cases c ON c.client_id=p.client_id WHERE c.id=$1 AND p.id=$2`, [owner.case_id, Number(source.person_id)], q);
    if (!p) throw Object.assign(new Error('这个人不在这个家庭里'), { status: 400 });
    return p.id;
  }
  if (source.message_id) {
    const m = await one('SELECT person_id FROM clinic_messages WHERE id=$1', [source.message_id], q);
    if (m?.person_id) return m.person_id;
  }
  const p = await one(`SELECT p.id FROM client_people p JOIN cases c ON c.client_id=p.client_id WHERE c.id=$1 ORDER BY (p.sex='F') DESC, p.sort, p.id LIMIT 1`, [owner.case_id], q);
  return p?.id || null;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** 人核对后导入：items 是改过的条目。返回导入条数。 */
export async function importParse(q, user, parseId, items, personId) {
  const p = await one('SELECT * FROM instruction_parses WHERE id=$1 FOR UPDATE', [parseId], q);
  if (!p) throw Object.assign(new Error('解析记录不存在'), { status: 404 });
  if (p.status !== 'draft') throw Object.assign(new Error('这份说明已经处理过了'), { status: 409 });
  const clean = (items || []).filter((x) => x && DATE.test(x.date) && String(x.drug || '').trim());
  if (!clean.length) throw Object.assign(new Error('没有可导入的条目（每条至少要有日期和药名）'), { status: 400 });
  for (const x of clean) if (x.time && !TIME.test(x.time)) throw Object.assign(new Error(`时间格式不对：${x.time}（用 24 小时制 HH:MM）`), { status: 400 });
  // 给谁：导入时可以改（核对时发现是男方的药）
  const person = p.case_id ? (personId ? await resolvePerson({ case_id: p.case_id }, { person_id: personId }, q) : p.person_id) : null;
  const ids = [];
  for (const x of clean) {
    const r = await one(
      `INSERT INTO med_doses(case_id, donor_id, donor_cycle_id, parse_id, kind, drug, dose, route, on_date, at_time, timezone, starts_at, notes, created_by, person_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::date,$10::time,$11, (($9::date + COALESCE($10::time, time '09:00')) AT TIME ZONE $11), $12, $13, $14) RETURNING id`,
      [p.case_id, p.donor_id, p.donor_cycle_id, p.id, KINDS.includes(x.kind) ? x.kind : 'other', String(x.drug).trim(), x.dose || null, x.route || null,
        x.date, x.time || null, p.timezone, x.notes_zh || null, user.id, person], q);
    ids.push(r.id);
  }
  await query(`UPDATE instruction_parses SET status='imported', person_id=$2 WHERE id=$1`, [p.id, person], q);
  await scheduleReminders(q, ids);
  return clean.length;
}

/** 一针上挂的凭证（照片 / 视频） */
export const PROOFS_SQL = `COALESCE((SELECT json_agg(json_build_object('id', x.id, 'file_name', x.file_name, 'mime', x.mime, 'at', x.uploaded_at,
  'by_client', x.client_account_id IS NOT NULL) ORDER BY x.id) FROM documents x WHERE x.dose_id=m.id), '[]')`;

/** 某个客户 / 捐献者（含其周期）的打针日历 */
export async function loadDoses(owner) {
  const where = owner.case_id ? 'm.case_id=$1' : owner.donor_cycle_id ? 'm.donor_cycle_id=$1'
    : '(m.donor_id=$1 OR m.donor_cycle_id IN (SELECT id FROM donor_cycles WHERE donor_id=$1))';
  const id = owner.case_id || owner.donor_cycle_id || owner.donor_id;
  const pwhere = where.replaceAll('m.', 'p.');
  const [doses, parses] = await Promise.all([
    many(`SELECT m.*, to_char(m.on_date,'YYYY-MM-DD') AS on_date, to_char(m.at_time,'HH24:MI') AS at_time, u.display_name AS done_by_name,
                 cp.name_zh AS person_name, r.id AS reminder_id, r.status AS reminder_status, r.send_at AS reminder_at, r.channel AS reminder_channel,
                 (SELECT p2.name_zh FROM client_accounts a JOIN client_people p2 ON p2.id=a.person_id WHERE a.id=m.done_by_client) AS done_by_client_name,
                 ${PROOFS_SQL} AS proofs
          FROM med_doses m LEFT JOIN users u ON u.id=m.done_by LEFT JOIN client_people cp ON cp.id=m.person_id
          LEFT JOIN wechat_reminders r ON r.dose_id=m.id AND r.person_id=m.person_id
          WHERE ${where} ORDER BY m.starts_at`, [id]),
    many(`SELECT p.id, p.engine, p.model, p.timezone, p.result, p.status, p.message_id, p.document_id, p.created_at, p.person_id
          FROM instruction_parses p WHERE ${pwhere} ORDER BY p.id DESC LIMIT 20`, [id]),
  ]);
  const people = owner.case_id
    ? await many(`SELECT p.id, p.sex, p.name_zh, p.name_en, p.cn_last, p.cn_first, p.remind, p.remind_lead_min, (p.wechat IS NOT NULL) AS has_wechat, (p.wecom_external_userid IS NOT NULL) AS on_wecom
                  FROM client_people p JOIN cases c ON c.client_id=p.client_id WHERE c.id=$1 ORDER BY p.sort, p.id`, [owner.case_id])
    : [];
  return { doses, parses, people, today: beijingDate() };
}
