// Nghiệp vụ bãi xe: chỗ trống, quét vào/ra, ví, vé tháng, thống kê.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { db, tx } from './db.js';
import { DATA, FEE, PASS_PRICE, PASS_DAYS, TOPUP_AMOUNTS } from './config.js';
import { readQr } from './security.js';

export class AppError extends Error {
  constructor(code, message, status = 400, extra = {}) { super(message); this.code = code; this.status = status; this.extra = extra; }
}
const DAY = 864e5;

const q = {
  student: db.prepare('SELECT id, name, plate, balance, pass_until FROM students WHERE id = ?'),
  open: db.prepare('SELECT * FROM sessions WHERE student_id = ? AND t_out IS NULL'),
  sessionById: db.prepare('SELECT * FROM sessions WHERE id = ?'),
  zones: db.prepare(`SELECT z.id, z.name, z.cap, z.other,
      (SELECT COUNT(*) FROM sessions s WHERE s.zone = z.id AND s.t_out IS NULL) AS app
    FROM zones z ORDER BY z.id`),
  addEvent: db.prepare('INSERT INTO events (t, level, kind, student_id, message) VALUES (?, ?, ?, ?, ?)'),
  addTx: db.prepare('INSERT INTO tx (student_id, t, kind, amount, label) VALUES (?, ?, ?, ?, ?)'),
  setBalance: db.prepare('UPDATE students SET balance = balance + ? WHERE id = ?'),
};

export function event(level, kind, studentId, message) {
  const t = Date.now();
  const r = q.addEvent.run(t, level, kind, studentId ?? null, message);
  return { id: r.lastInsertRowid, t, level, kind, studentId: studentId ?? null, message };
}

/* ---------- đọc ---------- */
export const zoneName = id => (db.prepare('SELECT name FROM zones WHERE id = ?').get(id) || {}).name || id;
export function zones() {
  return q.zones.all().map(z => {
    const used = Math.min(z.cap, z.other + z.app);
    return { id: z.id, name: z.name, cap: z.cap, used, free: z.cap - used, other: z.other, app: z.app };
  });
}
export function student(id) {
  const s = q.student.get(id);
  if (!s) throw new AppError('NO_STUDENT', 'Không tìm thấy sinh viên', 404);
  const open = q.open.get(id);
  return {
    id: s.id, name: s.name, plate: s.plate, balance: s.balance,
    passUntil: s.pass_until > Date.now() ? s.pass_until : 0,
    inside: open ? { sessionId: open.id, zone: open.zone, row: open.row_no, tIn: open.t_in } : null,
    fee: FEE, passPrice: PASS_PRICE, passDays: PASS_DAYS,
  };
}
export const history = (id, limit = 50) => db.prepare(
  'SELECT id, zone, row_no AS row, t_in AS tIn, t_out AS tOut, fee, pay FROM sessions WHERE student_id = ? ORDER BY t_in DESC LIMIT ?').all(id, limit);
export const transactions = (id, limit = 30) => db.prepare(
  'SELECT id, t, kind, amount, label FROM tx WHERE student_id = ? ORDER BY t DESC, id DESC LIMIT ?').all(id, limit);

/* ---------- ví & vé tháng ---------- */
export const topup = tx((id, amount) => {
  amount = +amount;
  if (!TOPUP_AMOUNTS.includes(amount)) throw new AppError('BAD_AMOUNT', 'Mức nạp không hợp lệ');
  student(id);
  q.setBalance.run(amount, id);
  q.addTx.run(id, Date.now(), 'topup', amount, 'Nạp tiền từ ngân hàng (giả lập)');
  return student(id);
});
export const buyPass = tx((id, method) => {
  const s = student(id);
  if (!['wallet', 'bank'].includes(method)) throw new AppError('BAD_METHOD', 'Cách thanh toán không hợp lệ');
  if (method === 'wallet') {
    if (s.balance < PASS_PRICE) throw new AppError('INSUFFICIENT', 'Số dư ví không đủ để mua vé tháng');
    q.setBalance.run(-PASS_PRICE, id);
  }
  const until = Math.max(Date.now(), s.passUntil) + PASS_DAYS * DAY;
  db.prepare('UPDATE students SET pass_until = ? WHERE id = ?').run(until, id);
  q.addTx.run(id, Date.now(), 'pass', method === 'wallet' ? -PASS_PRICE : 0,
    method === 'wallet' ? 'Mua vé tháng (trả bằng ví)' : `Mua vé tháng (ngân hàng ${PASS_PRICE.toLocaleString('vi-VN')}đ)`);
  return student(id);
});

/* ---------- cổng ---------- */
function decode(code) {
  const r = readQr(code);
  if (r.error === 'EXPIRED') throw new AppError('EXPIRED', 'Mã QR đã hết hạn. Mở lại app để lấy mã mới.');
  if (r.error) throw new AppError('INVALID', 'Mã QR không hợp lệ (không phải mã ParkQR hoặc đã bị sửa).');
  const s = q.student.get(r.studentId);
  if (!s) throw new AppError('INVALID', 'Mã QR không thuộc sinh viên nào.');
  return s;
}
function savePhoto(dataUrl, name) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return null;
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > 2_000_000) return null;
  writeFileSync(join(DATA, 'photos', name), buf);
  return name;
}

export const scanIn = tx((code, photo) => {
  const s = decode(code);
  if (q.open.get(s.id)) throw new AppError('ALREADY_INSIDE', `Xe của ${s.name} đang ở trong bãi.`);
  const z = zones().sort((a, b) => b.free - a.free)[0];
  if (!z || z.free <= 0) throw new AppError('FULL', 'Bãi xe đã đầy.');
  const row = 0; // không gán chỗ cụ thể: chỉ gợi ý khu
  const t = Date.now();
  const r = db.prepare('INSERT INTO sessions (student_id, zone, row_no, t_in) VALUES (?, ?, ?, ?)').run(s.id, z.id, row, t);
  const sid = r.lastInsertRowid;
  const file = savePhoto(photo, `${sid}-in.jpg`);
  if (file) db.prepare('UPDATE sessions SET photo_in = ? WHERE id = ?').run(file, sid);
  return { sessionId: sid, student: student(s.id), zone: z.id, row, tIn: t, photoIn: file };
});

// Quét ra: kiểm tra và trả thông tin để bảo vệ đối chiếu ảnh; chưa thu tiền.
export function scanOut(code) {
  const s = decode(code);
  const open = q.open.get(s.id);
  if (!open) throw new AppError('NOT_INSIDE', `${s.name} không có xe nào trong bãi.`);
  const st = student(s.id);
  const pay = st.passUntil ? 'pass' : 'wallet';
  if (pay === 'wallet' && st.balance < FEE)
    throw new AppError('INSUFFICIENT', `Ví còn ${st.balance.toLocaleString('vi-VN')}đ, không đủ ${FEE.toLocaleString('vi-VN')}đ. Nạp thêm trong app rồi quét lại.`, 400, { student: st, sessionId: open.id, photoIn: open.photo_in, zone: open.zone, row: open.row_no, tIn: open.t_in });
  return { sessionId: open.id, student: st, zone: open.zone, row: open.row_no, tIn: open.t_in, photoIn: open.photo_in, fee: pay === 'pass' ? 0 : FEE, pay };
}

// Bảo vệ bấm "Cho xe ra" (pay = cash khi xử lý sự cố: mất điện thoại, ví hết tiền...)
export const confirmOut = tx((sessionId, { cash = false, photo } = {}) => {
  const ses = q.sessionById.get(+sessionId);
  if (!ses) throw new AppError('NO_SESSION', 'Không tìm thấy lượt gửi', 404);
  if (ses.t_out) throw new AppError('ALREADY_OUT', 'Lượt gửi này đã kết thúc.');
  const st = student(ses.student_id);
  let pay = cash ? 'cash' : st.passUntil ? 'pass' : 'wallet', fee = pay === 'pass' ? 0 : FEE;
  if (pay === 'wallet') {
    if (st.balance < FEE) throw new AppError('INSUFFICIENT', 'Ví không đủ tiền.');
    q.setBalance.run(-FEE, st.id);
    q.addTx.run(st.id, Date.now(), 'fee', -FEE, `Gửi xe · ${zoneName(ses.zone)}`);
  }
  const t = Date.now();
  const file = savePhoto(photo, `${ses.id}-out.jpg`);
  db.prepare('UPDATE sessions SET t_out = ?, fee = ?, pay = ?, photo_out = ? WHERE id = ?').run(t, fee, pay, file, ses.id);
  return { sessionId: ses.id, student: student(st.id), zone: ses.zone, row: ses.row_no, tIn: ses.t_in, tOut: t, fee, pay };
});

/* ---------- quản lý ---------- */
export function inside() {
  return db.prepare(`SELECT s.id AS sessionId, s.student_id AS studentId, st.name, st.plate, s.zone, s.row_no AS row, s.t_in AS tIn, s.photo_in AS photoIn
    FROM sessions s JOIN students st ON st.id = s.student_id WHERE s.t_out IS NULL ORDER BY s.t_in DESC`).all();
}
export function stats(dayStart = new Date().setHours(0, 0, 0, 0)) {
  const rows = db.prepare('SELECT t_in, t_out, fee, pay FROM sessions WHERE t_in >= ? OR t_out >= ?').all(dayStart, dayStart);
  const hourly = Array.from({ length: 24 }, (_, h) => ({ h, in: 0, out: 0 }));
  let revenue = 0, cash = 0, count = 0;
  for (const r of rows) {
    if (r.t_in >= dayStart) { hourly[new Date(r.t_in).getHours()].in++; count++; }
    if (r.t_out >= dayStart) {
      hourly[new Date(r.t_out).getHours()].out++;
      if (r.pay === 'cash') cash += r.fee || 0; else revenue += r.fee || 0;
    }
  }
  const passSales = db.prepare("SELECT COUNT(*) n FROM tx WHERE kind = 'pass' AND t >= ?").get(dayStart).n;
  return { fee: FEE, passPrice: PASS_PRICE, hourly, count, revenue, cash, passSales, passRevenue: passSales * PASS_PRICE, zones: zones(), insideCount: inside().length };
}
export const events = (limit = 50) => db.prepare('SELECT id, t, level, kind, student_id AS studentId, message FROM events ORDER BY id DESC LIMIT ?').all(limit);
export function findStudents(term) {
  const like = `%${String(term || '').trim()}%`;
  return db.prepare('SELECT id, name, plate FROM students WHERE id LIKE ? OR name LIKE ? OR plate LIKE ? LIMIT 10').all(like, like, like)
    .map(s => ({ ...s, inside: student(s.id).inside }));
}
export function setOther(zoneId, other) {
  const z = db.prepare('SELECT cap FROM zones WHERE id = ?').get(zoneId);
  if (!z) throw new AppError('NO_ZONE', 'Không có khu này', 404);
  db.prepare('UPDATE zones SET other = ? WHERE id = ?').run(Math.max(0, Math.min(z.cap, Math.round(+other || 0))), zoneId);
  return zones();
}
// Mô phỏng xe không dùng app ra/vào để số chỗ trống thay đổi khi demo
export function simulateTick() {
  const all = db.prepare('SELECT id, cap, other FROM zones').all();
  const z = all[Math.floor(Math.random() * all.length)];
  const d = Math.random() < 0.5 ? -1 : 1;
  const v = Math.max(Math.round(z.cap * 0.3), Math.min(z.cap, z.other + d));
  if (v !== z.other) db.prepare('UPDATE zones SET other = ? WHERE id = ?').run(v, z.id);
  return v !== z.other;
}
