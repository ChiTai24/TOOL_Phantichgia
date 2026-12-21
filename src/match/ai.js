// Dùng AI để phân loại ứng viên: Giống hệt / Tương đương / Thay thế / Không khớp.
// Hỗ trợ 2 nhà cung cấp, ưu tiên theo key có trong .env:
//   GEMINI_API_KEY    → Google Gemini (có gói miễn phí, giới hạn lượt/phút, lượt/ngày)
//   ANTHROPIC_API_KEY → Claude (trả phí theo token)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { sleep } from '../lib/http.js';

const OWN_IMG_DIR = fileURLToPath(new URL('../../data/own-images/', import.meta.url));
const MIME = { '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };

// Tăng số này khi sửa câu hỏi cho AI → kết quả ghép cũ trong cache bị bỏ, AI ghép lại theo luật mới
export const PROMPT_VERSION = 3;

export const LEVELS = { 'Giống hệt': 3, 'Tương đương': 2, 'Thay thế': 1, 'Không khớp': 0 };

export function createAi() {
  if (process.env.GROQ_API_KEY) {
    return {
      provider: 'groq',
      key: process.env.GROQ_API_KEY.trim(),
      model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
      minIntervalMs: Number(process.env.AI_MIN_INTERVAL_MS || 2200)
    };
  }
  const keys = String(process.env.GEMINI_API_KEY || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (keys.length) {
    return {
      provider: 'gemini',
      keys,
      keyIndex: 0,
      key: keys[0],
      model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
      // gói miễn phí giới hạn số lượt/phút → giãn cách giữa 2 lần gọi
      minIntervalMs: Number(process.env.AI_MIN_INTERVAL_MS || 4500)
    };
  }
  if (process.env.ANTHROPIC_API_KEY) {
    return {
      provider: 'claude',
      client: new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 4 }),
      model: process.env.CLAUDE_MODEL || 'claude-haiku-5-5'
    };
  }
  return null;
}

// Lỗi hết hạn mức trong ngày → dừng gọi AI cho lần chạy này (phần còn lại để lần sau)
export class QuotaExhausted extends Error { }

let nextSlot = 0; // thời điểm sớm nhất được gọi Gemini lần tiếp theo (dùng chung mọi luồng)
async function waitTurn(ms) {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + ms;
  if (at > now) await sleep(at - now);
}

async function fetchImagePart(url, localId = null) {
  if (localId) {
    for (const ext of ['.webp', '.jpg', '.jpeg', '.png']) {
      const f = path.join(OWN_IMG_DIR, `${localId}${ext}`);
      if (fs.existsSync(f)) {
        const buf = fs.readFileSync(f);
        if (buf.length > 0 && buf.length <= 1500000) return { inlineData: { mimeType: MIME[ext], data: buf.toString('base64') } };
      }
    }
  }
  if (!url || !/^https?:\/\//i.test(url)) return null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const type = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
    if (!type.startsWith('image/')) return null;
    const maxImgBytes = process.env.RENDER ? 800000 : 1500000;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxImgBytes) return null; // bỏ ảnh quá nặng để tránh tràn RAM trên Render 512MB
    return { inlineData: { mimeType: type, data: buf.toString('base64') } };
  } catch {
    return null;
  }
}

async function callGemini(ai, prompt, extraParts = []) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(ai.model)}:generateContent`;
  const parts = [{ text: prompt }, ...extraParts.filter(Boolean)];
  for (let attempt = 0; attempt < 5; attempt++) {
    await waitTurn(ai.minIntervalMs);
    const activeKey = ai.keys ? ai.keys[ai.keyIndex] : ai.key;
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': activeKey },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: { temperature: 0, responseMimeType: 'application/json' }
        })
      });
    } catch {
      await sleep(5000 * (attempt + 1));
      continue;
    }
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      return (body.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
    }
    const msg = body.error?.message || `HTTP ${res.status}`;
    if (res.status === 429) {
      // Hết hạn mức ngày → đổi sang key dự phòng nếu còn, hết tất cả key mới dừng
      if (/per day|PerDay|daily/i.test(msg)) {
        if (ai.keys && ai.keyIndex + 1 < ai.keys.length) {
          ai.keyIndex++;
          attempt--; // thử ngay bằng key mới không tính vào số lần retry
          continue;
        }
        throw new QuotaExhausted(`Gemini hết lượt miễn phí trong ngày: ${msg.slice(0, 120)}`);
      }
      await sleep(20000 * (attempt + 1));
      continue;
    }
    if (res.status >= 500) { await sleep(5000 * (attempt + 1)); continue; }
    throw new Error(`Gemini lỗi ${res.status}: ${msg.slice(0, 200)}`);
  }
  throw new Error('Gemini quá tải, đã thử 5 lần');
}

async function callGroq(ai, prompt) {
  for (let attempt = 0; attempt < 5; attempt++) {
    await waitTurn(ai.minIntervalMs);
    let res;
    try {
      res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ai.key}` },
        body: JSON.stringify({ model: ai.model, temperature: 0, messages: [{ role: 'user', content: prompt }] })
      });
    } catch {
      await sleep(4000 * (attempt + 1));
      continue;
    }
    const body = await res.json().catch(() => ({}));
    if (res.ok) return body.choices?.[0]?.message?.content || '';
    const msg = body.error?.message || `HTTP ${res.status}`;
    if (res.status === 429) {
      if (/per day|TPD|RPD/i.test(msg)) throw new QuotaExhausted(`Groq hết lượt miễn phí trong ngày: ${msg.slice(0, 120)}`);
      await sleep(15000 * (attempt + 1));
      continue;
    }
    if (res.status >= 500) { await sleep(4000 * (attempt + 1)); continue; }
    throw new Error(`Groq lỗi ${res.status}: ${msg.slice(0, 200)}`);
  }
  throw new Error('Groq quá tải, đã thử 5 lần');
}

async function callClaude(ai, prompt) {
  const msg = await ai.client.messages.create({
    model: ai.model,
    max_tokens: 1500,
    messages: [{ role: 'user', content: prompt }]
  });
  return msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
}

const fmt = (v) => (v ? `${v.toLocaleString('vi-VN')}đ` : 'liên hệ');

// Chế độ nghiêm ngặt 100%: AI đối chiếu đủ 3 trụ cột (Thương hiệu + Mã/Phiên bản + Đặc điểm kỹ thuật/Cấu tạo).
export const STRICT_PROMPT_VERSION = 'S3';
export async function judgeStrict(ai, own, cands) {
  const ownBrand = own.brand || own._brand || '-';
  const list = cands
    .map((c, i) => `${i + 1}. [${c.site}] "${c.name}" | hãng: ${c.brand || c._brand || '-'} | danh mục: ${(c.categories || []).join(', ') || '-'} | giá: ${fmt(c.price)}`)
    .join('\n');
  const prompt = `Bạn là kỹ sư trưởng thiết bị tưới nông nghiệp & cảnh quan tại Việt Nam, nhiệm vụ đối chiếu CHÍNH XÁC 100% cùng một sản phẩm (SKU).
Sản phẩm CỦA CHÚNG TÔI:
"${own.name}" | hãng: ${ownBrand} | danh mục: ${(own.categories || []).join(', ') || '-'} | giá: ${fmt(own.price)}

Danh sách ứng viên đối thủ:
${list}

Chỉ đánh dấu "same": true khi ứng viên thỏa mãn ĐỒNG THỜI CẢ 4 ĐIỀU KIỆN 100%:
1. CÙNG THƯƠNG HIỆU (Brand): Phải cùng hãng sản xuất (vd cùng Hunter, cùng Rain Bird, cùng Automat/AQ Ấn Độ, cùng Azud, cùng Baccara, cùng Bermad, cùng Holman, cùng Sanfu, cùng dòng súng Sky 41/51...). Nếu khác hãng, hoặc hàng thương hiệu riêng (Percent, Việt An Nông, IGreen) so với hàng trôi nổi/hãng khác → BẮT BUỘC false.
2. CÙNG MÃ & PHIÊN BẢN (Model & Variant): Cùng mã model và hậu tố phiên bản (Sky 41 Pro ≠ Sky 41 ≠ Sky 41 ProMax ≠ Sky 41 Plus+; Super ≠ thường; PC/PCND bù áp ≠ không bù áp; Azud Modular 100 ≠ Azud Helix ≠ Azud AGL). Lưu ý: mã part-number kho của nhà máy ghi kèm ở cuối tên (vd "17L1B120", "17L1D120", "17Q04BA6") mà đối thủ lược bớt thì vẫn là cùng model.
3. CÙNG ĐẶC ĐIỂM KỸ THUẬT & CẤU TẠO:
   - Cùng chất liệu cấu tạo (đồng ≠ nhựa ≠ inox), cùng cơ cấu (lọc đĩa ≠ lọc lưới/màng, mặt bích ≠ ren, ren trong ≠ ren ngoài, van điện 24VAC ≠ 220VAC ≠ 9V DC/Pin, Wifi ≠ Bluetooth ≠ 4G ≠ LoRa ≠ cơ).
   - Cùng quy cách kích cỡ ống/ren (phi 21 = 1/2", phi 27 = 3/4", phi 34 = 1", phi 42 = 1.25", phi 49 = 1.5", phi 60 = 2", phi 90 = 3"), cùng lưu lượng (lít/giờ), cùng số kênh/trạm, cùng chiều dài cuộn/ống.
   - Với dòng sản phẩm chỉ có 1 cỡ ren chuẩn duy nhất theo mã (vd súng Sky 41 Pro mặc định ren 49mm, hoặc lọc đĩa Azud Modular 100 34mm mặc định 130 micron, hoặc dây Sanfu giá nguyên cuộn 100m), nếu đối thủ không ghi lặp lại thông số mặc định đó thì VẪN LÀ CÙNG SKU (true). Ngược lại, với dòng có nhiều cỡ (như van Bermad IR-21T có 34/49/60, súng Nodolini S45 có 49/60, béc AQ206PC có 20L/39L/95L) mà đối thủ không ghi cỡ → BẮT BUỘC false.
4. CÙNG ĐƠN VỊ BÁN & LOẠI HÀNG:
   - Cái lẻ ≠ combo/bộ kit ≠ túi/bịch nhiều cái; 1 mét ≠ nguyên cuộn.
   - Phụ kiện dùng cho model đó (cây cắm, chân đế, thiết bị bảo vệ, lõi lọc, nắp, ron...) ≠ sản phẩm chính → BẮT BUỘC false.

Nguyên tắc vàng: Thà bỏ sót còn hơn ghép sai. Chỉ trả lời true khi chắc chắn ≥ 90%.
Chỉ trả về JSON array: [{"i": số thứ tự, "same": true|false, "confidence": 0-1, "reason": "lý do kỹ thuật ngắn gọn ≤ 15 từ"}]`;
  // Chỉ tải ảnh cho Gemini Vision ở các SP có nhiều phiên bản ngoại hình dễ nhầm (pro/plus/max/sung...)
  let imageParts = [];
  const needVision = ai.provider === 'gemini' && own.image && (
    /\b(pro|plus|max|promax|super)\b/i.test(own.name) ||
    (cands.length >= 2 && /\b(sung|bec|van dien)\b/i.test(own._n || own.name))
  );
  if (needVision) {
    const imgUrls = [own.image, ...cands.slice(0, 3).map((c) => c.image)];
    imageParts = (await Promise.all(imgUrls.map(fetchImagePart))).filter(Boolean);
  }

  const visionNote = imageParts.length >= 2
    ? '\n- Đã đính kèm ảnh sản phẩm CỦA CHÚNG TÔI (ảnh đầu) và các ứng viên đối thủ: hãy đối chiếu cả ngoại hình thực tế trong ảnh (có họng phụ phía sau không, số tia/họng phun, kiểu dáng thân).'
    : '';
  const text = ai.provider === 'gemini' ? await callGemini(ai, prompt + visionNote, imageParts) : await callClaude(ai, prompt);
  let arr = [];
  try { arr = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1)); } catch { arr = []; }
  return arr
    .filter((x) => Number.isInteger(Number(x.i)) && x.i >= 1 && x.i <= cands.length)
    .map((x) => ({ cand: cands[Number(x.i) - 1], same: x.same === true, confidence: Number(x.confidence) || 0, reason: String(x.reason || '') }));
}

export async function judge(ai, own, cands) {
  const nozzleTag = (p) => (p._tech?.nozzle === 'aux' ? ' | HỌNG PHỤ/ĐA HỌNG' : p._tech?.nozzle === '2h' ? ' | BẢN CHUẨN 2 HỌNG' : '');
  const list = cands
    .map((c, i) => `${i + 1}. [${c.site}] ${c.name}${nozzleTag(c)}${c.desc ? ` | mô tả: ${c.desc}` : ''} | danh mục: ${(c.categories || []).join(', ') || '-'} | giá: ${fmt(c.price)}`)
    .join('\n');

  const prompt = `Bạn là chuyên viên kỹ thuật thiết bị tưới (nông nghiệp và cảnh quan) tại Việt Nam.
Sản phẩm CỦA CHÚNG TÔI:
"${own.name}"${nozzleTag(own)}${own.desc ? ` | mô tả: ${own.desc}` : ''} | danh mục: ${(own.categories || []).join(', ') || '-'} | giá: ${fmt(own.price)}

Sản phẩm của đối thủ:
${list}

Phân loại TỪNG sản phẩm đối thủ so với sản phẩm của chúng tôi dựa trên BẢN CHẤT KỸ THUẬT, MÔ TẢ VÀ HÌNH ẢNH (không bị đánh lừa bởi cách đặt tên khác nhau giữa các shop):
- "Giống hệt": cùng hãng, cùng model/phiên bản, cùng cấu tạo và quy cách (kích cỡ, số tia/họng phụ, số kênh, lưu lượng...).
- "Tương đương": khác hãng hoặc đối thủ đặt tên phiên bản khác nhưng cùng chức năng, cùng cấu tạo chính và cùng quy cách, khách có thể mua thay trực tiếp.
- "Thay thế": cùng chức năng nhưng khác quy cách, khác số tia/họng phụ hoặc phân khúc rõ rệt.
- "Không khớp": khác chức năng, hoặc là combo/bộ kit/phụ kiện khi sản phẩm của chúng tôi là sản phẩm lẻ (và ngược lại).
Lưu ý quan trọng:
- So ĐƠN VỊ BÁN: cuộn/mét/cây, bộ/cái, túi 100 cái/1 cái. Khác đơn vị → tối đa "Thay thế".
- SP thông minh (wifi, 4G, LoRa, bluetooth, cảm biến, điều khiển từ xa) so với SP thường → "Thay thế" hoặc "Không khớp".
- Khác kích cỡ ống/ren (phi 21/27/34, 1/2", 3/4", 1"), hoặc khác cấu tạo/số tia/họng phụ → tối đa "Thay thế".
- Đối chiếu kỹ mô tả kết cấu của chúng tôi (vd: có họng phụ/hỏa tiễn phía đầu hay phía sau/tầm trung, số họng phun, có bánh răng) với MÔ TẢ và ẢNH THỰC TẾ của từng ứng viên:
  + Không bị đánh lừa bởi MÀU SƠN (xanh, đỏ, cam...) hay TÊN GỌI KHÁC NHAU giữa các shop (hàng OEM cùng mẫu mỗi shop đặt 1 tên khác nhau, vd Plus+ vs ProMax): nếu cùng cỡ ren/ống, cùng bán kính/lưu lượng và ảnh/mô tả ứng viên CÓ họng phụ cùng vị trí (vd 3 họng, họng phụ phía đầu) giống mô tả của chúng tôi → xếp "Tương đương" (confidence 0.90-0.95).
  + Phân biệt rõ VỊ TRÍ HỌNG PHỤ: súng có họng phụ phía đầu nòng (mô tả ghi "phía đầu", hoặc dòng Plus+ / ProMax) ≠ súng có họng phụ tầm trung phía sau thân/đuôi súng (mô tả ghi "phía sau"/"tầm trung", hoặc dòng Pro Plus / BT41 pro). TUYỆT ĐỐI KHÔNG xếp "Tương đương" giữa Pro Plus (họng sau) với ProMax / Plus+ (họng đầu) — chỉ xếp tối đa "Thay thế" (confidence ≤ 0.70).
- Kiến thức ngành SÚNG TƯỚI BÁN KÍNH LỚN:
  + Các shop thường đặt tên khác nhau cho cùng phân khúc súng bánh răng/tua-bin OEM: phân khúc ~40-41m ren 49mm (Sky 41, K50, BT41...), phân khúc ~48-53m ren/bích 49-60mm (NS40, NS40+, Sky 51, Sky 48...). Không đánh đồng súng 40-41m với súng 48-53m (tối đa "Thay thế"), và không đánh đồng súng Trung Quốc OEM với súng Ý cao cấp (Nodolini, Sime).
- Chấm điểm "confidence" (0.00 đến 1.00) PHÂN HÓA RÕ RÀNG theo độ khớp thực tế về cấu tạo/mô tả/ảnh (sản phẩm khớp cấu tạo nhất cho điểm cao hơn hẳn, vd 0.95 vs 0.70) để hệ thống chọn đúng sản phẩm sát nhất của mỗi đối thủ.
Không dùng giá để quyết định có giống hay không. Không chắc thì chọn mức thấp hơn.

Chỉ trả về JSON array, mỗi phần tử: {"i": số thứ tự, "level": "...", "confidence": 0-1, "reason": "lý do ngắn ≤ 15 từ"}`;

  // Gửi kèm ảnh có gắn nhãn rõ ràng (ảnh SP của mình + top 3 ảnh ứng viên) để Gemini tự đối chiếu ngoại hình
  const extraParts = [];
  const needVision = ai.provider === 'gemini' && own.image && (
    /\b(pro|plus|max|promax|super)\b/i.test(own.name) ||
    (cands.length >= 2 && /\b(sung)\b/i.test(own._n || own.name))
  );
  if (needVision) {
    const ownImg = await fetchImagePart(own.image, own.id);
    const candImgs = await Promise.all(cands.slice(0, 10).map((c) => fetchImagePart(c.image)));
    if (ownImg || candImgs.some(Boolean)) {
      if (ownImg) extraParts.push({ text: 'Ảnh sản phẩm CỦA CHÚNG TÔI:' }, ownImg);
      candImgs.forEach((img, idx) => {
        if (img) extraParts.push({ text: `Ảnh ứng viên #${idx + 1}:` }, img);
      });
    }
  }

  const text = ai.provider === 'gemini'
    ? await callGemini(ai, prompt, extraParts)
    : ai.provider === 'groq'
      ? await callGroq(ai, prompt)
      : await callClaude(ai, prompt);
  const json = text.slice(text.indexOf('['), text.lastIndexOf(']') + 1);
  let arr = [];
  try { arr = JSON.parse(json); } catch { arr = []; }
  return arr
    .filter((x) => Number.isInteger(Number(x.i)) && x.i >= 1 && x.i <= cands.length && x.level in LEVELS)
    .map((x) => ({ cand: cands[Number(x.i) - 1], level: x.level, confidence: Number(x.confidence) || 0, reason: String(x.reason || '') }));
}
