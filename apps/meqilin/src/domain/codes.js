// 编号：前缀-国家-日期-序号，比如 C-US-20261211-001。
// 序号按"前缀 + 日期（北京时间）"每天从 001 起，在 code_counters 里原子地加一，并发建档也不会重号。
import { one } from '../db/index.js';
import { makeCode, ymdBeijing } from '../../public/js/intl.js';

export const PREFIX = { client: 'K', case: 'C', donor: 'D', cycle: 'Y', clinic: 'CL', org: 'OR' };

export async function nextCode(q, kind, country, at = new Date()) {
  const prefix = PREFIX[kind];
  if (!prefix) throw new Error(`unknown code kind ${kind}`);
  const day = ymdBeijing(at);
  const r = await one(
    `INSERT INTO code_counters(prefix, day, last) VALUES ($1,$2,1)
     ON CONFLICT (prefix, day) DO UPDATE SET last = code_counters.last + 1 RETURNING last`, [prefix, day], q);
  return makeCode(prefix, country, day, r.last);
}
