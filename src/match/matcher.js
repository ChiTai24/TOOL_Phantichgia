// Ghép tự động SP của mình với SP đối thủ:
// 1) luật: cùng hãng + cùng model + cùng quy cách → Giống hệt (không tốn AI)
// 2) còn lại: lọc ứng viên giống nhất, hỏi AI phân loại, lưu cache để lần sau không hỏi lại
import { prepare, similarity, isExactModel, sizesCompatible, sizesOneSided, techCompatible, HOUSE_BRANDS } from './normalize.js';

// Hậu kiểm bằng luật cứng cho cả Giống hệt & Tương đương:
// - Chặn AI lite ghép nhầm bản họng phụ đầu (ProMax/Plus+) với bản họng phụ sau (Pro Plus/BT41) hoặc bản thường không họng phụ.
// - Chặn "Giống hệt" khi khác hãng, thương hiệu riêng, khác cấu tạo, quy cách mâu thuẫn hoặc chỉ 1 bên ghi quy cách.
const isRearAux = (p) => /\b(?:pro\s*plus|pro\+|bt\s*41|4\s*tia|phia sau|tam trung)\b/i.test(`${p.name} ${p.desc || ''}`);
const isFrontAux = (p) => /\b(?:promax|pro\s*max|plus\+|phia dau)\b/i.test(`${p.name} ${p.desc || ''}`);

function guardMatch(o, c, v) {
  if (!LEVELS[v.level]) return v;
  // Hai súng tưới cùng kiểu họng phụ tầm trung phía sau (vd 4 tia / Pro Plus / BT41) mà AI hạ xuống "Thay thế" chỉ vì khác tên shop → giữ là "Tương đương"
  if (v.level === 'Thay thế' && isRearAux(o) && isRearAux(c) && (v.confidence || 0) >= 0.65 && sizesCompatible(o, c)) {
    return { ...v, level: 'Tương đương', confidence: Math.max(v.confidence || 0, 0.85), reason: `Cùng dòng súng có họng phụ tầm trung phía sau (${v.reason})` };
  }
  if (v.level === 'Thay thế') return v;
  // Chặn tuyệt đối ghép nhầm họng phụ phía sau (Pro Plus / BT41 / 4 tia) với bản khác (họng đầu ProMax hoặc bản Pro thường)
  if (isRearAux(o) !== isRearAux(c)) {
    return { ...v, level: 'Thay thế', reason: `(Hạ: khác kiểu họng phụ tầm trung phía sau) ${v.reason}` };
  }
  if ((isRearAux(o) && isFrontAux(c)) || (isFrontAux(o) && isRearAux(c))) {
    return { ...v, level: 'Thay thế', reason: `(Hạ: khác vị trí họng phụ đầu ≠ sau) ${v.reason}` };
  }
  // Chặn bản thường (không có họng phụ) ghép nhầm sang bản có họng phụ đầu (ProMax / Plus+)
  if (o._tech?.isCannon && c._tech?.isCannon) {
    const oHasAux = o._tech.nozzle === 'aux' || isFrontAux(o) || isRearAux(o);
    const cHasAux = c._tech.nozzle === 'aux' || isFrontAux(c) || isRearAux(c);
    if (oHasAux !== cHasAux) {
      return { ...v, level: 'Thay thế', reason: `(Hạ: bản thường ≠ bản có họng phụ) ${v.reason}` };
    }
  }
  if (v.level !== 'Giống hệt') return v;
  let why = '';
  if (o._brand && c._brand && o._brand !== c._brand) why = 'khác hãng';
  else if ((HOUSE_BRANDS.has(o._brand) || HOUSE_BRANDS.has(c._brand)) && o._brand !== c._brand) why = 'thương hiệu riêng';
  else if (!techCompatible(o, c).ok) why = techCompatible(o, c).reason;
  else if (!sizesCompatible(o, c)) why = 'khác quy cách';
  else if (sizesOneSided(o, c)) why = 'chưa chắc cùng phiên bản/quy cách';
  else if (o.price && c.price && (c.price / o.price > 2.2 || o.price / c.price > 2.2)) why = 'giá lệch quá 2.2 lần';
  return why ? { ...v, level: 'Tương đương', reason: `(Hạ từ Giống hệt: ${why}) ${v.reason}` } : v;
}
import { judge, LEVELS, QuotaExhausted, PROMPT_VERSION } from './ai.js';
import { createLimiter } from '../lib/http.js';

const SEG_OK = {
  'nong-nghiep': new Set(['nong-nghiep', 'ca-hai']),
  'canh-quan': new Set(['canh-quan', 'ca-hai'])
};

export const key = (p) => `${p.site}::${p.id}`;

export async function matchAll({ own, competitors, siteSegment, ownSegment, cache, ai, opts = {} }) {
  const {
    minScore = 0.3,       // điểm tối thiểu để thành ứng viên
    perSite = 3,          // tối đa ứng viên mỗi đối thủ cho 1 SP (giữ đủ các phiên bản cùng họ)
    maxCands = 15,        // tối đa ứng viên gửi AI cho 1 SP
    maxAiCalls = 400,     // trần số lần gọi AI mỗi lần chạy (kiểm soát chi phí)
    aiConcurrency = process.env.RENDER ? 1 : 3, // trên Render Free (512MB RAM) chạy 1 luồng AI để không tràn bộ nhớ
    onAiProgress = () => {} // (đã xong, tổng) – để web hiện tiến độ
  } = opts;
  let aiDone = 0;
  let stopAi = false;

  const comp = competitors.map(prepare);
  const ownP = own.filter((p) => p.price).map(prepare);
  const results = [];          // { own, comp, level, confidence, reason, method }
  const stats = { ownWithPrice: ownP.length, aiCalls: 0, aiPending: 0, exact: 0, fromCache: 0 };
  const limit = createLimiter(aiConcurrency);
  const jobs = [];

  for (const o of ownP) {
    const allowed = SEG_OK[ownSegment[o.site]] || SEG_OK['nong-nghiep'];
    // Chọn ứng viên theo từng đối thủ
    const bySite = new Map();
    for (const c of comp) {
      if (!allowed.has(siteSegment[c.site])) continue;
      let s = similarity(o, c);
      // Nếu tên hoặc mô tả đối thủ nhắc tới mã model của mình (vd BT41 pro ghi "cải tiến từ SKY 41 pro", hoặc Sky 41 ProMax chung mã gốc sky41) → cộng điểm để lọt vào vòng AI
      if (o._models.size) {
        const hay = `${c.name || ''} ${c.desc || ''}`.toLowerCase().replace(/[^a-z0-9]/g, '');
        if ([...o._models].some((m) => m.length >= 4 && hay.includes(m))) s = Math.max(s, minScore + 0.15);
      }
      if (s < minScore && !isExactModel(o, c)) continue;
      if (!bySite.has(c.site)) bySite.set(c.site, []);
      bySite.get(c.site).push({ c, s });
    }
    const cands = [];
    for (const arr of bySite.values()) {
      arr.sort((a, b) => b.s - a.s);
      cands.push(...arr.slice(0, perSite));
    }
    cands.sort((a, b) => b.s - a.s);

    const toAsk = [];
    // Chỉ ép nâng cấp cache cũ v:2 lên v:3 cho nhóm súng / phiên bản pro-plus-max dễ nhầm ngoại hình để tiết kiệm tối đa quota miễn phí
    const needUpgradeV3 = /\b(pro|plus|max|promax|super)\b/i.test(o.name) || /\bsung\b/i.test(o._n || o.name);
    const pushCached = (c, s) => {
      const k = `${key(o)}|${key(c)}`;
      results.push({ own: o, comp: c, ...guardMatch(o, c, cache[k]), method: 'AI (đã lưu)', score: s });
      stats.fromCache++;
    };
    for (const { c, s } of cands.slice(0, maxCands)) {
      const k = `${key(o)}|${key(c)}`;
      const hit = cache[k];
      const nameChanged = hit && ((hit.oName && hit.oName !== o._n) || (hit.cName && hit.cName !== c._n));
      if (isExactModel(o, c)) {
        results.push({ own: o, comp: c, level: 'Giống hệt', confidence: 0.95, reason: 'Cùng hãng, model, quy cách', method: 'Luật', score: s });
        stats.exact++;
      } else if (hit && !nameChanged && (hit.v >= PROMPT_VERSION || (hit.v >= 2 && !needUpgradeV3))) {
        pushCached(c, s);
      } else toAsk.push({ c, s });
    }
    if (toAsk.length === 0) continue;
    const flushCacheFallback = () => {
      for (const { c, s } of toAsk) {
        if (cache[`${key(o)}|${key(c)}`]?.v >= 2) pushCached(c, s);
      }
    };
    // Hết lượt AI của lần chạy này → giữ cache cũ (nếu có) để không mất SP, phần chưa có để lần sau
    if (!ai || jobs.length >= maxAiCalls) {
      flushCacheFallback();
      stats.aiPending++;
      continue;
    }

    jobs.push(limit(async () => {
      if (stopAi) {
        flushCacheFallback();
        stats.aiPending++;
        onAiProgress(++aiDone, jobs.length);
        return;
      }
      try {
        const verdicts = await judge(ai, o, toAsk.map((x) => x.c));
        stats.aiCalls++;
        const today = new Date().toISOString().slice(0, 10);
        for (const v of verdicts) {
          const k = `${key(o)}|${key(v.cand)}`;
          cache[k] = { level: v.level, confidence: v.confidence, reason: v.reason, at: today, v: PROMPT_VERSION, oName: o._n, cName: v.cand._n };
          results.push({ own: o, comp: v.cand, ...guardMatch(o, v.cand, v), method: 'AI', score: similarity(o, v.cand) });
        }
      } catch (e) {
        flushCacheFallback();
        stats.aiPending++;
        if (e instanceof QuotaExhausted) {
          // hết lượt miễn phí trong ngày → dừng gọi AI, phần còn lại để lần chạy sau
          if (!stopAi) { stats.aiNote = e.message; console.warn(e.message); }
          stopAi = true;
        } else console.warn(`AI lỗi với "${o.name}": ${e.message}`);
      } finally {
        onAiProgress(++aiDone, jobs.length);
      }
    }));
  }
  onAiProgress(aiDone, jobs.length);
  await Promise.all(jobs);

  // Ghép độc quyền 1-1 theo từng web đối thủ:
  // Mỗi SP của mình lấy tối đa 1 SP đối thủ tốt nhất trên mỗi web,
  // VÀ mỗi SP đối thủ chỉ được gán cho 1 SP khớp nhất của cùng 1 thương hiệu mình (tránh 1 con ProMax ghép trùng cho cả Plus+, Pro Plus, Pro).
  const valid = results.filter((r) => LEVELS[r.level] >= 2);
  valid.sort((a, b) => {
    if (LEVELS[b.level] !== LEVELS[a.level]) return LEVELS[b.level] - LEVELS[a.level];
    const ap = a.comp.price ? 1 : 0;
    const bp = b.comp.price ? 1 : 0;
    if (bp !== ap) return bp - ap;
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    return b.score - a.score;
  });
  const usedOwnSite = new Set();
  const usedCompForOwnBrand = new Set();
  const pairs = [];
  for (const r of valid) {
    const kOwnSite = `${key(r.own)}|${r.comp.site}`;
    const kCompBrand = `${r.own.site}|${key(r.comp)}`;
    if (usedOwnSite.has(kOwnSite) || usedCompForOwnBrand.has(kCompBrand)) continue;
    usedOwnSite.add(kOwnSite);
    usedCompForOwnBrand.add(kCompBrand);
    pairs.push(r);
  }
  return { pairs, stats };
}
