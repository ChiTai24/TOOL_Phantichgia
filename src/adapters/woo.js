// Lấy sản phẩm từ WooCommerce Store API (công khai, không cần đăng nhập).
import he from 'he';
import { fetchJson, sleep } from '../lib/http.js';

const API = '/wp-json/wc/store/v1/products';

export async function isWoo(baseUrl) {
  try {
    const r = await fetchJson(`${baseUrl}${API}?per_page=1`, { retries: 2, timeoutMs: 20000 });
    return r.ok && Array.isArray(r.data);
  } catch {
    return false;
  }
}

export async function scrapeWoo(site, { delayMs = 800, maxProducts = 3000 } = {}) {
  const out = [];
  let page = 1;
  let totalPages = 1;
  do {
    const r = await fetchJson(`${site.url}${API}?per_page=100&page=${page}`);
    if (!r.ok || !Array.isArray(r.data)) {
      if (page === 1) {
        // ghi rõ web trả về gì để dễ tìm nguyên nhân (trang chặn bot, plugin bảo mật...)
        const type = r.headers.get('content-type') || '?';
        const head = String(r.text || '').replace(/\s+/g, ' ').slice(0, 80);
        throw new Error(`Woo Store API không trả danh sách SP (HTTP ${r.status}, ${type}): ${head}`);
      }
      break;
    }
    totalPages = Number(r.headers.get('x-wp-totalpages')) || totalPages;
    for (const p of r.data) out.push(mapProduct(p, site));
    page++;
    if (page <= totalPages) await sleep(delayMs);
  } while (page <= totalPages && out.length < maxProducts);
  return out.slice(0, maxProducts);
}

function mapProduct(p, site) {
  const pr = p.prices || {};
  const div = 10 ** (Number(pr.currency_minor_unit) || 0);
  const num = (v) => {
    if (v === undefined || v === null || v === '') return null;
    const n = Number(v) / div;
    return Number.isFinite(n) && n > 1000 ? Math.round(n) : null; // 0đ, 1đ = liên hệ
  };
  let price = num(pr.price);
  let priceFrom = false;
  // Sản phẩm có biến thể: lấy giá thấp nhất, đánh dấu "từ"
  if (pr.price_range && pr.price_range.min_amount) {
    price = num(pr.price_range.min_amount);
    priceFrom = pr.price_range.min_amount !== pr.price_range.max_amount;
  }
  const regular = num(pr.regular_price);
  return {
    site: site.id,
    id: String(p.id),
    sku: p.sku || '',
    name: he.decode(String(p.name || '')).trim(),
    url: p.permalink,
    price,
    regularPrice: regular && price && regular > price ? regular : null,
    onSale: Boolean(p.on_sale && regular && price && regular > price),
    priceFrom,
    inStock: p.is_in_stock !== false,
    categories: (p.categories || []).map((c) => he.decode(String(c.name || ''))),
    brand: (p.brands || []).map((b) => he.decode(String(b.name || ''))).join(' '),
    desc: he.decode(String(p.short_description || p.description || '')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500),
    image: p.images?.[0]?.src || ''
  };
}
