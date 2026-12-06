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

// ── PDF: 一张发票上每个人付没付 (一目了然: 绿 = 已付, 红 = 没付), 付款日期, 后面附上付款证据 ──
// data: { company, invoice_number, period_start, period_end, subtitle, rows: [{ name, amount, formula, method_text, account, status, reason,
//   paid_at, paid_by, check_no, note, proofs: [{ buf (图片) | pdf: true, by, at }] }] }
function drawInvoicePaid(doc, F, data, fmtTime, fmtDate) {
  const L = doc.page.margins.left, R = doc.page.width - doc.page.margins.right, W = R - L;
  const bottom = () => doc.page.height - doc.page.margins.bottom;
  const money = v => '$' + (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const GREEN = '#166534', GREEN_BG = '#dcfce7', RED = '#b91c1c', RED_BG = '#fee2e2', GRAY = '#6b7280', GRAY_BG = '#f3f4f6';
  const kind = r => r.status === 'paid' ? 'paid' : r.status === 'skip' ? 'skip' : 'unpaid';
  // 没付的排前面, 再是已付, 不用付的最后
  const ORDER = { unpaid: 0, paid: 1, skip: 2 };
  const rows = [...data.rows].sort((a, b) => ORDER[kind(a)] - ORDER[kind(b)]);

  doc.font(F).fontSize(16).fillColor('#0f172a').text(`${data.company || ''} · ${data.invoice_number || ''}`, L, doc.y);
  doc.fontSize(9).fillColor(GRAY).text(`工资付款情况 · 周期 ${mmdd(data.period_start)}-${mmdd(data.period_end)} · ${data.subtitle || ''}`);
  doc.moveDown(0.5);

  // 总数: 已付 / 没付 / 不用付
  const grp = k => { const r = rows.filter(x => kind(x) === k); return { n: r.length, amt: r.reduce((t, x) => t + (Number(x.amount) || 0), 0) }; };
  const boxes = [['paid', '✓ 已付款', GREEN, GREEN_BG], ['unpaid', '× 还没付', RED, RED_BG], ['skip', '不用付', GRAY, GRAY_BG]]
    .map(([k, lbl, c, bg]) => ({ k, lbl, c, bg, ...grp(k) })).filter(b => b.k !== 'skip' || b.n);
  const bw = (W - 8 * (boxes.length - 1)) / boxes.length, by = doc.y;
  boxes.forEach((b, i) => {
    const x = L + i * (bw + 8);
    doc.roundedRect(x, by, bw, 46, 6).fill(b.bg);
    doc.fillColor(b.c).fontSize(10).text(b.lbl, x + 10, by + 7, { width: bw - 20 });
    doc.fontSize(15).text(`${b.n} 人 · ${money(b.amt)}`, x + 10, by + 22, { width: bw - 20 });
  });
  doc.y = by + 56;

  const cols = [
    { k: 'no', t: '#', w: 0.04 },
    { k: 'name', t: '员工', w: 0.17 },
    { k: 'amt', t: '金额', w: 0.16 },
    { k: 'pay', t: '付款方式', w: 0.2 },
    { k: 'st', t: '付了吗', w: 0.12 },
    { k: 'date', t: '付款日期', w: 0.15 },
    { k: 'proof', t: '证据', w: 0.16 },
  ];
  cols.forEach(c => { c.px = Math.floor(W * c.w); });
  const head = () => {
    let x = L; const y = doc.y;
    doc.rect(L, y, W, 18).fill('#0f4c6b');
    doc.fillColor('#fff').fontSize(8.5);
    for (const c of cols) { doc.text(c.t, x + 4, y + 5, { width: c.px - 8 }); x += c.px; }
    doc.y = y + 18;
  };
  head();
  const THUMB = 46;
  rows.forEach((r, i) => {
    const k = kind(r), imgs = (r.proofs || []).filter(p => p.buf), pdfs = (r.proofs || []).filter(p => p.pdf);
    const c = {
      no: String(i + 1),
      name: r.name,
      amt: `${money(r.amount)}\n${r.formula || ''}`,
      pay: [r.method_text || '—', r.account || '', r.check_no ? '支票号 ' + r.check_no : ''].filter(Boolean).join('\n'),
      st: k === 'paid' ? '✓ 已付' : k === 'skip' ? '不用付' : '× 没付',
      st2: k === 'unpaid' ? (r.status === 'generated' ? '已生成，待付款' : r.status === 'ready' ? '还没生成' : r.reason || '还不能付') : k === 'skip' ? (r.reason || '') : '',
      date: k === 'paid' ? `${fmtDate(r.paid_at)}\n${fmtTime(r.paid_at)}${r.paid_by ? '\n' + r.paid_by : ''}` : '—',
      proof: k === 'paid' ? [imgs.length ? `图片 ${imgs.length} 张` : '', pdfs.length ? `PDF ${pdfs.length} 个` : '', !imgs.length && !pdfs.length ? '没有证据' : ''].filter(Boolean).join(' · ') : '',
    };
    doc.fontSize(8);
    const thumb = imgs.length ? THUMB : 0;
    let h = 0;
    for (const col of cols) {
      const txt = col.k === 'st' ? c.st + (c.st2 ? '\n' + c.st2 : '') : String(c[col.k] || '');
      h = Math.max(h, doc.heightOfString(txt, { width: col.px - 8 }) + (col.k === 'proof' && thumb ? thumb + 4 : 0));
    }
    h = Math.max(h + 10, 22);
    if (doc.y + h > bottom()) { doc.addPage(); head(); }
    const y = doc.y;
    doc.rect(L, y, W, h).fill(k === 'paid' ? '#f0fdf4' : k === 'skip' ? '#f9fafb' : '#fef2f2');
    doc.rect(L, y, 4, h).fill(k === 'paid' ? '#16a34a' : k === 'skip' ? '#9ca3af' : '#dc2626');   // 左边色条
    doc.rect(L, y, W, h).lineWidth(0.4).stroke('#d1d5db');
    let x = L;
    for (const col of cols) {
      if (col.k === 'st') {
        doc.fillColor(k === 'paid' ? GREEN : k === 'skip' ? GRAY : RED).fontSize(11).text(c.st, x + 4, y + 5, { width: col.px - 8 });
        if (c.st2) doc.fontSize(7.5).text(c.st2, x + 4, doc.y + 1, { width: col.px - 8 });
      } else {
        doc.fillColor(col.k === 'proof' && c.proof === '没有证据' ? RED : '#111827').fontSize(col.k === 'name' ? 9 : 8)
          .text(String(c[col.k] || ''), x + 4, y + 5, { width: col.px - 8 });
        if (col.k === 'proof' && thumb) {
          try { doc.image(imgs[0].buf, x + 4, doc.y + 2, { fit: [col.px - 8, thumb] }); } catch (e) { /* 图片读不了就不放 */ }
        }
      }
      x += col.px;
    }
    doc.y = y + h;
  });

  // 付款证据: 每个已付的人的图片放大附在后面; PDF 证据写出来 (在系统里打开)
  const paid = rows.filter(r => kind(r) === 'paid' && (r.proofs || []).length);
  if (!paid.length) return;
  doc.addPage();
  doc.fillColor('#0f172a').fontSize(14).text('付款证据', L, doc.y);
  doc.fontSize(8.5).fillColor(GRAY).text(`${data.company || ''} · ${data.invoice_number || ''}`);
  doc.moveDown(0.4);
  const IW = (W - 10) / 2, IH = 250;
  for (const r of paid) {
    const imgs = r.proofs.filter(p => p.buf), pdfs = r.proofs.filter(p => p.pdf);
    const need = 22 + (imgs.length ? IH + 8 : 0) + (pdfs.length ? 14 : 0);
    if (doc.y + Math.min(need, 22 + IH + 8) > bottom()) doc.addPage();
    const y0 = doc.y;
    doc.rect(L, y0, W, 18).fill(GREEN_BG);
    doc.fillColor(GREEN).fontSize(9.5).text(`✓ ${r.name} · ${money(r.amount)} · ${r.method_text || ''} · ${fmtDate(r.paid_at)} ${fmtTime(r.paid_at)}${r.paid_by ? ' · ' + r.paid_by : ''}${r.check_no ? ' · 支票号 ' + r.check_no : ''}`, L + 6, y0 + 4, { width: W - 12 });
    doc.y = y0 + 22;
    if (pdfs.length) { doc.fillColor(GRAY).fontSize(8).text(`另有 PDF 证据 ${pdfs.length} 个（PDF 放不进这里，在付款清单里点「PDF」打开）`, L, doc.y); doc.moveDown(0.2); }
    for (let i = 0; i < imgs.length; i += 2) {
      if (doc.y + IH > bottom()) doc.addPage();
      const y = doc.y;
      for (let j = 0; j < 2 && i + j < imgs.length; j++) {
        const x = L + j * (IW + 10);
        doc.rect(x, y, IW, IH).lineWidth(0.4).stroke('#e5e7eb');
        try { doc.image(imgs[i + j].buf, x + 3, y + 3, { fit: [IW - 6, IH - 6], align: 'center', valign: 'center' }); } catch (e) {
          doc.fillColor(GRAY).fontSize(8).text('（这张图片读不了）', x + 6, y + 6);
        }
      }
      doc.y = y + IH + 8;
    }
    doc.moveDown(0.3);
  }
}

module.exports = { num, mmdd, itemsAmount, splitAmount, buildText, methodLines, METHOD_LABEL, STATUS_LABEL, drawReport, drawInvoicePaid };
