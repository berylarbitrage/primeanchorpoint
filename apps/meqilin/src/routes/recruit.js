// 招募网站 → 美麒麟：招募网站上有人交预审、状态变了（Move to next step、Approve for screening……），
// 招募网站把申请推过来，这边建 / 更新捐献者档案。不走员工登录，用共享密钥签名：
//   POST /api/integrations/recruit/applications
//   x-recruit-timestamp: 秒级时间戳
//   x-recruit-signature: sha256=hex(HMAC_SHA256(RECRUIT_SYNC_SECRET, `${timestamp}.${原始 body}`))
//   body：一条申请（招募网站 applications 表的一行），或 { applications: [ … ] }
import crypto from 'node:crypto';
import { Router } from 'express';
import { config } from '../config.js';
import { one, tx } from '../db/index.js';
import { nextCode } from '../domain/codes.js';
import { instantiate, latestTemplate } from '../domain/workflow.js';
import { audit } from '../domain/audit.js';
import { normalizeIdentity } from '../../public/js/validate.js';
import { countryCode } from '../../public/js/intl.js';
import { recruitTarget, RECRUIT_STATUSES } from '../../public/js/recruit.js';
import { cleanProfile } from './donors.js';

export const router = Router();

export function signRecruit(body, ts = Math.floor(Date.now() / 1000), secret = config.recruit.secret) {
  return { 'x-recruit-timestamp': String(ts), 'x-recruit-signature': `sha256=${crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex')}` };
}

function verify(req) {
  if (!config.recruit.secret) return false;
  const ts = Number(req.headers['x-recruit-timestamp']);
  if (!ts || Math.abs(Date.now() / 1000 - ts) > 300) return false; // 5 分钟内，防重放
  const want = signRecruit(req.rawBody || Buffer.alloc(0), ts)['x-recruit-signature'];
  const got = String(req.headers['x-recruit-signature'] || '');
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? undefined : Number(v));

/** 一条招募网站申请 → 捐献者。按 recruit_application_id 找；没有就按邮箱 + 类型认领老档案；再没有就新建 */
export async function upsertFromRecruit(q, a) {
  const appId = String(a.id || '').trim();
  if (!appId) throw Object.assign(new Error('缺申请 id'), { status: 400 });
  if (a.status && !RECRUIT_STATUSES.includes(a.status)) throw Object.assign(new Error(`不认识的状态 ${a.status}`), { status: 400 });
  const kind = a.donor_type === 'sperm' ? 'sperm' : 'egg';
  const country = countryCode(a.country) || 'US';
  const { identity, error } = normalizeIdentity({ first_name: a.first_name, last_name: a.last_name, email: a.email, phone: a.phone }, country);
  if (error) throw Object.assign(new Error(error), { status: 400 });
  const profile = Object.fromEntries(Object.entries({
    height_cm: num(a.height_in) && Math.round(num(a.height_in) * 2.54), weight_kg: num(a.weight_lb) && Math.round(num(a.weight_lb) * 0.4536),
    height_in: num(a.height_in), weight_lb: num(a.weight_lb), bmi: num(a.bmi), education: a.education || undefined,
    age: /^\d{4}-\d{2}-\d{2}/.test(a.date_of_birth || '') ? Math.floor((Date.now() - new Date(a.date_of_birth)) / 31557600000) : undefined,
    location: [a.city, a.state || a.region, a.zip || a.postal_code].filter(Boolean).join(', ') || undefined, source: '招募网站',
  }).filter(([, v]) => v !== undefined));
  // 招募网站完整申请里的去身份化资料（眼睛、头发、血型、族裔、学校、职业、自我介绍……）直接进档案
  Object.assign(profile, cleanProfile(a.profile || {}, kind));
  const region = a.state || a.region || null;

  let donor = await one('SELECT * FROM donors WHERE recruit_application_id=$1', [appId], q);
  if (!donor && identity.email) {
    donor = await one(`SELECT d.* FROM donors d JOIN donor_identities i ON i.donor_id=d.id
      WHERE lower(i.email)=lower($1) AND d.kind=$2 AND d.recruit_application_id IS NULL ORDER BY d.id LIMIT 1`, [identity.email, kind], q);
  }
  let created = false;
  if (!donor) {
    donor = await one(`INSERT INTO donors(code, kind, region, profile, country, language, languages, funnel_stage, recruit_application_id)
      VALUES ($1,$2,$3,$4,$5,'en','{en}','prescreen',$6) RETURNING *`,
    [await nextCode(q, 'donor', country), kind, region, JSON.stringify(profile), country, appId], q);
    await instantiate(q, { subject: 'donor', id: donor.id, template: await latestTemplate('donor_onboarding', q) });
    created = true;
  } else {
    donor = await one(`UPDATE donors SET recruit_application_id=$2, profile = profile || $3::jsonb, region=COALESCE(region, $4) WHERE id=$1 RETURNING *`,
      [donor.id, appId, JSON.stringify(profile), region], q);
  }
  // 真实身份：名、姓、邮箱、电话、生日（地址这边不动：招募网站只有州 / 邮编）
  await one(`INSERT INTO donor_identities(donor_id, legal_name, first_name, last_name, phone, email, dob) VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT (donor_id) DO UPDATE SET legal_name=EXCLUDED.legal_name, first_name=EXCLUDED.first_name, last_name=EXCLUDED.last_name,
      phone=COALESCE(EXCLUDED.phone, donor_identities.phone), email=COALESCE(EXCLUDED.email, donor_identities.email), dob=COALESCE(EXCLUDED.dob, donor_identities.dob)
    RETURNING donor_id`,
  [donor.id, identity.legal_name, identity.first_name, identity.last_name, identity.phone, identity.email, /^\d{4}-\d{2}-\d{2}/.test(a.date_of_birth || '') ? a.date_of_birth.slice(0, 10) : null], q);

  const target = a.status ? recruitTarget(a.status, donor) : null;
  donor = await one(`UPDATE donors SET recruit_status=COALESCE($2, recruit_status), recruit_synced_at=now(),
      funnel_stage=COALESCE($3, funnel_stage), status=COALESCE($4, status),
      disqualify_reason=CASE WHEN $4='Disqualified' THEN COALESCE(disqualify_reason, '招募网站：' || $2) ELSE disqualify_reason END
    WHERE id=$1 RETURNING *`, [donor.id, a.status || null, target?.funnel_stage || null, target?.status || null], q);
  await audit(q, null, created ? 'create' : 'sync', 'donors', donor.id, { source: '招募网站', recruit_status: a.status, moved: target });
  return { recruit_id: appId, id: donor.id, code: donor.code, created, funnel_stage: donor.funnel_stage, status: donor.status, recruit_status: donor.recruit_status };
}

router.post('/integrations/recruit/applications', async (req, res) => {
  if (!verify(req)) return res.status(401).json({ error: '签名不对或已过期' });
  const list = Array.isArray(req.body?.applications) ? req.body.applications : [req.body];
  if (list.length > 500) return res.status(400).json({ error: '一次最多 500 条' });
  const results = [];
  for (const a of list) {
    try { results.push(await tx((q) => upsertFromRecruit(q, a || {}))); }
    catch (e) { if (!e.status) throw e; results.push({ recruit_id: a?.id || null, error: e.message }); }
  }
  res.json({ results });
});
