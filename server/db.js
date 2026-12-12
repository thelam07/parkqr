import Database from 'better-sqlite3';
import { join } from 'node:path';
import { DATA } from './config.js';

export const db = new Database(process.env.PARKQR_DB || join(DATA, 'parkqr.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS students (
  id         TEXT PRIMARY KEY,           -- mã sinh viên
  name       TEXT NOT NULL,
  plate      TEXT NOT NULL,              -- biển số xe
  pass_hash  TEXT NOT NULL,
  balance    INTEGER NOT NULL DEFAULT 0, -- đ
  pass_until INTEGER NOT NULL DEFAULT 0  -- ms, 0 = không có vé tháng
);
CREATE TABLE IF NOT EXISTS zones (
  id    TEXT PRIMARY KEY,                -- A, B, C, D
  name  TEXT NOT NULL,
  cap   INTEGER NOT NULL,
  other INTEGER NOT NULL DEFAULT 0       -- xe không dùng app (vé giấy cũ, ước lượng) đang chiếm chỗ
);
CREATE TABLE IF NOT EXISTS sessions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id TEXT NOT NULL REFERENCES students(id),
  zone       TEXT NOT NULL REFERENCES zones(id),
  row_no     INTEGER NOT NULL,
  t_in       INTEGER NOT NULL,
  t_out      INTEGER,
  fee        INTEGER,
  pay        TEXT,                       -- wallet | pass | cash
  photo_in   TEXT,                       -- tên file ảnh lúc vào
  photo_out  TEXT
);
CREATE INDEX IF NOT EXISTS sessions_open ON sessions(student_id) WHERE t_out IS NULL;
CREATE TABLE IF NOT EXISTS tx (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id TEXT NOT NULL REFERENCES students(id),
  t          INTEGER NOT NULL,
  kind       TEXT NOT NULL,              -- topup | fee | pass
  amount     INTEGER NOT NULL,           -- + vào ví, - ra khỏi ví (pass trả qua ngân hàng: 0)
  label      TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  t          INTEGER NOT NULL,
  level      TEXT NOT NULL,              -- info | warn | error
  kind       TEXT NOT NULL,              -- scan_in, scan_out, reject, manual_out, ...
  student_id TEXT,
  message    TEXT NOT NULL
);
`);

export const tx = fn => db.transaction(fn);
