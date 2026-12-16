// Web không có Woo API (Haravan, tự code, Woo bản cũ): tìm URL sản phẩm qua sitemap,
// rồi đọc giá trong JSON-LD (schema Product) hoặc thẻ meta giá trên từng trang.
import * as cheerio from 'cheerio';
import he from 'he';
import { fetchText, sleep, parsePrice, createLimiter } from '../lib/http.js';

const SITEMAP_GUESSES = ['/sitemap_index.xml', '/sitemap.xml', '/product-sitemap.xml', '/wp-sitemap.xml', '/sitemap_products_1.xml'];
const DEFAULT_PRODUCT_RE = /\/(san-pham|product|products|sp)\//i;
// Vị trí giá thường gặp khi trang không có JSON-LD: WooCommerce/Flatsome (giá KM trong <ins>), Haravan
const DEFAULT_PRICE_SELECTORS = [
  '.summary .price ins .woocommerce-Price-amount',
  '.summary .price .woocommerce-Price-amount',
  '.product-info .price ins .amount',
  '.product-info .price .amount',
  '#price-preview .pro-price',
  '.product-price ins',
  '.product-price .pro-price',
  '.product-price',
  '.pro-price'
];

export async function scrapeGeneric(site, { delayMs = 500, maxProducts = 1500, pageConcurrency = 3, maxSiteMs = 240000, urlFilterPromise = null, onWarn } = {}) {
  let urls = await discoverProductUrls(site);
  if (urls.length === 0) throw new Error('Không tìm thấy URL sản phẩm trong sitemap');
  if (urlFilterPromise) {
    const filter = await urlFilterPromise;
    if (filter) {
      const before = urls.length;
      urls = urls.filter((u) => filter.test(u));
      if (before > urls.length) onWarn?.(`${site.id}: lọc nhanh sitemap giữ ${urls.length}/${before} trang khớp mã/hãng của mình`);
    }
  }
  const out = [];
  const deadline = Date.now() + maxSiteMs;
  let timedOut = false;
  // Mở song song vài trang cùng web (mặc định 3), mỗi luồng nghỉ delayMs giữa 2 trang để không làm nặng web
  const limit = createLimiter(Math.max(1, pageConcurrency));
  await Promise.all(urls.slice(0, maxProducts).map((url) => limit(async () => {
    if (Date.now() > deadline) { timedOut = true; return; }
    try {
      const html = await fetchText(url, { timeoutMs: 12000, retries: 0 });
      const p = extractProduct(html, url, site);
      if (p) out.push(p);
    } catch {
      // bỏ qua trang lỗi lẻ tẻ, không dừng cả web
    }
    await sleep(delayMs);
  })));
  if (timedOut) onWarn?.(`${site.id}: hết thời gian 4 phút, đã giữ ${out.length} SP lấy được`);
  return out;
}

// Sitemap con chứa sản phẩm (Rank Math/Yoast: product-sitemap.xml, WP core: wp-sitemap-posts-product-1.xml,
// Haravan/Shopify: sitemap_products_1.xml). Loại sitemap danh mục/tag sản phẩm.
const PRODUCT_SITEMAP_RE = /(product|san-pham)/i;
const NOT_PRODUCT_SITEMAP_RE = /(product[_-]?(cat|tag|brand|categor)|taxonomies|categor)/i;

export async function discoverProductUrls(site, { onDebug } = {}) {
  const pattern = site.productUrlPattern ? new RegExp(site.productUrlPattern, 'i') : DEFAULT_PRODUCT_RE;
  const seen = new Set();
  const pageUrls = new Set();
  const queue = (site.sitemaps || SITEMAP_GUESSES).map((p) => (p.startsWith('http') ? p : site.url + p));

  while (queue.length && seen.size < 40) {
    const sm = queue.shift();
    if (seen.has(sm)) continue;
    seen.add(sm);
    let xml;
    try { xml = await fetchText(sm, { retries: 1, timeoutMs: 20000 }); } catch (e) { onDebug?.(`${sm}: ${e.message}`); continue; }
    const locs = [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)\s*(?:\]\]>)?\s*<\/loc>/gi)].map((m) => m[1].trim());

    if (/<sitemapindex/i.test(xml)) {
      // Có sitemap con dành cho sản phẩm → chỉ đọc những cái đó; không có thì đọc hết
      const prod = locs.filter((u) => PRODUCT_SITEMAP_RE.test(u) && !NOT_PRODUCT_SITEMAP_RE.test(u));
      onDebug?.(`${sm}: index ${locs.length} sitemap con, ${prod.length} sitemap sản phẩm`);
      queue.unshift(...(prod.length ? prod : locs));
      continue;
    }

    // Sitemap sản phẩm: nhận mọi URL (web để đường dẫn SP không có /san-pham/ vẫn lấy được).
    // Sitemap khác: chỉ nhận URL khớp mẫu đường dẫn sản phẩm.
    const isProductSitemap = PRODUCT_SITEMAP_RE.test(sm) && !NOT_PRODUCT_SITEMAP_RE.test(sm);
    let added = 0;
    for (const u of locs) {
      if (/\.(jpe?g|png|webp|gif)(\?|$)/i.test(u)) continue;
      if (isProductSitemap || pattern.test(u)) { pageUrls.add(u.split('#')[0]); added++; }
    }
    onDebug?.(`${sm}: ${locs.length} URL, lấy ${added}${isProductSitemap ? ' (sitemap sản phẩm)' : ''}`);
    // Đã có URL từ sitemap sản phẩm thì không cần đoán thêm các sitemap khác
    if (isProductSitemap && pageUrls.size > 0 && !queue.some((q) => PRODUCT_SITEMAP_RE.test(q))) break;
  }
  return [...pageUrls];
}

export function extractProduct(html, url, site) {
  const $ = cheerio.load(html);
  let name = '';
  let price = null;
  let regular = null;
  let sku = '';
  let brand = '';
  let hasProductSchema = false;

  // 1) JSON-LD schema Product
  $('script[type="application/ld+json"]').each((_, el) => {
    if (price !== null) return;
    let data;
    try { data = JSON.parse($(el).contents().text()); } catch { return; }
    for (const node of flatten(data)) {
      const types = [].concat(node['@type'] || []);
      if (!types.some((t) => String(t).toLowerCase() === 'product')) continue;
      hasProductSchema = true;
      name = name || String(node.name || '');
      sku = sku || String(node.sku || '');
      const rawBrand = Array.isArray(node.brand) ? (node.brand[0]?.name ?? node.brand[0]) : (node.brand?.name ?? node.brand);
      if (!brand && rawBrand && typeof rawBrand !== 'object') brand = String(rawBrand);
      for (const offer of [].concat(node.offers || [])) {
        const p = parsePrice(offer.price ?? offer.lowPrice ?? offer.priceSpecification?.price);
        // nhiều offer (biến thể) → lấy giá thấp nhất
        if (p !== null && (price === null || p < price)) price = p;
      }
    }
  });

  // 2) Thẻ meta giá (Haravan/Shopify theme, OpenGraph) – có web dùng property=, có web dùng name=
  const metaPrice = $('meta[property="product:price:amount"], meta[name="product:price:amount"], meta[property="og:price:amount"], meta[name="og:price:amount"]');
  if (price === null && metaPrice.length) price = parsePrice(metaPrice.first().attr('content'));
  // Web đã khai báo giá chính thức (schema hoặc meta) mà giá = 0/trống → đó là "Liên hệ".
  // KHÔNG đoán tiếp bằng CSS, vì dễ lấy nhầm giá của SP liên quan / khuyến mãi bên cạnh.
  const declaredNoPrice = price === null && (hasProductSchema || metaPrice.length > 0);
  if (price === null && !declaredNoPrice) price = parsePrice($('[itemprop="price"]').first().attr('content'));
  // Trang này có đúng là trang sản phẩm không? (tránh lấy nhầm trang danh mục, bài viết)
  const looksLikeProduct = hasProductSchema || price !== null || metaPrice.length > 0 ||
    $('meta[property="og:type"]').attr('content') === 'product' ||
    $('body').hasClass('single-product') ||
    $('form.cart, [name="add-to-cart"], .add-to-cart, #add-to-cart, .btn-addtocart, form[action*="/cart/add"]').length > 0;
  if (!looksLikeProduct) return null;

  // 3) Bộ chọn CSS: riêng cho từng web (config) → mặc định WooCommerce/Flatsome, Haravan
  if (price === null && site.priceSelector) price = parsePrice($(site.priceSelector).first().text());
  if (price === null && !site.priceSelector && !declaredNoPrice) {
    for (const sel of DEFAULT_PRICE_SELECTORS) {
      price = parsePrice($(sel).first().text());
      if (price !== null) break;
    }
  }
  if (site.regularPriceSelector) regular = parsePrice($(site.regularPriceSelector).first().text());
  else if (price !== null) {
    const del = parsePrice($('.summary .price del .woocommerce-Price-amount, .product-price del, .pro-price del, .price-box .old-price').first().text());
    if (del && del > price) regular = del;
  }

  name = name || $('meta[property="og:title"]').attr('content') || $('h1').first().text();
  name = he.decode(String(name)).replace(/\s+/g, ' ').trim();
  if (!name) return null;

  return {
    site: site.id,
    id: url,
    sku,
    name,
    url,
    price,
    regularPrice: regular && price && regular > price ? regular : null,
    onSale: Boolean(regular && price && regular > price),
    priceFrom: false,
    inStock: true,
    categories: $('.breadcrumb a, nav.woocommerce-breadcrumb a, .breadcrumbs a').map((_, a) => he.decode($(a).text()).trim()).get().filter(Boolean).slice(1),
    brand: he.decode(String(brand || '')).replace(/\s+/g, ' ').trim(),
    desc: he.decode(String($('.woocommerce-product-details__short-description, .product-short-description, meta[property="og:description"], meta[name="description"]').first().text() || $('meta[property="og:description"], meta[name="description"]').first().attr('content') || '')).replace(/\s+/g, ' ').trim().slice(0, 500),
    image: $('meta[property="og:image"], meta[name="twitter:image"]').first().attr('content') || ''
  };
}

function flatten(data) {
  const out = [];
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(walk);
    out.push(n);
    if (n['@graph']) walk(n['@graph']);
  };
  walk(data);
  return out;
}
