// donor 门户：招募漏斗、捐献者库、档案、周期。
import { Router } from 'express';
import { one, many, tx } from '../db/index.js';
import { requirePerm, canSeeDonorIdentity } from '../auth.js';
import { instantiate, latestTemplate } from '../domain/workflow.js';
import { loadSteps, summarize } from '../domain/steps-view.js';
import { audit } from '../domain/audit.js';

export const router = Router();

// 捐献者库（原来的 Donor Masterlist）
router.get('/donors', async (req, res) => {
  const { kind, status, q, listed } = req.query;
  res.json(await many(
    `SELECT d.id, d.code, d.kind, d.status, d.funnel_stage, d.listed, d.profile, d.proven, d.cycles_done, d.region, d.fee_cents,
            ${canSeeDonorIdentity(req.user) ? 'i.legal_name' : 'NULL'} AS legal_name,
            (SELECT y.code FROM donor_cycles y WHERE y.donor_id=d.id AND y.status NOT IN ('Closed','Cancelled') ORDER BY y.id DESC LIMIT 1) AS active_cycle
     FROM donors d LEFT JOIN donor_identities i ON i.donor_id=d.id
     WHERE ($1::text IS NULL OR d.kind=$1) AND ($2::text IS NULL OR d.status=$2)
       AND ($3::text IS NULL OR d.code ILIKE '%'||$3||'%' OR d.profile::text ILIKE '%'||$3||'%')
       AND ($4::text IS NULL OR d.listed = ($4 = '1'))
     ORDER BY d.code`, [kind || null, status || null, q || null, listed || null]));
});

// 新线索（网站表单第二期自动进来）
router.post('/donors', requirePerm('donor.create'), async (req, res) => {
  const { kind = 'egg', legal_name, phone, email, region, profile = {} } = req.body || {};
  if (!legal_name) return res.status(400).json({ error: '姓名必填' });
  const d = await tx(async (q) => {
    const n = (await one(`SELECT nextval('donor_code_seq') AS n`, [], q)).n;
    const donor = await one(
      `INSERT INTO donors(code, kind, region, profile, owner_id) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [`D${String(n).padStart(3, '0')}`, kind, region || null, JSON.stringify(profile), req.user.id], q);
    await one(`INSERT INTO donor_identities(donor_id, legal_name, phone, email) VALUES ($1,$2,$3,$4) RETURNING donor_id`,
      [donor.id, legal_name, phone || null, email || null], q);
    await instantiate(q, { subject: 'donor', id: donor.id, template: await latestTemplate('donor_onboarding', q) });
    await audit(q, req.user.id, 'create', 'donors', donor.id);
    return donor;
  });
  res.json(d);
});

router.get('/donors/:id', async (req, res) => {
  const id = Number(req.params.id);
  const donor = await one('SELECT * FROM donors WHERE id=$1', [id]);
  if (!donor) return res.status(404).json({ error: '捐献者不存在' });
  const identity = canSeeDonorIdentity(req.user) ? await one('SELECT * FROM donor_identities WHERE donor_id=$1', [id]) : null;
  const [steps, cycles, docs, comms] = await Promise.all([
    loadSteps('donor', id),
    many(`SELECT y.*, c.code AS case_code, o.name AS bank FROM donor_cycles y LEFT JOIN cases c ON c.id=y.case_id
          LEFT JOIN organizations o ON o.id=y.bank_org_id WHERE y.donor_id=$1 ORDER BY y.id DESC`, [id]),
    many(`SELECT * FROM documents WHERE donor_id=$1 OR donor_cycle_id IN (SELECT id FROM donor_cycles WHERE donor_id=$1) ORDER BY uploaded_at DESC`, [id]),
    many(`SELECT m.*, u.display_name AS by_name FROM communications m LEFT JOIN users u ON u.id=m.created_by
          WHERE m.donor_id=$1 OR m.donor_cycle_id IN (SELECT id FROM donor_cycles WHERE donor_id=$1) ORDER BY occurred_at DESC`, [id]),
  ]);
  res.json({ donor, identity, steps, progress: summarize(steps), cycles, docs, comms });
});

// 周期详情：IP 匹配只显示案例编号和负责协调员，不显示客户隐私
router.get('/cycles/:id', async (req, res) => {
  const id = Number(req.params.id);
  const y = await one(
    `SELECT y.*, d.code AS donor_code, d.kind AS donor_kind, d.status AS donor_status, c.code AS case_code,
            u.display_name AS ip_coordinator, o.name AS clinic, b.name AS bank, t.definition
     FROM donor_cycles y JOIN donors d ON d.id=y.donor_id LEFT JOIN cases c ON c.id=y.case_id
     LEFT JOIN users u ON u.id=c.owner_id LEFT JOIN organizations o ON o.id=y.clinic_id
     LEFT JOIN organizations b ON b.id=y.bank_org_id JOIN workflow_templates t ON t.id=y.template_id WHERE y.id=$1`, [id]);
  if (!y) return res.status(404).json({ error: '周期不存在' });
  const steps = await loadSteps('donor_cycle', id);
  const [appts, payments, lots] = await Promise.all([
    many('SELECT * FROM appointments WHERE donor_cycle_id=$1 ORDER BY starts_at', [id]),
    many('SELECT * FROM payments WHERE donor_cycle_id=$1 ORDER BY due_on NULLS LAST', [id]),
    many(`SELECT l.*, COALESCE((SELECT sum(a.vials) FROM sperm_allocations a WHERE a.lot_id=l.id),0)::int AS allocated
          FROM sperm_lots l WHERE l.donor_cycle_id=$1 ORDER BY collected_on`, [id]),
  ]);
  const { definition, ...cycle } = y;
  res.json({ cycle, stages: definition.stages, steps, progress: summarize(steps), appts, payments, lots });
});

// 招募漏斗
router.get('/funnel', async (req, res) => {
  res.json(await many(
    `SELECT d.id, d.code, d.kind, d.status, d.funnel_stage, d.region, d.profile,
            ${canSeeDonorIdentity(req.user) ? 'i.legal_name' : 'NULL'} AS legal_name, d.created_at,
            (SELECT s.name FROM steps s WHERE s.donor_id=d.id AND s.status='todo' ORDER BY s.seq LIMIT 1) AS next_step
     FROM donors d LEFT JOIN donor_identities i ON i.donor_id=d.id
     WHERE d.status NOT IN ('Disqualified','Retired') ORDER BY d.created_at DESC`));
});
