// 读取一个案例 / 捐献者 / 周期的步骤清单，带附件、缺件、关卡、共享标记。一次查完，不逐步查库。
import { many } from '../db/index.js';

const COL = { case: 'case_id', donor: 'donor_id', donor_cycle: 'donor_cycle_id' };

export async function loadSteps(subject, id) {
  const col = COL[subject];
  const steps = await many(
    `SELECT s.*, u.display_name AS done_by_name,
            m.case_id AS master_case_id, m.donor_cycle_id AS master_cycle_id,
            mc.code AS master_case_code, my.code AS master_cycle_code
     FROM steps s
     LEFT JOIN users u ON u.id = s.done_by
     LEFT JOIN steps m ON m.id = s.mirror_of
     LEFT JOIN cases mc ON mc.id = m.case_id
     LEFT JOIN donor_cycles my ON my.id = m.donor_cycle_id
     WHERE s.${col}=$1 ORDER BY COALESCE(s.attempt_no,1), s.seq`, [id]);
  const docs = await many(
    `SELECT id, step_id, category, label, file_name, sensitive, uploaded_at, summary_zh
     FROM documents WHERE step_id = ANY($1::bigint[]) ORDER BY uploaded_at`, [steps.map((s) => s.id)]);
  // 捐献者建档没有关卡；clearances 只挂在案例和周期上
  const cleared = subject === 'donor' ? new Set()
    : new Set((await many(`SELECT kind FROM clearances WHERE ${col}=$1 AND result='cleared'`, [id])).map((r) => r.kind));
  const funded = steps.some((s) => s.status === 'done' && s.def.funds);

  return steps.map((s) => {
    const own = docs.filter((d) => d.step_id === s.id);
    const got = new Set(own.map((d) => d.label));
    const missing = s.mirror_of ? [] : (s.def.docs || []).filter((d) => !got.has(d.label));
    const gates = (s.def.gate || []).filter((g) => (g === 'funded' ? !funded : !cleared.has(g)));
    return {
      id: s.id, key: s.step_key, seq: s.seq, stage: s.stage, name: s.name, status: s.status, person_id: s.person_id || null,
      role: s.def.role, required: s.def.docs || [], docs: own, missing, gates,
      outcome: s.def.outcome || null, attempt_no: s.attempt_no,
      due_at: s.due_at, done_at: s.done_at, done_by: s.done_by_name, na_reason: s.na_reason,
      gate_override: s.gate_override, note: s.note,
      shared: s.def.shared || null, sets: s.def.sets || null, clears: s.def.clears || null, funds: Boolean(s.def.funds), list: Boolean(s.def.list), mirror_of: s.mirror_of || null,
      mirror: s.mirror_of ? { side: s.master_case_id ? 'ivf' : 'donor', code: s.master_case_code || s.master_cycle_code } : null,
    };
  });
}

export const summarize = (steps) => {
  const live = steps.filter((s) => !s.mirror);
  const next = steps.find((s) => s.status === 'todo');
  return {
    total: steps.length,
    done: steps.filter((s) => s.status !== 'todo').length,
    missing_docs: live.filter((s) => s.status === 'todo').reduce((n, s) => n + s.missing.length, 0),
    next_step: next ? next.name : null,
  };
};
