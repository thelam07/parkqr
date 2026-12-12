import express from 'express';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { Server } from 'socket.io';
import QRCode from 'qrcode';
import { ROOT, DATA, PORT, STAFF_PIN, TOPUP_AMOUNTS } from './config.js';
import { db } from './db.js';
import { checkPassword, signToken, verifyToken, makeQr } from './security.js';
import * as P from './parking.js';
import { seed } from './seed.js';

export function createApp() {
  seed();
  const app = express();
  const server = createServer(app);
  const io = new Server(server);
  app.use(express.json({ limit: '3mb' }));

  /* ---------- realtime ---------- */
  io.use((sock, next) => { sock.user = verifyToken(sock.handshake.auth?.token); next(); });
  io.on('connection', sock => {
    const u = sock.user;
    if (u?.role === 'student') sock.join('s:' + u.sub);
    if (u?.role === 'staff') sock.join('staff');
    sock.emit('zones', P.zones());
  });
  const push = {
    zones: () => io.emit('zones', P.zones()),
    student: (id, type, data) => io.to('s:' + id).emit('me', { type, ...data }),
    staff: ev => io.to('staff').emit('event', ev),
  };
  const log = (level, kind, sid, msg) => push.staff(P.event(level, kind, sid, msg));

  /* ---------- auth ---------- */
  const auth = role => (req, res, next) => {
    const h = req.get('authorization') || '';
    const u = verifyToken(h.startsWith('Bearer ') ? h.slice(7) : req.query.token);
    if (!u || u.role !== role) return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Cần đăng nhập' });
    req.user = u; next();
  };
  const wrap = fn => (req, res) => {
    try { res.json(fn(req, res)); }
    catch (e) {
      if (e instanceof P.AppError) return res.status(e.status).json({ error: e.code, message: e.message, ...e.extra });
      console.error(e); res.status(500).json({ error: 'SERVER', message: 'Lỗi máy chủ' });
    }
  };

  app.post('/api/login', wrap(req => {
    const { id, password } = req.body || {};
    const row = db.prepare('SELECT id, pass_hash FROM students WHERE id = ?').get(String(id || '').trim().toUpperCase());
    if (!row || !checkPassword(String(password || ''), row.pass_hash)) throw new P.AppError('BAD_LOGIN', 'Sai mã sinh viên hoặc mật khẩu', 401);
    return { token: signToken('student', row.id), me: P.student(row.id) };
  }));
  app.post('/api/staff/login', wrap(req => {
    if (String(req.body?.pin || '') !== STAFF_PIN) throw new P.AppError('BAD_PIN', 'Sai mã PIN', 401);
    return { token: signToken('staff', 'gate') };
  }));

  /* ---------- sinh viên ---------- */
  const S = auth('student');
  app.get('/api/config', wrap(() => ({ topupAmounts: TOPUP_AMOUNTS })));
  app.get('/api/zones', wrap(() => P.zones()));
  app.get('/api/me', S, wrap(req => P.student(req.user.sub)));
  app.get('/api/me/history', S, wrap(req => P.history(req.user.sub)));
  app.get('/api/me/tx', S, wrap(req => P.transactions(req.user.sub)));
  app.get('/api/me/qr', S, async (req, res) => {
    const { code, expiresIn } = makeQr(req.user.sub);
    const svg = await QRCode.toString(code, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    res.json({ code, expiresIn, svg });
  });
  app.post('/api/me/topup', S, wrap(req => {
    const me = P.topup(req.user.sub, req.body?.amount);
    log('info', 'topup', me.id, `${me.name} nạp ${(+req.body.amount).toLocaleString('vi-VN')}đ`);
    return me;
  }));
  app.post('/api/me/pass', S, wrap(req => {
    const me = P.buyPass(req.user.sub, req.body?.method);
    log('info', 'pass', me.id, `${me.name} mua vé tháng (${req.body.method === 'wallet' ? 'ví' : 'ngân hàng'})`);
    return me;
  }));

  /* ---------- trạm cổng & quản lý ---------- */
  const G = auth('staff');
  const gateErr = (fn, dir) => req => {
    try { return fn(req); }
    catch (e) {
      if (e instanceof P.AppError) log(e.code === 'INSUFFICIENT' ? 'warn' : 'error', 'reject', e.extra?.student?.id, `Từ chối ${dir}: ${e.message}`);
      throw e;
    }
  };
  app.post('/api/gate/in', G, wrap(gateErr(req => {
    const r = P.scanIn(req.body?.code, req.body?.photo);
    push.zones();
    push.student(r.student.id, 'in', r);
    log('info', 'scan_in', r.student.id, `${r.student.name} (${r.student.plate}) vào Khu ${r.zone} · Hàng ${r.row}`);
    return r;
  }, 'vào')));
  app.post('/api/gate/out', G, wrap(gateErr(req => P.scanOut(req.body?.code), 'ra')));
  app.post('/api/gate/confirm', G, wrap(req => {
    const r = P.confirmOut(req.body?.sessionId, { cash: !!req.body?.cash, photo: req.body?.photo });
    push.zones();
    push.student(r.student.id, 'out', r);
    const how = { pass: 'vé tháng', wallet: `ví −${r.fee.toLocaleString('vi-VN')}đ`, cash: `tiền mặt ${r.fee.toLocaleString('vi-VN')}đ` }[r.pay];
    log(r.pay === 'cash' ? 'warn' : 'info', r.pay === 'cash' ? 'manual_out' : 'scan_out', r.student.id, `${r.student.name} ra khỏi bãi (${how})`);
    return r;
  }));
  app.post('/api/gate/hold', G, wrap(req => {   // bảo vệ thấy xe không khớp ảnh → giữ xe, ghi nhật ký
    const ses = db.prepare('SELECT s.id, s.student_id, st.name, st.plate FROM sessions s JOIN students st ON st.id = s.student_id WHERE s.id = ?').get(+req.body?.sessionId);
    if (!ses) throw new P.AppError('NO_SESSION', 'Không tìm thấy lượt gửi', 404);
    const note = String(req.body?.note || '').slice(0, 200);
    log('error', 'hold', ses.student_id, `Giữ xe ${ses.plate} của ${ses.name}: không khớp ảnh lúc vào${note ? ' – ' + note : ''}`);
    return { ok: true };
  }));
  app.get('/api/admin/stats', G, wrap(() => P.stats()));
  app.get('/api/admin/inside', G, wrap(() => P.inside()));
  app.get('/api/admin/events', G, wrap(() => P.events()));
  app.get('/api/admin/find', G, wrap(req => P.findStudents(req.query.q)));
  app.post('/api/admin/zones/:id', G, wrap(req => { const z = P.setOther(req.params.id, req.body?.other); push.zones(); return z; }));
  let sim = null;
  app.post('/api/admin/sim', G, wrap(req => {
    clearInterval(sim); sim = null;
    if (req.body?.on) sim = setInterval(() => P.simulateTick() && push.zones(), 3000);
    return { on: !!sim };
  }));
  app.get('/api/admin/sim', G, wrap(() => ({ on: !!sim })));
  app.get('/api/photos/:name', G, (req, res) => {
    if (!/^\d+-(in|out)\.jpg$/.test(req.params.name)) return res.status(404).end();
    res.sendFile(join(DATA, 'photos', req.params.name), err => err && res.status(404).end());
  });

  /* ---------- trang tĩnh ---------- */
  app.use('/vendor/html5-qrcode.min.js', express.static(join(ROOT, 'node_modules/html5-qrcode/html5-qrcode.min.js')));
  app.use(express.static(join(ROOT, 'public')));
  app.get('/', (req, res) => res.redirect('/app/'));

  return { app, server, io, stopSim: () => clearInterval(sim) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { server } = createApp();
  server.listen(PORT, () => {
    const ips = Object.values(networkInterfaces()).flat().filter(i => i?.family === 'IPv4' && !i.internal).map(i => i.address);
    console.log(`\nPTIT ParkQR đang chạy:
  App sinh viên : http://localhost:${PORT}/app/   (điện thoại cùng wifi: ${ips.map(ip => `http://${ip}:${PORT}/app/`).join(' , ') || '—'})
  Trạm cổng     : http://localhost:${PORT}/gate/  (PIN ${STAFF_PIN}, dùng webcam – phải mở bằng localhost)
  Quản lý       : http://localhost:${PORT}/admin/ (PIN ${STAFF_PIN})
  Tài khoản SV mẫu: B25DCCC000 … B25DCCC003, mật khẩu 123456\n`);
  });
}
