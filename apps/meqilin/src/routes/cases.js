// ivf 门户：客户、案例、步骤、文件、沟通记录、选捐献者。
import { Router } from 'express';
import multer from 'multer';
import { one, many, tx, query } from '../db/index.js';
import { requirePerm, can } from '../auth.js';
import { completeStep, markNA, instantiate, latestTemplate, createCycleForCase, WorkflowError } from '../domain/workflow.js';
import { loadSteps, summarize } from '../domain/steps-view.js';
import { saveDocument, storage, logAccess, stepPerson } from '../domain/documents.js';
import { audit } from '../domain/audit.js';
import { CASE_TYPES } from '../../public/js/categories.js';
import { PEOPLE_SQL, viewPeople, normalizePerson } from './clients.js';
import { nextCode } from '../domain/codes.js';
import { countryCode } from '../../public/js/intl.js';
import { langPair } from '../../public/js/validate.js';

export const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

// ───────── 案例看板 / 列表 ─────────
router.get('/cases', async (req, res) => {
  const { type, status, q } = req.query;
  const rows = await many(
    `SELECT c.id, c.code, c.case_type, c.status, c.current_stage, c.settings, c.key_dates, c.opened_at,
            cl.name_zh AS client_name, o.name AS clinic, u.display_name AS owner,
            (SELECT count(*) FROM steps s WHERE s.case_id=c.id AND s.status<>'todo')::int AS done,
            (SELECT count(*) FROM steps s WHERE s.case_id=c.id)::int AS total,
            (SELECT min(s.due_at) FROM steps s WHERE s.case_id=c.id AND s.status='todo') AS next_due,
            (SELECT s.name FROM steps s WHERE s.case_id=c.id AND s.status='todo' ORDER BY COALESCE(s.attempt_no,1), s.seq LIMIT 1) AS next_step
     FROM cases c JOIN clients cl ON cl.id=c.client_id
     LEFT JOIN organizations o ON o.id=c.clinic_id LEFT JOIN users u ON u.id=c.owner_id
     WHERE ($1::text IS NULL OR c.case_type=$1) AND ($2::text IS NULL OR c.status=$2)
       AND ($3::text IS NULL OR c.code ILIKE '%'||$3||'%' OR cl.name_zh ILIKE '%'||$3||'%')
     ORDER BY c.code`, [type || null, status || null, q || null]);
  res.json(rows);
});

// ───────── 新建客户 + 案例 ─────────
router.post('/cases', requirePerm('client.edit'), async (req, res) => {
  const out = await createCase(req.body || {}, req.user);
  if (out.error) return res.status(400).json({ error: out.error });
  res.json(out.case);
});

/** 建案例（新家庭顺便建客户和家庭成员）。q 给了就在同一个事务里做（咨询转客户要一起写）。返回 { case } 或 { error } */
export async function createCase(body, user, q0 = null) {
  const { source, case_type, settings = {}, clinic_id, client_id } = body;
  if (!CASE_TYPES[case_type]) return { error: '请选案例类型' };
  // 新家庭：people = 家庭成员（一人或两人，各自的称呼、联系方式）；老客户再开一个案例：传 client_id
  const people = [];
  if (!client_id) {
    const raw = Array.isArray(body.people) && body.people.length ? body.people
      : String(body.name_zh || '').split(/\s*&\s*/).filter(Boolean).map((n, i) => ({ name_zh: n, ...(i === 0 ? { wechat: body.wechat, phone: body.phone, email: body.email } : {}) }));
    for (const p of raw.filter((x) => String(x.name_zh || '').trim())) {
      const { person, error } = normalizePerson(p, true, countryCode(body.country) || 'CN');
      if (error) return { error };
      people.push(person);
    }
    if (!people.length) return { error: '至少填一位家庭成员的称呼' };
  }
  const run = async (q) => {
    let client;
    if (client_id) {
      client = await one('SELECT * FROM clients WHERE id=$1', [Number(client_id)], q);
      if (!client) throw new WorkflowError('客户不存在');
    } else {
      const familyName = String(body.family_name || '').trim() || people.map((p) => p.name_zh).join(' & ');
      const country = countryCode(body.country) || people.find((p) => p.address)?.address.country || 'CN';
      const { language, languages } = langPair(body, 'zh');
      client = await one(
        `INSERT INTO clients(code, name_zh, name_en, country, language, languages, source, owner_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [await nextCode(q, 'client', country), familyName, people.map((p) => p.name_en).filter(Boolean).join(' & ') || null, country, language, languages, source || null, user.id], q);
      for (const [i, p] of people.entries()) {
        if (p.address) p.address = JSON.stringify(p.address);
        const cols = Object.keys(p);
        await query(`INSERT INTO client_people(client_id, sort, ${cols.join(', ')}) VALUES ($1,$2,${cols.map((_, j) => `$${j + 3}`).join(', ')})`,
          [client.id, i + 1, ...cols.map((k) => p[k])], q);
      }
    }
    const template = await latestTemplate(case_type, q);
    const clinic = clinic_id ? await one('SELECT country FROM organizations WHERE id=$1', [clinic_id], q) : null;
    const code = await nextCode(q, 'case', settings.country || clinic?.country || 'US');
    const created = await one(
      `INSERT INTO cases(code, client_id, case_type, template_id, settings, clinic_id, owner_id, current_stage)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'consult') RETURNING *`,
      [code, client.id, case_type, template.id, JSON.stringify(settings), clinic_id || null, user.id], q);
    await instantiate(q, { subject: 'case', id: created.id, template, settings });
    await audit(q, user.id, 'create', 'cases', created.id, { code: created.code, case_type });
    return created;
  };
  return { case: q0 ? await run(q0) : await tx(run) };
}

// ───────── 案例详情 ─────────
router.get('/cases/:id', async (req, res) => {
  const id = Number(req.params.id);
  const c = await one(
    `SELECT c.*, cl.code AS client_code, cl.name_zh, cl.name_en, cl.source, ${PEOPLE_SQL} AS people,
            o.name AS clinic, o.timezone AS clinic_tz, o.contacts AS clinic_contacts, u.display_name AS owner, t.name AS template_name, t.version AS template_version
     FROM cases c JOIN clients cl ON cl.id=c.client_id LEFT JOIN organizations o ON o.id=c.clinic_id
     LEFT JOIN users u ON u.id=c.owner_id JOIN workflow_templates t ON t.id=c.template_id WHERE c.id=$1`, [id]);
  if (!c) return res.status(404).json({ error: '案例不存在' });
  c.people = viewPeople(req.user, c.people);
  const template = await one('SELECT definition FROM workflow_templates WHERE id=$1', [c.template_id]);
  const steps = await loadSteps('case', id);
  const [docs, comms, payments, trust, cycles, surrogates, batches, attempts, appts, clearances] = await Promise.all([
    many(`SELECT d.*, s.name AS step_name FROM documents d LEFT JOIN steps s ON s.id=d.step_id WHERE d.case_id=$1 ORDER BY d.uploaded_at DESC`, [id]),
    many(`SELECT m.*, u.display_name AS by_name, s.name AS step_name FROM communications m LEFT JOIN users u ON u.id=m.created_by
          LEFT JOIN steps s ON s.id=m.step_id WHERE m.case_id=$1 ORDER BY m.occurred_at DESC`, [id]),
    many(`SELECT * FROM payments WHERE case_id=$1 ORDER BY due_on NULLS LAST`, [id]),
    many(`SELECT * FROM trust_entries WHERE case_id=$1 ORDER BY entry_on, id`, [id]),
    // 隐私：只给捐献者编号和去身份化资料，不查 donor_identities
    many(`SELECT y.id, y.code, y.status, y.key_dates, d.code AS donor_code, d.profile, d.proven, d.cycles_done,
                 (SELECT s.name FROM steps s WHERE s.donor_cycle_id=y.id AND s.status='todo' ORDER BY s.seq LIMIT 1) AS next_step
          FROM donor_cycles y JOIN donors d ON d.id=y.donor_id WHERE y.case_id=$1 ORDER BY y.id DESC`, [id]),
    many(`SELECT m.*, s.code, s.profile, o.name AS source FROM case_surrogate_matches m JOIN surrogates s ON s.id=m.surrogate_id
          LEFT JOIN organizations o ON o.id=s.source_org_id WHERE m.case_id=$1 ORDER BY m.id DESC`, [id]),
    many(`SELECT * FROM embryo_batches WHERE case_id=$1 ORDER BY retrieved_on`, [id]),
    many(`SELECT * FROM transfer_attempts WHERE case_id=$1 ORDER BY attempt_no`, [id]),
    many(`SELECT * FROM appointments WHERE case_id=$1 ORDER BY starts_at`, [id]),
    many(`SELECT kind, result, decided_on, valid_until FROM clearances WHERE case_id=$1`, [id]),
  ]);
  const counts = await one(`SELECT (SELECT count(*)::int FROM clinic_messages WHERE case_id=$1) AS mail_count,
    (SELECT count(*)::int FROM med_doses WHERE case_id=$1) AS dose_count`, [id]);
  const balance = trust.reduce((n, t) => n + (t.kind === 'deposit' ? t.amount_cents : -t.amount_cents), 0);
  res.json({ case: c, stages: template.definition.stages, settingsDef: template.definition.settings,
    steps, progress: summarize(steps), docs, comms, payments, trust, balance, cycles, surrogates, batches, attempts, appts, clearances, ...counts });
});

// ───────── 选定捐献者 → 新建捐卵周期，两边联动 ─────────
router.post('/cases/:id/donor', requirePerm('match'), async (req, res) => {
  const cycle = await tx((q) => createCycleForCase(q, req.user, Number(req.params.id), Number(req.body.donor_id)));
  res.json(cycle);
});

// ───────── 步骤 ─────────
router.post('/steps/:id/complete', requirePerm('step.work'), async (req, res) => {
  const { outcome, override } = req.body || {};
  const step = await tx((q) => completeStep(q, req.user, Number(req.params.id), { outcome, override }));
  res.json(step);
});

router.post('/steps/:id/na', requirePerm('step.work'), async (req, res) => {
  await tx((q) => markNA(q, req.user, Number(req.params.id), req.body?.reason));
  res.json({ ok: true });
});

// ───────── 文件 ─────────
// 传 step_id：归到这一步（类别默认取必传清单里的类别）；不传：按 case_id / donor_id / donor_cycle_id 挂到档案
router.post('/documents', requirePerm('step.work'), upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: '没有文件' });
  req.file.originalname = Buffer.from(req.file.originalname, 'latin1').toString('utf8'); // multer 中文文件名
  const b = req.body;
  const doc = await tx(async (q) => {
    let owner = { case_id: Number(b.case_id) || null, donor_id: Number(b.donor_id) || null, donor_cycle_id: Number(b.donor_cycle_id) || null };
    let category = b.category || null;
    let person = null;
    if (b.step_id) {
      const s = await one('SELECT * FROM steps WHERE id=$1', [Number(b.step_id)], q);
      if (!s) throw new WorkflowError('步骤不存在');
      if (s.mirror_of) throw new WorkflowError('共享步骤的文件请在另一边上传');
      owner = { case_id: s.case_id, donor_id: s.donor_id, donor_cycle_id: s.donor_cycle_id, step_id: s.id };
      category ||= (s.def.docs || []).find((d) => d.label === b.label)?.cat;
      person = await stepPerson(q, s);
    }
    // 没挂步骤、但指明了是哪位家庭成员（比如日历里上传某个人的监测报告）
    if (!person && b.person_id && owner.case_id) {
      const ok = await one('SELECT 1 FROM client_people p JOIN cases c ON c.client_id=p.client_id WHERE p.id=$1 AND c.id=$2', [Number(b.person_id), owner.case_id], q);
      if (ok) person = await stepPerson(q, { person_id: Number(b.person_id) });
    }
    const code = owner.case_id ? (await one('SELECT code FROM cases WHERE id=$1', [owner.case_id], q)).code
      : owner.donor_cycle_id ? (await one('SELECT d.code FROM donor_cycles y JOIN donors d ON d.id=y.donor_id WHERE y.id=$1', [owner.donor_cycle_id], q)).code
      : owner.donor_id ? (await one('SELECT code FROM donors WHERE id=$1', [owner.donor_id], q)).code : null;
    if (!code) throw new WorkflowError('请先选客户或捐献者');
    return saveDocument(q, req.user, { owner, code, category, label: b.label || req.file.originalname, file: req.file, summary: b.summary, expiresOn: b.expires_on, person });
  });
  res.json(doc);
});

router.get('/documents/unfiled', async (_req, res) => {
  res.json(await many(`SELECT d.*, COALESCE(c.code, y.code, x.code) AS case_code, m.from_addr AS source_from, o.name AS source_org
    FROM documents d LEFT JOIN cases c ON c.id=d.case_id LEFT JOIN donor_cycles y ON y.id=d.donor_cycle_id LEFT JOIN donors x ON x.id=d.donor_id
    LEFT JOIN clinic_messages m ON m.id=d.source_message_id LEFT JOIN organizations o ON o.id=m.org_id
    WHERE d.status='unfiled' ORDER BY uploaded_at DESC`));
});

router.get('/documents/:id/download', async (req, res) => {
  const d = await one('SELECT * FROM documents WHERE id=$1', [Number(req.params.id)]);
  if (!d) return res.status(404).end();
  if (d.sensitive && !can(req.user, 'doc.sensitive')) return res.status(403).json({ error: '敏感文件需要"打开敏感文件"权限，请找管理员开通' });
  if (d.sensitive) await logAccess(d.id, req.user.id, 'download'); // 敏感文件每次下载留痕（水印在第一期上线前加）
  res.setHeader('Content-Type', d.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(d.file_name)}`);
  const body = await storage.stream(d.storage_key);
  if (!body) return res.status(404).end();
  body.on('error', () => res.destroy()).pipe(res);
});

// ───────── 沟通记录 ─────────
router.post('/communications', requirePerm('step.work'), async (req, res) => {
  const b = req.body || {};
  if (!b.summary_zh?.trim()) return res.status(400).json({ error: '中文摘要必填' });
  const row = await one(
    `INSERT INTO communications(case_id, donor_id, donor_cycle_id, step_id, channel, counterparty, summary_zh, needs_followup, followup_on, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [b.case_id || null, b.donor_id || null, b.donor_cycle_id || null, b.step_id || null, b.channel, b.counterparty,
      b.summary_zh.trim(), Boolean(b.needs_followup), b.followup_on || null, req.user.id]);
  await audit(null, req.user.id, 'create', 'communications', row.id);
  res.json(row);
});

// ───────── 捐献者目录（给客户挑）：只出去身份化资料 ─────────
// ?kind=egg（默认，案例里选捐卵者用）/ sperm / all（员工"捐献者目录"）
router.get('/catalog', async (req, res) => {
  const kinds = req.query.kind === 'all' ? ['egg', 'sperm'] : [req.query.kind === 'sperm' ? 'sperm' : 'egg'];
  res.json(await many(
    `SELECT d.id, d.code, d.kind, d.profile, d.proven, d.cycles_done, d.region, d.fee_cents,
       COALESCE((SELECT array_agg(cl.code ORDER BY f.created_at) FROM client_donor_favorites f JOIN clients cl ON cl.id=f.client_id WHERE f.donor_id=d.id), '{}') AS favorited_by
     FROM donors d WHERE d.listed AND d.status='Candidate' AND d.kind = ANY($1) ORDER BY d.kind, d.proven DESC, d.code`, [kinds]));
});

// 付款登记到账
router.post('/payments/:id/paid', requirePerm('payment'), async (req, res) => {
  await query(`UPDATE payments SET paid_on=COALESCE($2::date, current_date) WHERE id=$1`, [Number(req.params.id), req.body?.paid_on || null]);
  await audit(null, req.user.id, 'paid', 'payments', Number(req.params.id));
  res.json({ ok: true });
});
