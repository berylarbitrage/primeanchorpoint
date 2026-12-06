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

// 收款方式那几行: 户主名字和工人对不上 (帮别人收) 才写户主
// gusto = { name: Gusto 上的收款人, shared_with: [和谁共用这个 Gusto (几个人发给了同一个人)] }
function methodLines(method, accounts, note, gusto) {
  const out = [];
  const holder = z => (z.name && z.name_match !== 'ok' ? [z.name] : []);
  if (method === 'gusto') {
    out.push('Gusto');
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
    // 工资调整: 每笔写原因
    ...(x.adjusts || []).map(a => `${a.amount < 0 ? '减' : '加'} $${num(Math.abs(a.amount))}: ${a.note}`),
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

  // ── 付款证据: 证据在左, 右边空白写备注 ──
  const paid = rows.filter(r => kind(r) === 'paid' && (r.proofs || []).length);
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
        pill('已付', NX, ny, C.green, 8.5);
        if (items.length > 1) doc.fillColor(C.sub).fontSize(7.5).text(`证据 ${i + 1} / ${items.length}${pf.pageCnt > 1 ? `（PDF 第 ${pf.pageNo + 1} 页，共 ${pf.pageCnt} 页）` : ''}`, NX + 44, ny + 3);
        ny += 26;
        const kv = [
          ['金额', money(r.amount)],
          ['付款方式', r.method_text || '—'],
          ['付款日期', fmtDT(r.paid_at)],
          ['谁付的', r.paid_by || '—'],
          ...(r.check_no ? [['支票号', r.check_no]] : []),
          ['发票', data.invoice_number || ''],
          ['上传', [pf.by, pf.at ? fmtDT(pf.at) : ''].filter(Boolean).join(' · ')],
          ...(r.note ? [['备注', r.note]] : []),
        ];
        for (const [kk, vv] of kv) {
          doc.fillColor(C.sub).fontSize(7.5).text(kk, NX, ny);
          doc.fillColor(C.ink).fontSize(kk === '金额' ? 11 : 9).text(String(vv || '—'), NX, doc.y + 1, { width: NW });
          ny = doc.y + 6;
        }
        doc.y = y + BOX + 14;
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

module.exports = { num, mmdd, itemsAmount, splitAmount, buildText, methodLines, METHOD_LABEL, STATUS_LABEL, drawReport, drawInvoicePaid, fillPdfSlots };
