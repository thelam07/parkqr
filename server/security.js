// Mật khẩu (scrypt), token đăng nhập, và mã QR động ký HMAC.
import { scryptSync, randomBytes, timingSafeEqual, createHmac } from 'node:crypto';
import { SECRET, QR_WINDOW, QR_GRACE, SESSION_DAYS } from './config.js';

export function hashPassword(pw) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(pw, salt, 32).toString('hex');
}
export function checkPassword(pw, stored) {
  const [salt, h] = stored.split(':');
  const a = Buffer.from(h, 'hex'), b = scryptSync(pw, salt, 32);
  return a.length === b.length && timingSafeEqual(a, b);
}

const mac = (s, n = 64) => createHmac('sha256', SECRET).update(s).digest('base64url').slice(0, n);
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Token đăng nhập: "<role>.<sub>.<exp>.<mac>"  role = student | staff
export function signToken(role, sub) {
  const body = `${role}.${sub}.${Date.now() + SESSION_DAYS * 864e5}`;
  return body + '.' + mac('tok|' + body, 43);
}
export function verifyToken(tok) {
  const p = String(tok || '').split('.');
  if (p.length !== 4) return null;
  const [role, sub, exp, m] = p;
  if (!same(m, mac('tok|' + `${role}.${sub}.${exp}`, 43)) || +exp < Date.now()) return null;
  return { role, sub };
}

// Mã QR: "PQ1.<mssv>.<chu kỳ>.<mac>" – đổi mỗi QR_WINDOW giây. Chụp màn hình gửi người khác
// sẽ hết hạn sau ≤ 60 s; sửa mssv thì sai chữ ký.
export const windowNow = (t = Date.now()) => Math.floor(t / 1000 / QR_WINDOW);
export function makeQr(studentId, t = Date.now()) {
  const w = windowNow(t);
  const body = `PQ1.${studentId}.${w}`;
  return { code: body + '.' + mac('qr|' + body, 16), expiresIn: QR_WINDOW - Math.floor(t / 1000) % QR_WINDOW };
}
// trả về { studentId } hoặc { error: 'INVALID' | 'EXPIRED' }
export function readQr(code, t = Date.now()) {
  const p = String(code || '').trim().split('.');
  if (p.length !== 4 || p[0] !== 'PQ1') return { error: 'INVALID' };
  const [, id, w, m] = p;
  if (!same(m, mac('qr|' + `PQ1.${id}.${w}`, 16))) return { error: 'INVALID' };
  const age = windowNow(t) - +w;
  if (age < 0 || age > QR_GRACE) return { error: 'EXPIRED' };
  return { studentId: id };
}
