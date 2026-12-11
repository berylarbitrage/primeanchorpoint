// 流程引擎：按模板生成步骤、完成步骤（查必传文件和关卡）、推进状态、两边镜像同步、移植循环。
// 只接受数据库句柄 q，不碰 HTTP。所有写操作由调用方包在 tx() 里。
import { nextCode } from './codes.js';
import { one, many, query } from '../db/index.js';
import { queueRecruitPush } from './recruit-sync.js';
import { audit } from './audit.js';

export class WorkflowError extends Error {
  constructor(message, detail) { super(message); this.status = 409; this.detail = detail; }
}

const COL = { case: 'case_id', donor: 'donor_id', donor_cycle: 'donor_cycle_id' };
const FUNNEL_AFTER = { prescreen: 'application', application: 'interview', interview: 'aspirant', benefits: 'candidate' };

export function subjectOf(step) {
  if (step.case_id) return ['case', step.case_id];
  if (step.donor_id) return ['donor', step.donor_id];
  return ['donor_cycle', step.donor_cycle_id];
}

export const latestTemplate = (key, q) =>
  one('SELECT * FROM workflow_templates WHERE key=$1 AND active ORDER BY version DESC LIMIT 1', [key], q);

/** 条件步骤：when 里每一项都要和 settings 相等才生成。 */
export const applies = (stepDef, settings) =>
  !stepDef.when || Object.entries(stepDef.when).every(([k, v]) => settings?.[k] === v);

/**
 * 按模板给一个案例 / 捐献者 / 周期生成步骤。
 * onlyLoop：移植循环时只重新生成 loop='transfer' 的步骤。
 */
export async function instantiate(q, { subject, id, template, settings = {}, onlyLoop = null, attemptNo = null }) {
  const col = COL[subject];
  const defs = template.definition.steps.filter((s) => applies(s, settings) && (!onlyLoop || s.loop === onlyLoop));
  const all = template.definition.steps;
  // 客户案例：按家庭成员拆（who = F / M / each）
  const people = subject === 'case' ? await casePeople(q, id) : [];
  let n = 0;
  for (const def of defs) {
    for (const person of stepPeople(def, people)) {
      await query(
        `INSERT INTO steps(${col}, step_key, seq, stage, name, def, attempt_no, person_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, def.key, all.indexOf(def) + 1, def.stage, stepName(def, person, people), JSON.stringify(def), attemptNo, person?.id || null],
        q,
      );
      n += 1;
    }
  }
  return n;
}

export const casePeople = (q, caseId) => many(
  'SELECT p.id, p.sex, p.name_zh FROM client_people p JOIN cases c ON c.client_id=p.client_id WHERE c.id=$1 ORDER BY p.sort, p.id', [caseId], q);

/** 这一步落到哪些人身上：[null] = 全家一条 */
export function stepPeople(def, people) {
  if (!def.who || !people.length) return [null];
  if (def.who === 'each') return people;
  if (people.length === 1) return people;
  const hit = people.find((p) => p.sex === def.who);
  return [hit || null];
}
export const stepName = (def, person, people) => (person && people.length > 1 ? `${def.name}（${person.name_zh}）` : def.name);

/** 必传文件里还缺哪些（按 label 对上传到这一步的文件）。 */
export async function missingDocs(q, step) {
  const need = step.def.docs || [];
  if (!need.length || step.mirror_of) return [];
  const have = await many('SELECT label FROM documents WHERE step_id=$1', [step.id], q);
  const got = new Set(have.map((r) => r.label));
  return need.filter((d) => !got.has(d.label));
}

/** 没通过的关卡。医疗 / 心理 / 法律 / 背景调查看 clearances，资金到位看 funds 步骤。 */
export async function unmetGates(q, step) {
  const gates = step.def.gate || [];
  if (!gates.length) return [];
  const [subject, id] = subjectOf(step);
  const col = COL[subject];
  const cleared = new Set(
    (await many(`SELECT kind FROM clearances WHERE ${col}=$1 AND result='cleared'`, [id], q)).map((r) => r.kind),
  );
  const funded = await one(
    `SELECT 1 FROM steps WHERE ${col}=$1 AND status='done' AND (def->>'funds')::boolean`, [id], q,
  );
  return gates.filter((g) => (g === 'funded' ? !funded : !cleared.has(g)));
}

async function setStatus(q, user, entity, id, status) {
  const table = { case: 'cases', donor: 'donors', cycle: 'donor_cycles' }[entity];
  const before = await one(`SELECT status FROM ${table} WHERE id=$1`, [id], q);
  if (!before || before.status === status) return;
  await query(`UPDATE ${table} SET status=$2 ${status === 'Closed' ? ', closed_at=now()' : ''} WHERE id=$1`, [id, status], q);
  await audit(q, user?.id, 'status', table, id, { from: before.status, to: status });
  if (entity === 'donor') await queueRecruitPush(q, id); // 从招募网站进来的捐献者：状态推回招募网站
}

async function applyStatusChanges(q, user, step) {
  const sets = step.def.sets || {};
  const [subject, id] = subjectOf(step);
  if (sets.case && subject === 'case') await setStatus(q, user, 'case', id, sets.case);
  if (sets.donor) {
    const donorId = subject === 'donor' ? id
      : (await one('SELECT donor_id FROM donor_cycles WHERE id=$1', [id], q)).donor_id;
    await setStatus(q, user, 'donor', donorId, sets.donor);
  }
  if (sets.cycle && subject === 'donor_cycle') {
    await setStatus(q, user, 'cycle', id, sets.cycle);
    if (sets.cycle === 'Closed') {
      // 周期结清：捐献者回到可匹配，记为 Proven，周期数 +1
      const c = await one('SELECT donor_id FROM donor_cycles WHERE id=$1', [id], q);
      await query(`UPDATE donors SET cycles_done = cycles_done + 1, proven = true WHERE id=$1`, [c.donor_id], q);
      await setStatus(q, user, 'donor', c.donor_id, 'Candidate');
    }
  }
  if (subject === 'donor' && FUNNEL_AFTER[step.step_key]) {
    await query('UPDATE donors SET funnel_stage=$2 WHERE id=$1', [id, FUNNEL_AFTER[step.step_key]], q);
  }
  if (step.def.list && subject === 'donor') await query('UPDATE donors SET listed=true WHERE id=$1', [id], q);
}

async function refreshStage(q, step) {
  const [subject, id] = subjectOf(step);
  if (subject !== 'case') return;
  const next = await one(`SELECT stage FROM steps WHERE case_id=$1 AND status='todo' ORDER BY COALESCE(attempt_no,1), seq LIMIT 1`, [id], q);
  await query('UPDATE cases SET current_stage=$2 WHERE id=$1', [id, next?.stage || 'closing'], q);
}

/** 把主步骤的完成同步到镜像，并在另一边的工作台留一条"更新"。 */
async function syncMirrors(q, user, master) {
  const mirrors = await many(`SELECT * FROM steps WHERE mirror_of=$1 AND status='todo'`, [master.id], q);
  for (const m of mirrors) {
    await query(`UPDATE steps SET status='done', done_at=now(), done_by=$2 WHERE id=$1`, [m.id, user?.id || null], q);
    const [subject, id] = subjectOf(m);
    await audit(q, user?.id, 'sync', subject === 'case' ? 'cases' : 'donor_cycles', id,
      { step: m.name, from: master.case_id ? 'ivf' : 'donor', master_step: master.id });
    await applyStatusChanges(q, user, m);
    await refreshStage(q, m);
  }
}

/** 完成一步。opts: { outcome: 'positive'|'negative', override: '强制放行理由' } */
export async function completeStep(q, user, stepId, opts = {}) {
  const step = await one('SELECT * FROM steps WHERE id=$1 FOR UPDATE', [stepId], q);
  if (!step) throw new WorkflowError('步骤不存在');
  if (step.mirror_of) throw new WorkflowError('这是另一边的共享步骤，只读；由对方完成后自动同步');
  if (step.status !== 'todo') throw new WorkflowError('这一步已经处理过了');

  const missing = await missingDocs(q, step);
  if (missing.length) throw new WorkflowError(`还缺 ${missing.length} 个必传文件：${missing.map((m) => m.label).join('、')}`, { missing });

  const gates = await unmetGates(q, step);
  if (gates.length) {
    if (!opts.override) throw new WorkflowError('关卡未通过', { gates });
    if (user.role !== 'admin') throw new WorkflowError('只有管理员可以强制放行');
    await audit(q, user.id, 'gate_override', 'steps', step.id, { gates, reason: opts.override });
  }

  if (step.def.outcome === 'beta' && !['positive', 'negative'].includes(opts.outcome)) {
    throw new WorkflowError('请选择验孕结果：阳性或阴性');
  }

  await query(
    `UPDATE steps SET status='done', done_at=now(), done_by=$2, gate_override=$3 WHERE id=$1`,
    [step.id, user.id, gates.length ? opts.override : null], q,
  );
  await audit(q, user.id, 'complete_step', 'steps', step.id, { name: step.name, outcome: opts.outcome });

  const [subject, id] = subjectOf(step);
  for (const kind of step.def.clears || []) {
    await query(
      `INSERT INTO clearances(kind, ${COL[subject]}, result, decided_on, valid_until) VALUES ($1,$2,'cleared',current_date, $3)`,
      [kind, id, kind === 'psych' ? new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10) : null], q,
    );
  }

  await applyStatusChanges(q, user, step);
  await notifyLinkedCase(q, user, step);
  if (step.def.outcome === 'beta') await handleBeta(q, user, step, opts.outcome);
  await syncMirrors(q, user, step);
  await refreshStage(q, step);
  return one('SELECT * FROM steps WHERE id=$1', [step.id], q);
}

/** 关联了 IP 案例的捐献周期，关键进展（筛查通过、状态变化）推到客户案例的工作台。 */
async function notifyLinkedCase(q, user, step) {
  if (!step.donor_cycle_id || !(step.def.clears || step.def.sets) || step.def.shared) return;
  const y = await one(`SELECT y.case_id, d.code FROM donor_cycles y JOIN donors d ON d.id=y.donor_id WHERE y.id=$1`, [step.donor_cycle_id], q);
  if (y?.case_id) await audit(q, user.id, 'sync', 'cases', y.case_id, { step: `捐献者 ${y.code}：${step.name}完成`, from: 'donor' });
}

/** 验孕：阳性 → Pregnant；阴性 → 新建第 N+1 次移植，从"移植日程"重新生成。旧记录保留。 */
async function handleBeta(q, user, step, outcome) {
  const caseId = step.case_id;
  const n = step.attempt_no || 1;
  await query(
    `INSERT INTO transfer_attempts(case_id, attempt_no, beta_result) VALUES ($1,$2,$3)
     ON CONFLICT (case_id, attempt_no) DO UPDATE SET beta_result = EXCLUDED.beta_result`,
    [caseId, n, outcome], q,
  );
  if (outcome === 'positive') {
    await setStatus(q, user, 'case', caseId, 'Pregnant');
    return;
  }
  const c = await one('SELECT template_id, settings FROM cases WHERE id=$1', [caseId], q);
  const template = await one('SELECT * FROM workflow_templates WHERE id=$1', [c.template_id], q);
  // 后面还没做的步骤（心跳、出生……）排到新一次移植之后
  await query(`UPDATE steps SET attempt_no=$3 WHERE case_id=$1 AND status='todo' AND seq > $2`, [caseId, step.seq, n + 1], q);
  await instantiate(q, { subject: 'case', id: caseId, template, settings: c.settings, onlyLoop: 'transfer', attemptNo: n + 1 });
  await audit(q, user.id, 'new_transfer_attempt', 'cases', caseId, { attempt: n + 1 });
}

export async function markNA(q, user, stepId, reason) {
  if (!reason?.trim()) throw new WorkflowError('标"不适用"必须写原因');
  const step = await one('SELECT * FROM steps WHERE id=$1', [stepId], q);
  if (!step || step.status !== 'todo') throw new WorkflowError('这一步不能标不适用');
  if (step.mirror_of) throw new WorkflowError('共享步骤只读');
  await query(`UPDATE steps SET status='na', na_reason=$2, done_at=now(), done_by=$3 WHERE id=$1`, [stepId, reason.trim(), user.id], q);
  await audit(q, user.id, 'mark_na', 'steps', stepId, { reason });
  await syncMirrors(q, user, step);
  await refreshStage(q, step);
}

/**
 * 两边联动：客户案例和捐献周期里 shared.key 相同的步骤，owner 那边是主，另一边设 mirror_of。
 * 主步骤已经完成的，镜像直接标完成。
 */
export async function linkMirrors(q, caseId, cycleId) {
  const cs = await many(`SELECT * FROM steps WHERE case_id=$1 AND def ? 'shared'`, [caseId], q);
  const ys = await many(`SELECT * FROM steps WHERE donor_cycle_id=$1 AND def ? 'shared'`, [cycleId], q);
  for (const c of cs) {
    const y = ys.find((s) => s.def.shared.key === c.def.shared.key);
    if (!y) continue;
    const [master, mirror] = c.def.shared.owner === 'ivf' ? [c, y] : [y, c];
    await query(
      `UPDATE steps SET mirror_of=$2, status=CASE WHEN $3 IN ('done','na') THEN 'done' ELSE status END,
              done_at=CASE WHEN $3 IN ('done','na') THEN $4::timestamptz ELSE done_at END WHERE id=$1`,
      [mirror.id, master.id, master.status, master.done_at], q,
    );
  }
}

/** 客户选定捐献者：新建一个捐卵周期（匹配对象 = IP），生成步骤，两边联动。换人时旧周期记 Cancelled。 */
export async function createCycleForCase(q, user, caseId, donorId, { travel = 'yes' } = {}) {
  const donor = await one('SELECT * FROM donors WHERE id=$1', [donorId], q);
  if (!donor || donor.kind !== 'egg') throw new WorkflowError('只能选捐卵捐献者');
  if (!['Candidate'].includes(donor.status)) throw new WorkflowError(`捐献者当前状态是 ${donor.status}，不能接新周期`);

  const old = await many(`SELECT id FROM donor_cycles WHERE case_id=$1 AND status NOT IN ('Closed','Cancelled')`, [caseId], q);
  for (const o of old) {
    await query(`UPDATE donor_cycles SET status='Cancelled', cancelled_reason='客户换捐献者', closed_at=now() WHERE id=$1`, [o.id], q);
    await query(`UPDATE steps SET mirror_of=NULL WHERE case_id=$1 AND mirror_of IN (SELECT id FROM steps WHERE donor_cycle_id=$2)`, [caseId, o.id], q);
    await audit(q, user.id, 'status', 'donor_cycles', o.id, { to: 'Cancelled', reason: '客户换捐献者' });
  }

  const template = await latestTemplate('egg_cycle', q);
  const settings = { match_target: 'ip', travel };
  const donorCountry = (await one('SELECT country FROM donors WHERE id=$1', [donorId], q))?.country || 'US';
  const cycleCode = await nextCode(q, 'cycle', donorCountry);
  const cycle = await one(
    `INSERT INTO donor_cycles(code, donor_id, kind, template_id, match_target, case_id, settings, status, clinic_id)
     VALUES ($1,$2,'egg',$3,'ip',$4,$5,'Proposed',(SELECT clinic_id FROM cases WHERE id=$4)) RETURNING *`,
    [cycleCode, donorId, template.id, caseId, JSON.stringify(settings)], q,
  );
  await instantiate(q, { subject: 'donor_cycle', id: cycle.id, template, settings });
  // "推荐给客户"这一步由客户选定直接完成
  await query(`UPDATE steps SET status='done', done_at=now(), done_by=$2, note='客户在 ivf 门户选定' WHERE donor_cycle_id=$1 AND step_key='recommend'`, [cycle.id, user.id], q);
  await linkMirrors(q, caseId, cycle.id);
  await audit(q, user.id, 'sync', 'donor_cycles', cycle.id, { step: '客户已选定，自动新建周期', from: 'ivf' });
  return cycle;
}
