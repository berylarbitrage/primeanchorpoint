// 工资付款清单: 付款方式定了的人, 按发票一键生成「复制就能付」的付款信息; 付完上传截图确认; 每天下载 PDF 看付款情况
// 这里只放纯函数 (算金额 / 拼文字 / 画 PDF), 接口在 server.js

// 数字: 去掉多余的 0 (578 / 1697.9 / 127.16)
function num(n) {
  const x = Math.round((Number(n) || 0) * 100) / 100;
  return String(x);
}
// 2026-11-23 → 11.23
function mmdd(d) {
  const s = String(d || '');
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? `${s.slice(5, 7)}.${s.slice(8, 10)}` : '';
}

// 一个人在一张发票上的工资行 → 金额 + 算式 ("$20*40+$30*29.93")
//   填了「实付时薪」(wage_rate) 的按实付算: 正常工时 × 实付 + 加班工时 × 实付 × (加班时薪 / 时薪)
//   没填的按发票行: 时薪 × 正常工时 + 加班时薪 × 加班工时, 金额以行小计 (total) 为准
function itemsAmount(items) {
  let amount = 0;
  const parts = [];
  for (const it of items || []) {
    const total = Number(it.total) || 0;
    const hours = Number(it.hours) || 0;
    const rate = Number(it.rate) || 0;
    const otRate = Number(it.otRate) || 0;
    const ot = Number(it.otHours) || 0;
    const wage = Number(it.wage_rate) || 0;
    // 整柜计费: 这个柜子的钱 ÷ 几个人 (例: "柜MSKU123 $300÷3")
    if (it.container) {
      amount += total;
      parts.push(`柜${it.container.no || ''} $${num(it.container.sub)}÷${it.container.n}`);
      continue;
    }
    if (wage > 0 && hours > 0) {
      const mult = rate > 0 && otRate > 0 ? otRate / rate : 1;
      const reg = it.regHours != null ? Number(it.regHours) || 0 : hours;
      amount += reg * wage + ot * wage * mult;
      if (reg) parts.push(`$${num(wage)}*${num(reg)}`);
      if (ot) parts.push(`$${num(wage * mult)}*${num(ot)}`);
      continue;
    }
    amount += total;
    if (rate > 0) {
      // 正常工时: regHours, 没有就 hours (有的发票 hours 是正常 + 加班, 那就减掉加班); 哪个算出来等于小计用哪个
      const regs = [it.regHours != null ? Number(it.regHours) || 0 : null, hours, ot ? hours - ot : null].filter(v => v != null && v >= 0);
      const otr = otRate || (ot ? null : 0);
      let hit = null;
      for (const reg of regs) {
        const o = otr != null ? otr : (ot ? (total - reg * rate) / ot : 0);
        if (Math.abs(reg * rate + ot * o - total) < 0.02 && o >= 0) { hit = { reg, o }; break; }
      }
      if (hit) {
        if (hit.reg) parts.push(`$${num(rate)}*${num(hit.reg)}`);
        if (ot) parts.push(`$${num(hit.o)}*${num(ot)}`);
        continue;
      }
    }
    if (total) parts.push(`$${num(total)}`);
  }
  amount = Math.round(amount * 100) / 100;
  return { amount, formula: parts.join('+') || `$${num(amount)}` };
}

const METHOD_LABEL = { gusto: 'Gusto', cash: '现金', check: '支票', zelle: 'Zelle', cashapp: 'Cash App', ach: 'ACH', buyout: '买断' };

const GUSTO_TAX = { w2: 'W2', '1099': '1099' };

// 收款方式那几行: 户主名字和工人对不上 (帮别人收) 才写户主
// gusto = { name: Gusto 上的收款人, shared_with: [和谁共用这个 Gusto (几个人发给了同一个人)] }
function methodLines(method, accounts, note, gusto) {
  const out = [];
  const holder = z => (z.name && z.name_match !== 'ok' ? [z.name] : []);
  if (method === 'gusto') {
    // W2 / 1099: 入职页上定的 (手动选的, 没选就按自动判断的)
    out.push('Gusto' + (gusto && GUSTO_TAX[gusto.tax] ? ' ' + GUSTO_TAX[gusto.tax] : ''));
    if (gusto && gusto.name) out.push(`收款人: ${gusto.name}`);
    if (gusto && (gusto.shared_with || []).length) out.push(`和 ${gusto.shared_with.join('、')} 共用 (都发给 ${gusto.name || '同一个人'})`);
  }
  else if (method === 'zelle') for (const z of accounts) out.push(`zelle: ${z.account}`, ...holder(z));
  else if (method === 'cashapp') for (const z of accounts) out.push(`Cash App: ${z.account}`, ...holder(z));
  else if (method === 'ach') {
    for (const z of accounts) {
      out.push('ACH');
      if (z.routing) out.push('Numero de ruta', String(z.routing));
      out.push('Numero de cuenta', String(z.account), ...holder(z));
    }
  } else if (method === 'check') {
    // 支票: 抬头写在支票上, 和工人名字对不上才写出来
    out.push(METHOD_LABEL.check);
    for (const z of accounts) if (z.name && z.name_match !== 'ok') out.push(`抬头: ${z.name}`);
    if (note) out.push(String(note).trim());
  } else if (method === 'cash') {
    out.push(METHOD_LABEL[method]);
    if (note) out.push(String(note).trim());
  }
  return out;
}

// 分两种方式付 → [{ method, amount, part: 1 | 2 }] (主要方式在前; 金额是 0 的不要)
//   {type:'pct', value: X}: 第二种付 X%, 剩下的主要方式
//   {type:'fixed', value: $X, on: 'second' | 'main'}: 固定的那一种每周付 $X (一周有好几张发票的, 前面的发票先用掉),
//     剩下的走另一种。fixedLeft = 这周到这张发票为止还剩多少固定额度 (不传就是整个 $X)
function splitAmount(amount, method, method2, split, fixedLeft) {
  if (!method2 || !split || !(Number(split.value) > 0)) return [{ method, amount, part: 1 }];
  const r2 = n => Math.round(n * 100) / 100;
  let a1, a2;
  if (split.type === 'pct') { a2 = r2(amount * Number(split.value) / 100); a1 = r2(amount - a2); }
  else {
    const f = r2(Math.max(0, Math.min(fixedLeft != null ? fixedLeft : Number(split.value), amount)));
    if (split.on === 'main') { a1 = f; a2 = r2(amount - f); } else { a2 = f; a1 = r2(amount - f); }
  }
  return [{ method, amount: a1, part: 1 }, { method: method2, amount: a2, part: 2 }].filter(p => p.amount > 0);
}

// 复制出去的整段文字 (跟平时手打的格式一样)
// 分两种方式付的 (x.parts 有两段): 金额下面每段写「① $300」再写那种方式的收款信息
function buildText(x) {
  const parts = x.parts && x.parts.length > 1 ? x.parts : null;
  const pay = parts
    ? parts.flatMap((p, i) => [`${'①②③'[i] || i + 1} $${num(p.amount)}`, ...methodLines(p.method, p.accounts || [], x.note, x.gusto)])
    : methodLines(x.method, x.accounts || [], x.note, x.gusto);
  return [
    x.company,
    `${mmdd(x.period_start)}-${mmdd(x.period_end)}`,
    x.invoice_number,
    x.name,
    `${x.formula}=${num(x.amount)}`,
    // 内部工资规则 (例: Looife 发票 $19, 实付 $17)
    ...(x.rule ? [x.rule.note] : []),
    // 工资调整: 每笔写原因
    ...(x.adjusts || []).map(a => a.in_formula ? a.note : a.kind ? `${a.note}（${a.amount < 0 ? '减' : '加'} $${num(Math.abs(a.amount))}）` : `${a.amount < 0 ? '减' : '加'} $${num(Math.abs(a.amount))}: ${a.note}`),
    ...pay,
  ].filter(s => s != null && String(s).trim() !== '').join('\n');
}

const STATUS_LABEL = { paid: '已付款', generated: '已生成 · 待付款', ready: '可以生成', blocked: '还不能付', skip: '不用付' };

// ── PDF: 按发票列出每个人的付款情况 ──
// data: { title, subtitle, invoices: [{ invoice_number, company, period_start, period_end, rows: [...] }] }
// row: { name, amount, formula, method, account, status, reason, paid_at, paid_by, generated_at, generated_by, proof_buf }
function drawReport(doc, F, data, fmtTime) {
  const L = doc.page.margins.left, R = doc.page.width - doc.page.margins.right, W = R - L;
  const bottom = () => doc.page.height - doc.page.margins.bottom;
  const COLOR = { paid: '#dcfce7', generated: '#fef3c7', ready: '#e0f2fe', blocked: '#fee2e2', skip: '#f3f4f6' };
  const TXT = { paid: '#166534', generated: '#92400e', ready: '#075985', blocked: '#991b1b', skip: '#6b7280' };
  const money = v => '$' + (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  doc.font(F).fontSize(16).fillColor('#0f4c6b').text(data.title, L, doc.y);
  doc.fontSize(9).fillColor('#6b7280').text(data.subtitle);
  doc.moveDown(0.4);

  // 总数
  const all = data.invoices.flatMap(v => v.rows);
  const sum = st => { const r = all.filter(x => x.status === st); return { n: r.length, amt: r.reduce((t, x) => t + (Number(x.amount) || 0), 0) }; };
  const boxes = [['paid', '已付款'], ['generated', '已生成待付款'], ['ready', '可以生成（还没生成）'], ['blocked', '还不能付']].map(([st, lbl]) => ({ st, lbl, ...sum(st) }));
  const bw = (W - 18) / 4, by = doc.y;
  boxes.forEach((b, i) => {
    const x = L + i * (bw + 6);
    doc.roundedRect(x, by, bw, 38, 6).fill(COLOR[b.st]);
    doc.fillColor(TXT[b.st]).fontSize(8).text(b.lbl, x + 8, by + 6, { width: bw - 16 });
    doc.fontSize(12).text(`${b.n} 人 · ${money(b.amt)}`, x + 8, by + 18, { width: bw - 16 });
  });
  if (data.today) {
    doc.fillColor('#374151').fontSize(9).text(`今天（${data.today.date}）已付：${data.today.n} 笔 · ${money(data.today.amt)}`, L, by + 46);
    doc.y = by + 60;
  } else doc.y = by + 48;

  const cols = [
    { k: 'name', t: '员工', w: 0.17 },
    { k: 'amt', t: '金额', w: 0.17 },
    { k: 'pay', t: '付款方式 / 账号', w: 0.27 },
    { k: 'st', t: '状态', w: 0.13 },
    { k: 'note', t: '付款记录', w: 0.26 },
  ];
  cols.forEach(c => { c.px = Math.floor(W * c.w); });
  const head = () => {
    let x = L;
    const y = doc.y;
    doc.rect(L, y, W, 16).fill('#0f4c6b');
    doc.fillColor('#fff').fontSize(8);
    for (const c of cols) { doc.text(c.t, x + 4, y + 4, { width: c.px - 8 }); x += c.px; }
    doc.y = y + 16;
  };
  const cell = r => ({
    name: r.name,
    amt: `${money(r.amount)}\n${r.formula || ''}`,
    pay: [r.method_text || METHOD_LABEL[r.method] || r.method || '—', r.account].filter(Boolean).join('\n'),
    st: STATUS_LABEL[r.status] || r.status,
    note: [r.status === 'paid' ? `${fmtTime(r.paid_at)} ${r.paid_by || ''} 付${r.proofs ? ` · 截图 ${r.proofs} 张` : ''}`
      : r.status === 'generated' ? `生成 ${fmtTime(r.generated_at)} ${r.generated_by || ''}`
      : r.reason || '', r.note || ''].filter(Boolean).join('\n'),
  });

  for (const v of data.invoices) {
    if (doc.y > bottom() - 70) doc.addPage();
    const paidN = v.rows.filter(r => r.status === 'paid').length;
    const tot = v.rows.reduce((t, r) => t + (Number(r.amount) || 0), 0);
    doc.moveDown(0.5);
    doc.fillColor('#0f172a').fontSize(11).text(`${v.company} · ${v.invoice_number}`, L, doc.y, { continued: true })
      .fillColor('#6b7280').fontSize(9).text(`   ${mmdd(v.period_start)}-${mmdd(v.period_end)} · ${v.rows.length} 人 · ${money(tot)} · 已付 ${paidN}/${v.rows.length}`);
    doc.moveDown(0.2);
    head();
    for (const r of v.rows) {
      const c = cell(r);
      doc.fontSize(8);
      const thumb = r.proof_buf ? 40 : 0;
      let h = 0;
      for (const col of cols) h = Math.max(h, doc.heightOfString(String(c[col.k] || ''), { width: col.px - 8 - (col.k === 'note' ? thumb : 0) }));
      h = Math.max(h + 8, thumb ? thumb + 6 : 0, 16);
      if (doc.y + h > bottom()) { doc.addPage(); head(); }
      const y = doc.y;
      doc.rect(L, y, W, h).fill(COLOR[r.status] || '#fff');
      doc.rect(L, y, W, h).lineWidth(0.4).stroke('#d1d5db');
      let x = L;
      for (const col of cols) {
        doc.fillColor(col.k === 'st' ? (TXT[r.status] || '#111') : '#111827').fontSize(8)
          .text(String(c[col.k] || ''), x + 4, y + 4, { width: col.px - 8 - (col.k === 'note' ? thumb : 0) });
        if (col.k === 'note' && thumb) {
          try { doc.image(r.proof_buf, x + col.px - thumb - 3, y + 3, { fit: [thumb, thumb] }); } catch (e) { /* 图片读不了就不放 */ }
        }
        x += col.px;
      }
      doc.y = y + h;
    }
  }
  if (!data.invoices.length) doc.fillColor('#6b7280').fontSize(10).text('这段时间没有发票', L, doc.y + 10);
}

// ── PDF: 一张发票上每个人付没付 (绿 = 已付, 红 = 没付), 付款日期, 后面附付款证据 (证据在左, 右边空白写备注) ──
// data: { company, invoice_number, period_start, period_end, generated, rows: [{ name, amount, formula, method_text, account, status, reason,
//   paid_at, paid_by, check_no, note, proofs: [{ buf (图片) | pdf: { buf, pages } (PDF 原件), by, at }] }] }
// fmtDT(iso) → '2026-12-05 9:26 PM' (芝加哥时间)
// 返回 PDF 证据要放的位置 [{ page, x, y, w, h, buf, pageNo }]: pdfkit 放不了 PDF, 画完以后用 pdf-lib 把原件那一页贴进这个框 (见 server.js)
function drawInvoicePaid(doc, F, data, fmtDT) {
  const pdfSlots = [];
  const L = doc.page.margins.left, R = doc.page.width - doc.page.margins.right, W = R - L;
  const bottom = () => doc.page.height - doc.page.margins.bottom - 14;   // 留出页脚
  const money = v => '$' + (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const C = { ink: '#0f172a', sub: '#64748b', line: '#e2e8f0', head: '#f1f5f9', navy: '#0f3a57',
    green: '#15803d', greenBg: '#ecfdf5', red: '#dc2626', redBg: '#fef2f2', gray: '#94a3b8', grayBg: '#f8fafc' };
  const kind = r => r.status === 'paid' ? 'paid' : r.status === 'skip' ? 'skip' : 'unpaid';
  const KC = { paid: C.green, unpaid: C.red, skip: C.gray };
  const KL = { paid: '已付', unpaid: '未付', skip: '不用付' };
  const ORDER = { unpaid: 0, paid: 1, skip: 2 };
  const rows = [...data.rows].sort((a, b) => ORDER[kind(a)] - ORDER[kind(b)]);
  // 字体只有常规体: 描一下边当粗体
  const bold = (txt, x, y, opt = {}) => { doc.save().lineWidth(0.35).strokeColor(doc._fillColor ? doc._fillColor[0] : C.ink); doc.text(txt, x, y, { ...opt, fill: true, stroke: true }); doc.restore(); };
  const pill = (txt, x, y, color, size = 8) => {
    doc.fontSize(size);
    const w = doc.widthOfString(txt) + 12, h = size + 7;
    doc.roundedRect(x, y, w, h, h / 2).fill(color);
    doc.fillColor('#fff').text(txt, x + 6, y + 3.2, { lineBreak: false });
    return w;
  };
  doc.font(F);

  // ── 页头 ──
  const hy = doc.y;
  doc.rect(L, hy, W, 62).fill(C.navy);
  doc.fillColor('#cbd5e1').fontSize(8).text('工资付款情况', L + 16, hy + 9);
  doc.fillColor('#fff').fontSize(16); bold(`${data.company || ''}`, L + 16, hy + 20, { width: W * 0.62, lineBreak: false });
  doc.fillColor('#cbd5e1').fontSize(8.5).text(data.invoice_number || '', L + 16, hy + 45, { lineBreak: false });
  doc.fillColor('#fff').fontSize(8.5).text('周期', R - 150, hy + 13, { width: 134, align: 'right' });
  doc.fontSize(13).text(`${mmdd(data.period_start)} – ${mmdd(data.period_end)}`, R - 150, hy + 26, { width: 134, align: 'right' });
  doc.fillColor('#cbd5e1').fontSize(7.5).text(data.generated || '', R - 250, hy + 46, { width: 234, align: 'right' });
  doc.y = hy + 76;

  // ── 总数 ──
  const grp = k => { const r = rows.filter(x => kind(x) === k); return { n: r.length, amt: r.reduce((t, x) => t + (Number(x.amount) || 0), 0) }; };
  const P = grp('paid'), U = grp('unpaid'), K = grp('skip');
  const cards = [['paid', '已付款', P], ['unpaid', '还没付', U]].concat(K.n ? [['skip', '不用付', K]] : []);
  const gap = 10, cw = (W - gap * (cards.length - 1)) / cards.length, cy = doc.y;
  cards.forEach(([k, lbl, g], i) => {
    const x = L + i * (cw + gap);
    doc.roundedRect(x, cy, cw, 58, 5).fillAndStroke('#fff', C.line);
    doc.rect(x, cy, 4, 58).fill(KC[k]);
    doc.fillColor(C.sub).fontSize(8.5).text(lbl, x + 14, cy + 9);
    doc.fillColor(KC[k]).fontSize(20); bold(`${g.n}`, x + 14, cy + 21, { lineBreak: false });
    const nw = doc.widthOfString(`${g.n}`);
    doc.fillColor(C.sub).fontSize(9).text('人', x + 18 + nw, cy + 31, { lineBreak: false });
    doc.fillColor(C.ink).fontSize(11).text(money(g.amt), x + 14, cy + 9, { width: cw - 28, align: 'right' });
  });
  // 进度条: 要付的人里付了几个
  const need = P.n + U.n, pct = need ? P.n / need : 1;
  const py = cy + 70;
  doc.roundedRect(L, py, W, 7, 3.5).fill('#e5e7eb');
  if (pct > 0) doc.roundedRect(L, py, Math.max(7, W * pct), 7, 3.5).fill(C.green);
  doc.fillColor(C.sub).fontSize(8).text(`要付 ${need} 人，已付 ${P.n} 人（${Math.round(pct * 100)}%）${U.n ? `，还差 ${U.n} 人 ${money(U.amt)}` : '，全部付完'}`, L, py + 11);
  doc.y = py + 30;

  // ── 明细表 ──
  const cols = [
    { k: 'name', t: '员工', w: 0.22 },
    { k: 'st', t: '付了吗', w: 0.14 },
    { k: 'pay', t: '付款方式', w: 0.2 },
    { k: 'date', t: '付款日期', w: 0.2 },
    { k: 'proof', t: '证据', w: 0.09 },
    { k: 'amt', t: '金额', w: 0.15, right: true },
  ];
  cols.forEach(c => { c.px = W * c.w; });
  const head = () => {
    let x = L; const y = doc.y;
    doc.rect(L, y, W, 20).fill(C.head);
    doc.fillColor(C.sub).fontSize(8);
    for (const c of cols) { doc.text(c.t, x + 8, y + 6, { width: c.px - 16, align: c.right ? 'right' : 'left' }); x += c.px; }
    doc.y = y + 20;
  };
  head();
  for (const r of rows) {
    const k = kind(r), imgs = (r.proofs || []).filter(p => p.buf), pdfs = (r.proofs || []).filter(p => p.pdf);
    const sub = k === 'unpaid' ? (r.status === 'generated' ? '已生成，待付款' : r.status === 'ready' ? '还没生成' : r.reason || '还不能付') : k === 'skip' ? (r.reason || '') : '';
    const pay = [r.method_text || '—', r.check_no ? '支票号 ' + r.check_no : ''].filter(Boolean).join('\n');
    const date = k === 'paid' ? fmtDT(r.paid_at) : '';
    doc.fontSize(9.5);
    const nameH = doc.heightOfString(r.name || '', { width: cols[0].px - 16 });
    doc.fontSize(7);
    const fH = doc.heightOfString(r.formula || '', { width: cols[0].px - 16 });
    doc.fontSize(8);
    const h = Math.max(34,
      nameH + fH + 18,
      doc.heightOfString(pay, { width: cols[2].px - 16 }) + 16,
      sub ? doc.heightOfString(sub, { width: cols[1].px - 12 }) + 32 : 0);
    if (doc.y + h > bottom()) { doc.addPage(); head(); }
    const y = doc.y;
    if (k === 'unpaid') doc.rect(L, y, W, h).fill(C.redBg);
    let x = L;
    // 员工
    doc.fillColor(C.ink).fontSize(9.5); bold(r.name || '', x + 8, y + 8, { width: cols[0].px - 16 });
    doc.fillColor(C.sub).fontSize(7).text(r.formula || '', x + 8, y + 10 + nameH, { width: cols[0].px - 16 });
    x += cols[0].px;
    // 付了吗
    pill(KL[k], x + 8, y + 8, KC[k], 8.5);
    if (sub) doc.fillColor(k === 'unpaid' ? C.red : C.sub).fontSize(7).text(sub, x + 8, y + 25, { width: cols[1].px - 12 });
    x += cols[1].px;
    // 付款方式
    doc.fillColor(C.ink).fontSize(8).text(pay, x + 8, y + 9, { width: cols[2].px - 16 });
    x += cols[2].px;
    // 付款日期
    if (date) {
      doc.fillColor(C.ink).fontSize(8.5).text(date, x + 8, y + 8, { width: cols[3].px - 16 });
      if (r.paid_by) doc.fillColor(C.sub).fontSize(7).text(r.paid_by, x + 8, doc.y + 1, { width: cols[3].px - 16 });
    } else doc.fillColor(C.gray).fontSize(8.5).text('—', x + 8, y + 8);
    x += cols[3].px;
    // 证据
    if (k === 'paid') {
      const n = imgs.length + pdfs.length;
      if (n) doc.fillColor(C.green).fontSize(8).text(`${n} 份`, x + 8, y + 8, { width: cols[4].px - 12 }), doc.fillColor(C.sub).fontSize(6.5).text('见后面', x + 8, y + 20);
      else doc.fillColor(C.red).fontSize(8).text('没有', x + 8, y + 8);
    }
    x += cols[4].px;
    // 金额
    doc.fillColor(k === 'unpaid' ? C.red : C.ink).fontSize(10); bold(money(r.amount), x + 4, y + 8, { width: cols[5].px - 12, align: 'right' });
    doc.moveTo(L, y + h).lineTo(R, y + h).lineWidth(0.5).stroke(C.line);
    doc.y = y + h;
  }
  // 合计
  const ty = doc.y + 4;
  doc.fillColor(C.sub).fontSize(8.5).text(`共 ${rows.length} 人`, L + 8, ty + 4);
  doc.fillColor(C.ink).fontSize(11); bold(money(rows.reduce((t, r) => t + (Number(r.amount) || 0), 0)), L, ty + 2, { width: W - 8, align: 'right' });
  doc.y = ty + 24;

  return _drawEvidence(doc, F, rows, data, fmtDT);
}

// 付款证据页 (每份证据一块: 证据在左, 右边空白写备注) + 每页页脚; 返回 PDF 证据要贴的位置
// 截图上的名字: 跟发票比一行, 跟新员工入职登记的比一行
function _nameRows(a) {
  const C = { green: '#15803d', orange: '#c2410c', red: '#dc2626' };
  const hits = String(a.name_hit || '').split(/[、,，;；]\s*/).map(x => x.trim()).filter(Boolean);
  const names = a.names || [], inv = names.find(n => n.src === '发票');
  const reg = names.filter(n => n.src !== '发票'), regHit = reg.filter(n => hits.some(h => h === n.src || n.src.includes(h) || h.includes(n.src)));
  const invOk = hits.includes('发票');
  return [
    ['跟发票名字', invOk ? '一样 ✓' : `不一样（发票：${inv ? inv.name : '—'}）`, invOk ? C.green : C.orange],
    ['跟新员工入职登记', !reg.length ? '还没登记收款人 / 员工档案 / Gusto' : regHit.length ? `一致 ✓（${[...new Set(regHit.map(n => n.src))].join('、')}）`
      : `不一致（登记的：${reg.map(n => `${n.src} ${n.name}`).join(' · ')}）`, !reg.length ? C.orange : regHit.length ? C.green : C.red],
  ];
}
function _drawEvidence(doc, F, rows, data, fmtDT) {
  const pdfSlots = [];
  const L = doc.page.margins.left, R = doc.page.width - doc.page.margins.right, W = R - L;
  const bottom = () => doc.page.height - doc.page.margins.bottom - 14;   // 留出页脚
  const money = v => '$' + (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const C = { ink: '#0f172a', sub: '#475569', line: '#e2e8f0', green: '#15803d', greenBg: '#ecfdf5', gray: '#94a3b8', grayBg: '#f8fafc', orange: '#c2410c', red: '#dc2626' };
  const kind = r => r.status === 'paid' ? 'paid' : r.status === 'skip' ? 'skip' : 'unpaid';
  const bold = (txt, x, y, opt = {}) => { doc.save().lineWidth(0.35).strokeColor(doc._fillColor ? doc._fillColor[0] : C.ink); doc.text(txt, x, y, { ...opt, fill: true, stroke: true }); doc.restore(); };
  const pill = (txt, x, y, color, size = 8) => {
    doc.fontSize(size);
    const w = doc.widthOfString(txt) + 12, h = size + 7;
    doc.roundedRect(x, y, w, h, h / 2).fill(color);
    doc.fillColor('#fff').text(txt, x + 6, y + 3.2, { lineBreak: false });
    return w;
  };
  doc.font(F);
  // ── 付款证据: 证据在左, 右边空白写备注 ──
  const paid = rows.filter(r => (kind(r) === 'paid' || r.partial) && (r.proofs || []).length);
  if (paid.length) {
    doc.addPage();
    doc.fillColor(C.ink).fontSize(14); bold('付款证据', L, doc.y);
    doc.fillColor(C.sub).fontSize(8.5).text(`${data.company || ''} · ${data.invoice_number || ''} · ${paid.length} 人`, L, doc.y + 2);
    doc.y += 12;
    const LW = W * 0.62, NX = L + LW + 16, NW = R - NX, BOX = 300;
    for (const r of paid) {
      // PDF 证据每一页一块 (最多 6 页)
      const items = r.proofs.flatMap(pf => pf.pdf ? Array.from({ length: Math.min(6, pf.pdf.pages || 1) }, (_, n) => ({ ...pf, pageNo: n, pageCnt: pf.pdf.pages || 1 })) : [pf]);
      items.forEach((pf, i) => {
        if (doc.y + BOX > bottom()) doc.addPage();
        const y = doc.y;
        // 左: 证据
        doc.rect(L, y, LW, BOX).lineWidth(0.6).stroke(C.line);
        if (pf.buf) {
          try { doc.image(pf.buf, L + 6, y + 6, { fit: [LW - 12, BOX - 12], align: 'center', valign: 'center' }); }
          catch (e) { doc.fillColor(C.sub).fontSize(9).text('（这张图片读不了）', L + 12, y + 12); }
        } else {
          // 先画个底: PDF 原件读不了时看到的是这个; 读得了会被原件那一页盖住
          doc.rect(L + 0.5, y + 0.5, LW - 1, BOX - 1).fill(C.grayBg);
          doc.fillColor(C.sub).fontSize(11).text('PDF 证据', L, y + BOX / 2 - 18, { width: LW, align: 'center' });
          doc.fontSize(8).text('（这个 PDF 读不了，在付款清单里点「PDF」打开）', L + 20, y + BOX / 2 + 2, { width: LW - 40, align: 'center' });
          if (pf.pdf && pf.pdf.buf) pdfSlots.push({ page: doc.bufferedPageRange().start + doc.bufferedPageRange().count - 1, x: L + 4, y: y + 4, w: LW - 8, h: BOX - 8, buf: pf.pdf.buf, pageNo: pf.pageNo || 0 });
        }
        // 右: 备注
        let ny = y + 4;
        doc.fillColor(C.ink).fontSize(12); bold(r.name || '', NX, ny, { width: NW });
        ny = doc.y + 6;
        const pw = pill(kind(r) === 'paid' ? '已付清' : '部分付款', NX, ny, kind(r) === 'paid' ? C.green : C.orange, 8.5);
        if (items.length > 1) doc.fillColor(C.sub).fontSize(7.5).text(`证据 ${i + 1} / ${items.length}${pf.pageCnt > 1 ? `（PDF 第 ${pf.pageNo + 1} 页，共 ${pf.pageCnt} 页）` : ''}`, NX + pw + 8, ny + 3);
        ny += 26;
        const sum = r.paid_sum || r.paid_amount || 0;
        const kv = [
          ...(pf.pay_amount != null ? [['这笔付款', `${pf.pay_cnt > 1 ? `第 ${pf.pay_no} / ${pf.pay_cnt} 笔 · ` : ''}${money(pf.pay_amount)}${pf.pay_full ? '（付清）' : '（部分）'}`]] : []),
          // AI 读的这张截图: 收款人 / 金额 / 日期; 几张加起来跟这笔对不对
          ...(pf.ai && pf.ai.status === 'done' ? [['这张截图上（AI 读的）', [pf.ai.payee, pf.ai.amount != null ? money(pf.ai.amount) : '', pf.ai.date].filter(Boolean).join(' · ') || '没读到',
              pf.ai.name_match === 'no' || pf.ai.success === 'no' ? C.red : null]] : []),
          ...(pf.ai && pf.ai.status === 'done' && pf.ai.payer ? [['付款方（截图上）', pf.ai.payer]] : []),
          ...(pf.ai && pf.ai.status === 'done' && pf.ai.payee && pf.ai.name_match !== 'unclear' ? _nameRows(pf.ai) : []),
          ...(pf.ai && pf.ai.status === 'done' && (pf.ai.name_match === 'no' || pf.ai.success === 'no' || pf.ai.note) ? [['AI 提醒', [pf.ai.name_match === 'no' ? '收款人跟员工对不上' : '', pf.ai.success === 'no' ? '不像付款成功的凭证' : '', pf.ai.note].filter(Boolean).join('；'), C.red]] : []),
          ...(pf.ai_ok != null ? [[pf.shot_cnt > 1 ? `这笔 ${pf.shot_cnt} 张截图加起来` : '截图金额 vs 这笔', pf.ai_ok ? `${money(pf.ai_sum)}，跟这笔对得上 ✓` : `${money(pf.ai_sum)}，跟这笔 ${money(pf.pay_amount)} 差 ${money(Math.abs(pf.ai_sum - pf.pay_amount))}`, pf.ai_ok ? C.green : C.red]] : []),
          // 共用收款人一起付的: 对不上照样标红 (上一行), 加起来对得上另外标绿
          ...(pf.shared ? [['共用收款人加起来', `${pf.shared.payee ? pf.shared.payee + '：' : ''}这笔 ${money(pf.pay_amount)} + ${pf.shared.names.map(n => `${n.name} ${money(n.amount)}`).join(' + ')} = ${money(pf.shared.sum)}，${pf.shared.ok ? '跟截图对得上 ✓' : '跟截图也对不上'}`, pf.shared.ok ? C.green : C.red]] : []),
          [kind(r) === 'paid' ? '实发合计' : '已付 / 应付', kind(r) === 'paid' ? money(r.paid_amount != null ? r.paid_amount : r.amount) : `${money(sum)} / ${money(r.due != null ? r.due : r.amount)}（还差 ${money(Math.max(0, (r.due != null ? r.due : r.amount) - sum))}）`],
          ['付款方式', r.method_text || '—'],
          ['付款日期', kind(r) === 'paid' ? fmtDT(r.paid_at) : `${fmtDT(pf.at)}（还没付清）`],
          ['谁付的', (kind(r) === 'paid' ? r.paid_by : pf.by) || '—'],
          ...(r.check_no ? [['支票号', r.check_no]] : []),
          ['上传', [pf.by, pf.at ? fmtDT(pf.at) : ''].filter(Boolean).join(' · ')],
          ...(r.note ? [['备注', r.note]] : []),
        ];
        for (const [kk, vv, kc] of kv) {
          doc.fillColor(C.sub).fontSize(7.5).text(kk, NX, ny);
          doc.fillColor(kc || C.ink).fontSize(kk === '这笔付款' || kk === '实发合计' ? 11 : 9).text(String(vv || '—'), NX, doc.y + 1, { width: NW });
          ny = doc.y + 6;
        }
        doc.y = Math.max(y + BOX, ny) + 14;
      });
    }
  }

  // ── 页脚: 发票号 + 页码 ──
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    const mb = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const fy = doc.page.height - mb - 2;
    doc.fillColor(C.gray).fontSize(7).text(`${data.company || ''} · ${data.invoice_number || ''}`, L, fy, { lineBreak: false });
    doc.text(`第 ${i + 1} / ${range.count} 页`, R - 120, fy, { width: 120, align: 'right', lineBreak: false });
    doc.page.margins.bottom = mb;
  }
  return pdfSlots;
}

// ── PDF: 发票原样 (跟发出去的 INVOICE 一样), 右边空白处一栏写每个人付没付、付款日期; 后面附付款证据 ──
// inv: { invoice_number, invoice_date, company_name, bill_to_addr, period_start, period_end, subtotal, terms_days, profile: {...},
//   items: [{ name, regHours, otHours, hours, rate, otRate, total, pay: 付款行 (见 drawInvoicePaid 的 row) }] }
// rows: 这张发票上每个人的付款行 (付款证据用); fmtDT(iso) → '2026-12-05 9:26 PM'
// 返回 PDF 证据要贴的位置 (同 drawInvoicePaid)
const _INV_W = 612, _STRIP_W = 250;
function drawInvoiceAnnotated(doc, F, inv, rows, fmtDT) {
  const PW = doc.page.width, PH = doc.page.height;
  const IL = 40, IR = _INV_W - 36, IW = IR - IL;                 // 发票部分
  const SX = _INV_W + 4, SL = SX + 14, SR = PW - 16, SW = SR - SL;   // 右边备注栏
  const BLUE = '#29AAE1', NAVY = '#0f4c6b', INK = '#1e293b', SUB = '#64748b', LINE = '#e2e8f0', LIGHT = '#e8f5fb';
  const GREEN = '#15803d', RED = '#dc2626', GRAY = '#94a3b8';
  const HB = 'Helvetica-Bold', HR = 'Helvetica';
  const latin = s => !/[^\x00-\xff–—]/.test(String(s || ''));
  const fnt = (s, b) => latin(s) ? (b ? HB : HR) : F;     // 发票上的英文用 Helvetica, 有中文的用中文字体
  const money = v => '$' + (Number(v) || 0).toFixed(2);
  const moneyC = v => '$' + (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const nice = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ''); return m ? `${MON[+m[2] - 1]} ${+m[3]}, ${m[1]}` : '—'; };
  const range = (a, b) => { const x = /^(\d{4})-(\d{2})-(\d{2})/.exec(a || ''), y = /^(\d{4})-(\d{2})-(\d{2})/.exec(b || ''); if (!x || !y) return nice(a || b);
    return x[1] === y[1] ? `${MON[+x[2] - 1]} ${+x[3]} – ${MON[+y[2] - 1]} ${+y[3]}, ${y[1]}` : `${nice(a)} – ${nice(b)}`; };
  const addDays = (d, n) => { const t = new Date(d + 'T00:00:00Z'); if (isNaN(t)) return ''; t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const p = inv.profile || {};
  const items = inv.items || [];
  const kind = r => !r ? 'none' : r.status === 'paid' ? 'paid' : r.status === 'skip' ? 'skip' : 'unpaid';
  const KC = { paid: GREEN, unpaid: RED, skip: GRAY, none: GRAY }, KL = { paid: '已付', unpaid: '未付', skip: '不用付', none: '—' };
  const pill = (txt, x, y, color, size = 8) => {
    doc.font(F).fontSize(size);
    const w = doc.widthOfString(txt) + 12, h = size + 6;
    doc.roundedRect(x, y, w, h, h / 2).fill(color);
    doc.fillColor('#fff').strokeColor('#fff').lineWidth(0.35).text(txt, x + 6, y + h / 2, { lineBreak: false, baseline: 'middle', fill: true, stroke: true });
    return w;
  };
  // 实发: 已付的用付款时记下的金额, 没付的用现在算出来的
  const paidAmt = r => !r ? 0 : r.paid_amount != null ? Number(r.paid_amount) || 0 : Number(r.amount) || 0;
  const ORANGE = '#c2410c';
  // 右边备注栏: 字要深、要粗一点 (打印出来也看得清)
  const SS = '#334155';
  const bt = (c, w = 0.3) => { doc.fillColor(c).strokeColor(c).lineWidth(w); return { fill: true, stroke: true }; };
  const lineTotal = it => { const reg = Number(it.regHours != null ? it.regHours : it.hours) || 0, ot = Number(it.otHours) || 0;
    return it.total != null ? Number(it.total) || 0 : reg * (Number(it.rate) || 0) + ot * (Number(it.otRate) || 0); };
  // 一个人在发票上可能有几行: 发票工资 = 这几行加起来, 实发写在第一行
  const baseOf = new Map(), first = new Map();
  items.forEach((it, i) => { if (!it.pay) return; baseOf.set(it.pay, (baseOf.get(it.pay) || 0) + lineTotal(it)); if (!first.has(it.pay)) first.set(it.pay, i); });
  const MARK = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';
  const diffs = [];
  for (const [r, b] of baseOf) {
    if (!['paid', 'unpaid'].includes(kind(r)) || Math.abs(paidAmt(r) - b) < 0.015) continue;
    const lines = [];
    let rest = paidAmt(r) - b;
    // 内部工资规则 / 改了时薪: 直接写按新时薪怎么算的 (「$17×40 + $17×90.85」), 不写减了多少
    const rateA = (r.adjusts || []).find(a => a.in_formula);
    // (会计页某一行单独填了「实付时薪」的也一样)
    const newRate = (r.rule && Math.abs(r.rule.amount) >= 0.005) || rateA || (r.wage_amount != null && Math.abs(Number(r.wage_amount) - b) >= 0.015);
    let wage = null;
    if (newRate && r.wage_formula && r.wage_amount != null) {
      wage = { note: rateA ? rateA.note : r.rule && Math.abs(r.rule.amount) >= 0.005 ? r.rule.note : '会计页填了实付时薪', formula: String(r.wage_formula).replace(/\*/g, '×').replace(/\+/g, ' + '), amount: Number(r.wage_amount) || 0 };
      rest -= wage.amount - b;
    } else if (r.rule && Math.abs(r.rule.amount) >= 0.005) { lines.push([r.rule.note, r.rule.amount]); rest -= r.rule.amount; }
    if (r.car && r.car.days > 0) { const v = r.car.days * r.car.rate; lines.push([`车补 $${num(r.car.rate)} × ${num(r.car.days)} 天`, v]); rest -= v; }
    for (const a of r.adjusts || []) { if (a.in_formula && wage) continue; lines.push([a.kind ? a.note : `调整：${a.note || '没写原因'}`, Number(a.amount) || 0]); rest -= Number(a.amount) || 0; }
    const ok = Math.abs(rest) < 0.015;   // 差额都能用规则 / 改时薪 / 车补 / 调整解释 = 按新规则算是对的
    if (!ok) lines.push([r.actual_set ? `实际${rest > 0 ? '多' : '少'}发${r.note ? '：' + r.note : '（没写原因）'}` : r.paid_amount != null ? '付款时的金额（付款后发票有改动）' : '其他', rest]);
    diffs.push({ r, base: b, wage, lines, ok, mark: MARK[diffs.length] || `(${diffs.length + 1})` });
  }
  const diffOf = new Map(diffs.map(d => [d.r, d]));

  // 右边备注栏的底色 (每页都画)
  const strip = () => {
    doc.save().rect(_INV_W, 0, PW - _INV_W, PH).fill('#f8fafc').restore();
    doc.save().moveTo(_INV_W, 30).lineTo(_INV_W, PH - 30).lineWidth(0.8).dash(3, { space: 3 }).stroke('#cbd5e1').undash().restore();
  };
  strip();

  // ── 发票页头 (跟发出去的发票一样) ──
  const logo = (x, y, h) => {
    const k = h / 560;
    doc.save().translate(x, y).scale(k);
    doc.path('M250 140 L405 440 L360 440 L250 215 L140 440 L95 440 Z').fill('#29AAE1');
    doc.path('M95 440 L48 545 L100 545 L140 440 Z').fill('#0D2D5B');
    doc.path('M360 440 L400 545 L452 545 L405 440 Z').fill('#0D2D5B');
    const g = '#a3a3a3';
    doc.circle(250, 48, 24).lineWidth(14).stroke(g);
    doc.roundedRect(243, 70, 14, 34, 3).fill(g);
    doc.roundedRect(148, 98, 204, 16, 8).fill(g);
    doc.roundedRect(243, 112, 14, 238, 3).fill(g);
    doc.lineCap('round');
    doc.path('M250 340 C248 368 198 392 168 374').lineWidth(13).stroke(g);
    doc.moveTo(162, 368).lineTo(176, 392).lineWidth(12).stroke(g);
    doc.path('M250 340 C252 368 302 392 332 374').lineWidth(13).stroke(g);
    doc.moveTo(338, 368).lineTo(324, 392).lineWidth(12).stroke(g);
    doc.restore();
  };
  const top = 44;
  logo(IL, top + 14, 54);
  let sy = top + 12;
  const sx = IL + 62;
  if (p.sender_name) { doc.font(fnt(p.sender_name, true)).fontSize(12.5).fillColor(BLUE).text(p.sender_name, sx, sy, { width: 250, lineBreak: false }); sy += 18; }
  for (const l of [p.sender_address, p.sender_phone && `Phone:  ${p.sender_phone}`, p.sender_email && `Email:  ${p.sender_email}`, p.contact_name && `Contact:  ${p.contact_name}`].filter(Boolean)) {
    doc.font(fnt(l)).fontSize(8.5).fillColor(INK).text(l, sx, sy, { width: 240, lineBreak: false }); sy += 13;
  }
  // INVOICE + 信息表
  doc.font(HB).fontSize(26).fillColor(BLUE).text('INVOICE', IR - 220, top, { width: 220, align: 'right', characterSpacing: 4, lineBreak: false });
  const due = inv.terms_days && inv.invoice_date ? addDays(inv.invoice_date, inv.terms_days) : '';
  const info = [['INVOICE NO.', inv.invoice_number || '—'], ['INVOICE DATE', nice(inv.invoice_date)], ['SERVICE PERIOD', range(inv.period_start, inv.period_end)]]
    .concat(inv.terms_days ? [['TERMS', `Net ${inv.terms_days}`]] : []).concat(due ? [['DUE DATE', nice(due)]] : []);
  const tw = 228, tx = IR - tw, lw = 92, rh = 17;
  let ty = top + 34;
  doc.rect(tx, ty, tw, rh * info.length).fill('#f8fafc');
  info.forEach(([k, v], i) => {
    const y = ty + i * rh;
    doc.rect(tx, y, lw, rh).fill(LIGHT);
    doc.font(HB).fontSize(6.8).fillColor(SUB).text(k, tx + 7, y + 5.5, { characterSpacing: 0.4, lineBreak: false });
    doc.font(i === 0 ? HB : HB).fontSize(8).fillColor(INK).text(v, tx + lw, y + 5, { width: tw - lw - 8, align: 'right', lineBreak: false });
    if (i) doc.moveTo(tx, y).lineTo(tx + tw, y).lineWidth(0.5).stroke(LINE);
  });
  doc.rect(tx, ty, tw, rh * info.length).lineWidth(0.6).stroke('#cbd5e1');
  let y = Math.max(sy, ty + rh * info.length) + 12;
  doc.moveTo(IL, y).lineTo(IR, y).lineWidth(2.2).stroke(BLUE);
  y += 14;
  // BILL TO
  const billRows = [['BILL TO:', inv.company_name || '', true], ...(inv.bill_to_addr ? [['ADDRESS:', inv.bill_to_addr]] : []), ['SERVICE PERIOD:', range(inv.period_start, inv.period_end), false, true]];
  for (const [k, v, isName, b] of billRows) {
    doc.font(HB).fontSize(7).fillColor(SUB).text(k, IL, y + (isName ? 3 : 1.5), { characterSpacing: 0.6, lineBreak: false });
    doc.font(fnt(v, isName || b)).fontSize(isName ? 11 : 9).fillColor(isName ? BLUE : INK).text(v, IL + 88, y, { width: IW - 88, lineBreak: false });
    y += isName ? 18 : 15;
  }
  y += 6;
  doc.rect(IL, y, IW, 18).fill(LIGHT);
  doc.rect(IL, y, 3.5, 18).fill(BLUE);
  doc.font(HB).fontSize(8.5).fillColor(BLUE).text(`Services rendered for the period ${range(inv.period_start, inv.period_end)}`, IL + 12, y + 5, { lineBreak: false });
  y += 24;

  // ── 明细表 ──
  const hasOt = items.some(it => Number(it.otHours) > 0);
  const cols = hasOt
    ? [['N.', 26, 'left'], ['WORKER', 0, 'left'], ['REG HOURS', 62, 'right'], ['OT HOURS', 62, 'right'], ['REG RATE', 62, 'right'], ['OT RATE', 58, 'right'], ['TOTAL', 66, 'right']]
    : [['N.', 26, 'left'], ['WORKER', 0, 'left'], ['HOURS', 70, 'right'], ['RATE', 70, 'right'], ['TOTAL', 76, 'right']];
  const payRateOf = r => r && r.pay_rates && ['paid', 'unpaid'].includes(kind(r)) ? r.pay_rates : null;
  // 车补: 员工档案里的车补 (天数 × 每天) + 入职页加的车补
  const carOf = r => { if (!r || !['paid', 'unpaid'].includes(kind(r))) return null;
    const v = (r.car && r.car.days > 0 ? r.car.days * r.car.rate : 0) + (r.adjusts || []).filter(a => a.kind === 'car').reduce((t, a) => t + (Number(a.amount) || 0), 0);
    return Math.abs(v) >= 0.005 ? v : null; };
  const exRate = items.some(it => payRateOf(it.pay)), exCar = items.some(it => carOf(it.pay));
  // 实付金额: 有人实发跟发票不一样就加这一列 (按新规则对的绿、对不上的橙、一样的黑)
  const exPaid = diffs.length > 0;
  const extra = [...(exRate ? [['实付时薪', 52, 'right', 'rate']] : []), ...(exCar ? [['车补', 48, 'right', 'car']] : []), ...(exPaid ? [['实付金额', 62, 'right', 'paid']] : [])];
  if (extra.length) {
    // 让出地方: 工时 / 时薪列窄一点, 新列放在 TOTAL 前面
    for (const c of cols) if (/RATE/.test(c[0])) c[1] -= hasOt ? 8 : 12;
    cols.splice(cols.length - 1, 0, ...extra);
    // 名字那列至少留 96: 不够就把工时 / 时薪列再按比例缩
    const fx = () => cols.reduce((t, c) => t + c[1], 0);
    if (extra.length > 2) cols[0][1] = 20;
    const need = fx() + 88 - IW;
    if (need > 0) { const sh = cols.filter(c => /HOURS|RATE/.test(c[0])), tot = sh.reduce((t, c) => t + c[1], 0); for (const c of sh) c[1] -= need * c[1] / tot; }
  }
  const tight = cols.some(c => /HOURS/.test(c[0]) && c[1] < 60);
  const BF = tight ? 8 : 9;   // 挤的时候字小一点, 别换行
  const fixed = cols.reduce((t, c) => t + c[1], 0);
  cols.forEach(c => { if (!c[1]) c[1] = IW - fixed; });
  const RH = 26;
  const tableHead = () => {
    let x = IL;
    doc.font(HB).fontSize(7.5).fillColor('#0E7BB8');
    for (const [t, w, a, ex] of cols) {
      if (ex) doc.font(F).fontSize(7.5).text(t, x + 2, y + 5, { width: w - 8, align: a, lineBreak: false, ...bt(ex === 'rate' ? RED : ex === 'paid' ? (diffs.every(d => d.ok) ? GREEN : ORANGE) : '#0E7BB8', 0.3) });
      else doc.font(HB).fontSize(tight ? 6.5 : 7.5).fillColor('#0E7BB8').text(t, x + 4, y + 6, { width: w - 8, align: a, lineBreak: false });
      x += w;
    }
    doc.moveTo(IL, y + 20).lineTo(IR, y + 20).lineWidth(1.6).stroke('#0E7BB8');
    // 右边备注栏的表头
    doc.font(F).fontSize(8.5).text('付款情况', SL, y + 5, { lineBreak: false, ...bt('#0E7BB8', 0.3) });
    doc.text('实发', SL, y + 5, { width: SW, align: 'right', lineBreak: false, ...bt('#0E7BB8', 0.3) });
    doc.moveTo(SL, y + 20).lineTo(SR, y + 20).lineWidth(1.6).stroke('#0E7BB8');
    y += 20;
  };
  // 右边栏最上面: 这张发票付了多少
  const sumOf = k => { const r = rows.filter(x => kind(x) === k); return { n: r.length, amt: r.reduce((t, x) => t + paidAmt(x), 0) }; };
  const P = sumOf('paid'), U = sumOf('unpaid'), K = sumOf('skip');
  // 要发的人在发票上的工资 (不算不用付的)
  const wage = [...baseOf].filter(([r]) => ['paid', 'unpaid'].includes(kind(r))).reduce((t, [, b]) => t + b, 0);
  {
    let yy = top + 4;
    doc.font(F).fontSize(15).text('工资付款情况', SL, yy, { lineBreak: false, ...bt(INK, 0.45) });
    yy += 24;
    doc.fontSize(8).fillColor(SS).text(inv.generated || '', SL, yy, { width: SW, lineBreak: false });
    yy += 18;
    // 三格: 已付 / 还没付 / 不用付
    const cells = [['已付款', P, GREEN], ['还没付', U, RED], ['不用付', K, GRAY]];
    const cw = SW / 3, bh = 58;
    doc.roundedRect(SL, yy, SW, bh, 5).fillAndStroke('#fff', LINE);
    cells.forEach(([lbl, g, c], j) => {
      const cx = SL + cw * j;
      if (j) doc.moveTo(cx, yy + 10).lineTo(cx, yy + bh - 10).lineWidth(0.5).stroke(LINE);
      doc.circle(cx + 12, yy + 14, 3).fill(c);
      doc.font(F).fontSize(9).text(lbl, cx + 19, yy + 7.5, { lineBreak: false, ...bt(INK, 0.25) });
      doc.fontSize(15).text(`${g.n} 人`, cx + 9, yy + 19, { lineBreak: false, ...bt(g.n ? c : GRAY, 0.5) });
      doc.font(HB).fontSize(9.5).fillColor(g.n ? INK : GRAY).text(moneyC(g.amt), cx + 9, yy + 41, { width: cw - 14, lineBreak: false });
    });
    yy += bh + 10;
    const need = P.n + U.n, pct = need ? P.n / need : 1;
    doc.roundedRect(SL, yy, SW, 6, 3).fill('#e5e7eb');
    if (pct > 0) doc.roundedRect(SL, yy, Math.max(6, SW * pct), 6, 3).fill(GREEN);
    doc.font(F).fontSize(8.5).fillColor(SS).text(need ? `已付 ${P.n} / ${need} 人` : '没有要付的', SL, yy + 10, { lineBreak: false });
    if (need) doc.text(`${Math.round(pct * 100)}%`, SL, yy + 10, { width: SW, align: 'right', lineBreak: false });
  }
  tableHead();
  items.forEach((it, i) => {
    if (y + RH > PH - 60) { doc.addPage(); strip(); y = 50; tableHead(); }
    const reg = Number(it.regHours != null ? it.regHours : it.hours) || 0, ot = Number(it.otHours) || 0;
    const total = it.total != null ? Number(it.total) || 0 : reg * (Number(it.rate) || 0) + ot * (Number(it.otRate) || 0);
    const vals = hasOt
      ? [String(i + 1), it.name || '', reg.toFixed(2), ot > 0 ? ot.toFixed(2) : '—', money(it.rate), money(it.otRate), money(total)]
      : [String(i + 1), it.name || '', (reg + ot).toFixed(2), money(it.rate), money(total)];
    // 新加的列: 实付时薪 (加班不一样写 $17/$25.5) / 车补 (只写在这个人的第一行)
    const first1 = !it.pay || first.get(it.pay) === i;
    const pr = first1 ? payRateOf(it.pay) : null, cr = first1 ? carOf(it.pay) : null;
    const pk = it.pay ? kind(it.pay) : 'none', pd = first1 && it.pay ? diffOf.get(it.pay) : null;
    const paidV = first1 && (pk === 'paid' || pk === 'unpaid') ? money(paidAmt(it.pay)) : '';
    const paidC = pd ? (pd.ok ? GREEN : ORANGE) : INK;
    const exVals = extra.map(([, , , ex]) => ex === 'paid' ? paidV : ex === 'rate' ? (pr ? (ot > 0 && Math.abs(pr.ot - pr.reg) > 0.004 ? `${money(pr.reg)}/${money(pr.ot)}` : money(pr.reg)) : '')
      : (cr != null ? `${cr < 0 ? '-' : '+'}${money(Math.abs(cr))}` : ''));
    vals.splice(vals.length - 1, 0, ...exVals);
    let x = IL;
    vals.forEach((v, j) => {
      const [, w, a, ex] = cols[j];
      if (ex) { if (v) doc.font(HB).fontSize(BF).fillColor(ex === 'rate' ? RED : ex === 'paid' ? paidC : GREEN).text(v, x + 2, y + 9, { width: w - 8, align: a, lineBreak: false, ellipsis: true }); }
      else doc.font(j === vals.length - 1 ? HB : fnt(v)).fontSize(BF).fillColor(j === 0 ? GRAY : INK)
        .text(v, x + (tight ? 3 : 6), y + 9, { width: w - (tight ? 6 : 12), align: a, lineBreak: false, ellipsis: true });
      x += w;
    });
    doc.moveTo(IL, y + RH).lineTo(IR, y + RH).lineWidth(0.5).stroke(LINE);
    // 右边: 付没付 + 实发
    const r = it.pay, k = kind(r), d = diffOf.get(r), isFirst = !r || first.get(r) === i;
    const pw = pill(KL[k], SL, y + 6, KC[k], 8);
    let note = '', note2 = '', amt = '';
    if (!isFirst) note = '同上（实发写在上面那行）';
    else if (k === 'paid') { note = fmtDT(r.paid_at); note2 = [r.method_text, r.paid_by].filter(Boolean).join(' · '); }
    else if (k === 'unpaid' && r.partial) { note = `部分付款 ${moneyC(r.paid_sum)}，还差 ${moneyC(Math.max(0, (r.due != null ? r.due : r.amount) - r.paid_sum))}`; note2 = `${r.method_text || ''}${r.pay_cnt > 1 ? ` · 已付 ${r.pay_cnt} 笔` : ''}`; }
    else if (k === 'unpaid') { note = r.status === 'generated' ? '已生成，待付款' : r.status === 'ready' ? '还没生成' : (r.reason || '还不能付'); note2 = r.method_text ? `${r.method_text}${r.status === 'generated' || r.status === 'ready' ? '' : ' · 还不能付'}` : ''; }
    else if (k === 'skip') note = r.reason || '';
    else note = '付款清单里没有这个人';
    if (isFirst && (k === 'paid' || k === 'unpaid')) amt = moneyC(paidAmt(r));
    doc.font(HB).fontSize(9.5);
    const aw = amt ? doc.widthOfString(amt) : 0, mw = d ? 11 : 0, nw = SW - pw - 8 - (amt ? aw + mw + 8 : 0);
    if (amt) {
      const dc = d ? (d.ok ? GREEN : ORANGE) : null;
      doc.fillColor(dc || (k === 'unpaid' ? SS : INK)).text(amt, SL, y + (note2 ? 6.5 : 9), { width: SW, align: 'right', lineBreak: false });
      if (d) doc.font(F).fontSize(8.5).text(d.mark, SR - aw - mw, y + (note2 ? 5 : 7.5), { lineBreak: false, ...bt(dc, 0.3) });
      if (d) doc.font(F).fontSize(7).fillColor(SS).text(`发票 ${moneyC(d.base)}`, SL, y + 16.5, { width: SW, align: 'right', lineBreak: false });
    }
    doc.font(F).fontSize(8.5).text(note, SL + pw + 7, y + (note2 ? 3.5 : 7.5), { width: nw, lineBreak: false, ellipsis: true, ...bt(k === 'unpaid' && isFirst ? RED : INK, 0.25) });
    if (note2) {
      // 第二行右边可能有「发票 $X」: 让开它
      doc.font(F).fontSize(7);
      const n2w = SW - pw - 8 - (d ? doc.widthOfString(`发票 ${moneyC(d.base)}`) + 8 : amt ? aw + mw + 8 : 0);
      doc.fontSize(7.3).fillColor(SS).text(note2, SL + pw + 7, y + 15, { width: Math.max(30, n2w), height: 10, lineBreak: false, ellipsis: true });
    }
    doc.moveTo(SL, y + RH).lineTo(SR, y + RH).lineWidth(0.5).stroke(LINE);
    y += RH;
  });
  // 合计行
  const totReg = items.reduce((t, it) => t + (Number(it.regHours != null ? it.regHours : it.hours) || 0), 0);
  const totOt = items.reduce((t, it) => t + (Number(it.otHours) || 0), 0);
  const base = items.reduce((t, it) => t + (it.total != null ? Number(it.total) || 0 : 0), 0);
  doc.rect(IL, y, IW, 24).fill(LIGHT);
  doc.moveTo(IL, y).lineTo(IR, y).lineWidth(1.6).stroke(BLUE);
  {
    // TOTAL 后面是工时合计 (跟发出去的发票一样)
    let x = IL; const show = hasOt ? ['', '', '', 'TOTAL', `${totReg.toFixed(2)}h`, `${totOt.toFixed(2)}h`, money(base)] : ['', '', 'TOTAL', `${(totReg + totOt).toFixed(2)}h`, money(base)];
    show.splice(show.length - 1, 0, ...extra.map(([, , , ex]) => ex === 'paid' ? money(P.amt + U.amt) : ''));
    show.forEach((v, j) => { const [, w, a, ex] = cols[j]; if (v) doc.font(HB).fontSize(BF).fillColor(ex === 'paid' ? (diffs.every(d => d.ok) ? GREEN : ORANGE) : INK).text(v, x + (ex || tight ? 2 : 6), y + 8, { width: w - (ex || tight ? 6 : 12), align: 'right', lineBreak: false }); x += w; });
  }
  // 右边合计 (跟 TOTAL 那一行对齐)
  doc.rect(SL, y, SW, 24).fill(LIGHT);
  doc.moveTo(SL, y).lineTo(SR, y).lineWidth(1.6).stroke(BLUE);
  doc.font(F).fontSize(9).text('实发合计', SL + 6, y + 6.5, { lineBreak: false, ...bt(INK, 0.3) });
  if (diffs.length) doc.fontSize(7.8).fillColor(SS).text(`发票上是 ${moneyC(wage)}`, SL + 50, y + 7.5, { lineBreak: false });
  const allOk = diffs.every(d => d.ok);
  doc.font(HB).fontSize(10).fillColor(!diffs.length ? INK : allOk ? GREEN : ORANGE).text(moneyC(P.amt + U.amt), SL, y + 8, { width: SW - 6, align: 'right', lineBreak: false });
  // 实发和发票不一样的, 一个个写清楚
  let dy2 = y + 38;
  if (diffs.length) {
    doc.font(F).fontSize(10).text(allOk ? '实发和发票不一样（都按新规则算，对的）' : '实发和发票不一样', SL, dy2, { lineBreak: false, ...bt(allOk ? GREEN : ORANGE, 0.4) });
    dy2 += 17;
    for (const d of diffs) {
      if (dy2 > PH - 110) { doc.font(F).fontSize(7.5).fillColor(SS).text(`还有 ${diffs.length - diffs.indexOf(d)} 个人没写下（地方不够）`, SL, dy2); dy2 += 12; break; }
      doc.roundedRect(SL, dy2, SW, 0.1, 0).fill(LINE);
      dy2 += 5;
      doc.font(F).fontSize(9).text(d.mark, SL, dy2, { lineBreak: false, ...bt(d.ok ? GREEN : ORANGE, 0.3) });
      doc.text(d.r.name || '', SL + 13, dy2, { width: SW - 13, lineBreak: false, ellipsis: true, ...bt(INK, 0.3) });
      dy2 += 15;
      const row = (k, v, c, b) => { doc.font(F).fontSize(8.3).fillColor(c || SS).text(k, SL + 13, dy2, { width: SW - 85, lineBreak: false, ellipsis: true });
        doc.font(b ? HB : HR).fontSize(8.5).fillColor(c || INK).text(v, SL, dy2 + 0.5, { width: SW, align: 'right', lineBreak: false }); dy2 += 13.5; };
      row('发票上的工资', moneyC(d.base));
      if (d.wage) {   // 按新时薪: 先写规则 / 改时薪, 再写新算式 = 工资
        row(d.wage.note, '', RED);
        row(d.wage.formula, moneyC(d.wage.amount), INK, true);
      }
      for (const [k, v] of d.lines) row(k, `${v < 0 ? '-' : '+'}${moneyC(Math.abs(v))}`, v < 0 ? RED : GREEN);
      row(kind(d.r) === 'paid' ? (d.ok ? '实发（按新规则算，对的）' : '实发') : (d.ok ? '要发（按新规则算）' : '要发'), moneyC(paidAmt(d.r)), d.ok ? GREEN : ORANGE, true);
      dy2 += 5;
    }
  } else if (P.n + U.n) {
    doc.font(F).fontSize(9).text('实发金额都和发票一样', SL, dy2, { lineBreak: false, ...bt(GREEN, 0.3) });
    dy2 += 16;
  }
  y += 32;
  // markup + total due
  const sub = Number(inv.subtotal) || 0;
  if (base > 0 && Math.abs(sub - base) > 0.005) {
    const mk = Number(inv.markup_rate) > 0 ? Number(inv.markup_rate) : sub / base;
    doc.font(HR).fontSize(8).fillColor(SUB).text(`Wage Subtotal ${money(base)}  ×  Markup ${mk.toFixed(2)}  =  `, IL, y, { width: IW - doc.font(HB).widthOfString(money(sub)) - 2, align: 'right', lineBreak: false });
    doc.font(HB).fontSize(8).fillColor(INK).text(money(sub), IL, y, { width: IW, align: 'right', lineBreak: false });
    y += 14;
  }
  const dx = IR - 250;
  doc.moveTo(dx, y).lineTo(IR, y).lineWidth(1.8).stroke(BLUE);
  doc.font(HB).fontSize(11).fillColor(BLUE).text('TOTAL DUE', dx, y + 9, { width: 140, align: 'center', characterSpacing: 0.6, lineBreak: false });
  doc.fontSize(16).text(money(sub || base), dx, y + 6, { width: 250, align: 'right', lineBreak: false });
  doc.moveTo(dx, y + 30).lineTo(IR, y + 30).lineWidth(1.8).stroke(BLUE);
  y += 42;
  // payment information
  const bank1 = [['Payable To', p.bank_account_name, true], ['Bank', p.bank_name], ['Account No', p.bank_account_no]].filter(b => b[1]);
  const bank2 = [['ACH / Electronic', p.bank_paper_routing], ['Wire Routing', p.bank_wire_routing],
    ...(p.bank_routing_no && !(p.bank_wire_routing || p.bank_paper_routing) ? [['Routing No', p.bank_routing_no]] : []), ['SWIFT / BIC', p.bank_swift_code]].filter(b => b[1]);
  if (bank1.length || bank2.length) {
    if (y + 70 > PH - 40) { doc.addPage(); strip(); y = 50; }
    const bh = 22 + (bank1.length ? 15 : 0) + (bank2.length ? 15 : 0);
    doc.roundedRect(IL, y, IW, bh, 3).fillAndStroke('#f8fafc', '#cbd5e1');
    doc.font(HB).fontSize(7.5).fillColor(BLUE).text('PAYMENT INFORMATION', IL + 10, y + 7, { characterSpacing: 0.8, lineBreak: false });
    const terms = inv.terms_days ? `Net ${inv.terms_days}${due ? ` · Payment due by ${nice(due)}` : ''}` : 'Payment due upon receipt';
    doc.font(HR).fontSize(7.5).fillColor(SUB).text(terms, IL, y + 7, { width: IW - 10, align: 'right', lineBreak: false });
    doc.moveTo(IL + 10, y + 18).lineTo(IR - 10, y + 18).lineWidth(0.5).stroke(LINE);
    let by = y + 23;
    for (const line of [bank1, bank2]) {
      if (!line.length) continue;
      let x = IL + 10;
      for (const [k, v, b] of line) {
        doc.font(HR).fontSize(8).fillColor(SUB).text(`${k}: `, x, by, { continued: false, lineBreak: false });
        x += doc.widthOfString(`${k}: `);
        doc.font(b ? HB : HR).fillColor(INK).text(String(v), x, by, { lineBreak: false });
        x += doc.widthOfString(String(v)) + 18;
      }
      by += 15;
    }
    y += bh + 10;
  }
  if (p.contact_phone || p.contact_email) {
    const c = [p.contact_name, p.contact_phone, p.contact_email].filter(Boolean).join('  |  ');
    doc.font(HR).fontSize(8).fillColor('#475569').text('For questions regarding this invoice, please contact: ', IL, y, { continued: true }).font(fnt(c, true)).fillColor(INK).text(c);
    y = doc.y + 6;
  }
  doc.moveTo(IL, y).lineTo(IR, y).lineWidth(0.5).stroke(LINE);
  doc.font(HB).fontSize(8.5).fillColor(BLUE).text('THANK YOU FOR YOUR BUSINESS!', IL, y + 8, { width: IW, align: 'center', characterSpacing: 0.6, lineBreak: false });
  doc.y = y + 30;

  // 右边栏下面: 证据在后面几页
  const ev = rows.filter(r => (kind(r) === 'paid' || r.partial) && (r.proofs || []).length).length;
  const noEv = rows.filter(r => kind(r) === 'paid' && !(r.proofs || []).length).map(r => r.name);
  doc.font(F).fontSize(8).fillColor(SS).text(`${ev ? `${ev} 个人的付款证据附在后面` : '还没有付款证据'}${noEv.length ? `\n已付但没传证据：${noEv.join('、')}` : ''}`, SL, Math.max(Math.min(doc.y, PH - 80), dy2 + 6), { width: SW });

  // ── 付款证据 (证据在左, 右边写备注) + 页脚 ──
  return _drawEvidence(doc, F, rows, { company: inv.company_name, invoice_number: inv.invoice_number }, fmtDT);
}

// 把 PDF 证据原件的那一页贴进 drawInvoicePaid 留的框里 (等比缩放、居中); 读不了的 PDF 留着底下的提示
async function fillPdfSlots(pdfBuf, slots) {
  if (!slots.length) return pdfBuf;
  const { PDFDocument, rgb } = require('pdf-lib');
  const out = await PDFDocument.load(pdfBuf);
  const cache = new Map();
  for (const s of slots) {
    try {
      let src = cache.get(s.buf);
      if (!src) { src = await PDFDocument.load(s.buf, { ignoreEncryption: true }); cache.set(s.buf, src); }
      if (s.pageNo >= src.getPageCount()) continue;
      const [emb] = await out.embedPdf(src, [s.pageNo]);
      const page = out.getPage(s.page), ph = page.getHeight();
      const k = Math.min(s.w / emb.width, s.h / emb.height);
      const w = emb.width * k, h = emb.height * k;
      const x = s.x + (s.w - w) / 2, top = s.y + (s.h - h) / 2;   // pdfkit 坐标从上往下, pdf-lib 从下往上
      page.drawRectangle({ x: s.x - 3, y: ph - s.y - s.h - 3, width: s.w + 6, height: s.h + 6, color: rgb(1, 1, 1) });
      page.drawPage(emb, { x, y: ph - top - h, width: w, height: h });
    } catch (e) { /* 读不了就留着提示 */ }
  }
  return Buffer.from(await out.save());
}

module.exports = { num, mmdd, itemsAmount, splitAmount, buildText, methodLines, METHOD_LABEL, GUSTO_TAX, STATUS_LABEL, drawReport, drawInvoicePaid, drawInvoiceAnnotated, INV_PAGE: [_INV_W + _STRIP_W, 792], fillPdfSlots };
