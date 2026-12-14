// Dùng AI để phân loại ứng viên: Giống hệt / Tương đương / Thay thế / Không khớp.
// Hỗ trợ 2 nhà cung cấp, ưu tiên theo key có trong .env:
//   GEMINI_API_KEY    → Google Gemini (có gói miễn phí, giới hạn lượt/phút, lượt/ngày)
//   ANTHROPIC_API_KEY → Claude (trả phí theo token)
import Anthropic from '@anthropic-ai/sdk';
import { sleep } from '../lib/http.js';

// Tăng số này khi sửa câu hỏi cho AI → kết quả ghép cũ trong cache bị bỏ, AI ghép lại theo luật mới
export const PROMPT_VERSION = 2;

export const LEVELS = { 'Giống hệt': 3, 'Tương đương': 2, 'Thay thế': 1, 'Không khớp': 0 };

export function createAi() {
  if (process.env.GEMINI_API_KEY) {
    return {
      provider: 'gemini',
      key: process.env.GEMINI_API_KEY,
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
export class QuotaExhausted extends Error {}

let nextSlot = 0; // thời điểm sớm nhất được gọi Gemini lần tiếp theo (dùng chung mọi luồng)
async function waitTurn(ms) {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + ms;
  if (at > now) await sleep(at - now);
}

async function callGemini(ai, prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(ai.model)}:generateContent`;
  for (let attempt = 0; attempt < 5; attempt++) {
    await waitTurn(ai.minIntervalMs);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': ai.key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json' }
      })
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      return (body.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
    }
    const msg = body.error?.message || `HTTP ${res.status}`;
    if (res.status === 429) {
      // Hết hạn mức ngày → không thử nữa; hết hạn mức phút → chờ rồi thử lại
      if (/per day|PerDay|daily/i.test(msg)) throw new QuotaExhausted(`Gemini hết lượt miễn phí trong ngày: ${msg.slice(0, 120)}`);
      await sleep(20000 * (attempt + 1));
      continue;
    }
    if (res.status >= 500) { await sleep(5000 * (attempt + 1)); continue; }
    throw new Error(`Gemini lỗi ${res.status}: ${msg.slice(0, 200)}`);
  }
  throw new Error('Gemini quá tải, đã thử 5 lần');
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
  const text = ai.provider === 'gemini' ? await callGemini(ai, prompt) : await callClaude(ai, prompt);
  let arr = [];
  try { arr = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1)); } catch { arr = []; }
  return arr
    .filter((x) => Number.isInteger(Number(x.i)) && x.i >= 1 && x.i <= cands.length)
    .map((x) => ({ cand: cands[Number(x.i) - 1], same: x.same === true, confidence: Number(x.confidence) || 0, reason: String(x.reason || '') }));
}

export async function judge(ai, own, cands) {
  const list = cands
    .map((c, i) => `${i + 1}. [${c.site}] ${c.name} | danh mục: ${(c.categories || []).join(', ') || '-'} | giá: ${fmt(c.price)}`)
    .join('\n');

  const prompt = `Bạn là chuyên viên thiết bị tưới (nông nghiệp và cảnh quan) tại Việt Nam.
Sản phẩm CỦA CHÚNG TÔI:
"${own.name}" | danh mục: ${(own.categories || []).join(', ') || '-'} | giá: ${fmt(own.price)}

Sản phẩm của đối thủ:
${list}

Phân loại TỪNG sản phẩm đối thủ so với sản phẩm của chúng tôi:
- "Giống hệt": cùng hãng, cùng model, cùng quy cách (kích cỡ, số kênh, lưu lượng...).
- "Tương đương": khác hãng hoặc khác model nhưng cùng chức năng VÀ cùng quy cách chính, khách có thể mua thay trực tiếp.
- "Thay thế": cùng chức năng nhưng khác quy cách hoặc phân khúc rõ rệt.
- "Không khớp": khác chức năng, hoặc là combo/bộ kit/phụ kiện khi sản phẩm của chúng tôi là sản phẩm lẻ (và ngược lại).
Lưu ý quan trọng:
- So ĐƠN VỊ BÁN: cuộn/mét/cây, bộ/cái, túi 100 cái/1 cái. Khác đơn vị → tối đa "Thay thế".
- SP thông minh (wifi, 4G, LoRa, bluetooth, cảm biến, điều khiển từ xa) so với SP thường (van tay, van bi thường) → "Thay thế" hoặc "Không khớp".
- Khác kích cỡ ống/ren (phi 21/27/34, 1/2", 3/4", 1") → tối đa "Thay thế".
Không dùng giá để quyết định có giống hay không. Không chắc thì chọn mức thấp hơn.

Chỉ trả về JSON array, mỗi phần tử: {"i": số thứ tự, "level": "...", "confidence": 0-1, "reason": "lý do ngắn ≤ 15 từ"}`;

  const text = ai.provider === 'gemini' ? await callGemini(ai, prompt) : await callClaude(ai, prompt);
  const json = text.slice(text.indexOf('['), text.lastIndexOf(']') + 1);
  let arr = [];
  try { arr = JSON.parse(json); } catch { arr = []; }
  return arr
    .filter((x) => Number.isInteger(Number(x.i)) && x.i >= 1 && x.i <= cands.length && x.level in LEVELS)
    .map((x) => ({ cand: cands[Number(x.i) - 1], level: x.level, confidence: Number(x.confidence) || 0, reason: String(x.reason || '') }));
}
