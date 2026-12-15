'use strict';

// ─── SLM GROUP 每周对账单 (Agency Statement) ──────────────────────────────────
// SLM 每周发来的对账单 (文件名如 IL1_Prime_11.30-12.06.26.csv), 一个文件分 3 段:
//   Part 1 工人工时: Week | Agency | Worker | Warehouse | Pay Rate ($/hr) | Markup % |
//     Rate From | Rate To | Regular Hours | Regular Pay | OT 1.5x | OT 1.5x Amount |
//     Double OT 2x | Double OT Amount | Hours Markup | Bonus | Fees | Back Pay … |
//     Worker Period Pay | Markup Pay | Total Payment
//     (Regular Pay / OT 1.5x / Hours Markup 这几列是文字算式, 如 "8.93 h x $31.50 = $281.30")
//   Part 1 汇总行 (Part 1 Total)
//   Part 2 Containers: 装柜 / 卸柜 (Date | Type | Container No | Qty | Unit Rate | Amount) + 合计行
//   Part 3: Part 1 Total + Part 2 Total = Due This Week
// 发票生成器的「工时计费」导入 Part 1, Part 2 装柜 (按小时: Qty = 工时, Unit Rate = 每小时价钱)
// 也并进来当一行「Container Loading」(不加 Markup); 卸柜 / 扣款提示另开 Container 发票或手动加。

const COMPANY = 'SLM Group Inc';

function norm(s) { return String(s == null ? '' : s).toLowerCase().replace(/[\s_]+/g, ' ').trim(); }
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const money = n => '$' + r2(n).toFixed(2);

// 数字格; 文字算式取开头的数 ("8.93 h x $31.50 = $281.30" → 8.93)
function num(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const m = String(v).replace(/[$,]/g, '').match(/^\s*(-?\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : null;
}
// 算式里 "x $31.50" 的单价
function rateInFormula(v) {
  const m = String(v == null ? '' : v).replace(/,/g, '').match(/x\s*\$?\s*(\d+(?:\.\d+)?)/i);
  return m ? parseFloat(m[1]) : null;
}
// 算式里 "= $281.30" 的金额
function amountInFormula(v) {
  const m = String(v == null ? '' : v).replace(/,/g, '').match(/=\s*\$?\s*(-?\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : null;
}
function isoDate(v) {
  if (typeof v === 'number' && v > 20000 && v < 80000) { // Excel 日期序号
    return new Date(Date.UTC(1899, 11, 30) + v * 86400000).toISOString().slice(0, 10);
  }
  const s = String(v == null ? '' : v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return '';
}

// 极简 CSV 解析 (支持引号、引号里的逗号/换行、"" 转义); 去掉 UTF-8 BOM
function parseCsv(text) {
  const s = String(text || '').replace(/^﻿/, '');
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  // 纯数字的格转成 number, 其他保持字符串 (日期 / 算式不动)
  return rows.map(r => r.map(c => {
    const t = c.trim();
    if (t === '') return null;
    return /^-?\d+(\.\d+)?$/.test(t) ? parseFloat(t) : t;
  }));
}

// Part 1 表头行号 (Worker + Pay Rate + Markup % + Total Payment), 不是 SLM 对账单则 -1
function slmHeaderIdx(rows) {
  for (let i = 0; i < Math.min((rows || []).length, 20); i++) {
    const h = (rows[i] || []).map(norm);
    if (h.includes('worker') && h.some(x => x.startsWith('pay rate')) && h.some(x => x.startsWith('markup')) && h.includes('total payment')) return i;
  }
  return -1;
}

function buildFromSlmStatement(rows) {
  const warnings = [];
  const hi = slmHeaderIdx(rows);
  const H = (rows[hi] || []).map(norm);
  const c = name => H.indexOf(name);
  const cs = pred => H.findIndex(pred);
  const col = {
    week: c('week'), agency: c('agency'), worker: c('worker'), warehouse: c('warehouse'),
    rate: cs(x => x.startsWith('pay rate')), markup: cs(x => x.startsWith('markup %') || x === 'markup'),
    from: c('rate from'), to: c('rate to'),
    regHours: c('regular hours'), regPay: c('regular pay'),
    // 表头有两种写法: "OT 1.5x" / "OT 1.5x Hours"、"Double OT 2x" / "Double OT 2x Hours"
    ot: cs(x => x === 'ot 1.5x' || x === 'ot 1.5x hours'), otAmt: c('ot 1.5x amount'),
    dt: cs(x => x === 'double ot 2x' || x === 'double ot 2x hours'), dtAmt: c('double ot amount'),
    bonus: c('bonus'), fees: c('fees'),
    bpReg: c('back pay regular hours'), bpOt: c('back pay ot hours'), bpDt: c('back pay dt hours'),
    bpWages: c('back pay wages'), bpMarkup: c('back pay markup'), bpTotal: c('back pay total'), bpPeriod: c('back pay period'),
    periodPay: c('worker period pay'), markupPay: c('markup pay'), total: c('total payment'),
  };
  const get = (r, k) => (col[k] >= 0 ? r[col[k]] : null);
  const str = (r, k) => { const v = get(r, k); return v == null ? '' : String(v).trim(); };

  let period = '', periodStart = '', periodEnd = '';
  const warehouses = [], employees = [], markupCounts = {};
  const dtRows = [], backPay = [], extras = [];
  let i = hi + 1;
  for (; i < rows.length; i++) {
    const r = rows[i] || [];
    const first = norm(r[0]);
    if (!r.some(v => v != null && String(v).trim() !== '')) break;   // 空行 = Part 1 明细结束
    if (/^part\s*\d/.test(first)) break;
    const name = str(r, 'worker');
    if (!name || /^total$/i.test(name)) continue;

    if (!periodStart) {
      const w = str(r, 'week');
      const pm = w.match(/(\d{4}-\d{1,2}-\d{1,2})\s*[~\-–—至]+\s*(\d{4}-\d{1,2}-\d{1,2})/);
      if (pm) { periodStart = isoDate(pm[1]); periodEnd = isoDate(pm[2]); period = `${periodStart} ~ ${periodEnd}`; }
    }
    const wh = str(r, 'warehouse');
    if (wh && !warehouses.includes(wh)) warehouses.push(wh);

    const rate = num(get(r, 'rate')) || 0;
    const regHours = num(get(r, 'regHours')) || 0;
    const otHours = num(get(r, 'ot')) || 0;
    const otRate = rateInFormula(get(r, 'ot')) || rateInFormula(get(r, 'otAmt')) || (rate ? r2(rate * 1.5) : null);
    const dtHours = num(get(r, 'dt')) || 0;
    let mk = num(get(r, 'markup'));
    mk = mk == null ? 0 : (mk > 1 ? mk / 100 : mk);          // "20" → 0.20
    const key = mk.toFixed(4);
    markupCounts[key] = (markupCounts[key] || 0) + 1;

    // 金额格可能是纯数字, 也可能是算式 "7.74 h x $31.50 = $243.81" (开头的数是工时, 不是金额)
    const amt = k => { const v = get(r, k); const f = amountInFormula(v); return f != null ? f : num(v); };
    if (dtHours > 0) dtRows.push(`${name} ${dtHours}h（${money(amt('dtAmt'))}）`);
    const bpTotal = num(get(r, 'bpTotal')) || num(get(r, 'bpWages')) || 0;
    if (bpTotal) backPay.push(`${name}${str(r, 'bpPeriod') ? '（' + str(r, 'bpPeriod') + '）' : ''} ${money(bpTotal)}`);
    const bonus = num(get(r, 'bonus')) || 0, fees = num(get(r, 'fees')) || 0;
    if (bonus) extras.push(`${name} Bonus ${money(bonus)}`);
    if (fees) extras.push(`${name} Fees ${money(fees)}`);

    const regPay = amountInFormula(get(r, 'regPay'));
    const otPay = amt('otAmt') != null ? amt('otAmt') : amountInFormula(get(r, 'ot'));
    const from = isoDate(get(r, 'from')), to = isoDate(get(r, 'to'));
    employees.push({
      name, type: '',
      regRate: rate,
      otRate,
      regHours,
      otHours,
      totalHours: Math.round((regHours + otHours) * 1000) / 1000,
      days: null,
      reimbursement: 0,
      markupRate: mk,
      regPay: regPay != null ? regPay : r2(regHours * rate),
      otPay,
      totalPay: num(get(r, 'periodPay')),
      afterMarkup: num(get(r, 'total')),
      rateFrom: from || null, rateTo: to || null,
    });
  }
  if (!employees.length) throw new Error('SLM 对账单里没有工人数据行');

  // 后面几段: Part 1 汇总 / Part 2 柜子 / Part 3 应付合计
  let part1Total = null, part2Total = null, dueThisWeek = null;
  const containers = [];
  for (let j = i; j < rows.length; j++) {
    const r = rows[j] || [];
    const h = r.map(norm);
    const first = h[0] || '';
    if (/^part\s*1\b/.test(first) && h.includes('part 1 total')) {
      const tc = h.indexOf('part 1 total'), d = rows[j + 1] || [];
      if (num(d[tc]) != null) part1Total = num(d[tc]);
    } else if (/^part\s*2\b/.test(first)) {
      const ti = h.indexOf('type'), qi = h.indexOf('qty'), ui = h.indexOf('unit rate'), ai = h.indexOf('amount'),
        ci = h.findIndex(x => x.startsWith('container')), di = h.indexOf('date');
      for (let k = j + 1; k < rows.length; k++) {
        const d = rows[k] || [];
        if (!d.some(v => v != null && String(v).trim() !== '')) { j = k; break; }
        const type = String(d[ti] == null ? '' : d[ti]).trim();
        if (/part 2 total/i.test(type)) { part2Total = num(d[ai]); continue; }
        if (/total/i.test(type) || !type) continue;
        containers.push({
          date: isoDate(d[di]), type, container_no: d[ci] == null ? '' : String(d[ci]).trim(),
          qty: num(d[qi]), unit_rate: num(d[ui]), amount: num(d[ai]),
        });
        j = k;
      }
    } else if (/^part\s*3\b/.test(first)) {
      const p1 = h.indexOf('part 1 total'), p2 = h.indexOf('part 2 total'), du = h.indexOf('due this week'), d = rows[j + 1] || [];
      if (p1 >= 0 && num(d[p1]) != null && part1Total == null) part1Total = num(d[p1]);
      if (p2 >= 0 && num(d[p2]) != null && part2Total == null) part2Total = num(d[p2]);
      if (du >= 0 && num(d[du]) != null) dueThisWeek = num(d[du]);
    }
  }
  if (part2Total == null && containers.length) part2Total = r2(containers.reduce((s, x) => s + (x.amount || 0), 0));

  let topMarkup = 0, topN = -1;
  for (const k of Object.keys(markupCounts)) if (markupCounts[k] > topN) { topN = markupCounts[k]; topMarkup = parseFloat(k); }
  const markupMultiplier = Math.round((1 + topMarkup) * 10000) / 10000;

  // Part 2 装柜 (LOAD) 是 工时 × 每小时价钱, 直接并进工时发票当一行: 工时 = Qty。
  // SLM 的 Unit Rate 已含 Markup (141.6 = 实付 118 × 1.2): 时薪填实付 (Unit Rate ÷ (1+Markup)),
  // 照常吃 Markup, 实付时薪也填上; 除不尽 (不是含 Markup 的价) 就按 Unit Rate 原价、不加 Markup
  const merged = [], leftover = [];
  for (const x of containers) {
    if (/^load/i.test(x.type) && x.qty > 0 && x.unit_rate > 0) {
      const amt = x.amount != null ? x.amount : r2(x.qty * x.unit_rate);
      const pre = topMarkup > 0 ? r2(x.unit_rate / (1 + topMarkup)) : null;
      const withMk = pre != null && Math.abs(r2(pre * (1 + topMarkup)) - x.unit_rate) < 0.005;
      const base = withMk ? pre : x.unit_rate;
      x.base_rate = base; x.with_markup = withMk;
      const inPeriod = x.date && (!periodStart || (x.date >= periodStart && x.date <= periodEnd));
      employees.push({
        name: 'Container Loading' + (x.container_no ? ' ' + x.container_no : ''), type: '',
        regRate: base, otRate: null, regHours: x.qty, otHours: 0, totalHours: x.qty,
        days: inPeriod ? { [x.date]: x.qty } : null,
        reimbursement: 0, markupRate: withMk ? topMarkup : 0, wageRate: withMk ? base : null,
        regPay: amt, otPay: 0, totalPay: amt, afterMarkup: amt,
        rateFrom: null, rateTo: null, part2: true,
      });
      merged.push(x);
    } else if ((x.amount || 0) !== 0) leftover.push(x);
  }
  const mergedTotal = r2(merged.reduce((s, x) => s + (x.amount != null ? x.amount : r2(x.qty * x.unit_rate)), 0));


  // 对账: 按发票生成器的算法 (每行 (正常+加班) × (1+Markup) 四舍五入到分) 算一遍, 跟 SLM 的 Part 1 Total 比。
  // 发票生成器每行算出来跟 SLM 的 Total Payment 差 5 分以内就直接用 SLM 的金额 (SLM 工时小数位更多, 尾差几分)。
  const part1Emps = employees.filter(e => !e.part2);
  const sumStmt = r2(part1Emps.reduce((s, e) => s + (e.afterMarkup || 0), 0));
  const ours = r2(employees.reduce((s, e) => {
    const calc = r2((e.regHours * e.regRate + e.otHours * (e.otRate || 0)) * (1 + e.markupRate));
    return s + (e.afterMarkup > 0 && Math.abs(calc - e.afterMarkup) <= 0.05 ? e.afterMarkup : calc);
  }, 0));
  const target = r2((part1Total != null ? part1Total : sumStmt) + mergedTotal);
  if (part1Total != null && Math.abs(part1Total - sumStmt) > 0.011)
    warnings.push(`SLM 对账单各工人 Total Payment 合计 ${money(sumStmt)}，与它的 Part 1 Total ${money(part1Total)} 不一致，请跟 SLM 确认。`);
  if (Math.abs(ours - target) > 0.005) {
    const diff = r2(ours - target);
    warnings.push(`按工时×时薪×Markup 算出的账单 ${money(ours)}，SLM ${merged.length ? 'Part 1 + 装柜' : 'Part 1 Total'} 是 ${money(target)}，差 ${diff > 0 ? '+' : ''}${diff.toFixed(2)}`
      + '，请逐行核对。');
  }
  if (dtRows.length) warnings.push(`有 2× 双倍加班：${dtRows.join('、')}。发票生成器只按 1.5× 算加班，这部分没有导入，请手动加一行（时薪填 2 倍）。`);
  if (backPay.length) warnings.push(`有补发工资 (Back Pay)：${backPay.join('、')}。没有导入，请手动加行。`);
  if (extras.length) warnings.push(`有 Bonus / Fees：${extras.join('、')}。没有导入，请手动加行。`);
  if (merged.length) {
    warnings.push(`Part 2 装柜已并进这张发票：${merged.map(x => `${x.date || ''} ${x.qty} h × ${x.with_markup ? `实付 $${x.base_rate}/h × Markup ${markupMultiplier}` : `$${x.unit_rate}/h（不加 Markup）`} = ${money(x.amount)}`).join('；')}。不要再开 Container 发票导入装柜，免得重复收费。`
      + (dueThisWeek != null ? ` SLM 本周应付合计 ${money(dueThisWeek)}。` : ''));
  }
  if (leftover.length) {
    const lines = leftover.map(x => `${x.date || ''} ${x.type}${x.container_no ? ' ' + x.container_no : ''} ${x.qty != null ? x.qty : ''}${/^load/i.test(x.type) ? ' h' : ''}${x.unit_rate != null ? ' × $' + x.unit_rate + (/^load/i.test(x.type) ? '/h' : '') : ''} = ${money(x.amount)}`.trim());
    warnings.push(`Part 2 还有卸柜 / 扣款没并进来：${lines.join('；')}。请另开「📦 Container 计费」发票或手动加行。`);
  }
  const partial = employees.filter(e => e.rateFrom && e.rateTo && periodStart && (e.rateFrom !== periodStart || e.rateTo !== periodEnd));
  if (partial.length) warnings.push(`${partial.map(e => `${e.name}（${e.rateFrom} ~ ${e.rateTo}）`).join('、')} 不是整周，工时已平均摊到整个服务周期，金额不受影响。`);

  return {
    ok: true, format: 'slm_statement', companyHint: COMPANY,
    warehouse: warehouses.join(' / '), period, periodStart, periodEnd,
    defaultMarkupRate: topMarkup, markupMultiplier, impliedOtFee: null,
    employees, warnings,
    statement: { part1Total, part2Total, dueThisWeek, containers },
  };
}

module.exports = { parseCsv, slmHeaderIdx, buildFromSlmStatement };
