// 演示数据：团队 4 人（密码都是 meqilin-demo-2026）、几十个申请（各个阶段都有）、推荐人、消息。
// node src/db/seed.js --reset 清空重来。名字和联系方式都是编的（example.com 邮箱、555 电话）。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { migrate, one, query, tx, close } from './index.js';
import { hashPassword } from '../auth.js';
import { evaluate } from '../../public/js/eligibility.js';
import { SECTIONS, fieldsFor, RELATIVES, DISCLOSURE_VERSION, DISCLOSURE_TEXT } from '../../public/js/full-app.js';
import { EDUCATION, HOW_HEARD } from '../../public/js/constants.js';

export const DEMO_PASSWORD = 'meqilin-demo-2026';
export const DEMO_USERS = [
  ['owner@meqilin.example', 'Grace', 'Bennett', 'owner'],
  ['admin@meqilin.example', 'Hannah', 'Liu', 'admin'],
  ['coord@meqilin.example', 'Olivia', 'Park', 'coordinator'],
  ['viewer@meqilin.example', 'Noah', 'Reed', 'viewer'],
];
export const DEMO_APPLICANT = 'maya.demo@example.com';

// ───────── 小 PNG（纯色 + 一个圆），给演示申请人当照片 ─────────
function crc32(buf) {
  let c;
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
export function portraitPng(seed, w = 120, h = 150) {
  const hues = [[214, 196, 170], [190, 205, 196], [222, 206, 188], [200, 190, 214], [228, 214, 196], [196, 212, 222]];
  const [r, g, b] = hues[seed % hues.length];
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const head = (x - w / 2) ** 2 + (y - h * 0.4) ** 2 < (w * 0.22) ** 2;
      const body = y > h * 0.66 && Math.abs(x - w / 2) < w * 0.36 - (h - y) * 0.2;
      const i = y * (w * 3 + 1) + 1 + x * 3;
      const k = head || body ? 0.72 : 1;
      raw[i] = r * k; raw[i + 1] = g * k; raw[i + 2] = b * k;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** 一份填好的部分（演示 / 测试用） */
export function sampleSection(k, type, n = 0) {
  const section = SECTIONS.find((s) => s.k === k);
  const a = {};
  const pick = (opts) => opts[(n + opts.length) % opts.length];
  for (let pass = 0; pass < 2; pass++) {
    for (const f of fieldsFor(section, type, a)) {
      if (a[f.k] !== undefined) continue;
      if (f.type === 'select') a[f.k] = pick(f.options.filter((o) => !/Don't know|Prefer not/.test(o)));
      else if (f.type === 'multi') a[f.k] = f.options.includes('None of these') ? ['None of these'] : [pick(f.options)];
      else if (f.type === 'yesno') a[f.k] = 'no';
      else if (f.type === 'number') a[f.k] = f.k === 'sibling_count' ? 1 : f.k === 'cycle_length' ? 28 : f.k === 'first_period' ? 12 : f.min ?? 0;
      else if (f.type === 'school') a[f.k] = [pick(['UC San Diego', 'Arizona State University', 'University of Texas at Austin', 'NYU'])];
      else if (f.type === 'relatives') a[f.k] = Object.fromEntries(RELATIVES.map(([rk], i) => [rk, { living: i < 2 ? 'Living' : pick(['Living', 'Deceased']), age: String(i < 2 ? 52 + n % 6 : 74 + i), eyes: 'Brown', hair: 'Dark brown', education: "Bachelor's" }]));
      else if (f.type === 'siblings') a[f.k] = [{ relation: pick(['Sister', 'Brother']), living: 'Living', age: '24', health: 'Healthy' }];
      else if (f.type === 'textarea') a[f.k] = pick(['I love hiking, cooking for friends and reading on weekends.', 'Curious, warm and organized — the friend who plans the trips.', 'I want to help a family experience the joy mine gave me.']);
      else a[f.k] = pick(['Graphic design', 'Nursing student', 'Marketing coordinator', 'Software engineer']);
    }
  }
  return a;
}

const FIRST = { egg: ['Maya', 'Sophie', 'Ava', 'Chloe', 'Emma', 'Lily', 'Zoe', 'Mia', 'Hana', 'Isla', 'Ruby', 'Nora', 'Leah', 'Elena', 'Claire', 'Jade'], sperm: ['Lucas', 'Ethan', 'Owen', 'Daniel', 'Leo', 'Ryan', 'Kai', 'Adam', 'Jonah', 'Miles'] };
const LAST = ['Carter', 'Nguyen', 'Brooks', 'Kim', 'Rivera', 'Hughes', 'Patel', 'Morgan', 'Chen', 'Foster', 'Ward', 'Silva', 'Ross', 'Tanaka', 'Hayes', 'Price'];
const PLACES = [['CA', '92101'], ['CA', '94110'], ['TX', '78701'], ['NY', '10001'], ['WA', '98101'], ['AZ', '85004'], ['FL', '33101'], ['IL', '60601'], ['CO', '80202'], ['MA', '02108']];
// [状态, 第几天前交的预审, 类型]
const PLAN = [
  ['new', 0, 'egg'], ['new', 1, 'egg'], ['new', 1, 'sperm'], ['new', 2, 'egg'], ['new', 4, 'egg'], ['new', 5, 'sperm'], ['new', 6, 'egg'],
  ['contacted', 3, 'egg'], ['contacted', 6, 'sperm'], ['contacted', 8, 'egg'],
  ['full_app_pending', 6, 'egg'], ['full_app_pending', 9, 'egg'], ['full_app_pending', 12, 'sperm'], ['full_app_pending', 15, 'egg'],
  ['full_app_submitted', 14, 'egg'], ['full_app_submitted', 18, 'sperm'], ['full_app_submitted', 21, 'egg'],
  ['screening', 30, 'egg'], ['screening', 34, 'egg'], ['active', 45, 'egg'], ['active', 52, 'sperm'], ['matched', 70, 'egg'], ['completed', 120, 'egg'],
  ['rejected', 10, 'egg'], ['rejected', 16, 'sperm'], ['withdrawn', 40, 'egg'],
];

export async function seed() {
  const filesDir = path.join(config.dataDir, 'files');
  await tx(async (q) => {
    const pw = hashPassword(DEMO_PASSWORD);
    for (const [email, f, l, role] of DEMO_USERS) {
      await query(`INSERT INTO users(email, first_name, last_name, role, password_hash, activated_at) VALUES ($1,$2,$3,$4,$5, now() - interval '200 days')`, [email, f, l, role, pw], q);
    }
    const owner = await one(`SELECT id FROM users WHERE role='admin'`, [], q);
    const coord = await one(`SELECT id FROM users WHERE role='coordinator'`, [], q);
    await query(`INSERT INTO referrers(code, name, email, created_at) VALUES ('RACHEL24','Rachel Adams','rachel.demo@example.com', now() - interval '90 days'),
      ('CAMPUS77','Campus Wellness Club','campus.demo@example.com', now() - interval '60 days')`, [], q);

    for (let i = 0; i < PLAN.length; i++) {
      const [status, days, type] = PLAN[i];
      const first = i === 11 ? 'Maya' : FIRST[type][i % FIRST[type].length];
      const last = LAST[(i * 7) % LAST.length];
      const email = i === 11 ? DEMO_APPLICANT : `${first}.${last}.${i}@example.com`.toLowerCase();
      const [state, zip] = PLACES[i % PLACES.length];
      const age = type === 'egg' ? 21 + (i % 8) + (i === 4 ? 9 : 0) : 22 + (i % 11);
      const dob = new Date(Date.now() - (age * 365.25 + 40 + i * 9) * 864e5).toISOString().slice(0, 10);
      const height = type === 'egg' ? 63 + (i % 6) : 68 + (i % 7) - (i === 5 ? 2 : 0);
      const weight = type === 'egg' ? 118 + (i * 5) % 30 + (i === 6 ? 45 : 0) : 160 + (i * 3) % 25;
      const a = { donor_type: type, date_of_birth: dob, height_in: height, weight_lb: weight, smoker: i === 9, regular_cycles: type === 'egg' ? i !== 1 : null, education: EDUCATION[2 + (i % 4)] };
      const ev = evaluate(a);
      const created = `now() - interval '${days} days' - interval '${(i * 37) % 600} minutes'`;
      const app = await one(`INSERT INTO applications(public_id, donor_type, first_name, last_name, email, phone, sms_consent, date_of_birth, country, state, zip, education, how_heard,
          height_in, weight_lb, bmi, smoker, regular_cycles, birth_control, prescreen_details, eligible, fail_reasons, referral_code, status, created_at, updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,true,$7,'US',$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22, ${created}, ${created}) RETURNING *`,
      [`DEMO${String(i + 1).padStart(4, '0')}`, type, first, last, email, `+1 619 555 ${String(100 + i).padStart(4, '0')}`, dob, state, zip, a.education,
        i % 5 === 3 ? null : HOW_HEARD[i % HOW_HEARD.length], height, weight, ev.bmi, a.smoker, a.regular_cycles, type === 'egg' ? 'Pill' : null,
        JSON.stringify({ schools: [{ name: ['UC San Diego', 'Arizona State University', 'University of Texas at Austin', 'NYU'][i % 4], level: "Bachelor's degree" }], occupation: ['Student', 'Nurse', 'Designer', 'Engineer', 'Teacher'][i % 5], aboutMe: 'I love the outdoors and spending time with my family. Helping someone start theirs would mean a lot to me.' }),
        ev.eligible, ev.reasons, i % 5 === 3 ? (i % 2 ? 'RACHEL24' : 'CAMPUS77') : null, status], q);
      fs.mkdirSync(path.join(filesDir, String(app.id)), { recursive: true });
      for (let p = 0; p < 3; p++) {
        const key = `${app.id}/${crypto.randomBytes(8).toString('hex')}.png`;
        const png = portraitPng(i + p);
        fs.writeFileSync(path.join(filesDir, key), png);
        await query(`INSERT INTO files(application_id, kind, file_name, storage_key, mime, size_bytes, created_at) VALUES ($1,'photo',$2,$3,'image/png',$4, ${created})`, [app.id, `photo-${p + 1}.png`, key, png.length], q);
      }
      await query(`INSERT INTO audit_log(action, application_id, meta, at) VALUES ('prescreen',$1,$2, ${created})`, [app.id, JSON.stringify({ eligible: ev.eligible })], q);
      if (status === 'new') continue;
      await query(`INSERT INTO messages(application_id, direction, subject, body, author_id, email_status, read_at, created_at) VALUES ($1,'outbound',$2,$3,$4,'sent', now(), ${created} + interval '1 day')`,
        [app.id, "Let's set up a quick intro call", `Hi ${first},\n\nThanks for applying to MeQilin! I'd love to set up a short call. What times work for you this week?`, coord.id], q);
      if (['contacted', 'full_app_submitted'].includes(status) || i === 11) {
        await query(`INSERT INTO messages(application_id, direction, body, created_at) VALUES ($1,'inbound',$2, ${created} + interval '1 day 3 hours')`, [app.id, 'Hi! Thursday afternoon works great for me. Looking forward to it.'], q);
      }
      if (status === 'contacted') continue;
      const user = await one(`INSERT INTO users(email, first_name, last_name, role, password_hash, activated_at) VALUES ($1,$2,$3,'applicant',$4, ${i === 13 ? 'NULL' : `${created} + interval '3 days'`}) RETURNING id`,
        [email, first, last, i === 13 ? null : pw], q);
      await query(`UPDATE applications SET user_id=$2, invited_at=${created} + interval '2 days' WHERE id=$1`, [app.id, user.id], q);
      if (['rejected', 'withdrawn'].includes(status) && i !== 25) continue;
      const done = ['full_app_pending'].includes(status) ? SECTIONS.slice(0, i === 11 ? 2 : i % 4).map((s) => s.k) : SECTIONS.map((s) => s.k);
      const sections = Object.fromEntries(done.map((k) => [k, sampleSection(k, type, i)]));
      const submitted = status !== 'full_app_pending';
      await query(`INSERT INTO full_applications(application_id, sections, completed_sections, signed_name, signed_at, attestation, submitted_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [app.id, JSON.stringify(sections), done, submitted ? `${first} ${last}` : null, submitted ? new Date(Date.now() - (days - 6) * 864e5) : null,
          submitted ? JSON.stringify({ disclosure_version: DISCLOSURE_VERSION, disclosure_text: DISCLOSURE_TEXT }) : null, submitted ? new Date(Date.now() - (days - 6) * 864e5) : null], q);
      if (['screening', 'active', 'matched', 'completed'].includes(status)) {
        await query(`UPDATE applications SET meqilin_code=$2, meqilin_status=$3, meqilin_synced_at=now() WHERE id=$1`, [app.id, `E-US-${String(310 + i).padStart(4, '0')}`, { screening: 'Aspirant', active: 'Candidate', matched: 'Active Donor', completed: 'Retired' }[status]], q);
      }
    }
    await query(`INSERT INTO notes(application_id, author_id, body) SELECT id, $1, '电话聊过：很积极，周末都有空，想先了解报酬和时间安排。' FROM applications WHERE status='full_app_submitted'`, [owner.id], q);
    await query(`INSERT INTO contacts(name, email, topic, message) VALUES ('Jamie Fox', 'jamie.demo@example.com', 'Egg donation', 'Hi, is there an age limit for egg donation if I already have kids?')`, [], q);
  });
  console.log('[seed] done');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes('--reset')) {
    fs.rmSync(path.join(config.dataDir, 'pgdata'), { recursive: true, force: true });
    fs.rmSync(path.join(config.dataDir, 'files'), { recursive: true, force: true });
    fs.rmSync(path.join(config.dataDir, 'outbox'), { recursive: true, force: true });
  }
  await migrate();
  if (!(await one('SELECT 1 FROM users LIMIT 1'))) await seed();
  await close();
}
