// Kiểm tra nhanh không cần mạng: chuẩn hóa tên, đọc giá, ghép theo luật, xuất Excel mẫu.
import assert from 'node:assert';
import fs from 'node:fs';
import { parsePrice } from '../src/lib/http.js';
import { extractProduct } from '../src/adapters/generic.js';
import { prepare, isExactModel, similarity } from '../src/match/normalize.js';
import { matchAll } from '../src/match/matcher.js';
import { matchStrict } from '../src/match/strict.js';
import { buildWorkbook } from '../src/report/excel.js';

// 1) Đọc giá
assert.equal(parsePrice('1.550.000₫'), 1550000);
assert.equal(parsePrice('1,550,000.00'), 1550000);
assert.equal(parsePrice('1550000.00'), 1550000);
assert.equal(parsePrice('Liên hệ'), null);
assert.equal(parsePrice('1'), null);

// 2) Trang SP có JSON-LD
const html = `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Product","name":"Van điện từ Hunter PGV-101 phi 34","sku":"PGV101","offers":{"@type":"Offer","price":"1100000"}}]}</script></head><body><h1>x</h1></body></html>`;
const ex = extractProduct(html, 'https://a.vn/san-pham/pgv', { id: 'a.vn' });
assert.equal(ex.price, 1100000);
// Haravan: chỉ có meta giá
const html2 = `<meta property="og:title" content="Béc Hunter PGP-04"><meta property="og:price:amount" content="760,000">`;
assert.equal(extractProduct(html2, 'u', { id: 'b' }).price, 760000);

// 3) Ghép theo luật
const a = prepare({ name: 'Van điện từ Hunter PGV-101 phi 34mm 24VAC', site: 'own', id: '1', price: 1000000 });
const b = prepare({ name: 'VAN ĐIỆN TỪ HUNTER 1 INCH (PGV101) phi 34', site: 'c', id: '9', price: 850000 });
const c = prepare({ name: 'Súng tưới Sky 41 Pro', site: 'own', id: '2', price: 1750000 });
const d = prepare({ name: 'Súng tưới Sky 41', site: 'c', id: '8', price: 1550000 });
console.log('model a', [...a._models], 'size', [...a._sizes], '| b', [...b._models], [...b._sizes]);
console.log('sim(a,b)=', similarity(a, b).toFixed(2), ' sim(c,d)=', similarity(c, d).toFixed(2));
assert.ok(!isExactModel(c, d), 'Sky 41 Pro không được coi là giống hệt Sky 41');

const own = [
  { site: 'vietannong.vn', id: '1', name: 'Súng tưới Sky 41 Pro', price: 1750000, url: 'https://vietannong.vn/sky41pro', categories: ['Súng tưới'] },
  { site: 'vietannong.vn', id: '2', name: 'Bộ điều khiển Hunter X-Core 401 4 trạm', price: 4200000, url: 'https://vietannong.vn/xcore401', categories: [] },
  { site: 'igreendecor.vn', id: '3', name: 'Đầu tưới Hunter PGP-04', price: 790000, url: 'https://igreendecor.vn/pgp04', categories: [] }
];
const comp = [
  { site: 'nhabeagri.com', id: 'a', name: 'Súng tưới Sky41 Pro Israel', price: 1550000, url: 'https://nhabeagri.com/x', onSale: true },
  { site: 'congnghetuoi.com', id: 'b', name: 'Tủ điều khiển Hunter 4 cổng X-CORE 401', price: 4500000, url: 'https://congnghetuoi.com/y' },
  { site: 'bancongxanh.com', id: 'c', name: 'Béc tưới Hunter PGP 04', price: 900000, url: 'https://bancongxanh.com/z' },
  { site: 'bancongxanh.com', id: 'd', name: 'Chậu cây ban công', price: 120000, url: 'https://bancongxanh.com/w' }
];
const { pairs, stats } = await matchAll({
  own, competitors: comp,
  siteSegment: { 'nhabeagri.com': 'nong-nghiep', 'congnghetuoi.com': 'ca-hai', 'bancongxanh.com': 'canh-quan' },
  ownSegment: { 'vietannong.vn': 'nong-nghiep', 'igreendecor.vn': 'canh-quan' },
  cache: {}, ai: null
});
console.log('Cặp ghép theo luật:', pairs.map((p) => `${p.own.name} ⇄ ${p.comp.name} [${p.level}]`));
console.log('stats', stats);
assert.ok(pairs.some((p) => p.comp.id === 'a'), 'Sky41 Pro phải ghép được');
assert.ok(pairs.some((p) => p.comp.id === 'c'), 'PGP-04 phải ghép được');

const wb = await buildWorkbook({
  runAt: new Date(),
  siteStatus: [{ id: 'vietannong.vn', own: true, adapter: 'woo', count: 3, priced: 3 }, { id: 'xyz.vn', group: 'Ưu tiên', error: 'HTTP 403' }],
  pairs: pairs.map((p) => ({ ...p, compGroup: 'Ưu tiên' })),
  changes: [{ site: 'nhabeagri.com', name: 'Súng Sky41 Pro', url: 'https://nhabeagri.com/x', oldPrice: 1600000, newPrice: 1550000, oldAt: '2026-11-30' }],
  stats
});
fs.mkdirSync('out', { recursive: true });
await wb.xlsx.writeFile('out/selftest.xlsx');
console.log('OK – đã ghi out/selftest.xlsx');

// 4) Đường AI (giả lập, không gọi API thật): kiểm tra đọc JSON + lưu cache
const fakeAi = {
  model: 'fake',
  client: { messages: { create: async () => ({ content: [{ type: 'text', text: 'Kết quả: [{"i":1,"level":"Tương đương","confidence":0.8,"reason":"Cùng loại van điện từ 1 inch"}]' }] }) } }
};
const cache = {};
const r2 = await matchAll({
  own: [{ site: 'vietannong.vn', id: '5', name: 'Van điện từ Automat 1 inch 24VAC', price: 950000, url: 'u1' }],
  competitors: [{ site: 'congnghetuoi.com', id: 'v', name: 'Van điện từ Metzer 1 inch phi 34', price: 600000, url: 'u2' }],
  siteSegment: { 'congnghetuoi.com': 'ca-hai' }, ownSegment: { 'vietannong.vn': 'nong-nghiep' },
  cache, ai: fakeAi
});
assert.equal(r2.pairs[0]?.level, 'Tương đương');
assert.equal(Object.keys(cache).length, 1);
console.log('AI giả lập OK:', r2.pairs[0].reason, '| cache:', Object.keys(cache));

// 5) Kiểm tra chế độ nghiêm ngặt 100% (matchStrict):
// - Khớp chuẩn phi 34 == 1 inch của cùng hãng Hunter PGV-101
// - Chặn thương hiệu riêng Percent so với hàng không thương hiệu
// - Chặn phụ kiện "Thiết bị bảo vệ của béc AQ206PC" so với "Béc AQ206PC"
// - Chặn xung đột cấu tạo "Lọc đĩa Azud" vs "Lọc màng Azud"
const strictRes = await matchStrict({
  own: [
    { site: 'vietannong.vn', id: 's1', name: 'Van điện từ Hunter PGV-101G phi 34mm 24VAC', price: 950000, url: 'u' },
    { site: 'vietannong.vn', id: 's2', name: 'Béc tưới nhỏ giọt bù áp 8l/h - PERCENT', price: 2450, url: 'u' },
    { site: 'vietannong.vn', id: 's3', name: 'Thiết bị bảo vệ thân cây khi phun của béc AQ206PC - Ấn Độ', price: 1500, url: 'u' },
    { site: 'vietannong.vn', id: 's4', name: 'Lọc đĩa 34mm AZUD Modular 100', price: 327000, url: 'u' }
  ],
  competitors: [
    { site: 'congnghetuoi.com', id: 'c1', name: 'Van điện từ Hunter 1 inch PGV-101 24VAC', price: 890000, url: 'u' },
    { site: 'congnghetuoi.com', id: 'c2', name: 'Đầu tưới nhỏ giọt bù áp 8L/H nhựa nguyên sinh', price: 3000, url: 'u' },
    { site: 'congnghetuoi.com', id: 'c3', name: 'Béc tưới cục bộ bù áp AQ206PC - Ấn Độ', price: 18000, url: 'u' },
    { site: 'congnghetuoi.com', id: 'c4', name: 'Lọc màng Azud Modular 100 cỡ 34mm', price: 340000, url: 'u' }
  ],
  siteSegment: { 'congnghetuoi.com': 'ca-hai' },
  ownSegment: { 'vietannong.vn': 'nong-nghiep' },
  cache: {},
  ai: null
});
assert.equal(strictRes.pairs.length, 1, 'Chỉ duy nhất cặp Hunter PGV-101 phi 34 == 1 inch được phép khớp 100%');
assert.equal(strictRes.pairs[0].own.id, 's1');
console.log('Strict 100% OK:', strictRes.pairs[0].reason, '| đã chặn:', strictRes.stats.rejected);
