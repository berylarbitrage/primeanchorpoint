// 真的和美麒麟对接：同一个进程里起招募网站和美麒麟的对接接口（美麒麟真实的代码和数据库），共享密钥。
// 招募网站交预审 → 美麒麟建捐献者档案；招募网站批准 → 美麒麟漏斗推进；美麒麟改状态 → 招募网站跟着走。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MQ = '../../meqilin';
const skip = !fs.existsSync(new URL(`${MQ}/node_modules/express`, import.meta.url)) && 'meqilin 没装依赖（cd ../meqilin && npm install）';
const SECRET = 'e2e-shared-secret';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'recruit-e2e-'));
delete process.env.DATABASE_URL;
delete process.env.SMTP_URL;
process.env.MQ_AI = 'off';
process.env.RECRUIT_SYNC_SECRET = SECRET;
process.env.MEQILIN_SYNC_SECRET = SECRET;

let mq; let recruit; // 两边的模块
let mqServer, recruitServer, recruitBase;
before(async () => {
  if (skip) return;
  // 美麒麟先导入（它的 config 在导入时读 DATA_DIR）
  process.env.DATA_DIR = path.join(tmp, 'meqilin');
  mq = {
    db: await import(`${MQ}/src/db/index.js`), seed: await import(`${MQ}/src/db/seed.js`), recruit: await import(`${MQ}/src/routes/recruit.js`),
    sync: await import(`${MQ}/src/domain/recruit-sync.js`), config: (await import(`${MQ}/src/config.js`)).config, express: (await import(`${MQ}/node_modules/express/index.js`)).default,
  };
  process.env.DATA_DIR = path.join(tmp, 'recruit');
  recruit = {
    db: await import('../src/db/index.js'), seed: await import('../src/db/seed.js'), server: await import('../server.js'),
    config: (await import('../src/config.js')).config, sync: await import('../src/domain/sync.js'), auth: await import('../src/auth.js'),
  };
  await mq.db.migrate();
  await mq.seed.seed();
  await recruit.db.migrate();
  await recruit.seed.seed();
  const app = mq.express();
  app.use('/api/integrations', mq.express.json({ limit: '5mb', verify: (req, _r, buf) => { req.rawBody = buf; } }));
  app.use('/api', mq.recruit.router);
  await new Promise((r) => { mqServer = app.listen(0, r); });
  await new Promise((r) => { recruitServer = recruit.server.createApp().listen(0, r); });
  recruitBase = `http://127.0.0.1:${recruitServer.address().port}`;
  recruit.config.meqilin.url = `http://127.0.0.1:${mqServer.address().port}`;
  mq.config.recruit.url = recruitBase;
});
after(async () => {
  mqServer?.close(); recruitServer?.close();
  await mq?.db.close(); await recruit?.db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const settle = async () => { await new Promise((r) => setTimeout(r, 80)); await recruit.sync.flushSync(); await mq.sync.flushRecruitOutbox(); };

test('招募网站 ⇄ 美麒麟：建档、推进、回推', { skip }, async () => {
  const { client, prescreen, applyForm, verifyEmail } = await import('./helpers.js');
  const c = client(recruitBase);
  await verifyEmail(c, 'e2e.donor@example.com');
  let r = await c.post('/apply', applyForm(prescreen({ email: 'e2e.donor@example.com', first_name: 'Ellie', last_name: 'Endtoend' })));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const pid = r.body.public_id;
  await settle();

  // 美麒麟那边建好了档案，编号回填到招募网站
  const donor = await mq.db.one('SELECT d.*, i.email FROM donors d JOIN donor_identities i ON i.donor_id=d.id WHERE d.recruit_application_id=$1', [pid]);
  assert.ok(donor, '美麒麟建档');
  assert.equal(donor.kind, 'egg');
  assert.equal(donor.email, 'e2e.donor@example.com');
  assert.equal(donor.recruit_status, 'new');
  let app = await recruit.db.one('SELECT * FROM applications WHERE public_id=$1', [pid]);
  assert.equal(app.meqilin_code, donor.code);

  // 招募网站后台：进入下一步 → 美麒麟漏斗到 application
  const admin = client(recruitBase);
  await admin.post('/login', { email: 'admin@meqilin.example', password: 'meqilin-demo-2026' });
  await admin.post(`/admin/applications/${pid}/decision`, { kind: 'next_step' });
  await admin.patch(`/admin/applications/${pid}/status`, { status: 'full_app_submitted' });
  await admin.post(`/admin/applications/${pid}/decision`, { kind: 'screening' });
  await settle();
  let d = await mq.db.one('SELECT funnel_stage, status, recruit_status FROM donors WHERE id=$1', [donor.id]);
  assert.deepEqual(d, { funnel_stage: 'interview', status: 'Aspirant', recruit_status: 'screening' });

  // 美麒麟面试通过 → Candidate → 推回招募网站 → 招募网站变"可匹配"，并且不再推回美麒麟
  const before = (await mq.db.one('SELECT count(*)::int AS n FROM donors WHERE recruit_application_id=$1', [pid])).n;
  await mq.db.tx(async (q) => {
    await mq.db.query(`UPDATE donors SET status='Candidate', funnel_stage='candidate' WHERE id=$1`, [donor.id], q);
    await mq.sync.queueRecruitPush(q, donor.id);
  });
  await settle();
  app = await recruit.db.one('SELECT status, meqilin_status FROM applications WHERE public_id=$1', [pid]);
  assert.deepEqual(app, { status: 'active', meqilin_status: 'Candidate' });
  assert.equal((await recruit.db.one(`SELECT count(*)::int AS n FROM sync_outbox o JOIN applications a ON a.id=o.application_id WHERE a.public_id=$1 AND o.sent_at IS NULL`, [pid])).n, 0);
  assert.equal((await mq.db.one('SELECT count(*)::int AS n FROM donors WHERE recruit_application_id=$1', [pid])).n, before, '没有重复建档');

  // 美麒麟淘汰 → 招募网站拒绝
  await mq.db.tx(async (q) => {
    await mq.db.query(`UPDATE donors SET status='Disqualified' WHERE id=$1`, [donor.id], q);
    await mq.sync.queueRecruitPush(q, donor.id);
  });
  await settle();
  assert.equal((await recruit.db.one('SELECT status FROM applications WHERE public_id=$1', [pid])).status, 'rejected');
  d = await mq.db.one('SELECT status FROM donors WHERE id=$1', [donor.id]);
  assert.equal(d.status, 'Disqualified');
});
