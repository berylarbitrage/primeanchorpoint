// goodbeginningsclub → 美麒麟：签名、建档、状态只往前走、拒绝改 Disqualified
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meqilin-gbc-'));
process.env.DATA_DIR = dir;
process.env.MQ_AI = 'off';
process.env.GBC_SYNC_SECRET = 'gbc-test-secret';
delete process.env.DATABASE_URL;

const express = (await import('express')).default;
const { migrate, one, close } = await import('../src/db/index.js');
const { seed } = await import('../src/db/seed.js');
const { router, signGbc } = await import('../src/routes/gbc.js');
const { gbcTarget } = await import('../public/js/gbc.js');

let server, base;
before(async () => {
  await migrate();
  await seed();
  const app = express();
  app.use('/api/integrations', express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));
  app.use('/api', router);
  app.use((err, _req, res, _next) => { console.error(err); res.status(500).json({ error: err.message }); });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server?.close(); await close(); fs.rmSync(dir, { recursive: true, force: true }); });

const push = async (payload, headers) => {
  const body = JSON.stringify(payload);
  const r = await fetch(`${base}/api/integrations/gbc/applications`, { method: 'POST', headers: { 'content-type': 'application/json', ...(headers || signGbc(body)) }, body });
  return { status: r.status, body: await r.json() };
};
const app = (extra = {}) => ({ id: '7d1c9a40-0000-4000-8000-000000000001', donor_type: 'egg', first_name: 'Test', last_name: 'Applicant',
  email: 'applicant@example.test', phone: '+1 415 555 0100', date_of_birth: '2001-05-04', state: 'CA', zip: '94110', country: 'US',
  education: 'Bachelor', height_in: 66, weight_lb: 130, bmi: 21, status: 'new', ...extra });

test('状态对应：只往前走，拒绝 / 退出改 Disqualified', () => {
  assert.deepEqual(gbcTarget('full_app_submitted', { funnel_stage: 'prescreen', status: 'Lead' }), { funnel_stage: 'application', status: 'Qualified' });
  assert.equal(gbcTarget('screening', { funnel_stage: 'candidate', status: 'Candidate' }), null, '我们这边已经更靠前，不退回');
  assert.equal(gbcTarget('rejected', { funnel_stage: 'interview', status: 'Aspirant' }).status, 'Disqualified');
});

test('GBC 推申请：签名不对拒绝；新预审建档；状态推进；同一个 id 不重复建', async () => {
  assert.equal((await push(app(), { 'x-gbc-timestamp': String(Math.floor(Date.now() / 1000)), 'x-gbc-signature': 'sha256=00' })).status, 401);
  const old = Math.floor(Date.now() / 1000) - 3600;
  assert.equal((await push(app(), signGbc(JSON.stringify(app()), old))).status, 401, '过期的签名拒绝');

  const r1 = await push(app());
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  const [a] = r1.body.results;
  assert.equal(a.created, true);
  assert.match(a.code, /^D-US-\d{8}-\d{3}$/);
  assert.deepEqual([a.funnel_stage, a.status, a.gbc_status], ['prescreen', 'Lead', 'new']);
  const d = await one('SELECT * FROM donors WHERE id=$1', [a.id]);
  assert.equal(d.profile.height_in, 66);
  assert.equal(d.profile.source, 'goodbeginningsclub');
  const idn = await one('SELECT * FROM donor_identities WHERE donor_id=$1', [a.id]);
  assert.equal(idn.first_name, 'Test');
  assert.equal(idn.email, 'applicant@example.test');
  const steps = await one(`SELECT count(*)::int AS n FROM steps WHERE donor_id=$1`, [a.id]);
  assert.ok(steps.n > 0, '建档流程已生成');

  const r2 = await push({ applications: [app({ status: 'screening' })] });
  const [b] = r2.body.results;
  assert.equal(b.id, a.id, '同一条申请不重复建档');
  assert.deepEqual([b.created, b.funnel_stage, b.status, b.gbc_status], [false, 'interview', 'Aspirant', 'screening']);

  const r3 = await push(app({ status: 'withdrawn' }));
  assert.equal(r3.body.results[0].status, 'Disqualified');
  const bad = await push(app({ id: 'x2', status: 'bogus' }));
  assert.match(bad.body.results[0].error, /不认识的状态/);
});
