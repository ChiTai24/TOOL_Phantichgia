// Ghép tự động SP của mình với SP đối thủ:
// 1) luật: cùng hãng + cùng model + cùng quy cách → Giống hệt (không tốn AI)
// 2) còn lại: lọc ứng viên giống nhất, hỏi AI phân loại, lưu cache để lần sau không hỏi lại
import { prepare, similarity, isExactModel, sizesCompatible, sizesOneSided, techCompatible, HOUSE_BRANDS } from './normalize.js';

// AI hay xếp "Giống hệt" khi chỉ trùng tên model mà khác/thiếu quy cách hoặc khác cấu tạo.
// Kiểm tra lại bằng luật: khác hãng, thương hiệu riêng, khác cấu tạo, quy cách mâu thuẫn hoặc chỉ 1 bên ghi quy cách → hạ xuống "Tương đương".
function guardExact(o, c, v) {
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
    perSite = 2,          // tối đa ứng viên mỗi đối thủ cho 1 SP
    maxCands = 15,        // tối đa ứng viên gửi AI cho 1 SP
    maxAiCalls = 400,     // trần số lần gọi AI mỗi lần chạy (kiểm soát chi phí)
    aiConcurrency = 3,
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
      const s = similarity(o, c);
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
    for (const { c, s } of cands.slice(0, maxCands)) {
      const k = `${key(o)}|${key(c)}`;
      if (isExactModel(o, c)) {
        results.push({ own: o, comp: c, level: 'Giống hệt', confidence: 0.95, reason: 'Cùng hãng, model, quy cách', method: 'Luật', score: s });
        stats.exact++;
      } else if (cache[k] && cache[k].v === PROMPT_VERSION) {
        results.push({ own: o, comp: c, ...guardExact(o, c, cache[k]), method: 'AI (đã lưu)', score: s });
        stats.fromCache++;
      } else toAsk.push(c);
    }
    if (toAsk.length === 0) continue;
    // Hết lượt AI của lần chạy này → để tuần sau (cache giữ phần đã làm)
    if (!ai || jobs.length >= maxAiCalls) { stats.aiPending++; continue; }

    jobs.push(limit(async () => {
      if (stopAi) { stats.aiPending++; onAiProgress(++aiDone, jobs.length); return; }
      try {
        const verdicts = await judge(ai, o, toAsk);
        stats.aiCalls++;
        const today = new Date().toISOString().slice(0, 10);
        for (const v of verdicts) {
          const k = `${key(o)}|${key(v.cand)}`;
          cache[k] = { level: v.level, confidence: v.confidence, reason: v.reason, at: today, v: PROMPT_VERSION };
          results.push({ own: o, comp: v.cand, ...guardExact(o, v.cand, v), method: 'AI', score: similarity(o, v.cand) });
        }
      } catch (e) {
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

  // Mỗi SP của mình × mỗi đối thủ: giữ 1 cặp tốt nhất, bỏ "Không khớp"
  const best = new Map();
  for (const r of results) {
    if (!LEVELS[r.level]) continue;
    const k = `${key(r.own)}|${r.comp.site}`;
    const cur = best.get(k);
    const better = !cur ||
      LEVELS[r.level] > LEVELS[cur.level] ||
      (LEVELS[r.level] === LEVELS[cur.level] && (r.confidence > cur.confidence || (r.confidence === cur.confidence && r.score > cur.score)));
    if (better) best.set(k, r);
  }
  return { pairs: [...best.values()], stats };
}
