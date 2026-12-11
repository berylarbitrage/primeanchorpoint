// donor 门户：招募漏斗、捐献者库、档案、周期。
import { Router } from 'express';
import { nextCode } from '../domain/codes.js';
import { normalizeIdentity, langPair } from '../../public/js/validate.js';
import { countryCode, splitNameEn } from '../../public/js/intl.js';
import { one, many, tx, query } from '../db/index.js';
import { createInvite, INVITE_DAYS } from './portal.js';
import { inviteText } from '../domain/portal-text.js';
import { sendNotice } from '../domain/mail.js';
import { requirePerm, canSeeDonorIdentity, effectivePerms } from '../auth.js';
import { PROFILE_FIELDS } from '../../public/js/categories.js';
import { instantiate, latestTemplate } from '../domain/workflow.js';
import { loadSteps, summarize } from '../domain/steps-view.js';
import { audit } from '../domain/audit.js';
import { config } from '../config.js';

export const router = Router();

// 捐献者库（原来的 Donor Masterlist）
router.get('/donors', async (req, res) => {
  const { kind, status, q, listed, owner } = req.query;
  res.json(await many(
    `SELECT d.id, d.code, d.kind, d.status, d.funnel_stage, d.listed, d.profile, d.proven, d.cycles_done, d.region, d.fee_cents,
            ${canSeeDonorIdentity(req.user) ? 'i.legal_name' : 'NULL'} AS legal_name, d.owner_id, (SELECT display_name FROM users WHERE id=d.owner_id) AS owner_name,
            (SELECT y.code FROM donor_cycles y WHERE y.donor_id=d.id AND y.status NOT IN ('Closed','Cancelled') ORDER BY y.id DESC LIMIT 1) AS active_cycle
     FROM donors d LEFT JOIN donor_identities i ON i.donor_id=d.id
     WHERE ($1::text IS NULL OR d.kind=$1) AND ($2::text IS NULL OR d.status=$2)
       AND ($3::text IS NULL OR d.code ILIKE '%'||$3||'%' OR d.profile::text ILIKE '%'||$3||'%')
       AND ($4::text IS NULL OR d.listed = ($4 = '1'))
       AND ($5::text IS NULL OR ($5 = 'none' AND d.owner_id IS NULL) OR d.owner_id::text = $5)
     ORDER BY d.code`, [kind || null, status || null, q || null, listed || null, owner || null]));
});

// 新线索（网站表单第二期自动进来）
router.post('/donors', requirePerm('donor.create'), async (req, res) => {
  const { kind = 'egg', region } = req.body || {};
  const profile = cleanProfile(req.body?.profile, kind);
  const ownerId = req.body?.owner_id === undefined ? (canCoordinate(req.user, kind) ? req.user.id : null) : await checkOwner(req.body.owner_id, kind);
  if (ownerId instanceof Error) return res.status(400).json({ error: ownerId.message });
  const country = countryCode(req.body?.country) || 'US';
  const { language, languages } = langPair(req.body, 'en');
  // 老接口只传 legal_name：拆成名和姓
  const b = { ...req.body, ...(req.body?.legal_name && !req.body.first_name ? (({ first, last }) => ({ first_name: first, last_name: last }))(splitNameEn(req.body.legal_name)) : {}) };
  const { identity, error } = normalizeIdentity(b, country);
  if (error) return res.status(400).json({ error });
  const d = await tx(async (q) => {
    const donor = await one(
      `INSERT INTO donors(code, kind, region, profile, owner_id, country, language, languages) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [await nextCode(q, 'donor', country), kind, region || identity.addr?.state || null, JSON.stringify(profile), ownerId, country, language, languages], q);
    await one(`INSERT INTO donor_identities(donor_id, legal_name, first_name, last_name, phone, whatsapp, email, addr, address) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING donor_id`,
      [donor.id, identity.legal_name, identity.first_name, identity.last_name, identity.phone, identity.whatsapp, identity.email,
        identity.addr ? JSON.stringify(identity.addr) : null, identity.address], q);
    await instantiate(q, { subject: 'donor', id: donor.id, template: await latestTemplate('donor_onboarding', q) });
    await audit(q, req.user.id, 'create', 'donors', donor.id);
    return donor;
  });
  res.json(d);
});

// ───────── 捐献者档案（去身份化资料）和对接人 ─────────
const perm = (kind) => (kind === 'sperm' ? 'donor.sperm' : 'donor.egg');
const canCoordinate = (u, kind) => u?.role === 'admin' || (u?.perms || []).includes(perm(kind));

/** 只收档案里定义过的字段；数字字段转数字，空的删掉 */
export function cleanProfile(p = {}, kind = 'egg') {
  const out = {};
  for (const f of PROFILE_FIELDS) {
    if (f.kind && f.kind !== kind) continue;
    let v = p?.[f.k];
    if (v === undefined || v === null || String(v).trim() === '') continue;
    if (f.type === 'number') { v = Number(v); if (!Number.isFinite(v) || v < 0) continue; } else v = String(v).trim().slice(0, f.type === 'textarea' ? 2000 : 120);
    out[f.k] = v;
  }
  return out;
}

/** 对接人：要开了这一类（捐卵 / 捐精）的"对接"权限、能进捐献者门户、账号在用 */
async function checkOwner(ownerId, kind, q) {
  if (ownerId === null || ownerId === '' || ownerId === undefined) return null;
  const u = await one('SELECT id, role, permissions, portals, active FROM users WHERE id=$1', [Number(ownerId)], q);
  if (!u || !u.active || !u.portals.includes('donor')) return new Error('这位员工不能进捐献者门户');
  if (u.role !== 'admin' && !effectivePerms(u).includes(perm(kind))) return new Error(`这位员工没有开"${kind === 'sperm' ? '对接捐精者' : '对接捐卵者'}"权限`);
  return u.id;
}

// 能当对接人的员工（按捐卵 / 捐精），带上各自正在对接几位
router.get('/donor-coordinators', async (req, res) => {
  const kind = req.query.kind === 'sperm' ? 'sperm' : 'egg';
  const users = await many(`SELECT u.id, u.display_name, u.role, u.permissions,
      (SELECT count(*)::int FROM donors d WHERE d.owner_id=u.id AND d.kind=$1 AND d.status NOT IN ('Disqualified','Retired')) AS active_donors
    FROM users u WHERE u.active AND 'donor' = ANY(u.portals) ORDER BY u.id`, [kind]);
  res.json(users.filter((u) => u.role === 'admin' || effectivePerms(u).includes(perm(kind))).map(({ permissions, ...u }) => u));
});

// 改档案（身高、血型、学历、AMH……自我介绍）、地区、报价、对接人
router.patch('/donors/:id/profile', requirePerm('donor.edit'), async (req, res) => {
  const id = Number(req.params.id);
  const d = await one('SELECT * FROM donors WHERE id=$1', [id]);
  if (!d) return res.status(404).json({ error: '捐献者不存在' });
  const b = req.body || {};
  const profile = { ...d.profile, ...Object.fromEntries(PROFILE_FIELDS.filter((f) => !f.kind || f.kind === d.kind).map((f) => [f.k, undefined])), ...cleanProfile(b.profile, d.kind) };
  for (const k of Object.keys(profile)) if (profile[k] === undefined) delete profile[k];
  const ownerId = b.owner_id === undefined ? d.owner_id : await checkOwner(b.owner_id, d.kind);
  if (ownerId instanceof Error) return res.status(400).json({ error: ownerId.message });
  const fee = b.fee === undefined ? d.fee_cents : (b.fee === '' || b.fee === null ? null : Math.round(Number(b.fee) * 100));
  if (fee !== null && !Number.isFinite(fee)) return res.status(400).json({ error: '报价要填数字' });
  const row = await tx(async (q) => {
    const r = await one(`UPDATE donors SET profile=$2, region=$3, fee_cents=$4, owner_id=$5 WHERE id=$1 RETURNING *`,
      [id, JSON.stringify(profile), b.region === undefined ? d.region : (String(b.region).trim() || null), fee, ownerId], q);
    await audit(q, req.user.id, 'update', 'donors', id, { profile: Object.keys(b.profile || {}), owner: ownerId !== d.owner_id ? { from: d.owner_id, to: ownerId } : undefined });
    return r;
  });
  res.json(row);
});

// 改真实身份（名、姓、电话、WhatsApp、邮箱、地址）和语言：要"看捐献者真实身份"权限
router.patch('/donors/:id/identity', requirePerm('donor.identity'), async (req, res) => {
  const id = Number(req.params.id);
  const donor = await one('SELECT * FROM donors WHERE id=$1', [id]);
  if (!donor) return res.status(404).json({ error: '捐献者不存在' });
  const country = countryCode(req.body?.country) || donor.country || 'US';
  const { identity, error } = normalizeIdentity(req.body || {}, country);
  if (error) return res.status(400).json({ error });
  const { language, languages } = langPair(req.body?.languages?.length || req.body?.language ? req.body : donor, donor.language);
  await tx(async (q) => {
    await one('UPDATE donors SET language=$2, country=$3, languages=$4 WHERE id=$1 RETURNING id', [id, language, country, languages], q);
    await one(`INSERT INTO donor_identities(donor_id, legal_name, first_name, last_name, phone, whatsapp, email, addr, address) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT (donor_id) DO UPDATE SET legal_name=EXCLUDED.legal_name, first_name=EXCLUDED.first_name, last_name=EXCLUDED.last_name, phone=EXCLUDED.phone,
        whatsapp=EXCLUDED.whatsapp, email=EXCLUDED.email, addr=EXCLUDED.addr, address=EXCLUDED.address RETURNING donor_id`,
    [id, identity.legal_name, identity.first_name, identity.last_name, identity.phone, identity.whatsapp, identity.email, identity.addr ? JSON.stringify(identity.addr) : null, identity.address], q);
    await audit(q, req.user.id, 'update', 'donor_identities', id, { fields: Object.keys(identity) });
  });
  res.json({ ok: true });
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
  const portal = identity ? await one(`SELECT invited_at, activated_at, last_login_at, invite_expires_at AS expires, active FROM client_accounts WHERE donor_id=$1`, [id]) : null;
  const owner = donor.owner_id ? await one('SELECT id, display_name FROM users WHERE id=$1', [donor.owner_id]) : null;
  // 从招募网站来的：给一个打开招募网站后台申请页的链接（配了 RECRUIT_SITE_URL 才有）
  const recruit = donor.recruit_application_id ? { id: donor.recruit_application_id, status: donor.recruit_status, synced_at: donor.recruit_synced_at,
    // 点了直接登录招募后台、打开这个申请（不用再输密码）
    url: config.recruit.url && config.recruit.secret && !donor.recruit_application_id.startsWith('recruit-demo-') ? `/api/integrations/recruit/sso-out?to=${encodeURIComponent(`/admin/applications/${donor.recruit_application_id}`)}` : null } : null;
  res.json({ donor, identity, portal, owner, steps, progress: summarize(steps), cycles, docs, comms, recruit });
});

// ───────── 捐献者门户：协调员给捐献者发邀请 / 重设密码链接（要能看真实身份，因为要用邮箱） ─────────
router.post('/donors/:id/invite', requirePerm('donor.identity'), async (req, res) => {
  const id = Number(req.params.id);
  const p = await one(`SELECT d.id, d.language, d.languages, i.legal_name, i.first_name, i.email FROM donors d LEFT JOIN donor_identities i ON i.donor_id=d.id WHERE d.id=$1`, [id]);
  if (!p) return res.status(404).json({ error: '捐献者不存在' });
  if (req.body?.email && !p.email) return res.status(400).json({ error: '这位捐献者没有登记邮箱，请先补上，或复制链接发给她 / 他' });
  const inv = await tx((q) => createInvite(q, { donorId: id }, req.user, `${req.protocol}://${req.get('host')}`));
  const text = inviteText({ ...p, name_en: p.first_name || p.legal_name }, inv, 'donor');
  let emailed = null;
  if (req.body?.email) emailed = { to: p.email, ...(await sendNotice({ to: p.email, subject: text.subject, text: text.body })) };
  await audit(null, req.user.id, inv.reset ? 'portal_reset_link' : 'portal_invite', 'donors', id, { expires_at: inv.expires_at, emailed: emailed?.to || null });
  res.json({ url: inv.url, expires_at: inv.expires_at, reset: inv.reset, days: INVITE_DAYS, message: text.wechat, emailed });
});

router.patch('/donors/:id/portal', requirePerm('donor.identity'), async (req, res) => {
  const active = Boolean(req.body?.active);
  const a = await one('UPDATE client_accounts SET active=$2 WHERE donor_id=$1 RETURNING id', [Number(req.params.id), active]);
  if (!a) return res.status(404).json({ error: '还没发过邀请' });
  if (!active) await query('DELETE FROM client_sessions WHERE account_id=$1', [a.id]);
  await audit(null, req.user.id, active ? 'portal_enable' : 'portal_disable', 'donors', Number(req.params.id), {});
  res.json({ ok: true });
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
    `SELECT d.id, d.code, d.kind, d.status, d.funnel_stage, d.region, d.profile, d.recruit_status, d.owner_id, (SELECT display_name FROM users WHERE id=d.owner_id) AS owner_name,
            ${canSeeDonorIdentity(req.user) ? 'i.legal_name' : 'NULL'} AS legal_name, d.created_at,
            (SELECT s.name FROM steps s WHERE s.donor_id=d.id AND s.status='todo' ORDER BY s.seq LIMIT 1) AS next_step
     FROM donors d LEFT JOIN donor_identities i ON i.donor_id=d.id
     WHERE d.status NOT IN ('Disqualified','Retired') ORDER BY d.created_at DESC`));
});
