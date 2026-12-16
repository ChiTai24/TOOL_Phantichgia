// Toàn bộ một lần so giá. Dùng chung cho dòng lệnh (index.js) và web (web/server.js).
// Mặc định chạy chế độ NGHIÊM NGẶT 100% (MATCH_MODE=strict):
//   - Chỉ báo các cặp đối thủ GIỐNG HỆT 100% (cùng thương hiệu + cùng mã/phiên bản + cùng đặc điểm kỹ thuật & cấu tạo).
//   - Lọc trước URL sitemap của đối thủ generic theo danh sách mã & hãng của mình → bỏ qua trang không liên quan, quét nhanh gấp 3–5 lần.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scrapeSite } from './adapters/index.js';
import { scrapeCsv } from './adapters/csv.js';
import { matchAll, key } from './match/matcher.js';
import { matchStrict, buildUrlFilter } from './match/strict.js';
import { createAi } from './match/ai.js';
import { buildWorkbook } from './report/excel.js';
import { uploadToDrive } from './lib/drive.js';
import { load, save } from './lib/store.js';
import { createLimiter } from './lib/http.js';

const num = (k, d) => (process.env[k] !== undefined && process.env[k] !== '' ? Number(process.env[k]) : d);

export function loadConfig() {
  const file = process.env.SITES_CONFIG || fileURLToPath(new URL('../config/sites.json', import.meta.url));
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

async function scrapeAll(sites, isOwn, emit, limit, extraOpts = {}) {
  const status = [];
  const products = [];
  await Promise.all(sites.filter((s) => s.enabled !== false).map((site) => limit(async () => {
    emit({ type: 'site', id: site.id, status: 'running' });
    try {
      const { products: list, adapter } = await scrapeSite(site, {
        delayMs: num('REQUEST_DELAY_MS', 500),
        pageConcurrency: num('PAGE_CONCURRENCY', 3),
        maxProducts: num('MAX_PRODUCTS_PER_SITE', 3000),
        onWarn: (m) => emit({ type: 'log', message: m }),
        ...extraOpts
      });
      products.push(...list);
      const s = { id: site.id, own: isOwn, group: site.group, adapter, count: list.length, priced: list.filter((p) => p.price).length };
      status.push(s);
      emit({ type: 'site', ...s, status: 'done' });
    } catch (e) {
      const s = { id: site.id, own: isOwn, group: site.group, error: e.message.slice(0, 120) };
      status.push(s);
      emit({ type: 'site', ...s, status: 'error' });
    }
  })));
  return { products, status };
}

function priceChanges(competitorProducts, last, today) {
  const changes = [];
  const next = {};
  for (const p of competitorProducts) {
    const k = key(p);
    if (p.price) next[k] = { price: p.price, at: today };
    const old = last[k];
    if (old && p.price && old.price !== p.price) {
      changes.push({ site: p.site, name: p.name, url: p.url, oldPrice: old.price, newPrice: p.price, oldAt: old.at });
    }
  }
  return { changes, next };
}

// reuse = true: không quét lại web, dùng dữ liệu lần quét gần nhất (out/last-scrape.json) + cập nhật lại file CSV nội bộ nếu có
export async function runComparison({ onEvent = () => {}, reuse = false } = {}) {
  const emit = (e) => { try { onEvent(e); } catch { /* không để lỗi hiển thị làm hỏng lần chạy */ } };
  const log = (message) => emit({ type: 'log', message });
  const cfg = loadConfig();
  const runAt = new Date();
  const today = runAt.toISOString().slice(0, 10);
  const strictMode = (process.env.MATCH_MODE || 'broad').toLowerCase() === 'strict';

  emit({
    type: 'sites',
    sites: [...cfg.own.map((s) => ({ ...s, own: true })), ...cfg.competitors.map((s) => ({ ...s, own: false }))]
      .filter((s) => s.enabled !== false).map((s) => ({ id: s.id, name: s.name, own: s.own, group: s.group || '' }))
  });

  const scrapeFile = fileURLToPath(new URL('../out/last-scrape.json', import.meta.url));
  let own;
  let comp;
  if (reuse) {
    if (!fs.existsSync(scrapeFile)) throw new Error('Chưa có dữ liệu quét (out/last-scrape.json) – hãy chạy quét đầy đủ trước.');
    ({ own, comp } = JSON.parse(fs.readFileSync(scrapeFile, 'utf8')));
    // Đọc mới lại các site dùng CSV trên ổ cứng (như vietannong-products.csv) để nhận đầy đủ cột Thương hiệu mới nhất
    for (const site of cfg.own.filter((s) => s.enabled !== false && s.adapter === 'csv')) {
      try {
        const fresh = await scrapeCsv(site);
        own.products = [...own.products.filter((p) => p.site !== site.id), ...fresh];
      } catch { /* giữ nguyên dữ liệu cũ nếu thiếu file */ }
    }
    log(`Dùng lại dữ liệu quét: ${own.products.length} SP mình, ${comp.products.length} SP đối thủ`);
    [...own.status, ...comp.status].forEach((s) => emit({ type: 'site', ...s, status: s.error ? 'error' : 'done' }));
  } else {
    emit({ type: 'phase', phase: 'scrape', label: 'Đang quét web (lọc thông minh theo mã & hãng)' });
    const limit = createLimiter(num('SITE_CONCURRENCY', 6));
    let resolveFilter;
    const urlFilterPromise = strictMode ? new Promise((r) => { resolveFilter = r; }) : null;

    const ownPromise = scrapeAll(cfg.own, true, emit, limit).then((res) => {
      if (resolveFilter) resolveFilter(buildUrlFilter(res.products));
      return res;
    });
    const compPromise = scrapeAll(cfg.competitors, false, emit, limit, { urlFilterPromise });
    [own, comp] = await Promise.all([ownPromise, compPromise]);

    fs.mkdirSync(path.dirname(scrapeFile), { recursive: true });
    fs.writeFileSync(scrapeFile, JSON.stringify({ at: runAt.toISOString(), own, comp }));
  }
  if (own.products.length === 0) throw new Error('Không lấy được sản phẩm nào từ web của mình – dừng.');

  emit({ type: 'phase', phase: 'match', label: strictMode ? 'Đang đối chiếu chính xác 100% (Mã · Hãng · Cấu tạo)' : 'Đang ghép sản phẩm' });
  const siteSegment = Object.fromEntries(cfg.competitors.map((s) => [s.id, s.segment]));
  const ownSegment = Object.fromEntries(cfg.own.map((s) => [s.id, s.segment]));
  const groupOf = Object.fromEntries(cfg.competitors.map((s) => [s.id, s.group]));
  const cache = load('match-cache.json', {});
  const ai = createAi();
  if (!ai) log('Chưa có GEMINI_API_KEY hoặc ANTHROPIC_API_KEY → chỉ ghép các cặp khớp 100% bằng luật cứng.');
  else log(`AI kiểm định sản phẩm: ${ai.provider} (${ai.model}) – chế độ ${strictMode ? 'CHÍNH XÁC 100%' : 'mở rộng'}`);

  const matchFn = strictMode ? matchStrict : matchAll;
  const { pairs, stats } = await matchFn({
    own: own.products, competitors: comp.products, siteSegment, ownSegment, cache, ai,
    opts: {
      maxAiCalls: num('MAX_AI_CALLS', 400),
      minScore: num('MIN_SCORE', 0.3),
      onAiProgress: (done, total) => emit({ type: 'ai', done, total })
    }
  });
  pairs.forEach((p) => { p.compGroup = groupOf[p.comp.site]; });
  if (stats.aiNote) log(stats.aiNote);
  stats.ownPricedBySite = {};
  for (const p of own.products) if (p.price) stats.ownPricedBySite[p.site] = (stats.ownPricedBySite[p.site] || 0) + 1;
  log(`Kết quả ghép 100%: ${pairs.length} cặp chuẩn | luật ${stats.exact} | cache AI ${stats.fromCache} | gọi AI ${stats.aiCalls} lượt${stats.aiRejected ? ` | AI loại ${stats.aiRejected} cặp nghi ngờ` : ''} | chờ AI ${stats.aiPending}`);

  emit({ type: 'phase', phase: 'excel', label: 'Đang xuất Excel' });
  const last = load('last-prices.json', {});
  const { changes, next } = priceChanges(comp.products, last, today);
  const siteStatus = [...own.status, ...comp.status];
  const wb = await buildWorkbook({ runAt, siteStatus, pairs, changes, stats });
  const outDir = new URL('../out/', import.meta.url);
  fs.mkdirSync(outDir, { recursive: true });
  const fileName = `So_Sanh_Gia_Doi_Thu_${today}_${String(runAt.getHours()).padStart(2, '0')}${String(runAt.getMinutes()).padStart(2, '0')}.xlsx`;
  const filePath = fileURLToPath(new URL(fileName, outDir));
  await wb.xlsx.writeFile(filePath);
  log(`Đã xuất ${fileName}`);

  save('match-cache.json', cache);
  save('last-prices.json', { ...last, ...next });

  emit({ type: 'phase', phase: 'drive', label: 'Đang lưu lên Google Drive' });
  let driveLink = null;
  let driveError = null;
  try {
    const up = await uploadToDrive(filePath);
    driveLink = up?.webViewLink || null;
    log(up ? 'Đã lưu lên Drive' : 'Bỏ qua Drive (chưa cấu hình DRIVE_FOLDER_ID / đăng nhập Drive).');
  } catch (e) {
    driveError = e.message;
    log(`Lỗi lưu Drive: ${e.message}`);
  }

  const cheaper = pairs.filter((p) => p.comp.price && (p.comp.price - p.own.price) / p.own.price <= -0.05).length;
  return {
    fileName, filePath, driveLink, driveError,
    summary: {
      ownWithPrice: stats.ownWithPrice,
      matchedOwn: new Set(pairs.map((p) => key(p.own))).size,
      pairs: pairs.length,
      competitorCheaper: cheaper,
      priceChanges: changes.length,
      aiCalls: stats.aiCalls,
      aiPending: stats.aiPending,
      sitesError: siteStatus.filter((s) => s.error).length
    }
  };
}
