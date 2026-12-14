// Lưu cache ghép SP, giá lần trước, lịch sử chạy vào thư mục data/.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DATA_DIR = fileURLToPath(new URL('../../data/', import.meta.url));

export function load(name, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8')); } catch { return fallback; }
}

export function save(name, data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  // ghi ra file tạm rồi đổi tên → không hỏng file nếu máy tắt giữa chừng
  const file = path.join(DATA_DIR, name);
  fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 1));
  fs.renameSync(file + '.tmp', file);
}
