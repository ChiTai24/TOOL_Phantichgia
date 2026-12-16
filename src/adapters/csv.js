// Đọc SP của chính mình từ file CSV xuất ra từ WooCommerce (Sản phẩm → Xuất).
// Dùng khi web mình bị tường lửa (Incapsula/Cloudflare) chặn tool quét.
// Cấu hình: { "id": "vietannong.vn", "adapter": "csv", "file": "data/vietannong-products.csv", ... }
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePrice } from '../lib/http.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

// Tên cột tiếng Anh và tiếng Việt của file xuất WooCommerce
const COLS = {
  id: ['ID'],
  type: ['Type', 'Loại'],
  sku: ['SKU', 'Mã sản phẩm'],
  name: ['Name', 'Tên'],
  published: ['Published', 'Đã xuất bản'],
  inStock: ['In stock?', 'Còn hàng?'],
  sale: ['Sale price', 'Giá khuyến mãi'],
  regular: ['Regular price', 'Giá bán thường', 'Giá thông thường'],
  categories: ['Categories', 'Danh mục'],
  brand: ['Brands', 'Thương hiệu', 'Brand'],
  image: ['Images', 'Hình ảnh'],
  desc: ['Short description', 'Thông tin sản phẩm ngắn'],
  parent: ['Parent', 'Cha']
};

// Tách CSV chuẩn RFC 4180 (có dấu ngoặc kép, xuống dòng trong ô)
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  const t = text.replace(/^\uFEFF/, '');
  // Excel máy Việt Nam hay lưu CSV bằng dấu ";" → tự nhận dấu phân cách từ dòng tiêu đề
  const first = t.slice(0, t.search(/\r?\n/) >>> 0);
  const SEP = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === '"' && t[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === SEP) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export async function scrapeCsv(site) {
  if (!site.file) throw new Error('Thiếu "file" trong cấu hình');
  const file = path.isAbsolute(site.file) ? site.file : path.join(ROOT, site.file);
  if (!fs.existsSync(file)) throw new Error(`Không thấy file ${site.file}`);
  const [header, ...rows] = parseCsv(fs.readFileSync(file, 'utf8'));
  const idx = {};
  for (const [k, names] of Object.entries(COLS)) idx[k] = header.findIndex((h) => names.includes(h.trim()));
  if (idx.name < 0) throw new Error('File CSV không có cột Name/Tên');

  const get = (r, k) => (idx[k] >= 0 ? String(r[idx[k]] ?? '').trim() : '');
  const isVariation = (r) => /variation|biến thể/i.test(get(r, 'type'));

  // SP có biến thể: giá nằm ở các dòng biến thể (cột Cha = "id:123" hoặc SKU cha) → lấy giá thấp nhất
  const varMin = new Map(); // parentKey → { price, regular }
  for (const r of rows) {
    if (!isVariation(r) || get(r, 'published') === '-1') continue; // biến thể bị tắt
    const parent = get(r, 'parent').replace(/^id:/i, '');
    const sale = parsePrice(get(r, 'sale'));
    const regular = parsePrice(get(r, 'regular'));
    const price = sale || regular;
    if (!parent || !price) continue;
    const cur = varMin.get(parent);
    if (!cur || price < cur.price) varMin.set(parent, { price, regular: sale && regular > sale ? regular : null });
  }

  const out = [];
  for (const r of rows) {
    if (isVariation(r)) continue;                                           // chỉ lấy SP cha
    if (idx.published >= 0 && get(r, 'published') !== '1') continue;       // chỉ lấy SP đang đăng (bỏ nháp -1, riêng tư 0)
    if (idx.inStock >= 0 && get(r, 'inStock') === '0') continue;           // bỏ SP hết hàng / ngừng kinh doanh
    const sale = parsePrice(get(r, 'sale'));
    const regular = parsePrice(get(r, 'regular'));
    let price = sale || regular;
    let regularPrice = sale && regular && regular > sale ? regular : null;
    let priceFrom = false;
    const id = get(r, 'id') || get(r, 'sku') || get(r, 'name');
    if (!price) {
      const v = varMin.get(get(r, 'id')) || varMin.get(get(r, 'sku'));
      if (v) { price = v.price; regularPrice = v.regular; priceFrom = true; }
    }
    const rawBrand = get(r, 'brand').replace(/\\,/g, ',');
    // "OEM - Việt An Nông" là hàng OEM do VAN phân phối (như súng Sky 41/51), không phải thương hiệu riêng "Việt An Nông"
    const cleanBrand = /^oem\b/i.test(rawBrand) ? '' : rawBrand;
    out.push({
      site: site.id,
      id,
      sku: get(r, 'sku'),
      name: get(r, 'name'),
      url: `${site.url}/?p=${encodeURIComponent(id)}`,
      price,
      regularPrice,
      onSale: Boolean(regularPrice),
      priceFrom,
      inStock: true,
      categories: [...new Set(get(r, 'categories').split(/[,>|]/).map((s) => s.trim()).filter(Boolean))],
      brand: cleanBrand,
      image: get(r, 'image').split(',')[0].trim(),
      desc: get(r, 'desc').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500)
    });
  }
  return out;
}
