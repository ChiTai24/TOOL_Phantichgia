// Chuẩn hóa tên sản phẩm để so: bỏ dấu, tách hãng, mã model, kích cỡ và đặc điểm cấu tạo kỹ thuật.
import { readFileSync } from 'node:fs';

const brandCfg = JSON.parse(readFileSync(new URL('../../config/brands.json', import.meta.url), 'utf8'));
export const HOUSE_BRANDS = new Set(brandCfg._house_brands || []);
const BRANDS = Object.entries(brandCfg)
  .filter(([k]) => !k.startsWith('_'))
  .flatMap(([canon, alts]) => alts.map((a) => [canon, a]))
  .sort((a, b) => b[1].length - a[1].length); // khớp tên dài trước ("rain bird" trước "rain")

// Từ chung không phải mã model (tránh ghép "van 34", "ngoài 27", "lớn 40" thành model)
const STOP = new Set([
  'van', 'ong', 'bec', 'sung', 'bo', 'loc', 'day', 'cuon', 'phi', 'inch', 'mm', 'm', 'cm', 'ly', 'li',
  'goi', 'cai', 'chiec', 'thung', 'lit', 'l', 'h', 'lh', 'lph', 'gpm', 'bar', 'kg', 'g', 'w', 'kw', 'hp',
  'v', 'vac', 'vdc', 'ac', 'dc', 'kenh', 'cong', 'tram', 'zone', 'station', 'loai', 'size', 'co', 'cap',
  'combo', 'set', 'kit', 'tang', 'ban', 'kinh', 'goc', 'tren', 'duoi', 'trong', 'ngoai', 'lon', 'nho',
  'x', 'va', 'cho', 'tu', 'den', 'so', 'hang', 'chinh', 'nhap', 'khau', 'ren', 'pe', 'ldpe', 'hdpe',
  'pvc', 'upvc', 'ppr', 'pa', 'pom', 'abs', 'inox', 'dong', 'nhua', 'nhom', 'gang', 'sat', 'thep',
  'te', 'tee', 'noi', 'chu', 'ra', 'vao', 'xuong', 'len', 'giam', 'hop', 'cay', 'que', 'tot', 'mau',
  'huong', 'tia', 'cua', 'vong', 'dau', 'chan', 'khoi', 'thuy', 'rut', 'gai', 'van', 'khoa', 'bit',
  'tuoi', 'gio', 'hen', 'may', 'min', 'hat', 'phun', 'mua', 'suong', 'giot', 'rau', 'lan', 'dien', 'nhe',
  'smart', 'wifi', 'do', 'cao', 'dai', 'rong', 'day', 'mong', 'ngan', 'dep', 'tron', 'vuon', 'nuoc',
  'luu', 'luong', 'ap', 'bu', 'bich', 'mat', 'than', 'canh', 'dap', 'xoay', 'chinh', 'tinh', 'treo',
  'nguoc', 'cam', 'dat', 'goc', 'mang', 'dia', 'luoi', 'pin', 'nang', 'mat', 'troi', 'cung', 'mem',
  'thang', 'cong', 'ngang', 'dung', 'chia', 'nhanh', 'doi', 'don', 'kep', 'ba', 'bon', 'nam', 'sau',
  'bay', 'tam', 'chin', 'muoi', 'tui', 'bao', 'vi', 'met', 'micron', 'mesh'
]);

const ACCESSORY_HEAD = new Set(['cay', 'de', 'chan', 'khop', 'phu', 'nap', 'kep', 'gia', 'coc', 'oc', 'mieng', 'ruot', 'loi', 'ron', 'gioang', 'kim']);
export const MODIFIERS = new Set(['pro', 'plus', 'max', 'mini', 'ultra', 'lite', 'promax', 'super', 'pc', 'pcnd', 'prs', 'sam', 'ht', 'cs', 'dn']);

// Hậu tố đơn vị đo (nếu token có dạng <số> + <đơn vị> thì KHÔNG PHẢI mã model, vd: 4lh, 800mcuon, 34mm, 24vac, 130micron)
const UNIT_RE = /^\d+(?:[./x]\d+)*(?:mm|cm|m|met|km|ly|li|inch|in|phi|dn|l|lit|lh|lph|gpm|m3|m3h|bar|psi|kg|g|w|kw|hp|v|vac|vdc|a|ah|mah|hz|mcuon|cai|con|chiec|bo|cuon|tui|bich|goi|hop|kenh|cong|tram|zone|tia|lo|do|micron|mesh|nam|thang|gio|phut|giay)$/;

// Mã SKU nội bộ của từng cửa hàng chèn vào tên SP (VANSS70SPIT, VAN08L, VPKN23, VPXL05, VNGB04, VVK117...)
const STORE_SKU_RE = /^(?:van[a-z]{1,4}\d+[a-z]*|van0\d[a-z]+|vp[a-z]{2}\d{2,4}|vng[a-z]\d{2,4}|vvk\d{2,4})$/;

export function stripVi(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .toLowerCase();
}

export function normalizeName(name) {
  return stripVi(name)
    .replace(/[″”‟]/g, '"')
    .replace(/(\d)-(\d\/\d)/g, '$1 $2')        // "1-1/2"" → "1 1/2""
    .replace(/ø|Ø/g, ' phi ')
    .replace(/\b(\d+(?:[.,]\d+)?)\s*l\s*\/\s*h\b/g, '$1lh')
    .replace(/\b(\d+(?:[.,]\d+)?)\s*m3\s*\/\s*h\b/g, '$1m3h')
    .replace(/\b(\d+)\s*m\s*\/\s*cuon\b/g, '$1mcuon')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/([a-z])-(?=[a-z0-9])/g, '$1')   // "pgp-04" → "pgp04", "x-core" → "xcore", "ir-21t" → "ir21t"
    .replace(/(\d)-(?=[a-z])/g, '$1')
    .replace(/[^a-z0-9./"]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectBrand(text) {
  const s = stripVi(text);
  const n = ` ${s} `;
  for (const [canon, alt] of BRANDS) {
    if (new RegExp(`[^a-z0-9]${alt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^a-z0-9]`).test(n)) return canon;
  }
  // Mã AQ205, AQ206PC, AQ20CS, AQ46PC... của Automat (Ấn Độ) thường không ghi chữ Automat trên web đối thủ
  if (/\baq\d{2,3}[a-z]{0,3}\b/.test(s)) return 'automat';
  return '';
}

// Kiểm tra từ gốc trước khi bỏ dấu: từ có dấu tiếng Việt (ngoài, lớn, rút, ống, đầu, cỡ...) KHÔNG BAO GIỜ là tiền tố mã model!
function asciiModelPrefixes(rawName) {
  const rawToks = String(rawName || '')
    .replace(/([a-zA-Z])-(?=[a-zA-Z0-9])/g, '$1')
    .split(/[^a-zA-Z0-9\u00C0-\u1EF9]+/)
    .filter(Boolean);
  const ok = new Set();
  for (const rt of rawToks) {
    if (/^[a-zA-Z]{1,8}$/.test(rt)) ok.add(rt.toLowerCase());
  }
  return ok;
}

// Mã model nhà sản xuất (pgv101, r775ctg, sky41, xcore401, aq206pc, g75, ir21t...)
export function extractModels(n, rawName = '') {
  const asciiOk = rawName ? asciiModelPrefixes(rawName) : null;
  const toks = n.split(' ').filter(Boolean);
  const out = new Set();
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const clean = t.replace(/[./"]/g, '');
    if (!clean) continue;
    const isDim = /^\d+(?:\.\d+)?[x/]\d+(?:\.\d+)?[a-z]{0,3}$/.test(t); // 3x5mm, 9/12mm, 16x2.0
    const isUnit = UNIT_RE.test(t) || UNIT_RE.test(clean);
    const isStoreSku = STORE_SKU_RE.test(clean);

    if (/[a-z]/.test(clean) && /\d/.test(clean) && !isDim && !isUnit && !isStoreSku) {
      // Bắt buộc bắt đầu bằng chữ cái (pgv101, aq205, d5000, g75) hoặc dạng model nổi tiếng của Rain Bird (5004pc, 3504pc, 1804)
      if (/^[a-z]/.test(clean) || /^(?:18|35|50)0\d[a-z]+$/.test(clean)) {
        // Chuẩn hóa hậu tố ren BSP/Gun thường bị lược bỏ trên web đối thủ: PGV-101G → pgv101, AQ44G → aq44
        out.add(clean.replace(/^((?:aq|pgv)\d{2,3})g$/, '$1'));
      }
    } else if (
      /^[a-z]{1,8}$/.test(t) &&
      !STOP.has(t) &&
      !MODIFIERS.has(t) &&
      (!asciiOk || asciiOk.has(t)) &&
      /^\d{2,5}$/.test(toks[i + 1] || '') &&
      !/^(?:90|180|270|360|220|24|12)$/.test(toks[i + 1])
    ) {
      const merged = t + toks[i + 1];
      if (!STORE_SKU_RE.test(merged) && !UNIT_RE.test(merged)) out.add(merged);
    }
    if (MODIFIERS.has(t)) out.add(t);
  }
  // Chuẩn hóa trường hợp "aq206" + "pc" viết rời thành "aq206pc" để khớp với bên viết liền "aq206pc"
  for (const mod of ['pc', 'pcnd', 'ht', 'cs']) {
    if (out.has(mod)) {
      for (const m of [...out]) {
        if (m !== mod && /^[a-z]+\d+$/.test(m)) {
          out.delete(m);
          out.add(m + mod);
        }
      }
    }
  }
  return out;
}

// Bảng quy đổi chuẩn đường kính ống / ren ngành tưới: mm (phi) ⇄ DN ⇄ inch
const MM_TO_NOMINAL = {
  '21': 'dn15', '27': 'dn20', '34': 'dn25', '42': 'dn32',
  '49': 'dn40', '60': 'dn50', '75': 'dn65', '76': 'dn65', '90': 'dn80', '114': 'dn100'
};
const DN_TO_NOMINAL = {
  '15': 'dn15', '20': 'dn20', '25': 'dn25', '32': 'dn32',
  '40': 'dn40', '50': 'dn50', '65': 'dn65', '80': 'dn80', '100': 'dn100'
};
const INCH_TO_NOMINAL = {
  '1/2': 'dn15', '0.5': 'dn15',
  '3/4': 'dn20', '0.75': 'dn20',
  '1': 'dn25', '1.0': 'dn25',
  '11/4': 'dn32', '1.25': 'dn32',
  '11/2': 'dn40', '1.5': 'dn40',
  '2': 'dn50', '2.0': 'dn50',
  '21/2': 'dn65', '2.5': 'dn65',
  '3': 'dn80', '3.0': 'dn80',
  '4': 'dn100', '4.0': 'dn100'
};

// Quy cách kích cỡ & lưu lượng (đã quy đổi đồng nhất phi 34 == 1 inch == DN25)
export function extractSizes(n) {
  const out = new Set();
  const addMm = (mm) => out.add(`o:${MM_TO_NOMINAL[mm] || mm + 'mm'}`);

  for (const m of n.matchAll(/\bdn\s?(\d{2,3})\b/g)) out.add(`o:${DN_TO_NOMINAL[m[1]] || 'dn' + m[1]}`);
  for (const m of n.matchAll(/\b(?:phi|ren|bich)\s?(?:ngoai\s?|trong\s?)?(\d{1,3})\b/g)) addMm(m[1]);
  for (const m of n.matchAll(/\b(\d{1,3})\s?(?:mm|ly|li)\b/g)) addMm(m[1]);

  // Hỗ trợ "1 1/2 inch", "1.5 inch", "3/4"", "1""
  for (const m of n.matchAll(/\b(\d\s+\d\/\d|\d\/\d|\d(?:\.\d{1,2})?)\s?(?:inch|in|")(?![a-z0-9])/g)) {
    const key = m[1].replace(/\s+/g, '');
    out.add(`o:${INCH_TO_NOMINAL[key] || 'in' + key}`);
  }
  // Kích thước cặp ống nhỏ (3x5mm, 4x6mm, 8x11mm, 16x1.2mm)
  for (const m of n.matchAll(/\b(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)/g)) out.add(`x:${m[1]}x${m[2]}`);
  // Lưu lượng (4lh, 8lh, 2.2l, 20 lit, 95l/h)
  for (const m of n.matchAll(/\b(\d+(?:\.\d+)?)\s?(?:lit|lh|lph|l)\b/g)) out.add(`l:${m[1]}`);
  for (const m of n.matchAll(/\b(\d+(?:\.\d+)?)\s?m3h\b/g)) out.add(`l:${m[1]}m3`);
  return out;
}

// Đặc điểm kỹ thuật & cấu tạo chi tiết (chất liệu, cơ cấu, điện áp, số kênh, chiều dài, màu béc)
export function extractTechSpecs(n) {
  const specs = {
    zones: new Set(),      // số kênh / trạm / cổng của bộ điều khiển
    power: new Set(),      // 24vac, 220v, 9v_dc, solar
    material: new Set(),   // dong, nhua, inox, nhom
    structure: new Set(),  // loc_dia, loc_mang, mat_bich, bu_ap, wifi, bluetooth, 4g, lora
    length: new Set(),     // 20m, 30m, 100m...
    color: new Set(),      // màu họng béc phân biệt lưu lượng (đen, tím, xanh, đỏ, vàng, cam, nâu, trắng)
    nozzle: null,          // 'aux' (có họng phụ / hỏa tiễn / 3-4 họng) | '2h' (bản chuẩn 2 họng)
    radius: null,          // bán kính phun tối đa (mét) của súng tưới bán kính lớn
    isCannon: false        // súng tưới / béc phun mưa bán kính lớn
  };

  for (const m of n.matchAll(/\b(\d{1,2})\s?(?:tram|kenh|cong|zone|station)\b/g)) specs.zones.add(`${m[1]}z`);

  if (/\b24\s?v(?:ac)?\b/.test(n)) specs.power.add('24v');
  if (/\b220\s?v(?:ac)?\b/.test(n)) specs.power.add('220v');
  if (/\b(?:9\s?v|12\s?v|dc|pin|latch)\b/.test(n) && !/\b24\s?v/.test(n)) specs.power.add('dc_pin');
  if (/\b(?:solar|nang luong mat troi)\b/.test(n)) specs.power.add('solar');

  if (/\b(?:bang dong|dong nguyen chat|dong thau|than dong|hong dong|chan ren dong|ren dong)\b/.test(n)) specs.material.add('dong');
  if (/\b(?:inox|thep khong gi)\b/.test(n)) specs.material.add('inox');
  if (/\b(?:than nhua|bang nhua|nhua nguyen sinh|nhua pom|nhua abs|nhua pp)\b/.test(n)) specs.material.add('nhua');
  if (/\b(?:hop kim nhom|bang nhom|than gang)\b/.test(n)) specs.material.add('kim_loai');

  if (/\bloc dia\b/.test(n)) specs.structure.add('loc_dia');
  if (/\bloc (?:mang|luoi)\b/.test(n)) specs.structure.add('loc_luoi');
  if (/\bmat bich\b|\bbich \d/.test(n)) specs.structure.add('mat_bich');
  if (/\bren ngoai\b/.test(n)) specs.structure.add('ren_ngoai');
  if (/\bren trong\b/.test(n)) specs.structure.add('ren_trong');
  if (/\bbu ap\b|\bpc\b|\bpcnd\b/.test(n)) specs.structure.add('bu_ap');
  if (/\bkhong bu ap\b/.test(n)) specs.structure.add('khong_bu_ap');
  if (/\bwifi\b|\bwi fi\b/.test(n)) specs.structure.add('wifi');
  if (/\bbluetooth\b/.test(n)) specs.structure.add('bluetooth');
  if (/\b4g\b/.test(n)) specs.structure.add('4g');
  if (/\blora(?:wan)?\b/.test(n)) specs.structure.add('lora');

  for (const m of n.matchAll(/\b(?:dai\s+)?(\d{2,4})\s?(?:m|met|mcuon)\b/g)) {
    const len = Number(m[1]);
    // Tránh nhầm "bán kính 40m / 41m / 46m / 51m" của súng tưới thành chiều dài ống
    const before = n.slice(Math.max(0, m.index - 18), m.index);
    if (!/\b(?:ban kinh|xa|phun xa|tam phun)\s*$/.test(before)) specs.length.add(`${len}m`);
  }

  for (const col of ['den', 'tim', 'xanh', 'do', 'vang', 'cam', 'nau', 'xam', 'trang']) {
    if (new RegExp(`\\b(?:mau\\s+|hong\\s+)?${col}\\b`).test(n)) {
      // Tránh từ tiếng Việt trùng âm ("tự động" ≠ đỏ, "độ" ≠ đỏ, "cam biến" ≠ cam, "vàng"...)
      if (col === 'do' && !/\b(?:mau|hong|bec)\s+do\b/.test(n)) continue;
      if (col === 'cam' && /\bcam\s+(?:bien|ket|dat|goc)\b/.test(n)) continue;
      if (col === 'den' && /\btu\s+\d+\s+den\b/.test(n)) continue;
      specs.color.add(col);
    }
  }
  return specs;
}

function trigrams(s) {
  const t = new Set();
  const x = `  ${s} `;
  for (let i = 0; i < x.length - 2; i++) t.add(x.slice(i, i + 3));
  return t;
}

export function prepare(p) {
  if (p._n && p._tech) return p;
  const n = normalizeName(p.name);
  const full = p.desc ? normalizeName(`${p.name} ${p.desc}`) : n;
  const tech = extractTechSpecs(n);
  if (/\b(?:hong phu|hong hoa tien|hoa tien|3 hong|4 hong|4 tia)\b/.test(full)) tech.nozzle = 'aux';
  else if (/\b(?:2 hong|2 tia)\b/.test(full)) tech.nozzle = '2h';
  const radMatches = [...full.matchAll(/\b(?:ban kinh|tam phun|phun xa|xa)(?:\s+tuoi|\s+phun)?(?:\s+lon)?[^0-9]{0,30}(?:\d+(?:\.\d+)?\s*(?:-|den|toi)\s*)?(\d{2})\s*(?:m|met)\b/g)];
  if (radMatches.length) tech.radius = Math.max(...radMatches.map((m) => Number(m[1])));
  tech.isCannon = /\bsung tuoi\b/.test(n) || (tech.radius >= 20 && /\b(?:bec|sung|hong|tia)\b/.test(n));
  return {
    ...p,
    _n: n,
    // Ưu tiên thương hiệu ghi trực tiếp trong tên SP trước (tránh trường hợp cột Vendor trên web gắn nhầm)
    _brand: detectBrand(p.name) || detectBrand(p.brand || ''),
    _models: extractModels(n, p.name),
    _sizes: extractSizes(n),
    _tech: tech,
    _tri: trigrams(n)
  };
}

const inter = (a, b) => { let c = 0; for (const x of a) if (b.has(x)) c++; return c; };
const jaccard = (a, b) => (a.size + b.size === 0 ? 0 : inter(a, b) / (a.size + b.size - inter(a, b)));
const dice = (a, b) => (a.size + b.size === 0 ? 0 : (2 * inter(a, b)) / (a.size + b.size));
export const sameSet = (a, b) => a.size === b.size && inter(a, b) === a.size;

// Điểm giống nhau 0..1
export function similarity(a, b) {
  const hasModels = a._models.size + b._models.size > 0;
  let s = hasModels ? 0.45 * jaccard(a._models, b._models) + 0.4 * dice(a._tri, b._tri) : 0.85 * dice(a._tri, b._tri);
  if (a._brand && a._brand === b._brand) s += 0.15;
  if (a._sizes.size && b._sizes.size) s += inter(a._sizes, b._sizes) ? 0.1 : -0.15;
  const na = a._tech?.nozzle;
  const nb = b._tech?.nozzle;
  if (na && nb) s += na === nb ? 0.18 : -0.2;
  if (a._tech?.isCannon && b._tech?.isCannon && a._tech.radius && b._tech.radius) {
    const diff = Math.abs(a._tech.radius - b._tech.radius);
    if (diff <= 5) s += 0.22;
    else if (diff > 12) s -= 0.2;
  }
  return Math.max(0, Math.min(1, s));
}

// Quy cách 2 bên có mâu thuẫn không (cùng nhóm thông số o:/x:/l: mà khác giá trị)
const SIZE_KINDS = ['o', 'x', 'l'];
export function sizesCompatible(a, b) {
  for (const k of SIZE_KINDS) {
    const x = [...a._sizes].filter((v) => v.startsWith(`${k}:`));
    const y = [...b._sizes].filter((v) => v.startsWith(`${k}:`));
    if (x.length && y.length && !x.some((v) => y.includes(v))) return false;
  }
  return true;
}

// Kiểm tra xung đột đặc điểm kỹ thuật & cấu tạo
export function techCompatible(a, b) {
  const ta = a._tech || extractTechSpecs(a._n);
  const tb = b._tech || extractTechSpecs(b._n);
  for (const field of ['zones', 'power', 'material', 'length', 'color']) {
    const x = ta[field];
    const y = tb[field];
    if (x.size && y.size && inter(x, y) === 0) return { ok: false, reason: `khác ${field}` };
  }
  // Xung đột cấu tạo đối lập trực tiếp
  const sa = ta.structure;
  const sb = tb.structure;
  const conflicts = [
    ['loc_dia', 'loc_luoi', 'khác cấu tạo lọc (đĩa ≠ lưới/màng)'],
    ['bu_ap', 'khong_bu_ap', 'khác cơ cấu bù áp'],
    ['ren_ngoai', 'ren_trong', 'khác kiểu ren (ngoài ≠ trong)'],
    ['wifi', 'bluetooth', 'khác chuẩn kết nối (Wifi ≠ Bluetooth)'],
    ['4g', 'lora', 'khác chuẩn kết nối (4G ≠ LoRa)']
  ];
  for (const [c1, c2, msg] of conflicts) {
    if ((sa.has(c1) && sb.has(c2)) || (sa.has(c2) && sb.has(c1))) return { ok: false, reason: msg };
  }
  if (sa.has('mat_bich') !== sb.has('mat_bich') && (sa.has('mat_bich') || sb.has('mat_bich'))) {
    // Nếu 1 bên ghi rõ mặt bích còn bên kia ghi ren
    if (sa.has('ren_ngoai') || sa.has('ren_trong') || sb.has('ren_ngoai') || sb.has('ren_trong')) {
      return { ok: false, reason: 'khác kết nối (mặt bích ≠ ren)' };
    }
  }
  return { ok: true, reason: '' };
}

export function sizesOneSided(a, b) {
  return !sameSet(a._sizes, b._sizes);
}

// Giống hệt chắc chắn bằng luật (dùng cho selftest / khi không có AI):
// - Không lệch phụ kiện
// - Cùng bộ mã model nhà sản xuất (≥ 3 ký tự chữ + số)
// - Cùng thương hiệu (thương hiệu riêng bắt buộc cả 2 bên cùng ghi)
// - Cùng quy cách kích cỡ & không xung đột cấu tạo kỹ thuật
export function isExactModel(a, b) {
  const headA = a._n.split(' ')[0];
  const headB = b._n.split(' ')[0];
  if (headA !== headB && (ACCESSORY_HEAD.has(headA) || ACCESSORY_HEAD.has(headB))) return false;
  if (a._models.size === 0 || !sameSet(a._models, b._models)) return false;
  const strongCode = [...a._models].some((m) => !MODIFIERS.has(m) && /[a-z]/.test(m) && /\d/.test(m) && m.length >= 3);
  if (!strongCode) return false;
  if ((a._brand || b._brand) && a._brand !== b._brand) return false;
  if (HOUSE_BRANDS.has(a._brand) || HOUSE_BRANDS.has(b._brand)) {
    if (a._brand !== b._brand) return false;
  }
  if (!sameSet(a._sizes, b._sizes)) return false;
  if (!techCompatible(a, b).ok) return false;
  return similarity(a, b) >= 0.45;
}
