// Gọi HTTP có timeout, thử lại, và giới hạn số việc chạy song song.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 VAN-PriceBot/1.0';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function request(url, { timeoutMs = 25000, retries = 2, headers = {} } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, 'Accept-Language': 'vi-VN,vi;q=0.9', ...headers },
        signal: ctrl.signal,
        redirect: 'follow'
      });
      clearTimeout(timer);
      // 429/5xx: chờ rồi thử lại; 4xx khác: trả luôn cho bên gọi xử lý
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        await sleep(2000 * (attempt + 1));
        continue;
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < retries) await sleep(1500 * (attempt + 1));
    }
  }
  throw lastErr || new Error(`Không gọi được ${url}`);
}

export async function fetchText(url, opts) {
  const res = await request(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return res.text();
}

export async function fetchJson(url, opts) {
  const res = await request(url, { ...opts, headers: { Accept: 'application/json', ...(opts?.headers || {}) } });
  const text = await res.text();
  return { status: res.status, ok: res.ok, headers: res.headers, data: parseJsonLoose(text), text };
}

// Đọc JSON kể cả khi web chèn rác phía trước (BOM, khoảng trắng, cảnh báo PHP của plugin WordPress)
export function parseJsonLoose(text) {
  const t = String(text || '').replace(/^\uFEFF/, '');
  try { return JSON.parse(t); } catch { /* thử cắt phần rác */ }
  const i = t.search(/[[{]/);
  if (i > 0) { try { return JSON.parse(t.slice(i)); } catch { /* bỏ qua */ } }
  return null;
}

// Chạy tối đa `concurrency` việc cùng lúc
export function createLimiter(concurrency) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= concurrency || queue.length === 0) return;
    active++;
    const { fn, resolve, reject } = queue.shift();
    Promise.resolve().then(fn).then(resolve, reject).finally(() => { active--; next(); });
  };
  return (fn) => new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); next(); });
}

// Đổi chuỗi giá sang số đồng. Trả null nếu không có giá thật (0, 1đ, "Liên hệ"...)
export function parsePrice(v) {
  if (v === null || v === undefined || v === '') return null;
  let n;
  if (typeof v === 'number') n = v;
  else {
    let s = String(v).trim();
    if (/^\d+(\.\d{1,2})?$/.test(s)) n = Number(s);           // "1550000" hoặc "1550000.00"
    else {
      s = s.replace(/[.,]00(?!\d)\s*(₫|đ|vnd|vnđ)?\s*$/i, ''); // bỏ phần lẻ ",00"
      const digits = s.replace(/[^\d]/g, '');
      n = digits ? Number(digits) : NaN;
    }
  }
  if (!Number.isFinite(n) || n <= 1000) return null;          // ≤ 1.000đ coi như giá ảo / liên hệ
  return Math.round(n);
}
