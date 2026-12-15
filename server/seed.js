// Dữ liệu mẫu. Chạy: npm run seed  (xoá hết rồi tạo lại)
import { db } from './db.js';
import { hashPassword } from './security.js';

export const DEMO_PASSWORD = '123456';
export const DEMO_STUDENTS = [
  ['B25DCCC000', 'Nguyễn Văn An', '29X1-123.45', 15000],
  ['B25DCCC001', 'Trần Thị Bình', '29Y3-456.78', 50000],
  ['B25DCCC002', 'Lê Minh Châu', '30F5-111.22', 0],
  ['B25DCCC003', 'Phạm Quốc Dũng', '29B2-987.65', 2000],
];
// Nhà xe 3 tầng + bãi riêng cạnh thư viện, tổng ~2.100 chỗ (ước lượng)
const ZONES = [['T1', 'Tầng 1', 600, 520], ['T2', 'Tầng 2', 600, 594], ['T3', 'Tầng 3', 500, 500], ['TV', 'Bãi thư viện', 400, 250]];

export function seed({ reset = false } = {}) {
  if (reset) db.exec('DELETE FROM events; DELETE FROM tx; DELETE FROM sessions; DELETE FROM students; DELETE FROM zones;');
  if (db.prepare('SELECT COUNT(*) n FROM students').get().n) return false;
  const ins = db.prepare('INSERT INTO students (id, name, plate, pass_hash, balance) VALUES (?, ?, ?, ?, ?)');
  const z = db.prepare('INSERT INTO zones (id, name, cap, other) VALUES (?, ?, ?, ?)');
  const t = db.prepare('INSERT INTO tx (student_id, t, kind, amount, label) VALUES (?, ?, ?, ?, ?)');
  const h = hashPassword(DEMO_PASSWORD);
  db.transaction(() => {
    for (const [id, name, plate, bal] of DEMO_STUDENTS) {
      ins.run(id, name, plate, h, bal);
      if (bal) t.run(id, Date.now() - 2 * 864e5, 'topup', bal, 'Nạp tiền từ ngân hàng (giả lập)');
    }
    for (const r of ZONES) z.run(...r);
  })();
  return true;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  seed({ reset: process.argv.includes('--reset') });
  console.log('Đã tạo dữ liệu mẫu. Tài khoản:', DEMO_STUDENTS.map(s => s[0]).join(', '), '· mật khẩu', DEMO_PASSWORD);
}
