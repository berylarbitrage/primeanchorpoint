// 对接机构（诊所、律所、精子库……）：联系人信息必填，案例和周期按 clinic_id 关联。
import { Router } from 'express';
import { one, many } from '../db/index.js';
import { requirePerm } from '../auth.js';
import { audit } from '../domain/audit.js';
import { normalizeOrg } from '../../public/js/validate.js';
import { nextCode } from '../domain/codes.js';

export const router = Router();

router.get('/orgs', async (req, res) => {
  res.json(await many(
    `SELECT o.*,
            (SELECT count(*) FROM cases c WHERE c.clinic_id=o.id AND c.status NOT IN ('Closed','Cancelled'))::int AS active_cases,
            (SELECT count(*) FROM cases c WHERE c.clinic_id=o.id)::int AS total_cases,
            (SELECT count(*) FROM donor_cycles y WHERE y.clinic_id=o.id AND y.status NOT IN ('Closed','Cancelled'))::int AS active_cycles
     FROM organizations o WHERE ($1::text IS NULL OR o.kind=$1) ORDER BY o.kind, NOT o.active, o.name`, [req.query.kind || null]));
});

router.get('/orgs/:id', async (req, res) => {
  const id = Number(req.params.id);
  const org = await one('SELECT * FROM organizations WHERE id=$1', [id]);
  if (!org) return res.status(404).json({ error: '机构不存在' });
  const [cases, cycles, donors, mail] = await Promise.all([
    many(`SELECT c.id, c.code, c.case_type, c.status, cl.name_zh AS client_name FROM cases c JOIN clients cl ON cl.id=c.client_id
          WHERE c.clinic_id=$1 ORDER BY c.code DESC`, [id]),
    many(`SELECT y.id, y.code, y.status, d.code AS donor_code FROM donor_cycles y JOIN donors d ON d.id=y.donor_id
          WHERE y.clinic_id=$1 OR y.bank_org_id=$1 ORDER BY y.id DESC`, [id]),
    many(`SELECT id, code, kind, status FROM donors WHERE clinic_id=$1 ORDER BY code`, [id]),
    many(`SELECT m.id, m.direction, m.subject, m.status, m.created_at, m.case_id, m.donor_id, m.donor_cycle_id,
                 COALESCE(c.code, y.code, d.code) AS ref,
                 (SELECT count(*)::int FROM clinic_message_files f JOIN documents x ON x.id=f.document_id WHERE f.message_id=m.id AND x.status='unfiled') AS unfiled
          FROM clinic_messages m LEFT JOIN cases c ON c.id=m.case_id LEFT JOIN donor_cycles y ON y.id=m.donor_cycle_id LEFT JOIN donors d ON d.id=m.donor_id
          WHERE m.org_id=$1 ORDER BY m.id DESC LIMIT 30`, [id]),
  ]);
  res.json({ org, cases, cycles, donors, mail });
});

router.post('/orgs', requirePerm('clinic.edit'), async (req, res) => {
  const { org, error } = normalizeOrg(req.body);
  if (error) return res.status(400).json({ error });
  const row = await one(
    `INSERT INTO organizations(code, kind, name, city, country, timezone, address, addr, language, website, notes, active, contacts, languages)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [await nextCode(undefined, org.kind === 'clinic' ? 'clinic' : 'org', org.country), org.kind, org.name, org.city, org.country, org.timezone, org.address,
      org.addr ? JSON.stringify(org.addr) : null, org.language, org.website, org.notes, org.active, JSON.stringify(org.contacts), org.languages]);
  await audit(null, req.user.id, 'create', 'organizations', row.id, { name: row.name });
  res.json(row);
});

router.patch('/orgs/:id', requirePerm('clinic.edit'), async (req, res) => {
  const id = Number(req.params.id);
  const cur = await one('SELECT * FROM organizations WHERE id=$1', [id]);
  if (!cur) return res.status(404).json({ error: '机构不存在' });
  const merged = { ...cur, ...req.body };
  if (!('languages' in (req.body || {})) && 'language' in (req.body || {})) delete merged.languages; // 只传了 language：以它为准
  const { org, error } = normalizeOrg(merged);
  if (error) return res.status(400).json({ error });
  const row = await one(
    `UPDATE organizations SET kind=$2, name=$3, city=$4, country=$5, timezone=$6, address=$7, website=$8, notes=$9, active=$10, contacts=$11,
       addr=$12, language=$13, languages=$14, updated_at=now() WHERE id=$1 RETURNING *`,
    [id, org.kind, org.name, org.city, org.country, org.timezone, org.address, org.website, org.notes, org.active, JSON.stringify(org.contacts),
      org.addr ? JSON.stringify(org.addr) : null, org.language, org.languages]);
  await audit(null, req.user.id, 'update', 'organizations', id, { name: row.name });
  res.json(row);
});
