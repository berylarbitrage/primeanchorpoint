'use strict';

// ─── 空白时间表模板 (所有客户通用; 交给 AI 按客户工时填好, 再上传进发票生成器) ──────
// 两种模板, 都在第一页「Timesheet」, A1 写 "PA TIMESHEET" 作为识别标记:
//   WEEKLY — 一人一行, 一周 7 天每天一列 (和 DV Fulfillment 发来的表一样)
//            Name | Rate | OT Rate | Mon … Sun   (日期由 B3 Week Start 推出)
//   BIWEEKLY — 和 WEEKLY 一样, 只是两周 (14 天) 一段, 一人一行 14 个日期列
//            Name | Rate | OT Rate | Mon 1 … Sun 1 | Mon 2 … Sun 2   (日期由 B3 Period Start 推出)
//   DAILY  — 按日期, 一人一天一行
//            Date | Name | Rate | OT Rate | Time In | Time Out | Break (min) | Hours | Note
//   SHIFT  — 按天 / 班次分组, 一人一班一行; 发票按「8/29 day」分组打印, 组内编号 + 每组小计 + 总计
//            Date | Shift | Name | Hours | Rate | Time In | Time Out | Break (min)
//            时薪一口价 (不按 40h 拆加班), 和「日期+班次」排班流水导入一样
//   AMOUNT — 只填金额, 没有工时: 一人一行  Name | Amount | Note
//            发票自动用「只显示金额」模板 (列每人名字 + 金额, 不显示工时)
// 表头上方是键值行: Company / Week Start (或 Period Start / Period End) / Markup。
// 上传时 parseTimesheetTemplate() 把每人每天的工时读成 days 映射,
// 正常/加班按每周 (周一~周日) 超 40 小时拆分。

const MARK = 'PA TIMESHEET';
const KINDS = ['weekly', 'biweekly', 'daily', 'shift', 'amount'];
const WEEK_KINDS = ['weekly', 'biweekly']; // 一人一行、每天一列的模板

const r2 = n => Math.round(n * 100) / 100;
const r3 = n => Math.round(n * 1000) / 1000;
const EPOCH = Date.UTC(1899, 11, 30);
const isoToSerial = s => { const [y, m, d] = s.split('-').map(Number); return (Date.UTC(y, m - 1, d) - EPOCH) / 86400000; };
const serialToIso = n => new Date(EPOCH + Math.round(n) * 86400000).toISOString().slice(0, 10);
const addDays = (s, n) => serialToIso(isoToSerial(s) + n);
const pad2 = n => String(n).padStart(2, '0');

// 本周一 (按美国中部时间无所谓, 只需要日期)
function mondayOf(iso) {
  const d = new Date(iso + 'T00:00:00Z');
  return addDays(iso, -((d.getUTCDay() + 6) % 7));
}

// 单元格 → YYYY-MM-DD: Excel 日期序号, 或 "9/28/2026" / "2026-09-28" 文本
function cellDate(v, fallbackYear) {
  if (v == null || v === '') return '';
  if (typeof v === 'number') return v > 20000 && v < 80000 ? serialToIso(v) : '';
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`;
  m = s.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  if (m) {
    const y = m[3] ? (m[3].length === 2 ? '20' + m[3] : m[3]) : fallbackYear;
    if (y) return `${y}-${pad2(m[1])}-${pad2(m[2])}`;
  }
  return '';
}

// 工时格: 普通数字 = 小时; "8:30" = 8.5 小时
function cellHours(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).trim();
  const m = s.match(/^(\d+):(\d{2})$/);
  if (m) return +m[1] + +m[2] / 60;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

// 钟点格: Excel 时间 (一天的小数) 或 "7:00 AM" / "19:30" 文本 → 当天第几小时
function cellClock(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v >= 0 && v < 1 ? v * 24 : (v < 24 ? v : null);
  const m = String(v).trim().match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*([ap])?\.?m?\.?$/i);
  if (!m) return null;
  let h = +m[1] % (m[3] ? 12 : 24);
  if (m[3] && /p/i.test(m[3])) h += 12;
  return h + (m[2] ? +m[2] / 60 : 0);
}

const num = v => { const n = typeof v === 'number' ? v : parseFloat(v); return Number.isFinite(n) ? n : null; };
const str = v => (v == null ? '' : String(v).trim());
const low = v => str(v).toLowerCase();

// ─── 生成空白模板 ────────────────────────────────────────────────────────────
// 空白模板, 不预填任何东西: 把模板 + 客户发来的工时 (截图/表格) 一起交给 AI, 让 AI 填好再上传。
// 所以模板里不放公式 (AI 改表不会重算公式), 第二页「Instructions」写清楚每一格怎么填。
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const INSTRUCTIONS = {
  weekly: [
    ['HOW TO FILL — Weekly timesheet (one row per worker, one column per day)'],
    [],
    ['Only edit the "Timesheet" sheet. Keep cell A1 = "PA TIMESHEET" and B1 = "WEEKLY". Do not rename or move the header row.'],
    ['B2  Company', 'Client company name, e.g. DV Fulfillment LLC (optional, used to auto-select the client).'],
    ['B3  Week Start', 'First date of the week as a date or text MM/DD/YYYY, e.g. 09/28/2026. Required.'],
    ['B4  Markup', 'Bill multiplier, e.g. 1.25 for 25%. Leave blank if unknown.'],
    ['Name', 'Worker full name, one row per worker. Add more rows below if needed.'],
    ['Rate', 'Regular hourly pay rate (number, no $). Leave blank if unknown.'],
    ['OT Rate', 'Only if overtime is NOT 1.5 x Rate. Usually leave blank.'],
    ['Mon … Sun', 'Hours worked that day as a number (8, 7.5). Leave blank or 0 if not worked. The 7 columns are the 7 days starting from Week Start.'],
    [],
    ['Overtime is calculated automatically: hours over 40 in a Mon–Sun week.'],
    ['Then upload the file in Invoice → 新建 Invoice → 上传工资表 Excel.'],
    [],
    ['填写说明: 只改 Timesheet 页。B3 填本周第一天日期; 每人一行, Mon~Sun 每天填工时数字; 时薪/Markup 不知道就留空。'],
  ],
  biweekly: [
    ['HOW TO FILL — Biweekly timesheet (two weeks / 14 days; one row per worker, one column per day)'],
    [],
    ['Only edit the "Timesheet" sheet. Keep cell A1 = "PA TIMESHEET" and B1 = "BIWEEKLY". Do not rename or move the header row.'],
    ['B2  Company', 'Client company name, e.g. DV Fulfillment LLC (optional, used to auto-select the client).'],
    ['B3  Period Start', 'First date of the 2-week period as a date or text MM/DD/YYYY, e.g. 09/28/2026. Required.'],
    ['B4  Markup', 'Bill multiplier, e.g. 1.25 for 25%. Leave blank if unknown.'],
    ['Name', 'Worker full name, one row per worker. Add more rows below if needed.'],
    ['Rate', 'Regular hourly pay rate (number, no $). Leave blank if unknown.'],
    ['OT Rate', 'Only if overtime is NOT 1.5 x Rate. Usually leave blank.'],
    ['Mon 1 … Sun 2', 'Hours worked that day as a number (8, 7.5). Leave blank or 0 if not worked. The 14 columns are the 14 days starting from Period Start ("… 1" = week 1, "… 2" = week 2).'],
    [],
    ['Overtime is calculated automatically: hours over 40 in each Mon–Sun week (not over 80 for the two weeks).'],
    ['Then upload the file in Invoice → 新建 Invoice → 上传工资表 Excel.'],
    [],
    ['填写说明: 只改 Timesheet 页。B3 填两周的第一天日期; 每人一行, 第 1 周 Mon 1~Sun 1、第 2 周 Mon 2~Sun 2 每天填工时数字; 时薪/Markup 不知道就留空。加班按每周 (周一~周日) 超 40 小时分别计算。'],
  ],
  daily: [
    ['HOW TO FILL — Daily timesheet (one row per worker per day)'],
    [],
    ['Only edit the "Timesheet" sheet. Keep cell A1 = "PA TIMESHEET" and B1 = "DAILY". Do not rename or move the header row.'],
    ['B2  Company', 'Client company name (optional, used to auto-select the client).'],
    ['B3  Period Start', 'Service period start date, MM/DD/YYYY (optional; defaults to earliest date in rows).'],
    ['B4  Period End', 'Service period end date, MM/DD/YYYY (optional; defaults to latest date in rows).'],
    ['B5  Markup', 'Bill multiplier, e.g. 1.25 for 25%. Leave blank if unknown.'],
    ['Date', 'Work date, MM/DD/YYYY. One row per worker per day worked.'],
    ['Name', 'Worker full name (spell it the same way on every row).'],
    ['Rate', 'Regular hourly pay rate (number, no $). Leave blank if unknown.'],
    ['OT Rate', 'Only if overtime is NOT 1.5 x Rate. Usually leave blank.'],
    ['Time In / Time Out', 'Optional clock times, e.g. 7:00 AM / 3:30 PM. Used only when Hours is blank.'],
    ['Break (min)', 'Unpaid break minutes, subtracted from Time In/Out.'],
    ['Hours', 'Hours worked that day as a number (8, 7.5). If filled, Time In/Out is ignored.'],
    ['Note', 'Anything else (optional, not imported).'],
    [],
    ['Overtime is calculated automatically: hours over 40 in a Mon–Sun week.'],
    ['Then upload the file in Invoice → 新建 Invoice → 上传工资表 Excel.'],
    [],
    ['填写说明: 只改 Timesheet 页。一人一天一行, 填日期、姓名、工时 (或上下班时间); 时薪/Markup 不知道就留空。'],
  ],
  shift: [
    ['HOW TO FILL — Shift timesheet (one row per worker per shift; the invoice is grouped by date + shift with subtotals)'],
    [],
    ['Only edit the "Timesheet" sheet. Keep cell A1 = "PA TIMESHEET" and B1 = "SHIFT". Do not rename or move the header row.'],
    ['B2  Company', 'Client company name, e.g. Looife Inc (optional, used to auto-select the client).'],
    ['B3  Period Start', 'Service period start date, MM/DD/YYYY (optional; defaults to earliest date in rows).'],
    ['B4  Period End', 'Service period end date, MM/DD/YYYY (optional; defaults to latest date in rows).'],
    ['B5  Markup', 'Bill multiplier, e.g. 1.25 for 25%. Leave blank if billed at the pay rate.'],
    ['Date', 'Work date, MM/DD/YYYY. One row per worker per shift. Rows with the same Date + Shift form one group on the invoice.'],
    ['Shift', 'day / night (or any short label). Printed after the date, e.g. "8/29 day". Optional.'],
    ['Name', 'Worker full name (spell it the same way on every row).'],
    ['Hours', 'Hours worked that shift as a number (12.13). If blank, Time In/Out − Break is used.'],
    ['Rate', 'Hourly rate for that shift (number, no $). Flat rate — overtime is NOT added for this template.'],
    ['Time In / Time Out', 'Optional clock times, e.g. 7:00 PM / 7:30 AM (overnight is handled).'],
    ['Break (min)', 'Unpaid break minutes, subtracted from Time In/Out.'],
    [],
    ['Then upload the file in Invoice → 新建 Invoice → 上传工资表 Excel.'],
    [],
    ['填写说明: 只改 Timesheet 页。一人一班一行: 日期、班次 (day/night)、姓名、工时、时薪。同一天同一班次的人在发票上排成一组并有小计; 时薪按一口价, 不另算加班。'],
  ],
  amount: [
    ['HOW TO FILL — Amount-only timesheet (no hours; the invoice lists each worker with an amount)'],
    [],
    ['Only edit the "Timesheet" sheet. Keep cell A1 = "PA TIMESHEET" and B1 = "AMOUNT". Do not rename or move the header row.'],
    ['B2  Company', 'Client company name (optional, used to auto-select the client).'],
    ['B3  Period Start', 'Service period start date, MM/DD/YYYY. Required.'],
    ['B4  Period End', 'Service period end date, MM/DD/YYYY. Required.'],
    ['B5  Markup', 'Bill multiplier, e.g. 1.25 for 25%. Leave blank if Amount is already the final billed amount.'],
    ['Name', 'Worker full name, one row per worker (the same name on several rows is added up).'],
    ['Amount', 'Pay amount for the period (number, no $). Invoice total = sum of Amount x Markup.'],
    ['Note', 'Anything else (optional, not imported).'],
    [],
    ['No hours are needed. The invoice uses the "amount only" layout: worker name + amount, no hours.'],
    ['Then upload the file in Invoice → 新建 Invoice → 上传工资表 Excel.'],
    [],
    ['填写说明: 只改 Timesheet 页。B3/B4 填服务周期; 每人一行填姓名和金额 (不用工时)。Markup 留空 = 金额就是最后的账单金额。发票自动用「只显示金额」模板 (每人名字 + 金额, 不显示工时)。'],
  ],
};

function buildTimesheetTemplate(opts = {}) {
  const XLSX = require('xlsx');
  const kind = KINDS.includes(opts.kind) ? opts.kind : 'weekly';
  let aoa, cols;
  if (kind === 'weekly') {
    aoa = [[MARK, 'WEEKLY'], ['Company', ''], ['Week Start', ''], ['Markup', ''], [],
      ['Name', 'Rate', 'OT Rate', ...DAY_NAMES]];
    for (let i = 0; i < 30; i++) aoa.push(['']);
    cols = [26, 8, 8, 7, 7, 7, 7, 7, 7, 7];
  } else if (kind === 'biweekly') {
    aoa = [[MARK, 'BIWEEKLY'], ['Company', ''], ['Period Start', ''], ['Markup', ''], [],
      ['Name', 'Rate', 'OT Rate', ...DAY_NAMES.map(d => d + ' 1'), ...DAY_NAMES.map(d => d + ' 2')]];
    for (let i = 0; i < 30; i++) aoa.push(['']);
    cols = [26, 8, 8, ...Array(14).fill(7)];
  } else if (kind === 'amount') {
    aoa = [[MARK, 'AMOUNT'], ['Company', ''], ['Period Start', ''], ['Period End', ''], ['Markup', ''], [],
      ['Name', 'Amount', 'Note']];
    for (let i = 0; i < 40; i++) aoa.push(['']);
    cols = [28, 12, 30];
  } else if (kind === 'shift') {
    aoa = [[MARK, 'SHIFT'], ['Company', ''], ['Period Start', ''], ['Period End', ''], ['Markup', ''], [],
      ['Date', 'Shift', 'Name', 'Hours', 'Rate', 'Time In', 'Time Out', 'Break (min)']];
    for (let i = 0; i < 80; i++) aoa.push(['']);
    cols = [12, 8, 28, 8, 8, 10, 10, 10];
  } else {
    aoa = [[MARK, 'DAILY'], ['Company', ''], ['Period Start', ''], ['Period End', ''], ['Markup', ''], [],
      ['Date', 'Name', 'Rate', 'OT Rate', 'Time In', 'Time Out', 'Break (min)', 'Hours', 'Note']];
    for (let i = 0; i < 60; i++) aoa.push(['']);
    cols = [12, 26, 8, 8, 10, 10, 10, 8, 24];
  }
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = cols.map(w => ({ wch: w }));
  const help = XLSX.utils.aoa_to_sheet(INSTRUCTIONS[kind]);
  help['!cols'] = [{ wch: 22 }, { wch: 110 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Timesheet');
  XLSX.utils.book_append_sheet(wb, help, 'Instructions');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const label = { weekly: 'Weekly', biweekly: 'Biweekly', daily: 'Daily', shift: 'Shift', amount: 'Amount' }[kind];
  return { buffer: buf, fileName: `Timesheet_${label}_Template.xlsx`, kind };
}

// ─── 读回填好的模板 ──────────────────────────────────────────────────────────
function isTimesheetTemplate(rows) {
  return (rows || []).slice(0, 3).some(r => low((r || [])[0]) === MARK.toLowerCase());
}

function parseTimesheetTemplate(rows) {
  const warnings = [];
  let markIdx = rows.findIndex(r => low((r || [])[0]) === MARK.toLowerCase());
  const kindCell = low((rows[markIdx] || [])[1]);
  let kind = kindCell === 'daily' ? 'daily' : kindCell === 'shift' ? 'shift' : kindCell === 'amount' ? 'amount' : kindCell === 'biweekly' ? 'biweekly' : 'weekly';
  const meta = {};
  let hdrIdx = -1;
  for (let i = markIdx + 1; i < Math.min(rows.length, markIdx + 20); i++) {
    const r = rows[i] || [];
    const k = low(r[0]);
    const nameHdr = WEEK_KINDS.includes(kind) || kind === 'amount';
    if ((k === 'name' && nameHdr) || (k === 'date' && !nameHdr)) { hdrIdx = i; break; }
    if (k) meta[k] = r[1];
  }
  if (hdrIdx < 0) throw new Error('时间表模板找不到表头行（' + (WEEK_KINDS.includes(kind) || kind === 'amount' ? 'Name' : 'Date') + '）');
  if (kind === 'amount') return parseAmount(rows, hdrIdx, meta, warnings);
  if (kind === 'shift') return parseShift(rows, hdrIdx, meta, warnings);
  const company = str(meta.company);
  const mult = num(meta.markup) > 0 ? num(meta.markup) : null;
  const markupMultiplier = mult == null ? null : (mult < 1 ? r3(1 + mult) : mult); // 填成 0.25 也认
  const hdr = (rows[hdrIdx] || []).map(low);
  const colOf = (...names) => hdr.findIndex(h => names.includes(h));

  const order = [], byName = new Map();
  const person = (name) => {
    const key = name.toLowerCase().replace(/\s+/g, ' ');
    if (!byName.has(key)) { byName.set(key, { name: name.replace(/\s+/g, ' '), rate: null, otRate: null, days: {} }); order.push(key); }
    return byName.get(key);
  };
  const addHours = (p, iso, h) => { p.days[iso] = r3((p.days[iso] || 0) + h); };
  const takeRates = (p, rate, otRate) => {
    if (p.rate == null && num(rate) > 0) p.rate = num(rate);
    else if (num(rate) > 0 && p.rate !== num(rate)) warnings.push(`${p.name} 填了不同的时薪（${p.rate} / ${num(rate)}），已按第一个 ${p.rate} 计。`);
    if (p.otRate == null && num(otRate) > 0) p.otRate = num(otRate);
  };
  let periodStart = '', periodEnd = '';

  if (WEEK_KINDS.includes(kind)) {
    const weekStart = cellDate(meta['week start'] != null && meta['week start'] !== '' ? meta['week start'] : meta['period start']);
    const cName = colOf('name'), cRate = colOf('rate'), cOt = colOf('ot rate');
    // 日期列: 表头是 Mon~Sun → 落在 Week Start 起 7 天里同一个星期几的那天; 表头是日期就用日期
    // 两周模板表头是 "Mon 1" … "Sun 2": 末尾数字 = 第几周 (没写数字就按同名列第几次出现算), 每周再往后推 7 天
    const dayCols = [], seenDay = {};
    hdr.forEach((h, c) => {
      if (c === cName || c === cRate || c === cOt || !h || h === 'total') return;
      const dn = DAY_NAMES.findIndex(d => h.startsWith(d.toLowerCase()));
      if (dn >= 0) {
        if (!weekStart) return;
        const wm = h.match(/(\d+)\s*$/);
        const wk = wm && +wm[1] >= 1 ? +wm[1] - 1 : (seenDay[dn] || 0);
        seenDay[dn] = (seenDay[dn] || 0) + 1;
        const off = (dn - ((new Date(weekStart + 'T00:00:00Z').getUTCDay() + 6) % 7) + 7) % 7 + 7 * wk;
        dayCols.push({ c, iso: addDays(weekStart, off) });
        return;
      }
      const iso = cellDate((rows[hdrIdx] || [])[c], weekStart ? weekStart.slice(0, 4) : '');
      if (iso) dayCols.push({ c, iso });
    });
    if (!dayCols.length) throw new Error(kind === 'biweekly' ? '时间表模板读不出日期：请在 B3「Period Start」填两周的第一天日期（如 09/28/2026）' : '时间表模板读不出日期：请在 B3「Week Start」填本周第一天日期（如 09/28/2026）');
    for (let i = hdrIdx + 1; i < rows.length; i++) {
      const r = rows[i] || [];
      const name = str(r[cName]);
      if (!name || /^total$/i.test(name)) continue;
      const p = person(name);
      takeRates(p, r[cRate], cOt >= 0 ? r[cOt] : null);
      for (const { c, iso } of dayCols) { const h = cellHours(r[c]); if (h) addHours(p, iso, h); }
    }
    const isos = dayCols.map(d => d.iso).sort();
    periodStart = isos[0]; periodEnd = isos[isos.length - 1];
  } else {
    const c = {
      date: colOf('date'), name: colOf('name'), rate: colOf('rate'), ot: colOf('ot rate'),
      tin: colOf('time in'), tout: colOf('time out'), brk: colOf('break (min)', 'break'), hours: colOf('hours'),
    };
    const ps = cellDate(meta['period start']), pe = cellDate(meta['period end']);
    const year = (ps || pe || '').slice(0, 4) || String(new Date().getFullYear());
    let lastDate = '';
    for (let i = hdrIdx + 1; i < rows.length; i++) {
      const r = rows[i] || [];
      const name = str(r[c.name]);
      if (!name) continue;
      const iso = cellDate(r[c.date], year) || lastDate; // 同一天连写多人时日期可只写第一行
      if (iso) lastDate = iso;
      let h = cellHours(r[c.hours]);
      if (h == null) {
        const a = cellClock(r[c.tin]), b = cellClock(r[c.tout]);
        if (a != null && b != null) h = (b >= a ? b - a : b + 24 - a) - (num(r[c.brk]) || 0) / 60;
      }
      const p = person(name);
      takeRates(p, r[c.rate], c.ot >= 0 ? r[c.ot] : null);
      if (!h || h <= 0) continue;
      if (!iso) { warnings.push(`${name} 有一行 ${r2(h)} 小时没写日期，已跳过。`); continue; }
      addHours(p, iso, r2(h));
    }
    const isos = order.flatMap(k => Object.keys(byName.get(k).days)).sort();
    periodStart = ps || isos[0] || ''; periodEnd = pe || isos[isos.length - 1] || '';
    const outside = isos.filter(d => (ps && d < ps) || (pe && d > pe));
    if (outside.length) warnings.push(`有 ${outside.length} 天的工时在 Period Start ~ End 之外（${[...new Set(outside)].join('、')}），请核对服务周期。`);
  }

  // 正常/加班: 每周 (周一~周日) 超 40 小时算加班
  const employees = [];
  for (const k of order) {
    const p = byName.get(k);
    const weeks = {};
    for (const [d, h] of Object.entries(p.days)) { const w = mondayOf(d); weeks[w] = (weeks[w] || 0) + h; }
    let reg = 0, ot = 0;
    for (const h of Object.values(weeks)) { reg += Math.min(h, 40); ot += Math.max(h - 40, 0); }
    const total = r3(reg + ot);
    if (total <= 0) continue; // 预填了名字但这期没上班
    employees.push({
      name: p.name, type: '', regRate: p.rate, otRate: p.otRate,
      regHours: r3(reg), otHours: r3(ot), totalHours: total, days: p.days,
      reimbursement: 0, markupRate: markupMultiplier ? r3(markupMultiplier - 1) : 0,
      regPay: null, otPay: null, totalPay: null, afterMarkup: null,
    });
  }
  if (!employees.length) throw new Error('时间表里没有填任何工时');
  if (employees.some(e => !(e.regRate > 0))) warnings.push('有员工没填时薪（Rate），请在发票页补上：' + employees.filter(e => !(e.regRate > 0)).map(e => e.name).join('、'));
  if (!markupMultiplier) warnings.push('时间表没填 Markup，请在发票页填写。');

  return {
    ok: true, format: 'timesheet-' + kind, warehouse: '', companyHint: company || undefined,
    period: periodStart && periodEnd ? `${periodStart} ~ ${periodEnd}` : '',
    periodStart, periodEnd, defaultMarkupRate: markupMultiplier ? r3(markupMultiplier - 1) : null,
    markupMultiplier, employees, warnings,
  };
}

// SHIFT: 一人一班一行 → 按 (日期, 班次) 分组成 shift_blocks (发票按组打印, 组内编号 + 小计),
// 输出格式和「日期+班次」排班流水 (xlsx-invoice.js buildFromShiftLog) 一样: format 'shiftlog',
// 时薪一口价 (otRate = rate), 同一人不同时薪拆成两行
function parseShift(rows, hdrIdx, meta, warnings) {
  const hdr = (rows[hdrIdx] || []).map(low);
  const colOf = (...names) => hdr.findIndex(h => names.includes(h));
  const c = { date: colOf('date'), shift: colOf('shift'), name: colOf('name'), hours: colOf('hours'), rate: colOf('rate', 'pay'),
    tin: colOf('time in'), tout: colOf('time out'), brk: colOf('break (min)', 'break') };
  const company = str(meta.company);
  const mult = num(meta.markup) > 0 ? num(meta.markup) : null;
  const markupMultiplier = mult == null ? null : (mult < 1 ? r3(1 + mult) : mult);
  const ps = cellDate(meta['period start']), pe = cellDate(meta['period end']);
  const year = (ps || pe || '').slice(0, 4) || String(new Date().getFullYear());
  const order = [], byKey = new Map(), blocks = [], blockByKey = new Map(), allDates = [];
  let lastDate = '', lastShift = '';
  for (let i = hdrIdx + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const name = str(r[c.name]).replace(/\s+/g, ' ');
    if (!name || /^(sub\s*|grand\s*)?totals?$/i.test(name)) continue;
    const iso = cellDate(r[c.date], year) || lastDate; // 同一班连写多人时日期 / 班次可只写第一行
    const dateCellBlank = r[c.date] == null || r[c.date] === '';
    const shift = c.shift >= 0 ? (str(r[c.shift]) || (dateCellBlank ? lastShift : '')) : '';
    if (iso) { lastDate = iso; lastShift = shift; }
    let h = cellHours(r[c.hours]);
    if (h == null) {
      const a = cellClock(r[c.tin]), b = cellClock(r[c.tout]);
      if (a != null && b != null) h = (b >= a ? b - a : b + 24 - a) - (num(r[c.brk]) || 0) / 60;
    }
    if (!h || h <= 0) continue;
    if (!iso) { warnings.push(`${name} 有一行 ${r2(h)} 小时没写日期，已跳过。`); continue; }
    h = r2(h);
    const rate = num(r[c.rate]) > 0 ? num(r[c.rate]) : null;
    const key = name.toLowerCase() + '|' + (rate == null ? '' : rate);
    if (!byKey.has(key)) { byKey.set(key, { name, rate, total: 0, days: {} }); order.push(key); }
    const rec = byKey.get(key);
    rec.days[iso] = r3((rec.days[iso] || 0) + h);
    rec.total = r3(rec.total + h);
    allDates.push(iso);
    const bk = iso + '|' + shift.toLowerCase();
    if (!blockByKey.has(bk)) {
      const [, mm, dd] = iso.split('-');
      const blk = { label: `${+mm}/${+dd}${shift ? ' ' + shift : ''}`, date: iso, shift, entries: [], hours: 0, amount: 0 };
      blockByKey.set(bk, blk); blocks.push(blk);
    }
    const blk = blockByKey.get(bk);
    const amt = r2(h * (rate || 0));
    blk.entries.push({ name, role: '', rate: rate || 0, hours: h, amount: amt });
    blk.hours = r2(blk.hours + h);
    blk.amount = r2(blk.amount + amt);
  }
  if (!order.length) throw new Error('时间表里没有填任何工时');
  // 发票上按日期 (同一天 day 在 night 前) 排组
  blocks.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : (a.shift || '').localeCompare(b.shift || ''));
  const isos = [...allDates].sort();
  const periodStart = ps || isos[0], periodEnd = pe || isos[isos.length - 1];
  const outside = isos.filter(d => (ps && d < ps) || (pe && d > pe));
  if (outside.length) warnings.push(`有 ${outside.length} 班的日期在 Period Start ~ End 之外（${[...new Set(outside)].join('、')}），请核对服务周期。`);
  const employees = order.map(k => {
    const r = byKey.get(k);
    return {
      name: r.name, type: '', regRate: r.rate, otRate: r.rate,
      regHours: null, otHours: null, totalHours: r.total, days: r.days,
      reimbursement: 0, markupRate: markupMultiplier ? r3(markupMultiplier - 1) : null,
      regPay: null, otPay: null, totalPay: null, afterMarkup: null,
    };
  });
  if (employees.some(e => !(e.regRate > 0))) warnings.push('有员工没填时薪（Rate），请在发票页补上：' + [...new Set(employees.filter(e => !(e.regRate > 0)).map(e => e.name))].join('、'));
  const seen = new Set(), multi = new Set();
  employees.forEach(e => { const k = e.name.toLowerCase(); if (seen.has(k)) multi.add(e.name); else seen.add(k); });
  if (multi.size) warnings.push('同一人出现不同时薪，已拆成多行：' + [...multi].join('、'));
  return {
    ok: true, format: 'shiftlog', warehouse: '', companyHint: company || undefined,
    period: periodStart && periodEnd ? `${periodStart} ~ ${periodEnd}` : '', periodStart, periodEnd,
    defaultMarkupRate: markupMultiplier ? r3(markupMultiplier - 1) : null, markupMultiplier, employees, warnings,
    shift_blocks: blocks,
  };
}

// AMOUNT: 一人一行只填金额, 没有工时。发票的数据模型是「工时 × 时薪」, 所以每人记成
// 服务周期第一天 1 小时 × 时薪 = 金额 (一口价, 不拆加班), 合计照样等于金额之和 × Markup。
// amountOnly: true → 发票页自动切到「只显示金额」模板 (名字 + 金额), 工时不会印在发票上。
function parseAmount(rows, hdrIdx, meta, warnings) {
  const hdr = (rows[hdrIdx] || []).map(low);
  const colOf = (...names) => hdr.findIndex(h => names.includes(h));
  const cName = colOf('name'), cAmt = colOf('amount', 'total', 'pay');
  if (cAmt < 0) throw new Error('金额模板找不到「Amount」列');
  const company = str(meta.company);
  const mult = num(meta.markup) > 0 ? num(meta.markup) : null;
  const markupMultiplier = mult == null ? 1 : (mult < 1 ? r3(1 + mult) : mult); // 留空 = 金额就是账单金额
  const ps = cellDate(meta['period start']), pe = cellDate(meta['period end']);
  if (!ps || !pe) throw new Error('金额模板读不出服务周期：请在 B3「Period Start」、B4「Period End」填日期（如 11/30/2026、12/06/2026）');
  if (pe < ps) throw new Error('金额模板的 Period End 早于 Period Start');
  const order = [], byKey = new Map();
  for (let i = hdrIdx + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const name = str(r[cName]).replace(/\s+/g, ' ');
    if (!name || /^(grand\s*)?totals?$/i.test(name)) continue;
    const raw = r[cAmt];
    const amt = typeof raw === 'number' ? raw : num(str(raw).replace(/[$,\s]/g, ''));
    if (amt == null || !(amt > 0)) { if (str(raw)) warnings.push(`${name} 的金额「${str(raw)}」读不出来，已跳过。`); continue; }
    const key = name.toLowerCase();
    if (!byKey.has(key)) { byKey.set(key, { name, amount: 0 }); order.push(key); }
    byKey.get(key).amount = r2(byKey.get(key).amount + amt);
  }
  if (!order.length) throw new Error('金额模板里没有填任何金额');
  const employees = order.map(k => {
    const p = byKey.get(k);
    return {
      name: p.name, type: '', regRate: p.amount, otRate: p.amount,
      regHours: 1, otHours: 0, totalHours: 1, days: { [ps]: 1 },
      reimbursement: 0, markupRate: r3(markupMultiplier - 1),
      regPay: null, otPay: null, totalPay: null, afterMarkup: null,
    };
  });
  return {
    ok: true, format: 'timesheet-amount', amountOnly: true, warehouse: '', companyHint: company || undefined,
    period: `${ps} ~ ${pe}`, periodStart: ps, periodEnd: pe,
    defaultMarkupRate: r3(markupMultiplier - 1), markupMultiplier, employees, warnings,
  };
}

module.exports = { buildTimesheetTemplate, isTimesheetTemplate, parseTimesheetTemplate, mondayOf };
