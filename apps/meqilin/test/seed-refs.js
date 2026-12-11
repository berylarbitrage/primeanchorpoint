// 演示数据里的几个案例 / 捐献者 / 周期。编号带建档日期，每次跑都不一样，所以按客户、捐献者姓名找。
import { one } from '../src/db/index.js';

const CASES = { C0077: '陈先生 & 刘先生', C0098: '张先生 & 李女士', C0123: '王女士', C0124: '赵女士 & 周先生', C0125: '孙女士', C0126: '吴先生 & 郑女士' };
const DONORS = { D031: 'Emily Ross', D045: 'Grace Lin', D052: 'Sophia Wong', D053: 'Hannah Kim', D054: 'Mia Tran' };

/** 返回 { C0098: 'C-US-…', D045: 'D-US-…', Y0201: 'Y-US-…' } */
export async function seedRefs() {
  const R = {};
  for (const [k, name] of Object.entries(CASES)) R[k] = (await one(`SELECT c.code FROM cases c JOIN clients cl ON cl.id=c.client_id WHERE cl.name_zh=$1`, [name])).code;
  for (const [k, name] of Object.entries(DONORS)) R[k] = (await one(`SELECT d.code FROM donors d JOIN donor_identities i ON i.donor_id=d.id WHERE i.legal_name=$1`, [name])).code;
  // Y0201：赵女士 & 周先生 选的 D045 的捐卵周期
  R.Y0201 = (await one(`SELECT y.code FROM donor_cycles y JOIN cases c ON c.id=y.case_id WHERE c.code=$1 ORDER BY y.id LIMIT 1`, [R.C0124])).code;
  return R;
}
