// Xuất Excel 4 tab:
//   Tong_Quan     – số liệu chính + đối thủ của từng bên (Việt An Nông | IGreen) + tình trạng quét web
//   Viet_An_Nong  – mỗi SP của mình 1 dòng đậm, bên dưới là các đối thủ bán SP giống/tương đương
//   IGreen        – tương tự cho IGreen
//   Bien_Dong_Gia – SP đối thủ đổi giá so với lần chạy trước
import ExcelJS from 'exceljs';

const FONT = 'Arial';
const C = {
  green: 'FF1E5631', blue: 'FF1F4E79', light: 'FFE8F3EC', lightBlue: 'FFE3EDF7', dark: 'FF333333',
  red: 'FFC0392B', redBg: 'FFFDECEA', okBg: 'FFD5F0DD', grey: 'FF666666', white: 'FFFFFFFF', amber: 'FFB7791F'
};
const VND = '#,##0" đ"';
const PCT = '+0%;-0%;0%';
const BRANDS = [
  { key: 'VAN', sheet: 'Viet_An_Nong', name: 'Việt An Nông', color: C.green, light: C.light, test: (s) => /vietannong/i.test(s) },
  { key: 'IGreen', sheet: 'IGreen', name: 'IGreen', color: C.blue, light: C.lightBlue, test: (s) => !/vietannong/i.test(s) }
];
const MAIN = new Set(['Giống hệt', 'Tương đương']);
const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const link = (url) => (url ? { text: 'Mở', hyperlink: url } : '');
const linkFont = { name: FONT, size: 10, color: { argb: 'FF0563C1' }, underline: true };

// Giá chênh hơn 5 lần gần như chắc chắn khác đơn vị (cuộn/mét, bộ/cái) hoặc ghép sai → bỏ khỏi báo cáo
export const isOutlier = (p) => p.comp.price && p.own.price && (p.comp.price / p.own.price > 5 || p.own.price / p.comp.price > 5);

function title(ws, text, sub, cols, color) {
  ws.mergeCells(1, 1, 1, cols);
  const t = ws.getCell(1, 1);
  t.value = text;
  t.font = { name: FONT, bold: true, size: 16, color: { argb: C.white } };
  t.fill = fill(color);
  t.alignment = { vertical: 'middle', indent: 1 };
  ws.getRow(1).height = 34;
  ws.mergeCells(2, 1, 2, cols);
  const s = ws.getCell(2, 1);
  s.value = sub;
  s.font = { name: FONT, italic: true, size: 10, color: { argb: C.grey } };
  s.alignment = { wrapText: true, vertical: 'top' };
  ws.getRow(2).height = 30;
}

function headerRow(ws, row, startCol, cols, color, setWidth = true) {
  const r = ws.getRow(row);
  cols.forEach(([text, width], i) => {
    const c = r.getCell(startCol + i);
    c.value = text;
    c.font = { name: FONT, bold: true, size: 11, color: { argb: C.white } };
    c.fill = fill(color);
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    if (setWidth && width) ws.getColumn(startCol + i).width = width;
  });
  r.height = 32;
}

// Gom các cặp hợp lệ theo SP của mình, tính giá thấp nhất / trung bình / vị thế
function groupByOwn(pairs) {
  const map = new Map();
  for (const p of pairs) {
    if (!MAIN.has(p.level) || isOutlier(p)) continue;
    const k = `${p.own.site}::${p.own.id}`;
    if (!map.has(k)) map.set(k, { own: p.own, comps: [] });
    map.get(k).comps.push(p);
  }
  return [...map.values()].map((g) => {
    const priced = g.comps.filter((p) => p.comp.price);
    const prices = priced.map((p) => p.comp.price);
    const min = prices.length ? Math.min(...prices) : null;
    const avg = prices.length ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : null;
    let status = 'Đối thủ không công khai giá';
    if (min !== null) {
      if (g.own.price <= min) status = 'Rẻ nhất';
      else if (g.own.price > avg * 1.05) status = 'Đắt hơn TB';
      else if (g.own.price < avg * 0.95) status = 'Rẻ hơn TB';
      else status = 'Ngang TB';
    }
    g.comps.sort((a, b) => (a.comp.price ?? 9e12) - (b.comp.price ?? 9e12));
    return { ...g, min, avg, status, cheapest: priced.find((p) => p.comp.price === min) };
  });
}

// ---------- Tab của từng thương hiệu ----------
function brandSheet(wb, b, groups, dateStr, outliers) {
  const ws = wb.addWorksheet(b.sheet, { views: [{ state: 'frozen', ySplit: 4 }], properties: { tabColor: { argb: b.color } } });
  title(ws, `${b.name.toUpperCase()} – SO SÁNH GIÁ CHÍNH XÁC 100% VỚI ĐỐI THỦ`,
    `Chạy lúc ${dateStr}. Chỉ hiển thị sản phẩm đối thủ KHỚP 100% (cùng thương hiệu, mã model & đặc điểm kỹ thuật/cấu tạo). ` +
    `Dòng đậm = SP của mình • Dòng "↳" = đối thủ • Chênh % đỏ = đối thủ rẻ hơn ≥ 5%. SP mình đắt hơn thị trường nhiều nhất xếp trên cùng.` +
    (outliers ? ` Đã bỏ ${outliers} cặp giá lệch bất thường.` : ''), 8, b.color);
  headerRow(ws, 4, 1, [['Sản phẩm của mình / Đối thủ', 58], ['Giá', 14], ['Chênh lệch', 14], ['Chênh %', 10], ['Mức ghép', 12], ['Vị thế / Lý do ghép', 42], ['Đang KM', 9], ['Link', 7]], b.color);

  // SP mình đắt hơn TB nhiều nhất lên đầu; SP đối thủ không có giá xuống cuối
  const ratio = (g) => (g.avg ? g.own.price / g.avg : -1);
  groups.sort((x, y) => ratio(y) - ratio(x));

  let r = 5;
  for (const g of groups) {
    // Dòng SP của mình
    const head = ws.getRow(r);
    head.values = [g.own.name, g.own.price,
      g.min !== null ? { formula: `${g.min}-B${r}`, result: g.min - g.own.price } : '',
      g.min !== null ? { formula: `C${r}/B${r}`, result: (g.min - g.own.price) / g.own.price } : '',
      `${g.comps.length} đối thủ`,
      g.min !== null ? `${g.status} • rẻ nhất: ${g.min.toLocaleString('vi-VN')}đ (${g.cheapest.comp.site}) • TB: ${g.avg.toLocaleString('vi-VN')}đ` : g.status,
      g.own.onSale ? 'Có' : '', link(g.own.url)];
    head.font = { name: FONT, size: 11, bold: true };
    head.alignment = { vertical: 'middle', wrapText: true };
    for (let c = 1; c <= 8; c++) {
      head.getCell(c).fill = fill(b.light);
      head.getCell(c).border = { top: { style: 'thin', color: { argb: 'FF999999' } } };
    }
    head.getCell(2).numFmt = VND;
    head.getCell(3).numFmt = VND;
    head.getCell(4).numFmt = PCT;
    head.getCell(8).font = linkFont;
    const stColor = g.status === 'Đắt hơn TB' ? C.red : /Rẻ/.test(g.status) ? C.green : 'FF000000';
    head.getCell(6).font = { name: FONT, size: 10, bold: true, color: { argb: stColor } };
    const ownRow = r;
    r++;

    // Các dòng đối thủ
    for (const p of g.comps) {
      const row = ws.getRow(r);
      const diff = p.comp.price ? p.comp.price - p.own.price : null;
      row.values = [`   ↳ ${p.comp.site} – ${p.comp.name}`, p.comp.price ?? 'Liên hệ',
        diff !== null ? { formula: `B${r}-B${ownRow}`, result: diff } : '',
        diff !== null ? { formula: `C${r}/B${ownRow}`, result: diff / p.own.price } : '',
        p.level, p.reason, p.comp.onSale ? 'Có' : '', link(p.comp.url)];
      row.font = { name: FONT, size: 10 };
      row.alignment = { vertical: 'middle', wrapText: true };
      row.getCell(2).numFmt = VND;
      row.getCell(3).numFmt = VND;
      row.getCell(4).numFmt = PCT;
      row.getCell(5).font = { name: FONT, size: 10, bold: p.level === 'Giống hệt', color: { argb: p.level === 'Giống hệt' ? C.green : 'FF000000' } };
      row.getCell(6).font = { name: FONT, size: 9, color: { argb: C.grey } };
      row.getCell(8).font = linkFont;
      row.outlineLevel = 1; // có thể thu gọn nhóm bằng nút [-] bên trái
      r++;
    }
  }
  [2, 3, 4, 5, 7].forEach((c) => { ws.getColumn(c).alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; });
  ws.properties.outlineProperties = { summaryBelow: false };
  const last = Math.max(5, r - 1);
  ws.addConditionalFormatting({
    ref: `C5:D${last}`,
    rules: [
      { type: 'expression', formulae: ['AND(ISNUMBER($D5),$D5<=-0.05)'], style: { font: { bold: true, color: { argb: C.red } } } },
      { type: 'expression', formulae: ['AND(ISNUMBER($D5),$D5>=0.05)'], style: { font: { color: { argb: C.green } } } }
    ]
  });
  if (!groups.length) ws.getCell(5, 1).value = 'Chưa có SP nào ghép được với đối thủ.';
}

// Thống kê đối thủ của 1 thương hiệu: mỗi đối thủ so được bao nhiêu SP, rẻ/đắt hơn mình bao nhiêu
function competitorStats(groups, siteStatus) {
  const m = new Map();
  for (const g of groups) {
    for (const p of g.comps) {
      if (!m.has(p.comp.site)) m.set(p.comp.site, { site: p.comp.site, group: p.compGroup || '', n: 0, cheaper: 0, pricier: 0, sumPct: 0, nPct: 0 });
      const s = m.get(p.comp.site);
      s.n++;
      if (p.comp.price) {
        const pct = (p.comp.price - p.own.price) / p.own.price;
        s.sumPct += pct; s.nPct++;
        if (pct <= -0.05) s.cheaper++;
        if (pct >= 0.05) s.pricier++;
      }
    }
  }
  return [...m.values()].sort((a, b) => b.n - a.n);
}

export async function buildWorkbook({ runAt, siteStatus, pairs, changes, stats }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'VAN Price Tool';
  const dateStr = runAt.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  const tq = wb.addWorksheet('Tong_Quan', { properties: { tabColor: { argb: C.dark } } });

  const data = {};
  for (const b of BRANDS) {
    const bp = pairs.filter((p) => b.test(p.own.site));
    const groups = groupByOwn(bp);
    const outliers = bp.filter((p) => MAIN.has(p.level) && isOutlier(p)).length;
    brandSheet(wb, b, groups, dateStr, outliers);
    data[b.key] = {
      groups,
      comps: competitorStats(groups),
      kpi: {
        priced: Object.entries(stats.ownPricedBySite || {}).filter(([s]) => b.test(s)).reduce((a, [, n]) => a + n, 0),
        matched: groups.length,
        cheapest: groups.filter((g) => g.status === 'Rẻ nhất').length,
        pricier: groups.filter((g) => g.status === 'Đắt hơn TB').length,
        exact: groups.reduce((a, g) => a + g.comps.filter((p) => p.level === 'Giống hệt').length, 0)
      }
    };
  }

  // ---------- Biến động giá ----------
  const bd = wb.addWorksheet('Bien_Dong_Gia', { views: [{ state: 'frozen', ySplit: 4 }], properties: { tabColor: { argb: C.amber } } });
  title(bd, 'BIẾN ĐỘNG GIÁ ĐỐI THỦ SO VỚI LẦN CHẠY TRƯỚC', changes.length ? `${changes.length} SP đổi giá – thay đổi lớn nhất xếp trên cùng` : 'Không có thay đổi (hoặc đây là lần chạy đầu tiên).', 8, C.amber);
  headerRow(bd, 4, 1, [['Đối thủ', 22], ['Sản phẩm', 50], ['Giá cũ', 14], ['Giá mới', 14], ['Chênh lệch', 14], ['Chênh %', 10], ['Lần trước', 12], ['Link', 7]], C.amber);
  [...changes].sort((a, b) => Math.abs(b.newPrice / b.oldPrice - 1) - Math.abs(a.newPrice / a.oldPrice - 1)).forEach((c, i) => {
    const r = 5 + i;
    const row = bd.getRow(r);
    row.values = [c.site, c.name, c.oldPrice, c.newPrice, { formula: `D${r}-C${r}`, result: c.newPrice - c.oldPrice },
      { formula: `E${r}/C${r}`, result: (c.newPrice - c.oldPrice) / c.oldPrice }, c.oldAt, link(c.url)];
    row.font = { name: FONT, size: 10 };
    [3, 4, 5].forEach((k) => { row.getCell(k).numFmt = VND; });
    row.getCell(6).numFmt = PCT;
    row.getCell(8).font = linkFont;
  });

  // ---------- Tổng quan ----------
  // Cột: A-F = Việt An Nông, G = cách, H-M = IGreen
  const widths = [26, 10, 10, 10, 10, 10, 3, 26, 10, 10, 10, 10, 10];
  widths.forEach((w, i) => { tq.getColumn(i + 1).width = w; });
  title(tq, 'TỔNG QUAN SO SÁNH GIÁ ĐỐI THỦ', `Chạy lúc ${dateStr}. Chi tiết từng SP: tab Viet_An_Nong (xanh lá) và IGreen (xanh dương).`, 13, C.dark);

  const blocks = [[BRANDS[0], 1], [BRANDS[1], 8]];
  let maxRow = 4;
  for (const [b, col] of blocks) {
    const d = data[b.key];
    let r = 4;
    tq.mergeCells(r, col, r, col + 5);
    const h = tq.getCell(r, col);
    h.value = b.name.toUpperCase();
    h.font = { name: FONT, bold: true, size: 13, color: { argb: C.white } };
    h.fill = fill(b.color);
    h.alignment = { horizontal: 'center', vertical: 'middle' };
    tq.getRow(r).height = 28;
    r++;
    const kpis = [
      ['SP có giá', d.kpi.priced, b.color],
      ['SP so được với đối thủ', d.kpi.matched, b.color],
      ['Mình rẻ nhất thị trường', d.kpi.cheapest, C.green],
      ['Mình đắt hơn TB đối thủ ≥ 5%', d.kpi.pricier, C.red],
      ['Cặp giống hệt (cùng model)', d.kpi.exact, b.color]
    ];
    for (const [label, val, color] of kpis) {
      tq.mergeCells(r, col, r, col + 3);
      tq.getCell(r, col).value = label;
      tq.getCell(r, col).font = { name: FONT, size: 11 };
      tq.mergeCells(r, col + 4, r, col + 5);
      tq.getCell(r, col + 4).value = val;
      tq.getCell(r, col + 4).font = { name: FONT, size: 14, bold: true, color: { argb: color } };
      tq.getCell(r, col + 4).alignment = { horizontal: 'center' };
      for (let c = col; c <= col + 5; c++) tq.getCell(r, c).fill = fill(b.light);
      tq.getRow(r).height = 22;
      r++;
    }
    r++;
    // Đối thủ đang so sánh với thương hiệu này
    tq.mergeCells(r, col, r, col + 5);
    tq.getCell(r, col).value = `ĐỐI THỦ CỦA ${b.name.toUpperCase()} (${d.comps.length})`;
    tq.getCell(r, col).font = { name: FONT, bold: true, size: 11, color: { argb: b.color } };
    r++;
    headerRow(tq, r, col, [['Đối thủ'], ['Nhóm'], ['SP so được'], ['Rẻ hơn mình'], ['Đắt hơn mình'], ['Giá so mình (TB)']], b.color, false);
    r++;
    for (const s of d.comps) {
      const row = tq.getRow(r);
      [s.site, s.group, s.n, s.cheaper, s.pricier, s.nPct ? s.sumPct / s.nPct : ''].forEach((v, i) => {
        const c = row.getCell(col + i);
        c.value = v;
        c.font = { name: FONT, size: 10, bold: i === 0 };
        if (i > 0) c.alignment = { horizontal: 'center' };
      });
      row.getCell(col + 5).numFmt = PCT;
      row.getCell(col + 3).font = { name: FONT, size: 10, color: { argb: C.red } };
      r++;
    }
    maxRow = Math.max(maxRow, r);
  }

  // Ghi chú + tình trạng quét web
  let r = maxRow + 1;
  const notes = [`Đối thủ đổi giá so với lần trước: ${changes.length}`];
  if (stats.aiPending) notes.push(`⚠ Còn ${stats.aiPending} SP chưa được AI ghép – lần chạy sau làm tiếp.`);
  if (stats.aiNote) notes.push(`⚠ ${stats.aiNote}`);
  for (const n of notes) {
    tq.mergeCells(r, 1, r, 13);
    tq.getCell(r, 1).value = n;
    tq.getCell(r, 1).font = { name: FONT, italic: true, color: { argb: n.startsWith('⚠') ? C.red : C.grey } };
    r++;
  }
  r++;
  tq.mergeCells(r, 1, r, 13);
  tq.getCell(r, 1).value = 'TÌNH TRẠNG QUÉT WEB';
  tq.getCell(r, 1).font = { name: FONT, bold: true, size: 11, color: { argb: C.dark } };
  r++;
  headerRow(tq, r, 1, [['Website'], ['Loại'], ['Nhóm'], ['SP quét'], ['SP có giá'], ['Cách lấy']], C.dark, false);
  tq.mergeCells(r, 8, r, 13);
  tq.getCell(r, 8).value = 'Trạng thái';
  tq.getCell(r, 8).font = { name: FONT, bold: true, color: { argb: C.white } };
  tq.getCell(r, 8).fill = fill(C.dark);
  r++;
  [...siteStatus].sort((a, b) => (b.own - a.own) || (!!a.error - !!b.error) || a.id.localeCompare(b.id)).forEach((s) => {
    const row = tq.getRow(r);
    [s.id, s.own ? 'Web mình' : 'Đối thủ', s.group || '', s.count ?? 0, s.priced ?? 0, s.adapter || ''].forEach((v, i) => {
      row.getCell(1 + i).value = v;
      row.getCell(1 + i).font = { name: FONT, size: 10, bold: !!s.own, color: { argb: s.error ? C.red : 'FF000000' } };
    });
    tq.mergeCells(r, 8, r, 13);
    tq.getCell(r, 8).value = s.error ? `Lỗi: ${s.error}` : 'OK';
    tq.getCell(r, 8).font = { name: FONT, size: 10, color: { argb: s.error ? C.red : C.green } };
    r++;
  });

  wb.views = [{ activeTab: 0 }];
  return wb;
}
