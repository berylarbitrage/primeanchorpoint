// 流程引擎测试：在临时目录里建库 + 跑演示数据（seed 本身就是一次完整流程），再验证几条关键规则。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meqilin-test-'));
process.env.DATA_DIR = dir;
delete process.env.DATABASE_URL;

const { migrate, one, many, tx, close } = await import('../src/db/index.js');
const { seed } = await import('../src/db/seed.js');
const { seedRefs } = await import('./seed-refs.js');
let R = {};
const { completeStep, createCycleForCase } = await import('../src/domain/workflow.js');

let cs;
before(async () => {
  await migrate();
  await seed();
  R = await seedRefs();
  cs = await one(`SELECT * FROM users WHERE username='cs'`);
});
after(async () => { await close(); fs.rmSync(dir, { recursive: true, force: true }); });

const stepOf = (code, key) => one(
  `SELECT s.* FROM steps s JOIN cases c ON c.id=s.case_id WHERE c.code=$1 AND s.step_key=$2 ORDER BY attempt_no DESC NULLS LAST LIMIT 1`, [code, key]);

test('必传文件没传齐，不能完成', async () => {
  const s = await stepOf(R.C0098, 'gc_match');
  await assert.rejects(tx((q) => completeStep(q, cs, s.id)), /还缺 1 个必传文件/);
});

test('关卡没过不能完成；非管理员不能强制放行', async () => {
  const s = await one(`SELECT s.* FROM steps s JOIN donor_cycles y ON y.id=s.donor_cycle_id WHERE y.code='${R.Y0201}' AND s.step_key='cycle_schedule'`);
  await one(`INSERT INTO documents(donor_cycle_id, step_id, category, label, file_name, original_name, storage_key) VALUES ($1,$2,'schedule','周期日程','x','x','x') RETURNING id`, [s.donor_cycle_id, s.id]);
  await assert.rejects(tx((q) => completeStep(q, cs, s.id)), (e) => e.detail?.gates?.join() === 'psych,legal');
  await assert.rejects(tx((q) => completeStep(q, cs, s.id, { override: '测试' })), /只有管理员/);
  const admin = await one(`SELECT * FROM users WHERE role='admin'`);
  await tx((q) => completeStep(q, admin, s.id, { override: '诊所特批' }));
  const log = await one(`SELECT * FROM audit_log WHERE action='gate_override' AND entity_id=$1`, [s.id]);
  assert.equal(log.detail.reason, '诊所特批');
});

test('共享步骤：镜像只读，主步骤完成后自动同步', async () => {
  const mirror = await one(`SELECT s.* FROM steps s JOIN cases c ON c.id=s.case_id WHERE c.code='${R.C0124}' AND s.step_key='donor_retrieved'`);
  assert.ok(mirror.mirror_of);
  await assert.rejects(tx((q) => completeStep(q, cs, mirror.id)), /只读/);
  // 已经由 ivf 完成的"捐卵第 2 期"同步到了周期
  const synced = await one(`SELECT s.status FROM steps s JOIN donor_cycles y ON y.id=s.donor_cycle_id WHERE y.code='${R.Y0201}' AND s.step_key='installment2'`);
  assert.equal(synced.status, 'done');
});

test('捐卵周期结清：捐献者回到 Candidate，记 Proven，周期数 +1', async () => {
  const d = await one(`SELECT * FROM donors WHERE code='${R.D031}'`);
  assert.equal(d.status, 'Candidate');
  assert.equal(d.proven, true);
  assert.equal(d.cycles_done, 1);
});

test('验孕阴性：新建第 2 次移植，旧记录保留', async () => {
  const attempts = await many(`SELECT * FROM transfer_attempts t JOIN cases c ON c.id=t.case_id WHERE c.code='${R.C0077}'`);
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].beta_result, 'negative');
  const betas = await many(`SELECT s.status, s.attempt_no FROM steps s JOIN cases c ON c.id=s.case_id WHERE c.code='${R.C0077}' AND s.step_key='beta' ORDER BY s.id`);
  assert.deepEqual(betas.map((b) => b.status), ['done', 'todo']);
  assert.equal(betas[1].attempt_no, 2);
});

test('条件步骤：精子来源 = 伴侣时不生成"选用捐精"', async () => {
  assert.equal(await stepOf(R.C0098, 'donor_sperm'), null);
  assert.ok(await stepOf(R.C0125, 'donor_sperm'));
});

test('换捐献者：旧周期记 Cancelled，新周期接上共享步骤', async () => {
  const c = await one(`SELECT id FROM cases WHERE code='${R.C0124}'`);
  const d053 = await one(`SELECT id FROM donors WHERE code='${R.D053}'`);
  const y = await tx((q) => createCycleForCase(q, cs, c.id, d053.id));
  assert.equal((await one(`SELECT status FROM donor_cycles WHERE code='${R.Y0201}'`)).status, 'Cancelled');
  const mirrored = await one(`SELECT mirror_of FROM steps WHERE donor_cycle_id=$1 AND step_key='installment2'`, [y.id]);
  assert.ok(mirrored.mirror_of, '新周期的第 2 期应镜像客户案例那一步');
});

test('捐献者档案的步骤清单能读出来（建档没有关卡）', async () => {
  const { loadSteps } = await import('../src/domain/steps-view.js');
  const d = await one(`SELECT id FROM donors WHERE code='${R.D054}'`);
  const steps = await loadSteps('donor', d.id);
  assert.ok(steps.length >= 6);
  assert.ok(steps.every((s) => s.gates.length === 0));
});
