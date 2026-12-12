import { randomBytes } from 'node:crypto';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DATA = process.env.PARKQR_DATA || join(ROOT, 'data');
mkdirSync(join(DATA, 'photos'), { recursive: true });

// Khoá bí mật của máy chủ: tạo 1 lần, lưu trong data/secret.key (không commit)
const keyFile = join(DATA, 'secret.key');
if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString('hex'));
export const SECRET = process.env.PARKQR_SECRET || readFileSync(keyFile, 'utf8').trim();

export const PORT = +(process.env.PORT || 3000);
export const STAFF_PIN = process.env.STAFF_PIN || '2468';     // PIN trạm cổng / quản lý (demo)
export const FEE = 3000;                // đ / lượt (giá ví dụ)
export const PASS_PRICE = 80000;        // đ / 30 ngày
export const PASS_DAYS = 30;
export const QR_WINDOW = 30;            // giây: mã QR đổi mỗi 30 s
export const QR_GRACE = 1;              // chấp nhận thêm 1 chu kỳ trước (mạng chậm)
export const TOPUP_AMOUNTS = [20000, 50000, 100000, 200000];
export const SESSION_DAYS = 7;          // token đăng nhập sống 7 ngày
