import { isWoo, scrapeWoo } from './woo.js';
import { scrapeGeneric } from './generic.js';
import { scrapeCsv } from './csv.js';

// Chọn cách lấy dữ liệu cho từng web. Trả về { products, adapter }.
// Woo lỗi (bị chặn, plugin chèn rác...) → tự chuyển sang đọc sitemap + trang SP.
export async function scrapeSite(site, opts = {}) {
  let adapter = site.adapter || 'auto';
  if (adapter === 'csv') return { products: await scrapeCsv(site), adapter: 'csv' };
  if (adapter === 'auto') adapter = (await isWoo(site.url)) ? 'woo' : 'generic';
  if (adapter === 'woo') {
    try {
      return { products: await scrapeWoo(site, opts), adapter: 'woo' };
    } catch (e) {
      opts.onWarn?.(`${site.id}: ${e.message} → chuyển sang đọc sitemap`);
      return { products: await scrapeGeneric(site, opts), adapter: 'generic (dự phòng)' };
    }
  }
  return { products: await scrapeGeneric(site, opts), adapter: 'generic' };
}
