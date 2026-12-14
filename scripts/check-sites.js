// Rà soát từng web trước khi quét thật – chạy trên máy ở Việt Nam:
//   npm run check                 → kiểm tra tất cả web trong config/sites.json
//   npm run check -- vietannong.vn igreendecor.vn   → chỉ kiểm tra các web chỉ định
// Với mỗi web: thử Woo Store API, tìm sitemap sản phẩm, đọc thử 3 trang SP, rồi đề xuất cách lấy giá.
import 'dotenv/config';
import fs from 'node:fs';
import { loadConfig } from '../src/run.js';
import { fetchJson, fetchText } from '../src/lib/http.js';
import { discoverProductUrls, extractProduct } from '../src/adapters/generic.js';

const only = process.argv.slice(2);
const cfg = loadConfig();
const sites = [...cfg.own.map((s) => ({ ...s, own: true })), ...cfg.competitors]
  .filter((s) => only.length === 0 || only.includes(s.id));

const fmt = (v) => (v ? v.toLocaleString('vi-VN') + 'đ' : 'không có giá');

async function checkSite(site) {
  const r = { id: site.id, woo: '', sitemap: [], productUrls: 0, samples: [], suggest: '' };

  // 1) Woo Store API
  try {
    const w = await fetchJson(`${site.url}/wp-json/wc/store/v1/products?per_page=1`, { retries: 1, timeoutMs: 20000 });
    const type = w.headers.get('content-type') || '?';
    if (w.ok && Array.isArray(w.data)) {
      r.woo = `OK – ${w.headers.get('x-wp-total') || '?'} SP`;
      r.wooOk = true;
      const p = w.data[0];
      if (p) r.samples.push(`[Woo] ${p.name} → ${fmt(Number(p.prices?.price) / 10 ** (p.prices?.currency_minor_unit || 0))}`);
    } else {
      r.woo = `Không dùng được (HTTP ${w.status}, ${type}): ${String(w.text || '').replace(/\s+/g, ' ').slice(0, 100)}`;
    }
  } catch (e) {
    r.woo = `Lỗi kết nối: ${e.message}`;
  }

  // 2) Sitemap + đọc thử 3 trang sản phẩm
  try {
    const urls = await discoverProductUrls(site, { onDebug: (m) => r.sitemap.push(m) });
    r.productUrls = urls.length;
    let priced = 0;
    for (const u of urls.slice(0, 3)) {
      try {
        const p = extractProduct(await fetchText(u, { retries: 1 }), u, site);
        if (!p) r.samples.push(`[Trang] ${u} → không nhận ra là trang SP`);
        else {
          if (p.price) priced++;
          r.samples.push(`[Trang] ${p.name} → ${fmt(p.price)}`);
        }
      } catch (e) { r.samples.push(`[Trang] ${u} → ${e.message}`); }
    }
    r.pagePriced = priced;
  } catch (e) {
    r.sitemap.push(`Lỗi: ${e.message}`);
  }

  // 3) Đề xuất
  if (r.wooOk) r.suggest = '"adapter": "woo"';
  else if (r.productUrls && r.pagePriced) r.suggest = '"adapter": "generic"';
  else if (r.productUrls) r.suggest = '"adapter": "generic" + thêm "priceSelector" (mở 1 trang SP, chuột phải vào giá → Inspect để lấy class)';
  else r.suggest = 'Không tìm thấy sitemap SP → thêm "sitemaps": ["/duong-dan-sitemap.xml"] hoặc "productUrlPattern"';
  return r;
}

const results = [];
for (const s of sites) {
  process.stdout.write(`Đang kiểm tra ${s.id}... `);
  const r = await checkSite(s);
  results.push(r);
  console.log(r.wooOk ? 'Woo OK' : r.pagePriced ? 'đọc trang OK' : 'CẦN XEM');
}

let txt = '';
for (const r of results) {
  txt += `\n=== ${r.id} ===\n`;
  txt += `Woo API : ${r.woo}\n`;
  txt += `Sitemap : ${r.productUrls} URL sản phẩm\n${r.sitemap.map((x) => '   ' + x).join('\n')}\n`;
  txt += `Đọc thử :\n${r.samples.map((x) => '   ' + x).join('\n') || '   (không có)'}\n`;
  txt += `ĐỀ XUẤT : ${r.suggest}\n`;
}
console.log(txt);
fs.mkdirSync('out', { recursive: true });
fs.writeFileSync('out/kiem-tra-web.txt', txt);
console.log('Đã lưu out/kiem-tra-web.txt – gửi file này cho người hỗ trợ nếu cần.');
