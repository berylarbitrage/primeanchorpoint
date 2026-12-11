// 网站公开接口：邮箱验证码、预审、推荐、联系我们。
import { Router } from 'express';
import multer from 'multer';
import { one, query, tx } from '../db/index.js';
import { rateLimit, sha256 } from '../auth.js';
import { sendMail, mailMode } from '../domain/mail.js';
import { audit, randomCode, saveFile, siteBase, removeStored } from '../domain/applications.js';
import { queueSync } from '../domain/sync.js';
import { evaluate, ageOn } from '../../public/js/eligibility.js';
import { BRAND, EDUCATION, HOW_HEARD, BIRTH_CONTROL, SCHOOL_LEVELS, CONTACT_TOPICS } from '../../public/js/constants.js';
import { COUNTRY_NAME, US_STATES, normalizePhone } from '../../public/js/geo.js';

export const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024, files: 7 } });
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);

// ───────── 邮箱验证码（6 位，10 分钟，5 次） ─────────
router.post('/email-code', rateLimit('code', 8, 15 * 60_000), async (req, res) => {
  const email = str(req.body?.email, 200).toLowerCase();
  const purpose = req.body?.purpose;
  if (!EMAIL.test(email)) throw bad('Please enter a valid email address.');
  if (!['apply', 'refer', 'contact'].includes(purpose)) throw bad('Unknown purpose');
  const code = String(Math.floor(100000 + Math.random() * 900000));
  await query(`INSERT INTO email_codes(email, purpose, code_hash, expires_at) VALUES ($1,$2,$3, now() + interval '10 minutes')`, [email, purpose, sha256(code)]);
  await sendMail({ to: email, kind: 'code', subject: `Your ${BRAND} verification code: ${code}`,
    text: `Your verification code is ${code}\n\nIt expires in 10 minutes. If you didn't request it, you can ignore this email.\n\n— ${BRAND}` });
  // 没接 SMTP（本地 / 演示）时直接把验证码给前端，方便试用；接了 SMTP 绝不返回
  res.json({ ok: true, ...(mailMode() === 'outbox' ? { dev_code: code } : {}) });
});

router.post('/email-code/verify', rateLimit('verify', 30, 15 * 60_000), async (req, res) => {
  const email = str(req.body?.email).toLowerCase();
  const row = await one(`SELECT * FROM email_codes WHERE lower(email)=$1 AND purpose=$2 AND verified_at IS NULL AND expires_at > now() ORDER BY id DESC LIMIT 1`, [email, req.body?.purpose]);
  if (!row) throw bad('That code has expired. Please request a new one.');
  if (row.attempts >= 5) throw bad('Too many tries. Please request a new code.');
  if (sha256(str(req.body?.code, 10)) !== row.code_hash) {
    await query('UPDATE email_codes SET attempts=attempts+1 WHERE id=$1', [row.id]);
    throw bad("That code doesn't match. Please check and try again.");
  }
  await query('UPDATE email_codes SET verified_at=now() WHERE id=$1', [row.id]);
  res.json({ ok: true });
});

const verified = (email, purpose, q) => one(`SELECT id FROM email_codes WHERE lower(email)=lower($1) AND purpose=$2 AND verified_at > now() - interval '3 hours' LIMIT 1`, [email, purpose], q);

// ───────── 推荐码 ─────────
router.get('/ref/:code', async (req, res) => {
  const r = await one('SELECT code, name FROM referrers WHERE code=$1', [str(req.params.code, 12).toUpperCase()]);
  if (!r) return res.status(404).json({ error: 'Unknown referral code' });
  res.json({ code: r.code, first_name: r.name.split(' ')[0] });
});

/** 预审表单 → 干净的一行。错误抛 400（英文，申请人看） */
export function cleanPrescreen(d) {
  const donor_type = d.donor_type === 'sperm' ? 'sperm' : d.donor_type === 'egg' ? 'egg' : null;
  if (!donor_type) throw bad('Please choose egg or sperm donation.');
  const a = {
    donor_type, first_name: str(d.first_name, 80), last_name: str(d.last_name, 80), email: str(d.email).toLowerCase(),
    sms_consent: d.sms_consent === true, date_of_birth: str(d.date_of_birth, 10), country: str(d.country, 2).toUpperCase() || 'US',
    education: str(d.education, 60), how_heard: HOW_HEARD.includes(d.how_heard) ? d.how_heard : null,
    height_in: Math.round(Number(d.height_in)), weight_lb: Math.round(Number(d.weight_lb)), smoker: d.smoker === true,
    regular_cycles: donor_type === 'egg' ? d.regular_cycles === true : null,
    birth_control: donor_type === 'egg' ? (BIRTH_CONTROL.includes(d.birth_control) ? d.birth_control : 'None') : null,
    previous_donation: d.previous_donation === true,
  };
  if (!a.first_name || !a.last_name) throw bad('Please enter your first and last name.');
  if (!EMAIL.test(a.email)) throw bad('Please enter a valid email address.');
  if (!COUNTRY_NAME[a.country]) throw bad('Please choose your country.');
  a.phone = normalizePhone(d.phone, a.country);
  if (!a.phone) throw bad(a.country === 'US' ? 'Please enter a valid 10-digit US phone number.' : 'Please enter your phone number with country code.');
  if (a.country === 'US') {
    a.state = str(d.state, 2).toUpperCase();
    a.zip = str(d.zip, 10);
    if (!US_STATES[a.state]) throw bad('Please choose your state.');
    if (!/^\d{5}(-\d{4})?$/.test(a.zip)) throw bad('Please enter a valid ZIP code.');
  } else {
    a.region = str(d.region, 80) || null;
    a.city = str(d.city, 80);
    a.postal_code = str(d.postal_code, 20) || null;
    if (!a.city) throw bad('Please enter your city.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.date_of_birth)) throw bad('Please enter your date of birth.');
  const age = ageOn(a.date_of_birth);
  if (age === null || age > 80) throw bad('Please check your date of birth.');
  if (age < 18) throw bad('You must be at least 18 years old to apply.');
  if (!EDUCATION.includes(a.education)) throw bad('Please choose your education level.');
  if (!(a.height_in >= 48 && a.height_in <= 90)) throw bad('Please check your height.');
  if (!(a.weight_lb >= 70 && a.weight_lb <= 500)) throw bad('Please check your weight.');
  if (d.terms !== true) throw bad('Please agree to the terms and privacy policy.');
  const det = d.details || {};
  a.prescreen_details = {
    schools: (Array.isArray(det.schools) ? det.schools : []).slice(0, 4).map((s) => ({ name: str(s?.name, 120), level: SCHOOL_LEVELS.includes(s?.level) ? s.level : null })).filter((s) => s.name),
    occupation: str(det.occupation, 120) || undefined,
    aboutMe: str(det.aboutMe, 1500) || undefined,
    previousDonation: a.previous_donation ? { count: Math.min(Math.max(Number(det.previousDonation?.count) || 1, 1), 20), year: str(det.previousDonation?.year, 4), agency: str(det.previousDonation?.agency, 120) } : undefined,
  };
  const e = evaluate(a);
  a.bmi = e.bmi;
  a.eligible = e.eligible;
  a.fail_reasons = e.reasons;
  return a;
}

// ───────── 预审 ─────────
router.post('/apply', rateLimit('apply', 6, 60 * 60_000), upload.fields([{ name: 'photos', maxCount: 5 }, { name: 'video', maxCount: 1 }]), async (req, res) => {
  let d;
  try { d = JSON.parse(req.body?.data || '{}'); } catch { throw bad('Invalid form'); }
  if (d.website) return res.json({ ok: true, public_id: 'thanks', eligible: true }); // 机器人填了隐藏栏：装作成功
  const a = cleanPrescreen(d);
  const photos = req.files?.photos || [];
  if (photos.length < 3 || photos.length > 5) throw bad('Please add 3 to 5 photos.');
  if (!(await verified(a.email, 'apply'))) throw bad('Please verify your email address first.');
  if (await one(`SELECT 1 FROM applications WHERE lower(email)=$1 AND created_at > now() - interval '24 hours'`, [a.email])) {
    throw Object.assign(new Error("We've already received an application from this email in the last 24 hours. We'll be in touch soon!"), { status: 409 });
  }
  const refCode = str(d.ref || req.headers.cookie?.match(/mq_ref=([A-Z0-9]{8})/)?.[1], 12).toUpperCase();
  const ref = refCode ? await one('SELECT code, email FROM referrers WHERE code=$1', [refCode]) : null;
  const saved = [];
  try {
    const app = await tx(async (q) => {
      const row = await one(`INSERT INTO applications(public_id, donor_type, first_name, last_name, email, phone, sms_consent, date_of_birth, country, state, zip, region, city,
          postal_code, education, how_heard, height_in, weight_lb, bmi, smoker, regular_cycles, birth_control, previous_donation, prescreen_details, eligible, fail_reasons, referral_code)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27) RETURNING *`,
      [randomCode(10), a.donor_type, a.first_name, a.last_name, a.email, a.phone, a.sms_consent, a.date_of_birth, a.country, a.state || null, a.zip || null,
        a.region || null, a.city || null, a.postal_code || null, a.education, a.how_heard, a.height_in, a.weight_lb, a.bmi, a.smoker, a.regular_cycles,
        a.birth_control, a.previous_donation, JSON.stringify(a.prescreen_details), a.eligible, a.fail_reasons,
        ref && ref.email.toLowerCase() !== a.email ? ref.code : null], q);
      for (const f of photos) saved.push(await saveFile(q, { applicationId: row.id, kind: 'photo', file: f }));
      for (const f of req.files?.video || []) saved.push(await saveFile(q, { applicationId: row.id, kind: 'video', file: f }));
      await audit(q, null, 'prescreen', row.id, { eligible: a.eligible, reasons: a.fail_reasons });
      await queueSync(q, row.id);
      return row;
    });
    await sendMail({ to: app.email, applicationId: app.id, kind: 'confirmation', subject: `We've received your application — ${BRAND}`,
      text: `Hi ${app.first_name},\n\nThank you for applying to become ${a.donor_type === 'egg' ? 'an egg' : 'a sperm'} donor with ${BRAND}! Our team reviews every application personally, usually within 3–5 business days.\n\nIf you're a good fit for the next step, we'll email you a link to create your account and complete your full application.\n\nQuestions? Just reply to this email or visit ${siteBase(req)}/contact.\n\nWarmly,\nThe ${BRAND} team` });
    res.json({ ok: true, public_id: app.public_id, eligible: app.eligible, donor_type: app.donor_type, first_name: app.first_name });
  } catch (e) {
    await removeStored(saved.map((f) => f.storage_key).filter(Boolean));
    throw e;
  }
});

// ───────── 推荐：登记后拿到自己的推荐码 ─────────
router.post('/refer', rateLimit('refer', 6, 60 * 60_000), async (req, res) => {
  const name = str(req.body?.name, 120);
  const email = str(req.body?.email).toLowerCase();
  if (!name) throw bad('Please enter your name.');
  if (!EMAIL.test(email)) throw bad('Please enter a valid email address.');
  if (!(await verified(email, 'refer'))) throw bad('Please verify your email address first.');
  let r = await one('SELECT * FROM referrers WHERE lower(email)=$1', [email]);
  if (!r) {
    for (let i = 0; i < 5 && !r; i++) r = await one('INSERT INTO referrers(code, name, email) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING *', [randomCode(8), name, email]);
  }
  const link = `${siteBase(req)}/apply?ref=${r.code}`;
  await sendMail({ to: email, kind: 'referral', subject: `Your ${BRAND} referral link`,
    text: `Hi ${r.name.split(' ')[0]},\n\nHere's your personal referral link:\n${link}\n\nYour code: ${r.code}\n\nWhen someone you refer completes a donation, you'll receive $500. Thank you for spreading the word!\n\n— ${BRAND}` });
  res.json({ ok: true, code: r.code, link });
});

// ───────── 联系我们 ─────────
router.post('/contact', rateLimit('contact', 6, 60 * 60_000), async (req, res) => {
  const c = { name: str(req.body?.name, 120), email: str(req.body?.email).toLowerCase(), topic: CONTACT_TOPICS.includes(req.body?.topic) ? req.body.topic : 'Other', message: str(req.body?.message, 4000) };
  if (req.body?.website) return res.json({ ok: true });
  if (!c.name || !EMAIL.test(c.email) || c.message.length < 5) throw bad('Please fill in your name, email and message.');
  if (!(await verified(c.email, 'contact'))) throw bad('Please verify your email address first.');
  await query('INSERT INTO contacts(name, email, topic, message) VALUES ($1,$2,$3,$4)', [c.name, c.email, c.topic, c.message]);
  await sendMail({ to: c.email, kind: 'contact', subject: `We got your message — ${BRAND}`, text: `Hi ${c.name.split(' ')[0]},\n\nThanks for reaching out about "${c.topic}". We'll get back to you within 1–2 business days.\n\n— ${BRAND}` });
  res.json({ ok: true });
});

