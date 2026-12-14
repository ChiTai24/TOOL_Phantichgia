// Chế độ ghép CHÍNH XÁC 100% (Strict Exact SKU Engine):
// Chỉ ghép khi sản phẩm đối thủ GIỐNG HỆT 100% với sản phẩm của mình trên cả 3 trụ cột:
//   1) Cùng thương hiệu (Brand) – thương hiệu riêng (Percent, Việt An Nông, IGreen...) không bao giờ ghép với hàng hãng khác / không hãng
//   2) Cùng mã sản phẩm & phiên bản (Model + Pro/Plus/Max/Super/PC...)
//   3) Cùng đặc điểm kỹ thuật & cấu tạo (cỡ ống/ren quy đổi chuẩn mm⇄inch⇄DN, lưu lượng, số kênh, điện áp, chất liệu, cơ cấu lọc/bù áp/kết nối, đơn vị đóng gói)
// Mọi cặp qua vòng lọc cấu trúc đều được Gemini AI kiểm định lại (và lưu cache để lần sau tốn 0 lượt gọi).
import { prepare, stripVi, sizesCompatible, techCompatible, sameSet, similarity, HOUSE_BRANDS, MODIFIERS } from './normalize.js';
import { judgeStrict, STRICT_PROMPT_VERSION, QuotaExhausted } from './ai.js';
import { createLimiter } from '../lib/http.js';

export const key = (p) => `${p.site}::${p.id}`;
const SIZE_PREFIX = /^(phi|dn|ren|pe|pn|ldpe|hdpe|pvc)\d/;
const compact = (s) => stripVi(s).replace(/[^a-z0-9]/g, '');

// ---------- Đặc trưng kỹ thuật của 1 sản phẩm ----------

// Mã model mạnh của nhà sản xuất (aq205, aq206pc, pgv101, pgp04, sky41, xcore401, g75, ir21t, r775ctg...)
export function strongCodes(p) {
  return [...p._models].filter((m) => {
    if (MODIFIERS.has(m) || !/[a-z]/.test(m) || !/\d/.test(m) || m.length < 3 || SIZE_PREFIX.test(m)) return false;
    const digits = m.replace(/\D/g, '').length;
    const letters = m.replace(/[^a-z]/g, '').length;
    return digits >= 2 || letters >= 2 || /^[a-z]\d{2}$/.test(m); // hỗ trợ cả g75, s45, s70, i20
  });
}
const modifiersOf = (p) => new Set([...p._models].filter((m) => MODIFIERS.has(m)));

// Phân loại nhóm cấu tạo sản phẩm (từ khóa xuất hiện SỚM NHẤT quyết định bản chất SP)
const TYPES = [
  ['bộ điều khiển', /\b((bo|tu|hop|thiet bi) (dieu khien|hen gio)|hen gio|timer|controller)\b/],
  ['cảm biến', /\bcam bien\b/],
  ['van điện từ', /\bvan dien( tu)?\b/],
  ['van', /\bvan\b/],
  ['súng/béc tưới', /\b(bec|sung tuoi|sung phun|sung|dau tuoi|voi phun|voi tuoi|voi nho giot|dau phun|dau nho giot|que nho giot)\b/],
  ['máy bơm', /\b(may bom|bom)\b/],
  ['bộ lọc', /\b(bo loc|loc dia|loc mang|loc luoi|loc rac|loc)\b/],
  ['cuộn ống thu tự động', /\b(cuon ong|bo day cuon|hop cuon|lo cuon)\b/],
  ['phụ kiện nối', /\b(co|cut|te|tee|noi|khoi thuy|mang song|bit|giam|chech|ba chac|rac co|kep|dai khoi thuy)\b/],
  ['ống/dây tưới', /\b(ong|day)\b/]
];
export function productType(n) {
  let best = null;
  let at = Infinity;
  for (const [name, re] of TYPES) {
    const m = n.match(re);
    if (m && m.index < at) { at = m.index; best = name; }
  }
  return best;
}

// Nhận diện phụ kiện rời dùng cho 1 model chính ("Thiết bị bảo vệ thân cây của béc AQ206PC", "Cây cắm béc...", "Chân đế súng...")
const ACC_WORDS = /\b(thiet bi bao ve|bao ve than|cay cam|chan de|de bec|de chan|nap day|nap bit|kim nho|loi loc|ruot loc|tay cam|gia do|gia treo|ron|gioang|oring|o ring|adapter|day cap|que cam|khop noi nhanh)\b/;
export function isAccessory(n, codes) {
  if (ACC_WORDS.test(n)) return true;
  const m = n.match(/\b(cua|cho|dung cho|danh cho|lap cho|thay the cho|tuong thich)\b(.*)$/);
  return Boolean(m && codes.some((c) => compact(m[2]).includes(c)));
}

const COMBO = /\b(combo|bo kit|kit|tron bo|tron goi)\b/;

// Đơn vị bán / quy cách đóng gói: cuộn 100m, túi 50 cái, bịch 100 cái...
export function packOf(n) {
  const out = new Set();
  for (const m of n.matchAll(/\b(\d+)mcuon\b/g)) out.add(`cuon${m[1]}m`);
  for (const m of n.matchAll(/\b(\d+)\s?(?:m|met)\s?\/\s?cuon\b/g)) out.add(`cuon${m[1]}m`);
  for (const m of n.matchAll(/\bcuon\s?(?:dai\s?)?(\d+)\s?(?:m|met)\b/g)) out.add(`cuon${m[1]}m`);
  for (const m of n.matchAll(/\b(?:tui|bich|hop|goi|bao|vi)\s?(\d+)\s?(?:cai|chiec|con|bec)?\b/g)) out.add(`goi${m[1]}`);
  for (const m of n.matchAll(/\b(\d+)\s?(?:cai|chiec|con|bec)\s?\/\s?(?:tui|bich|hop|goi|bao|vi)\b/g)) out.add(`goi${m[1]}`);
  return out;
}

export function features(p) {
  const x = prepare(p);
  const codes = strongCodes(x);
  return {
    p: x,
    codes,
    mods: modifiersOf(x),
    type: productType(x._n),
    acc: isAccessory(x._n, codes),
    combo: COMBO.test(x._n),
    pack: packOf(x._n),
    // SP gộp nhiều cỡ trên 1 trang ("phi 34 / 49 / 60" hoặc "2-4-8L/H") → không so chính xác 1-1 được
    multiSize: ['o', 'l'].some((k) => [...x._sizes].filter((v) => v.startsWith(`${k}:`)).length > 1)
  };
}

// ---------- 10 Cửa chặn kỹ thuật nghiêm ngặt ----------
// Trả về { verdict: 'pass' | 'uncertain' | 'reject', why: [...] }
export function checkPair(o, c, { maxRatio = 2.2, allowBrandOnly = false, requireExactSizes = false } = {}) {
  const reject = (why) => ({ verdict: 'reject', why: [why] });
  const unsure = [];

  // 1) Loại sản phẩm & Phụ kiện & Combo
  if (o.type && c.type && o.type !== c.type) return reject(`khác loại SP (${o.type} ≠ ${c.type})`);
  if (o.acc !== c.acc) return reject('phụ kiện ≠ SP chính');
  if (o.combo !== c.combo) return reject('combo ≠ SP lẻ');

  // 2) Thương hiệu (Brand):
  // - Khác thương hiệu → LOẠI NGAY
  // - Thương hiệu độc quyền/riêng (Percent, Việt An Nông, IGreen, Florain...) mà bên kia không ghi đúng hãng đó → LOẠI NGAY
  const bA = o.p._brand;
  const bB = c.p._brand;
  if (bA && bB && bA !== bB) return reject(`khác thương hiệu (${bA} ≠ ${bB})`);
  if ((HOUSE_BRANDS.has(bA) || HOUSE_BRANDS.has(bB)) && bA !== bB) {
    return reject(`thương hiệu riêng (${bA || bB})`);
  }
  if (!bA && !bB) {
    // Cả 2 không rõ hãng: chỉ cho phép nếu có mã model nhà sản xuất cực rõ (≥ 4 ký tự, vd sky41, pgv101)
    const hasDistinctCode = o.codes.some((m) => m.length >= 4);
    if (!hasDistinctCode) return reject('thiếu thương hiệu');
    unsure.push('cần xác minh hãng của model');
  } else if (!bA !== !bB) {
    unsure.push('chỉ 1 bên ghi tên hãng');
  }

  // 3) Mã model & Phiên bản (Pro/Plus/Max/Super/PC...)
  if (o.codes.length || c.codes.length) {
    if (!o.codes.length || !c.codes.length) {
      if (!allowBrandOnly) return reject('1 bên thiếu mã model');
      unsure.push('1 bên không ghi mã model');
    } else if (!sameSet(new Set(o.codes), new Set(c.codes))) {
      return reject('khác mã model');
    }
  } else if (!allowBrandOnly) {
    return reject('không có mã model');
  } else {
    unsure.push('so theo hãng + quy cách kỹ thuật');
  }
  if (!sameSet(o.mods, c.mods)) return reject('khác phiên bản (Pro/Plus/Super/PC)');

  // 4) Kích cỡ & Lưu lượng (phi ⇄ inch ⇄ DN đã chuẩn hóa)
  if (o.multiSize || c.multiSize) return reject('SP gộp nhiều cỡ/biến thể');
  if (!sizesCompatible(o.p, c.p)) return reject('khác quy cách kích cỡ/lưu lượng');
  if (!sameSet(o.p._sizes, c.p._sizes)) {
    if (requireExactSizes || (allowBrandOnly && o.p._sizes.size > 0)) {
      return reject('thiếu quy cách kích cỡ/lưu lượng bắt buộc');
    }
    unsure.push('chỉ 1 bên ghi đầy đủ kích cỡ/lưu lượng');
  }

  // 5) Đặc điểm kỹ thuật & Cấu tạo (chất liệu đồng/nhựa/inox, lọc đĩa/lưới, mặt bích/ren, điện áp 24V/220V/Pin, số kênh, chiều dài, màu họng béc)
  const tech = techCompatible(o.p, c.p);
  if (!tech.ok) return reject(tech.reason);
  for (const field of ['zones', 'power', 'material', 'length', 'color']) {
    if (!sameSet(o.p._tech[field], c.p._tech[field])) unsure.push(`cần AI kiểm tra ${field}`);
  }

  // 6) Đơn vị đóng gói (cuộn/mét, túi/cái)
  if (o.pack.size && c.pack.size && !sameSet(o.pack, c.pack)) return reject('khác đơn vị đóng gói');
  if (!o.pack.size !== !c.pack.size) unsure.push('chỉ 1 bên ghi quy cách đóng gói');

  // 7) Chốt chặn giá (cùng 1 SKU chính hãng không lệch quá maxRatio lần; lệch lớn = khác đơn vị bán hoặc ghép sai)
  if (o.p.price && c.p.price) {
    const r = c.p.price / o.p.price;
    if (r > maxRatio || r < 1 / maxRatio) return reject(`giá lệch ${r.toFixed(1)} lần (nghi khác đơn vị/quy cách)`);
  } else if (!o.p.price) {
    return reject('SP mình chưa có giá');
  }
  // Lưu ý: nếu SP đối thủ để "Liên hệ" (c.p.price == null) nhưng trùng 100% hãng + model + quy cách thì vẫn cho phép ghép để báo cáo "Đối thủ để Liên hệ"

  return unsure.length ? { verdict: 'uncertain', why: unsure } : { verdict: 'pass', why: [] };
}

// ---------- Bộ lọc URL thông minh trước khi quét trang đối thủ Generic ----------
// Chỉ tải các trang sản phẩm đối thủ mà URL slug có chứa ít nhất 1 mã model hoặc tên thương hiệu mà mình đang bán!
// Giúp giảm 60%–85% số trang HTML phải quét ở các web đối thủ không có Woo API.
export function buildUrlFilter(ownProducts) {
  const tokens = new Set();
  for (const p of ownProducts) {
    if (!p.price) continue;
    const x = prepare(p);
    for (const c of strongCodes(x)) if (c.length >= 3) tokens.add(c);
    if (x._brand && !HOUSE_BRANDS.has(x._brand) && x._brand.length >= 3) tokens.add(compact(x._brand));
  }
  const list = [...tokens];
  if (!list.length) return null;
  return {
    size: list.length,
    test(url) {
      let slug;
      try { slug = decodeURIComponent(new URL(url).pathname); } catch { slug = String(url); }
      // Bỏ phần thư mục chung (/san-pham/, /products/, .html) để xét tên slug thật
      const base = slug.replace(/^\/(san-pham|products?|sp|cua-hang|shop)\//i, '').replace(/\.html?$/i, '');
      const s = compact(base);
      if ((s.match(/[a-z]/g) || []).length < 6) return true; // URL dạng ID ngắn (/p/123) → vẫn mở cho an toàn
      return list.some((t) => s.includes(t));
    }
  };
}

// ---------- Động cơ ghép chính xác 100% ----------
export async function matchStrict({ own, competitors, siteSegment, ownSegment, cache, ai, opts = {} }) {
  const {
    maxRatio = 2.2,
    minBrandSim = 0.42,     // ngưỡng độ giống tên khi tìm ứng viên cùng hãng nhưng không có mã số model
    perSiteBrand = 2,
    maxCandsPerOwn = 12,
    minAiConfidence = 0.88,
    aiConfirm = true,       // khi có GEMINI_API_KEY: AI kiểm định chéo cả các cặp đã qua luật để đạt độ chính xác 100%
    maxAiCalls = 400,
    aiConcurrency = 3,
    onAiProgress = () => {}
  } = opts;
  const SEG_OK = { 'nong-nghiep': new Set(['nong-nghiep', 'ca-hai']), 'canh-quan': new Set(['canh-quan', 'ca-hai']) };

  const ownF = own.filter((p) => p.price).map(features);
  const compF = competitors.map(features);

  // Tự động phát hiện các dòng model có nhiều phiên bản kích cỡ/lưu lượng trong danh mục của mình (vd IR-21T, S45, G75, AQ206PC)
  const codeSizeVariants = new Map();
  for (const o of ownF) {
    const sig = [...o.p._sizes].sort().join(',');
    for (const code of o.codes) {
      if (!codeSizeVariants.has(code)) codeSizeVariants.set(code, new Set());
      if (sig) codeSizeVariants.get(code).add(sig);
    }
  }
  const multiVariantCodes = new Set(
    [...codeSizeVariants.entries()].filter(([, set]) => set.size >= 2).map(([code]) => code)
  );

  // Chỉ mục 1: theo mã model mạnh (aq205, pgv101, sky41, g75...)
  const byCode = new Map();
  // Chỉ mục 2: theo thương hiệu quốc tế (hunter, baccara, holman, claber...) cho các SP không đặt mã chữ+số
  const byBrand = new Map();
  for (const c of compF) {
    for (const code of c.codes) {
      if (!byCode.has(code)) byCode.set(code, []);
      byCode.get(code).push(c);
    }
    if (c.p._brand && !HOUSE_BRANDS.has(c.p._brand)) {
      if (!byBrand.has(c.p._brand)) byBrand.set(c.p._brand, []);
      byBrand.get(c.p._brand).push(c);
    }
  }

  const stats = {
    mode: 'strict',
    ownWithPrice: ownF.length,
    ownEligible: 0,
    candidates: 0,
    exact: 0,
    aiCalls: 0,
    aiPending: 0,
    fromCache: 0,
    aiRejected: 0,
    rejected: {}
  };
  const accepted = [];
  const jobs = [];
  const limit = createLimiter(aiConcurrency);
  let aiDone = 0;
  let stopAi = false;
  const today = new Date().toISOString().slice(0, 10);

  for (const o of ownF) {
    const hasCode = o.codes.length > 0;
    const hasIntlBrand = Boolean(o.p._brand && !HOUSE_BRANDS.has(o.p._brand));
    if (!hasCode && !hasIntlBrand) continue; // SP không hãng + không mã model (vd "Co nối ống 16mm") → bỏ qua, không thể khẳng định 100% cùng SKU
    stats.ownEligible++;

    const allowed = SEG_OK[ownSegment[o.p.site]] || SEG_OK['nong-nghiep'];
    const seen = new Set();
    const pool = []; // { c, allowBrandOnly, sim }

    // Nguồn A: ứng viên trùng mã model mạnh
    for (const code of o.codes) {
      for (const c of byCode.get(code) || []) {
        const ck = key(c.p);
        if (seen.has(ck) || !allowed.has(siteSegment[c.p.site])) continue;
        seen.add(ck);
        pool.push({ c, allowBrandOnly: false, sim: similarity(o.p, c.p) });
      }
    }

    // Nguồn B: ứng viên CÙNG THƯƠNG HIỆU + cùng loại SP + tên rất giống (cho SP có hãng nhưng không có mã số, hoặc đối thủ viết mã khác kiểu)
    if (hasIntlBrand) {
      const brandHitsBySite = new Map();
      for (const c of byBrand.get(o.p._brand) || []) {
        const ck = key(c.p);
        if (seen.has(ck) || !allowed.has(siteSegment[c.p.site])) continue;
        if (o.type && c.type && o.type !== c.type) continue;
        const sim = similarity(o.p, c.p);
        if (sim < minBrandSim) continue;
        if (!brandHitsBySite.has(c.p.site)) brandHitsBySite.set(c.p.site, []);
        brandHitsBySite.get(c.p.site).push({ c, allowBrandOnly: true, sim });
      }
      for (const arr of brandHitsBySite.values()) {
        arr.sort((a, b) => b.sim - a.sim);
        for (const item of arr.slice(0, perSiteBrand)) {
          seen.add(key(item.c.p));
          pool.push(item);
        }
      }
    }

    pool.sort((a, b) => Number(!b.allowBrandOnly) - Number(!a.allowBrandOnly) || b.sim - a.sim);

    const requireExactSizes = o.codes.some((code) => multiVariantCodes.has(code));
    const toAsk = [];
    for (const { c, allowBrandOnly, sim } of pool) {
      stats.candidates++;
      const res = checkPair(o, c, { maxRatio, allowBrandOnly, requireExactSizes });
      if (res.verdict === 'reject') {
        const w = res.why[0].replace(/\(.*\)|[\d.]+ lần/g, '').trim();
        stats.rejected[w] = (stats.rejected[w] || 0) + 1;
        continue;
      }
      const codeLabel = o.codes.length ? `Mã ${o.codes.join(', ').toUpperCase()}` : `Hãng ${o.p._brand.toUpperCase()}`;
      const ruleReason = `${codeLabel}${o.p._brand ? ` · ${o.p._brand.toUpperCase()}` : ''}`;

      // Cặp hoàn toàn sạch (verdict === 'pass') khi không bật AI (hoặc chạy selftest offline): nhận trực tiếp
      const needAi = res.verdict === 'uncertain' || (ai && aiConfirm);
      if (!needAi) {
        accepted.push({
          own: o.p,
          comp: c.p,
          level: 'Giống hệt',
          confidence: 0.97,
          reason: `${ruleReason} – khớp 100% hãng, mã & quy cách kỹ thuật`,
          method: 'Luật',
          score: sim
        });
        stats.exact++;
        continue;
      }

      const k = `S|${key(o.p)}|${key(c.p)}`;
      const hit = cache[k];
      if (hit && hit.v === STRICT_PROMPT_VERSION) {
        stats.fromCache++;
        if (hit.same && hit.confidence >= minAiConfidence) {
          accepted.push({
            own: o.p,
            comp: c.p,
            level: 'Giống hệt',
            confidence: hit.confidence,
            reason: `${ruleReason} · ${hit.reason}`,
            method: 'Luật + AI (đã lưu)',
            score: sim
          });
        } else {
          stats.aiRejected++;
        }
        continue;
      }
      if (toAsk.length < maxCandsPerOwn) toAsk.push({ c, ruleReason, sim, allowBrandOnly });
    }

    if (!toAsk.length) continue;
    if (!ai || jobs.length >= maxAiCalls) {
      stats.aiPending++;
      continue;
    }

    jobs.push(limit(async () => {
      if (stopAi) { stats.aiPending++; onAiProgress(++aiDone, jobs.length); return; }
      try {
        const verdicts = await judgeStrict(ai, o.p, toAsk.map((t) => t.c.p));
        stats.aiCalls++;
        for (const v of verdicts) {
          const t = toAsk.find((x) => x.c.p === v.cand);
          if (!t) continue;
          // Hậu kiểm bằng luật thêm 1 lần nữa để đảm bảo AI không bao giờ lách qua quy tắc cứng
          const recheck = checkPair(o, t.c, { maxRatio, allowBrandOnly: t.allowBrandOnly, requireExactSizes });
          const finalSame = v.same && recheck.verdict !== 'reject';
          cache[`S|${key(o.p)}|${key(v.cand)}`] = {
            same: finalSame,
            confidence: v.confidence,
            reason: v.reason,
            at: today,
            v: STRICT_PROMPT_VERSION
          };
          if (finalSame && v.confidence >= minAiConfidence) {
            accepted.push({
              own: o.p,
              comp: v.cand,
              level: 'Giống hệt',
              confidence: v.confidence,
              reason: `${t.ruleReason} · ${v.reason}`,
              method: 'Luật + AI',
              score: t.sim
            });
          } else {
            stats.aiRejected++;
          }
        }
      } catch (e) {
        stats.aiPending++;
        if (e instanceof QuotaExhausted) {
          if (!stopAi) stats.aiNote = e.message;
          stopAi = true;
        } else {
          console.warn(`AI lỗi với "${o.p.name}": ${e.message}`);
        }
      } finally {
        onAiProgress(++aiDone, jobs.length);
      }
    }));
  }

  onAiProgress(aiDone, jobs.length);
  await Promise.all(jobs);

  // Mỗi SP của mình × mỗi đối thủ: chỉ giữ 1 cặp khớp tốt nhất
  const best = new Map();
  for (const r of accepted) {
    const k = `${key(r.own)}|${r.comp.site}`;
    const cur = best.get(k);
    const gap = (x) => (x.comp.price && x.own.price ? Math.abs(Math.log(x.comp.price / x.own.price)) : 9);
    if (!cur || r.confidence > cur.confidence || (r.confidence === cur.confidence && gap(r) < gap(cur))) {
      best.set(k, r);
    }
  }
  return { pairs: [...best.values()], stats };
}
