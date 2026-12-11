// 演示数据。所有步骤都通过流程引擎完成（会检查必传文件和关卡），所以跑通 seed 本身就是一次流程测试。
// 用法：npm run seed（--reset 会清空 data/ 重建）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { migrate, one, many, query, tx, close } from './index.js';
import { TEMPLATES } from '../templates/index.js';
import { ROLE_DEFAULTS } from '../../public/js/categories.js';
import { hashPassword } from '../auth.js';
import { instantiate, latestTemplate, completeStep, createCycleForCase } from '../domain/workflow.js';
import { storage, standardName } from '../domain/documents.js';
import { beijingDayRange } from '../domain/time.js';
import { effectivePerms } from '../auth.js';
import { sendClinicMail, receiveClinicMail, autoParseIfInstruction, subjectInfo } from '../domain/mail.js';
import { parseInstruction, importParse } from '../domain/instructions.js';
import { draftMail } from '../../public/js/mail-templates.js';
import { simulatedReply } from '../../public/js/demo-replies.js';
import { nextCode } from '../domain/codes.js';
import { displayName, normalizePhone, splitNameEn, surnameFromTitle, formatAddress } from '../../public/js/intl.js';

const PLACEHOLDER = Buffer.from('%PDF-1.4\n% MeQilin demo placeholder\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const day = (n, hh = 18) => new Date(beijingDayRange()[0].getTime() + n * 864e5 + hh * 36e5);
const dateOnly = (n) => day(n, 12).toISOString().slice(0, 10);

// opened：多少天前建档（编号里的日期）。两个案例同一天建档，编号是 -001、-002
const CLIENT_INFO = {
  '陈先生 & 刘先生': { en: 'Chen & Liu', phone: '+86 138-0555-0177', source: '转介', notes: '两位爸爸，偏好有过成功周期的捐献者' },
  '张先生 & 李女士': { en: 'Zhang & Li', phone: '+86 139-0555-0123', source: '网站' },
  '王女士': { en: 'Ms. Wang', phone: '+86 137-0555-0168', source: '社交媒体', notes: '只冻卵，暂不考虑代孕' },
  '赵女士 & 周先生': { en: 'Zhao & Zhou', phone: '+86 136-0555-0145', source: '合作机构' },
  '孙女士': { en: 'Ms. Sun', country: 'CN', phone: '+86 135-0555-0101', source: '网站', notes: '在墨西哥做，用精子库' },
  '吴先生 & 郑女士': { en: 'Wu & Zheng', phone: '+86 186-0555-0190', source: '转介' },
};
// 家庭成员（英文名给诊所用；联系方式都是虚构的 555 号段）。remind = 同意接收打针微信提醒
const HOME = (state, city, line1, postal) => ({ country: 'CN', state, city, line1, line2: '', postal });
const PEOPLE = {
  '陈先生 & 刘先生': [{ cn_first: '伟', name_en: 'Wei Chen', sex: 'M', address: HOME('SH', '上海市', '徐汇区演示路 88 号 1201 室', '200030') },
    { cn_first: '俊', name_en: 'Jun Liu', sex: 'M', phone: '+86 138-0555-0178', whatsapp: '+86 138-0555-0178' }],
  '张先生 & 李女士': [{ cn_first: '浩', name_en: 'Hao Zhang', sex: 'M', address: HOME('BJ', '北京市', '朝阳区示例街 12 号 3 单元 502', '100020') },
    { cn_first: '娜', name_en: 'Na Li', sex: 'F', phone: '+86 139-0555-0124', remind: true }],
  '王女士': [{ cn_first: '芳', name_en: 'Fang Wang', sex: 'F', remind: true, whatsapp: '+86 137-0555-0168', address: HOME('GD', '深圳市', '南山区样板路 6 号 2 栋 1806', '518052') }],
  '赵女士 & 周先生': [{ cn_first: '敏', name_en: 'Min Zhao', sex: 'F', remind: true }, { cn_first: '涛', name_en: 'Tao Zhou', sex: 'M', phone: '+86 136-0555-0146' }],
  '孙女士': [{ cn_first: '丽', name_en: 'Li Sun', sex: 'F', language: 'zh' }],
  '吴先生 & 郑女士': [{ cn_first: '杰', name_en: 'Jie Wu', sex: 'M', address: HOME('ZJ', '杭州市', '西湖区演示路 3 号', '310012') },
    { cn_first: '燕', name_en: 'Yan Zheng', sex: 'F', phone: '+86 186-0555-0191', remind: true, remind_lead_min: 90 }],
};

/**
 * 诊所邮件演示数据（事务外跑：用的是真实的发信 / 收信逻辑，走本地发件箱）
 *  - C0077：向诊所要 beta 结果 → 诊所回信带附件，等人归档到"验孕"那一步
 *  - 周期（D045）：问进展 → 诊所回信里有用药说明 → 已解析成打针日历草稿，等人核对导入
 *  - C0123：用药说明已经导入，打针日历有内容
 */
async function seedClinicMail() {
  const aiWas = config.ai.enabled;
  config.ai.enabled = false; // 演示数据用规则解析，不调 AI
  const cs = await one(`SELECT * FROM users WHERE username='cs'`);
  cs.perms = effectivePerms(cs);
  const primary = (org) => org.contacts.find((c) => c.primary && c.email) || org.contacts.find((c) => c.email);
  const orgOf = (id) => one('SELECT * FROM organizations WHERE id=$1', [id]);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
  const backdate = (id, hours) => query(`UPDATE clinic_messages SET created_at = now() - ($2 || ' hours')::interval WHERE id=$1`, [id, String(hours)]);

  const send = async (owner, kind, requested, hoursAgo, personId = null) => {
    const info = await subjectInfo(owner, personId);
    const org = await orgOf(info.clinic_id);
    const c = primary(org);
    const draft = draftMail(kind, { ref: info.ref, patient: info.patient, contact: c.first_name || c.name.split(' ')[0], sender: cs.display_name, docs: requested.map((x) => x.label) });
    const out = await sendClinicMail(undefined, cs, { owner, person_id: personId, to: [c.email], kind, requested, ...draft });
    await backdate(out.id, hoursAgo);
    const rep = simulatedReply({ ...out, requested }, c, today);
    const got = await receiveClinicMail(undefined, { from: `${c.name} <${c.email}>`, to: [`care+${out.ref_token}@meiqilin.com`], subject: `Re: ${out.subject}`, text: rep.body,
      attachments: rep.files.map((f) => ({ filename: f.name, contentType: f.mime, content: Buffer.from(f.content) })) });
    await backdate(got.msg.id, hoursAgo - 20);
    return { out, got, parse: await autoParseIfInstruction(got) };
  };

  const caseOf = (name) => one(`SELECT c.id FROM cases c JOIN clients cl ON cl.id=c.client_id WHERE cl.name_zh=$1 ORDER BY c.id LIMIT 1`, [name]);
  const c077 = await caseOf('陈先生 & 刘先生');
  const beta = await one(`SELECT id FROM steps WHERE case_id=$1 AND step_key='beta' AND status='todo' ORDER BY attempt_no DESC NULLS LAST LIMIT 1`, [c077.id]);
  await send({ case_id: c077.id }, 'request_docs', beta ? [{ step_id: beta.id, label: 'beta 结果', cat: 'pregnancy' }] : [], 30);

  const y = await one(`SELECT y.id FROM donor_cycles y JOIN donor_identities i ON i.donor_id=y.donor_id WHERE i.legal_name='Grace Lin' ORDER BY y.id DESC LIMIT 1`);
  await send({ donor_cycle_id: y.id }, 'progress', [], 26);

  // C0126（吴先生 & 郑女士）：两个人分开做检查。只向诊所要吴先生的精液分析，回信附件等人归到"准爸爸检查（吴先生）"
  const c126 = await caseOf('吴先生 & 郑女士');
  const wu = await one(`SELECT p.id FROM client_people p JOIN cases c ON c.client_id=p.client_id WHERE c.id=$1 AND p.sex='M'`, [c126.id]);
  const dad = await one(`SELECT id FROM steps WHERE case_id=$1 AND step_key='dad_tests'`, [c126.id]);
  await send({ case_id: c126.id }, 'request_docs', [{ step_id: dad.id, label: '精液分析', cat: 'ip_tests' }], 9, wu.id);

  // C0123（冻卵）：促排已经开始，用药说明导入过
  const c123 = await caseOf('王女士');
  const md = (add) => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + add); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
  const p = await parseInstruction(cs, { case_id: c123.id }, { text: [
    `${md(-6)} - ${md(1)}: Follistim 200 IU subcutaneous at 8:00 PM`,
    `${md(-6)} - ${md(1)}: Menopur 75 IU subcutaneous at 8:00 PM`,
    `${md(-2)} - ${md(1)}: Ganirelix 250 mcg subcutaneous at 7:00 AM`,
    `${md(-1)} 7:30 AM: Monitoring ultrasound + bloodwork`,
    `${md(2)} 9:00 PM: Trigger – Ovidrel 250 mcg (exactly 9:00 PM, 36 hours before retrieval)`,
    `${md(4)} 9:00 AM: Egg retrieval (nothing to eat or drink after midnight)`,
  ].join('\n') });
  await tx((q) => importParse(q, cs, p.id, p.result.items));
  await query(`UPDATE med_doses SET status='done', done_at=starts_at, done_by=$2 WHERE case_id=$1 AND starts_at < now()`, [c123.id, cs.id]);
  config.ai.enabled = aiWas;
}

export async function seed() {
  await tx(async (q) => {
    // ───── 员工 ─────
    // 演示账号直接带密码（已开通）；正式环境新员工走邀请链接自己设密码
    const user = (username, [first, last], role, perms = ROLE_DEFAULTS[role] || []) =>
      one(`INSERT INTO users(username, display_name, first_name, last_name, email, role, permissions, password_hash, activated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now()) RETURNING *`,
        [username, displayName(first, last), first, last, `${username}@staff.example.com`, role, perms, hashPassword('meqilin2026')], q);
    const admin = await user('admin', ['Beryl', 'Admin'], 'admin', []);
    const cs = await user('cs', ['小美', '林'], 'cs');
    await user('cs2', ['晓雨', '王'], 'cs', ['step.work', 'client.edit']); // 新来的客服：只开了推进步骤和建客户
    await user('us', ['Amy', 'Chen'], 'ip_coord');

    // ───── 机构（演示名称） ─────
    // since：合作开始日（编号里的日期）
    const org = async (kind, name, city, country = 'US', tz = 'America/Los_Angeles', extra = {}) => {
      const since = new Date(extra.since || '2025-03-02T10:00:00+08:00');
      const addr = extra.addr || null;
      return one(`INSERT INTO organizations(code, kind, name, city, country, timezone, contacts, address, addr, language, website, created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [await nextCode(q, kind === 'clinic' ? 'clinic' : 'org', country, since), kind, name, city, country, tz, JSON.stringify(extra.contacts || []),
          addr ? formatAddress(addr, { withCountry: false }) : null, addr ? JSON.stringify(addr) : null, extra.language || (country === 'MX' ? 'es' : 'en'),
          extra.website || null, since], q);
    };
    // 联系人全部是虚构的演示数据（555 号段、example 域名）
    const contact = (name, title, phone, email, wechat = '', primary = false, extra = {}) => {
      const { prefix, first, last } = splitNameEn(name);
      return { prefix, first_name: first, last_name: last, name, title, phone: normalizePhone(phone), whatsapp: normalizePhone(extra.whatsapp || ''), email, wechat, language: extra.language || '', primary };
    };
    const sd = await org('clinic', 'Coastal Fertility Center', 'San Diego', 'US', 'America/Los_Angeles', {
      since: '2025-03-02T10:00:00+08:00', addr: { country: 'US', line1: '1200 Harbor View Dr', line2: 'Suite 300', city: 'San Diego', state: 'CA', postal: '92101' }, website: 'coastalfertility.example.com',
      contacts: [contact('Jessica Moore', 'IVF 协调护士', '+1 619-555-0142', 'jmoore@coastalfertility.example.com', '', true),
        contact('Dr. Daniel Park', '主治医生', '+1 619-555-0100', 'dpark@coastalfertility.example.com'),
        contact('Linda Wu', '国际病人部（会中文）', '+1 619-555-0187', 'intl@coastalfertility.example.com', 'linda_cfc', false, { whatsapp: '+1 619-555-0187', language: 'zh' })] });
    const la = await org('clinic', 'Pacific Reproductive Clinic', 'Irvine', 'US', 'America/Los_Angeles', {
      since: '2025-05-18T10:00:00+08:00', addr: { country: 'US', line1: '45 Spectrum Center Dr', line2: '', city: 'Irvine', state: 'CA', postal: '92618' }, website: 'pacificrepro.example.com',
      contacts: [contact('Rachel Kim', '病人协调员', '+1 949-555-0123', 'rkim@pacificrepro.example.com', '', true),
        contact('Karen Lopez', '财务', '+1 949-555-0160', 'billing@pacificrepro.example.com')] });
    const tj = await org('clinic', 'Clínica Frontera Fertilidad', 'Tijuana', 'MX', 'America/Tijuana', {
      since: '2025-08-07T10:00:00+08:00', addr: { country: 'MX', line1: 'Blvd. Agua Caliente 10535', line2: 'Piso 4', city: 'Tijuana', state: 'BCN', postal: '22420' },
      website: 'fronterafertilidad.example.com', language: 'es',
      contacts: [contact('María González', '协调员', '+52 664-555-0110', 'mgonzalez@fronterafertilidad.example.com', '', true, { whatsapp: '+52 664-555-0110', language: 'es' })] });
    await org('law', 'Harbor Family Law', 'San Diego');
    await org('sperm_bank', 'West Coast Sperm Bank', 'Los Angeles');
    const eggBank = await org('egg_bank', 'Golden State Egg Bank', 'Sacramento');
    await org('hospital', 'Sharp Mary Birch (演示)', 'San Diego');
    await org('insurance', 'Surrogacy Health Plan (演示)', 'Irvine');
    const agency = await org('surrogacy_agency', 'Sunrise Surrogacy Partners', 'Orange County');

    // ───── 模板 v1 ─────
    for (const t of TEMPLATES) {
      await query(`INSERT INTO workflow_templates(key, version, name, portal, subject, definition) VALUES ($1,1,$2,$3,$4,$5)`,
        [t.key, t.name, t.portal, t.subject, JSON.stringify(t.definition)], q);
    }

    // ───── 帮手 ─────
    const attachDocs = async (step) => {
      const code = step.case_id ? (await one('SELECT code FROM cases WHERE id=$1', [step.case_id], q)).code
        : step.donor_id ? (await one('SELECT code FROM donors WHERE id=$1', [step.donor_id], q)).code
        : (await one('SELECT d.code FROM donor_cycles y JOIN donors d ON d.id=y.donor_id WHERE y.id=$1', [step.donor_cycle_id], q)).code;
      for (const d of step.def.docs || []) {
        const key = `demo/${code}-${step.id}-${d.label}.pdf`;
        await storage.put(key, PLACEHOLDER);
        await query(`INSERT INTO documents(case_id, donor_id, donor_cycle_id, step_id, category, label, file_name, original_name, storage_key, mime, size_bytes, uploaded_by, sensitive)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'application/pdf',$10,$11,$12)`,
          [step.case_id, step.donor_id, step.donor_cycle_id, step.id, d.cat, d.label,
            standardName({ code, category: d.cat, label: d.label, original: 'x.pdf' }), `${d.label}.pdf`, key, PLACEHOLDER.length, cs.id,
            ['identity', 'ip_tests', 'verification', 'medical', 'psych'].includes(d.cat)], q);
        const doc = await one('SELECT id, file_name FROM documents WHERE storage_key=$1', [key], q);
        await query(`INSERT INTO audit_log(user_id, action, entity, entity_id, detail) VALUES ($1,'upload','documents',$2,$3)`,
          [cs.id, doc.id, JSON.stringify({ file_name: doc.file_name, step_id: step.id })], q);
      }
    };
    const col = { case: 'case_id', donor: 'donor_id', cycle: 'donor_cycle_id' };
    /** 依次完成步骤（跳过镜像），直到 untilKey（含）。betas: 验孕结果依次取。 */
    const advance = async (subject, id, untilKey, betas = []) => {
      for (;;) {
        const s = await one(`SELECT * FROM steps WHERE ${col[subject]}=$1 AND status='todo' AND mirror_of IS NULL ORDER BY COALESCE(attempt_no,1), seq LIMIT 1`, [id], q);
        if (!s) return;
        await attachDocs(s);
        await completeStep(q, cs, s.id, { outcome: s.def.outcome === 'beta' ? betas.shift() : undefined });
        if (s.step_key === untilKey && !(s.def.outcome === 'beta' && betas.length)) return;
      }
    };
    let clientNo = 120;
    const newCase = async ({ name, type, settings, clinic, opened, owner = cs }) => {
      const n = clientNo++;
      const at = day(-opened, 11);
      // 联系方式都是虚构的（手机号 555 段、example 邮箱）
      const info = CLIENT_INFO[name] || {};
      const client = await one(`INSERT INTO clients(code, name_zh, name_en, country, language, wechat, phone, email, source, notes, owner_id, created_at)
        VALUES ($1,$2,$3,$4,'zh',$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [await nextCode(q, 'client', info.country || 'CN', at), name, info.en || null, info.country || 'CN', `wx_${n}`, normalizePhone(info.phone), info.email || null,
          info.source || '网站', info.notes || null, owner.id, at], q);
      // 家庭成员：第一个人用家庭的电话和微信
      const names = name.split(/ & /);
      for (const [i, extra] of (PEOPLE[name] || names.map(() => ({}))).entries()) {
        const [first, ...rest] = String(extra.name_en || '').split(' ');
        await query(`INSERT INTO client_people(client_id, sort, sex, name_zh, name_en, cn_last, cn_first, en_first, en_last, wechat, phone, whatsapp, address, language, remind, remind_lead_min)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
          [client.id, i + 1, extra.sex || null, names[i], extra.name_en || null, surnameFromTitle(names[i]), extra.cn_first || null, first || null, rest.join(' ') || null,
            i === 0 ? `wx_${n}` : `wx_${n}_${i + 1}`, normalizePhone(i === 0 ? info.phone : extra.phone), normalizePhone(extra.whatsapp),
            extra.address ? JSON.stringify(extra.address) : null, extra.language || 'zh', Boolean(extra.remind), extra.remind_lead_min || 60], q);
      }
      const t = await latestTemplate(type, q);
      const c = await one(`INSERT INTO cases(code, client_id, case_type, template_id, settings, clinic_id, owner_id, current_stage, opened_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,'consult',$8) RETURNING *`,
        [await nextCode(q, 'case', settings.country || 'US', at), client.id, type, t.id, JSON.stringify(settings), clinic.id, owner.id, at], q);
      await instantiate(q, { subject: 'case', id: c.id, template: t, settings });
      return c;
    };
    let donorPhone = 100;
    const newDonor = async ({ kind = 'egg', name, region, profile, fee, created = 30 }) => {
      const at = day(-created, 10);
      const d = await one(`INSERT INTO donors(code, kind, region, profile, fee_cents, owner_id, country, language, created_at) VALUES ($1,$2,$3,$4,$5,$6,'US','en',$7) RETURNING *`,
        [await nextCode(q, 'donor', 'US', at), kind, region, JSON.stringify(profile), fee || null, cs.id, at], q);
      const [first, last] = name.split(' ');
      const phone = `+1 213555${String(donorPhone++).padStart(4, '0')}`;
      await query(`INSERT INTO donor_identities(donor_id, legal_name, first_name, last_name, phone, whatsapp, email, addr, address) VALUES ($1,$2,$3,$4,$5,$5,'demo@example.com',$6,$7)`,
        [d.id, name, first, last, phone, JSON.stringify({ country: 'US', line1: '100 Sample St', line2: '', city: 'Los Angeles', state: region || 'CA', postal: '90012' }),
          '100 Sample St, Los Angeles'], q);
      await instantiate(q, { subject: 'donor', id: d.id, template: await latestTemplate('donor_onboarding', q) });
      return d;
    };
    const surrogate = async (code, profile) =>
      one(`INSERT INTO surrogates(code, source_org_id, profile) VALUES ($1,$2,$3) RETURNING *`, [code, agency.id, JSON.stringify(profile)], q);

    // ───── 捐献者 ─────
    const d031 = await newDonor({ created: 410, name: 'Emily Ross', region: 'CA', fee: 1500000, profile: { age: 26, height_cm: 168, blood: 'O+', education: '本科 · 心理学', ethnicity: '东亚裔', amh: 4.1, eyes: '棕', hair: '黑' } });
    const d045 = await newDonor({ created: 160, name: 'Grace Lin', region: 'CA', fee: 1800000, profile: { age: 24, height_cm: 165, blood: 'A+', education: '硕士 · 计算机', ethnicity: '东亚裔', amh: 5.3, eyes: '棕', hair: '黑' } });
    const d052 = await newDonor({ created: 120, name: 'Sophia Wong', region: 'WA', fee: 1600000, profile: { age: 27, height_cm: 170, blood: 'B+', education: '本科 · 护理', ethnicity: '东亚裔', amh: 3.6, eyes: '棕', hair: '黑' } });
    const d053 = await newDonor({ created: 120, name: 'Hannah Kim', region: 'TX', fee: 1400000, profile: { age: 25, height_cm: 162, blood: 'O+', education: '本科 · 会计', ethnicity: '东亚裔 / 白人', amh: 4.8, eyes: '褐', hair: '棕', bio: 'I grew up in Texas in a big, loud family and work as a staff accountant. I like hiking, baking for friends and learning Korean. I want to help another family feel the joy mine gave me.' } });
    const d054 = await newDonor({ created: 40, name: 'Mia Tran', region: 'CA', profile: { age: 23, height_cm: 166, blood: 'A-', education: '本科在读 · 生物', ethnicity: '东亚裔' } });
    const d055 = await newDonor({ created: 12, name: 'Chloe Zhou', region: 'NV', profile: { age: 29, height_cm: 160, education: '硕士 · 教育', ethnicity: '东亚裔' } });
    const d056 = await newDonor({ created: 3, name: 'Olivia Park', region: 'CA', profile: { age: 22, height_cm: 171, ethnicity: '东南亚裔' } });
    const d057 = await newDonor({ created: 200, kind: 'sperm', name: 'Daniel Ho', region: 'CA', profile: { age: 28, height_cm: 182, blood: 'O+', education: '博士 · 工程', ethnicity: '东亚裔', motility: '62%', count: '85M/mL' } });

    // 客户网站捐卵者库里能看到的几位（示例数据：自我介绍是演示用的虚构内容）
    const d058 = await newDonor({ created: 90, name: 'Ava Chen', region: 'CA', fee: 1700000, profile: { age: 26, height_cm: 167, blood: 'A+', education: '硕士 · 公共卫生', ethnicity: '东亚裔', eyes: '棕', hair: '黑', amh: 4.4,
      bio: 'I work in community health and recently finished my master\'s degree. Weekends are for swimming, reading and cooking with my mom. Being a donor feels like a meaningful way to give back.' } });
    const d059 = await newDonor({ created: 85, name: 'Lily Nguyen', region: 'CA', fee: 1500000, profile: { age: 24, height_cm: 160, blood: 'O+', education: '本科 · 生物', ethnicity: '东南亚裔', eyes: '棕', hair: '黑', amh: 5.1,
      bio: 'Biology graduate working in a research lab. I love plants, long drives and painting. Science made me curious about IVF, and I\'d like to help someone start their family.' } });
    const d060 = await newDonor({ created: 70, name: 'Rachel Wu', region: 'WA', fee: 1600000, profile: { age: 28, height_cm: 172, blood: 'B+', education: '本科 · 传媒', ethnicity: '东亚裔', eyes: '棕', hair: '深棕', amh: 3.9,
      bio: 'I\'m a marketing coordinator and a former college volleyball player. I\'m calm, organized and close to my two younger sisters.' } });
    const d061 = await newDonor({ created: 60, name: 'Nina Lee', region: 'NV', fee: 1400000, profile: { age: 23, height_cm: 164, blood: 'AB+', education: '本科在读 · 艺术', ethnicity: '东亚裔 / 白人', eyes: '褐', hair: '棕', amh: 6.0,
      bio: 'Art student who loves ceramics, music festivals and my rescue dog. I\'m healthy, upbeat and happy to answer any questions you have.' } });
    // 客户门户捐精者库里的几位（示例数据：自我介绍是演示用的虚构内容）
    const d062 = await newDonor({ created: 120, kind: 'sperm', name: 'Kevin Lam', region: 'CA', profile: { age: 27, height_cm: 178, weight_kg: 72, blood: 'A+', education: '硕士 · 计算机', ethnicity: '东亚裔', eyes: '棕', hair: '黑', motility: '58%', open_id: '愿意', count: '70M/mL',
      bio: 'Software engineer who grew up in a big family. I run, cook for friends and volunteer teaching coding to kids. I\'d like to help a family the way others helped mine.' } });
    const d063 = await newDonor({ created: 75, kind: 'sperm', name: 'Marco Diaz', region: 'TX', profile: { age: 30, height_cm: 183, weight_kg: 80, blood: 'O+', education: '本科 · 金融', ethnicity: '白人', eyes: '褐', hair: '深棕', motility: '65%', open_id: '还没决定', count: '92M/mL',
      bio: 'Financial analyst, amateur guitarist and proud uncle of four. I\'m healthy, easygoing and open to answering questions through the program.' } });
    await query('UPDATE donors SET proven=true, cycles_done=1 WHERE id=$1', [d060.id], q);
    await query('UPDATE donors SET proven=true, cycles_done=2 WHERE id=$1', [d062.id], q);
    for (const d of [d031, d045, d052, d053, d057, d058, d059, d060, d061, d062, d063]) await advance('donor', d.id, 'benefits');
    await advance('donor', d054.id, 'interview');
    await advance('donor', d055.id, 'prescreen');

    // ───── 客户案例 ─────
    const c077 = await newCase({ opened: 380, name: '陈先生 & 刘先生', type: 'donor_egg_surrogacy', settings: { sperm_source: 'partner', country: 'US' }, clinic: sd });
    const c098 = await newCase({ opened: 240, name: '张先生 & 李女士', type: 'own_egg_surrogacy', settings: { sperm_source: 'partner', country: 'US' }, clinic: la });
    const c123 = await newCase({ opened: 45, name: '王女士', type: 'freeze', settings: { country: 'US' }, clinic: sd });
    const c124 = await newCase({ opened: 45, name: '赵女士 & 周先生', type: 'donor_egg_surrogacy', settings: { sperm_source: 'partner', country: 'US' }, clinic: sd });
    const c125 = await newCase({ opened: 21, name: '孙女士', type: 'own_egg_surrogacy', settings: { sperm_source: 'donor', country: 'MX' }, clinic: tj });
    const c126 = await newCase({ opened: 2, name: '吴先生 & 郑女士', type: 'own_egg_surrogacy', settings: { sperm_source: 'partner', country: 'US' }, clinic: la });

    // C0077 捐卵 + 代孕：用了 D031（周期已结清），第 1 次移植阴性，现在第 2 次移植等验孕
    await advance('case', c077.id, 'donor_choose');
    const y077 = await createCycleForCase(q, cs, c077.id, d031.id, { travel: 'yes' });
    await advance('case', c077.id, 'egg_payment_2');
    await advance('cycle', y077.id, 'egg_settle');
    await query(`INSERT INTO embryo_batches(case_id, donor_cycle_id, retrieved_on, eggs_retrieved, eggs_mature, embryos_day5, pgt_normal, frozen, remaining)
                 VALUES ($1,$2,$3,22,18,9,5,5,4)`, [c077.id, y077.id, dateOnly(-150)], q);
    const s077 = await surrogate('S012', { age: 31, state: 'CA', deliveries: 2, bmi: 24, notes: '曾成功代孕 1 次' });
    await query(`INSERT INTO case_surrogate_matches(case_id, surrogate_id, status, matched_on) VALUES ($1,$2,'Matched',$3)`, [c077.id, s077.id, dateOnly(-120)], q);
    await advance('case', c077.id, 'beta', ['negative']);
    await advance('case', c077.id, 'transfer');
    await query(`INSERT INTO trust_entries(case_id, entry_on, kind, amount_cents, memo) VALUES
      ($1,$2,'deposit',9500000,'代孕信托入账'), ($1,$3,'disbursement',1500000,'捐卵补偿（'||$6||' 结清）'),
      ($1,$4,'disbursement',650000,'代母补偿 · 移植津贴'), ($1,$5,'disbursement',120000,'代母保险')`,
      [c077.id, dateOnly(-130), dateOnly(-110), dateOnly(-60), dateOnly(-100), d031.code], q);

    // C0098 自卵 + 代孕：胚胎已冻，选好代母，第 1 期待付（逾期）
    await advance('case', c098.id, 'gc_select');
    const s098 = await surrogate('S015', { age: 29, state: 'CA', deliveries: 1, bmi: 23 });
    await query(`INSERT INTO case_surrogate_matches(case_id, surrogate_id, status) VALUES ($1,$2,'Proposed')`, [c098.id, s098.id], q);
    await query(`INSERT INTO embryo_batches(case_id, retrieved_on, eggs_retrieved, eggs_mature, embryos_day5, pgt_normal, frozen, remaining)
                 VALUES ($1,$2,14,11,6,3,3,3)`, [c098.id, dateOnly(-40)], q);

    // C0123 冻卵：促排中，这周取卵
    await advance('case', c123.id, 'trip');

    // C0124 捐卵 + 代孕：刚选定 D045，捐献者在筛查
    await advance('case', c124.id, 'donor_choose');
    const y124 = await createCycleForCase(q, cs, c124.id, d045.id, { travel: 'yes' });
    await advance('cycle', y124.id, 'match_confirm');

    // C0125 自卵 + 捐精（墨西哥）：检查阶段
    await advance('case', c125.id, 'mom_tests');
    // C0126：刚咨询
    await advance('case', c126.id, 'consult_call');

    // 蛋库周期：D052 配给蛋库
    const eggT = await latestTemplate('egg_cycle', q);
    const yb = await one(`INSERT INTO donor_cycles(code, donor_id, kind, template_id, match_target, bank_org_id, settings, clinic_id)
      VALUES ($5,$1,'egg',$2,'bank',$3,'{"match_target":"bank","travel":"no"}',$4) RETURNING *`, [d052.id, eggT.id, eggBank.id, sd.id, await nextCode(q, 'cycle', 'US')], q);
    await instantiate(q, { subject: 'donor_cycle', id: yb.id, template: eggT, settings: yb.settings });
    await advance('cycle', yb.id, 'legal');

    // 捐精：D057 一批在隔离
    const spT = await latestTemplate('sperm_cycle', q);
    const ys = await one(`INSERT INTO donor_cycles(code, donor_id, kind, template_id, match_target, settings, clinic_id, status)
      VALUES ($4,$1,'sperm',$2,'stock','{}',$3,'Proposed') RETURNING *`, [d057.id, spT.id, sd.id, await nextCode(q, 'cycle', 'US')], q);
    await instantiate(q, { subject: 'donor_cycle', id: ys.id, template: spT });
    await advance('cycle', ys.id, 'collections');
    await query(`INSERT INTO sperm_lots(donor_cycle_id, collected_on, vials, status) VALUES ($1,$2,6,'quarantine'),($1,$3,8,'quarantine'),($1,$4,5,'quarantine')`,
      [ys.id, dateOnly(-75), dateOnly(-68), dateOnly(-61)], q);

    // 让演示的"夜间更新"只显示最近几条：之前的日志都挪到 5 天前
    await query(`UPDATE audit_log SET at = now() - interval '5 days'`, [], q);
    await query(`UPDATE steps SET done_at = now() - interval '5 days' WHERE done_at IS NOT NULL`, [], q);
    await query(`UPDATE documents SET uploaded_at = now() - interval '5 days'`, [], q);

    // ───── 最近发生的事（显示在工作台） ─────
    await advance('cycle', y124.id, 'medical');       // 捐献者团队完成医疗筛查
    await advance('case', c124.id, 'egg_payment_2');   // 客户付了捐卵第 2 期 → 同步到捐献周期
    const mon = await one(`SELECT * FROM steps WHERE case_id=$1 AND step_key='monitoring'`, [c123.id], q);
    await attachDocs(mon);                            // 诊所发来监测结果，已上传，还没勾完成
    await query(`UPDATE audit_log SET at = now() - interval '7 hours' WHERE at > now() - interval '1 minute'`, [], q);
    await query(`UPDATE documents SET uploaded_at = now() - interval '7 hours' WHERE uploaded_at > now() - interval '1 minute'`, [], q);

    // ───── 截止日：每个对象的前两个待办 ─────
    const plan = [
      [c123.id, 'case', [-0.3, 2]], [c098.id, 'case', [-2, 3]], [c077.id, 'case', [0, 5]], [c124.id, 'case', [1, 6]],
      [c125.id, 'case', [-1, 4]], [c126.id, 'case', [0, 2]],
      [y124.id, 'cycle', [0, 3]], [yb.id, 'cycle', [1, 4]], [ys.id, 'cycle', [12, 20]],
      [d054.id, 'donor', [0, 3]], [d055.id, 'donor', [-1, 2]], [d056.id, 'donor', [0, 1]],
    ];
    for (const [id, subject, offs] of plan) {
      const todo = await many(`SELECT id FROM steps WHERE ${col[subject]}=$1 AND status='todo' AND mirror_of IS NULL ORDER BY COALESCE(attempt_no,1), seq LIMIT $2`, [id, offs.length], q);
      for (let i = 0; i < todo.length; i++) await query('UPDATE steps SET due_at=$2 WHERE id=$1', [todo[i].id, day(offs[i])], q);
    }

    // ───── 日程、付款、行程 ─────
    const appt = (o) => query(`INSERT INTO appointments(case_id, donor_cycle_id, kind, title, starts_at, timezone, org_id, key_day) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [o.case_id || null, o.cycle_id || null, o.kind, o.title, o.at, o.tz || 'America/Los_Angeles', o.org || sd.id, Boolean(o.key)], q);
    // 当地时间 = 北京时间 - 16 小时（太平洋时间冬令时）
    await appt({ case_id: c123.id, kind: 'ultrasound', title: 'B 超监测', at: day(1, 1) });           // 当地前一天 09:00
    await appt({ case_id: c123.id, kind: 'ultrasound', title: 'B 超监测', at: day(3, 1) });
    await appt({ case_id: c123.id, kind: 'retrieval', title: '取卵', at: day(4, 0), key: true });       // 当地 08:00
    await appt({ case_id: c077.id, kind: 'beta', title: '第 2 次移植 · 验孕 beta', at: day(5, 2) });
    await appt({ cycle_id: y124.id, kind: 'injection', title: '首针（视频待上传）', at: day(8, 3) });
    await appt({ cycle_id: y124.id, kind: 'ultrasound', title: '捐献者 B 超', at: day(2, 23.5) });
    await appt({ case_id: c098.id, kind: 'call', title: '和代母方匹配通话', at: day(2, 10), tz: 'Asia/Shanghai' });
    await appt({ case_id: c125.id, kind: 'ultrasound', title: '准妈妈面诊复查', at: day(6, 2), tz: 'America/Tijuana', org: tj.id });

    await query(`INSERT INTO payments(case_id, direction, item, installment_no, label, amount_cents, due_on, paid_on) VALUES
      ($1,'in','service',1,'服务费第 1 期',1500000,$4,$4),
      ($1,'in','surrogacy',1,'代孕第 1 期',4500000,$5,NULL),
      ($2,'in','monthly',3,'代孕月付 · 第 3 个月',100000,$6,NULL),
      ($3,'in','egg_donation',2,'捐卵第 2 期',1800000,$7,$7)`,
      [c098.id, c077.id, c124.id, dateOnly(-60), dateOnly(-2), dateOnly(4), dateOnly(-0.2)], q);
    await query(`INSERT INTO payments(donor_cycle_id, direction, item, label, amount_cents, due_on) VALUES
      ($1,'out','reimbursement','捐献者交通报销',38000,$2)`, [y124.id, dateOnly(3)], q);
    await query(`INSERT INTO travel(donor_cycle_id, traveler, kind, depart_on, return_on, confirmation) VALUES ($1,'捐献者 '||$4,'flight',$2,$3,'AS-1182')`,
      [y124.id, dateOnly(9), dateOnly(13), d045.code], q);
    await query(`INSERT INTO travel(case_id, traveler, kind, depart_on, return_on, confirmation) VALUES ($1,'王女士','flight',$2,$3,'UA-858')`,
      [c123.id, dateOnly(-5), dateOnly(7)], q);
    // 心理评估有效期（1 年）：演示一个快到期的
    await query(`UPDATE documents SET expires_on=$2 WHERE donor_cycle_id=$1 AND label='心理报告'`, [y077.id, dateOnly(3)], q);

    // ───── 沟通记录 ─────
    const comm = (o) => query(`INSERT INTO communications(case_id, donor_cycle_id, channel, counterparty, summary_zh, needs_followup, followup_on, occurred_at, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [o.case_id || null, o.cycle_id || null, o.ch, o.cp, o.text, Boolean(o.fu), o.fu || null, o.at || new Date(), cs.id], q);
    await comm({ case_id: c123.id, ch: 'wechat', cp: 'client', text: '王女士确认周四到圣地亚哥，酒店已订好；提醒她晚上 9 点打夜针。', at: day(-1, 21) });
    await comm({ case_id: c123.id, ch: 'email', cp: 'clinic', text: '诊所发来最新监测结果：右侧 8 个、左侧 7 个卵泡，E2 1850，按原计划周四取卵。', at: day(0, 2) });
    await comm({ case_id: c098.id, ch: 'whatsapp', cp: 'surrogate_side', text: 'Sunrise 确认 S015 愿意匹配，等客户付代孕第 1 期后安排见面。', fu: dateOnly(1), at: day(-2, 3) });
    await comm({ case_id: c077.id, ch: 'phone', cp: 'client', text: '陈先生询问第 2 次移植后的注意事项，已转告代母方；下周验孕后再沟通。', at: day(-3, 20) });
    await comm({ cycle_id: y124.id, ch: 'whatsapp', cp: 'donor', text: `${d045.code} 已完成全部抽血，心理评估约在下周二。`, at: day(0, 1) });

    await query(`UPDATE cases SET key_dates = jsonb_build_object('retrieval', $2::text) WHERE id=$1`, [c123.id, dateOnly(4)], q);
    await query(`UPDATE cases SET key_dates = jsonb_build_object('beta', $2::text) WHERE id=$1`, [c077.id, dateOnly(5)], q);
    await query(`UPDATE cases SET status='Lead' WHERE id=$1`, [c126.id], q);
    // 捐献者 ↔ 对接诊所（体检、取卵在哪家做）
    await query(`UPDATE donors SET clinic_id=$1 WHERE id = ANY($2::bigint[])`, [sd.id, [d031.id, d045.id, d052.id, d053.id]], q);
    await query(`UPDATE donors SET clinic_id=$1 WHERE clinic_id IS NULL`, [la.id], q);
    void admin;
  });
  await seedClinicMail();
  // 多语言：主要语言放第一个；几条演示数据会两种语言
  for (const t of ['clients', 'client_people', 'donors', 'organizations']) await query(`UPDATE ${t} SET languages=ARRAY[language] WHERE languages='{}' AND language IS NOT NULL`);
  await query(`UPDATE organizations SET contacts = (SELECT COALESCE(jsonb_agg(c || jsonb_build_object('languages',
    CASE WHEN COALESCE(c->>'language','') = '' THEN '[]'::jsonb ELSE jsonb_build_array(c->>'language') END)), '[]'::jsonb) FROM jsonb_array_elements(contacts) c)`);
  await query(`UPDATE client_people SET languages='{zh,en}' WHERE id IN (SELECT id FROM client_people WHERE language='zh' ORDER BY id LIMIT 2)`);
  await query(`UPDATE clients SET languages='{zh,en}' WHERE id = (SELECT client_id FROM client_people WHERE languages='{zh,en}' ORDER BY id LIMIT 1)`);
  await query(`UPDATE donors SET languages='{en,es}' WHERE id IN (SELECT id FROM donors ORDER BY id LIMIT 3 OFFSET 1)`);
  await query(`UPDATE organizations SET languages='{es,en}' WHERE country='MX'`);
  // 从 美麒麟招募网站进来的捐献者：带上那边的申请 id 和状态（和招募漏斗的位置对得上）
  await query(`UPDATE donors SET recruit_application_id = 'recruit-demo-' || id, recruit_synced_at = now(),
    recruit_status = CASE funnel_stage WHEN 'lead' THEN 'new' WHEN 'prescreen' THEN 'contacted' WHEN 'application' THEN 'full_app_submitted'
      WHEN 'interview' THEN 'screening' WHEN 'aspirant' THEN 'screening' ELSE CASE status WHEN 'Active Donor' THEN 'matched' ELSE 'active' END END
    WHERE kind = 'egg'`);
  // 客户网站上的咨询（约会议）：员工"咨询"里能看到、转成客户
  {
    const { saveInquiry, freeSlots } = await import('../routes/inquiries.js');
    const open = await freeSlots();
    const asked = await query(`SELECT code FROM donors WHERE listed AND status='Candidate' ORDER BY code LIMIT 1`);
    const at = (days, hourBj) => { const d = new Date(Date.now() + days * 86400_000); d.setUTCHours(hourBj - 8, 0, 0, 0); return d.toISOString(); };
    const asks = [
      { name_zh: '周雨', en_first: 'Yu', en_last: 'Zhou', sex: 'F', country: 'CN', languages: ['zh'], wechat: 'zhouyu_demo', email: 'zhouyu@example.test', services: ['donor_egg_surrogacy'],
        about: { age: 41, ivf_before: 'yes', frozen: 'none', start: '3m', note: '国内做过两次试管没成功，想了解捐卵加代孕的流程和时间。' },
        meeting: { method: 'wechat', timezone: 'Asia/Shanghai', slots: [], any_time: false, topic: '捐卵 + 代孕流程和费用' }, lang: 'zh', slot_at: open[6] || null, donor: asked.rows?.[0]?.code },
      { en_first: 'Hannah', en_last: 'Brooks', sex: 'F', country: 'US', languages: ['en'], email: 'hannah.brooks@example.test', phone: '+1 619 555 0142', services: ['freeze', 'consult'],
        about: { age: 34, ivf_before: 'no', frozen: 'none', start: '6m' },
        meeting: { method: 'zoom', timezone: 'America/Los_Angeles', slots: [at(4, 2)], any_time: true, topic: 'Egg freezing timeline' }, lang: 'en' },
      { en_first: 'Lucía', en_last: 'Ramírez', sex: 'F', country: 'MX', languages: ['es', 'en'], whatsapp: '+52 664 555 0199', services: ['own_egg_surrogacy'], status: 'contacted',
        about: { age: 37, ivf_before: 'yes', frozen: 'embryos', start: 'asap', note: 'Tengo 3 embriones congelados en Tijuana.' },
        meeting: { method: 'phone', timezone: 'America/Tijuana', slots: [], any_time: true, topic: 'Gestación subrogada con mis embriones' }, lang: 'es' },
    ];
    for (const a of asks) {
      const { status, donor, ...x } = a;
      if (donor) x.about = { ...x.about, donor };
      const r = await saveInquiry(undefined, { ...x, source: 'site' });
      if (status) await query('UPDATE inquiries SET status=$2, staff_note=$3 WHERE id=$1', [r.id, status, 'WhatsApp 联系上了，等她发胚胎报告']);
    }
  }
  // 客户在门户捐卵者库里收藏的（家庭共用），员工"捐献者目录"里能看到
  await query(`INSERT INTO client_donor_favorites(client_id, donor_id, added_by)
    SELECT p.client_id, d.id, p.id FROM (SELECT client_id, id FROM client_people ORDER BY client_id, sort LIMIT 1) p
    CROSS JOIN (SELECT id FROM donors WHERE listed AND status='Candidate' AND kind='egg' ORDER BY proven DESC, code LIMIT 2) d ON CONFLICT DO NOTHING`);
  console.log('[seed] demo data ready · 登录：cs / meqilin2026（国内客服）  admin / meqilin2026（管理员）');
}

// 直接运行：node src/db/seed.js --reset
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--reset') && !config.databaseUrl) fs.rmSync(config.dataDir, { recursive: true, force: true });
  await migrate();
  await seed();
  await close();
  void path;
}
