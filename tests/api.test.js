// Test API: node --test tests/   (dùng thư mục dữ liệu tạm, không đụng data/ thật)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.PARKQR_DATA = mkdtempSync(join(tmpdir(), 'parkqr-test-'));
const { createApp } = await import('../server/index.js');
const { makeQr } = await import('../server/security.js');
const { QR_WINDOW, FEE, PASS_PRICE } = await import('../server/config.js');

let srv, base, stopSim, staff;
const call = async (method, path, body, token) => {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const login = async id => (await call('POST', '/api/login', { id, password: '123456' })).body.token;
const qr = async tok => (await call('GET', '/api/me/qr', null, tok)).body.code;

before(async () => {
  const a = createApp(); srv = a.server; stopSim = a.stopSim;
  await new Promise(r => srv.listen(0, r));
  base = 'http://localhost:' + srv.address().port;
  staff = (await call('POST', '/api/staff/login', { pin: '2468' })).body.token;
});
after(() => { stopSim(); srv.close(); });

test('đăng nhập: đúng/sai mật khẩu, mã SV không phân biệt hoa thường', async () => {
  assert.equal((await call('POST', '/api/login', { id: 'B25DCCC000', password: 'sai' })).status, 401);
  const r = await call('POST', '/api/login', { id: 'b25dccc000', password: '123456' });
  assert.equal(r.status, 200);
  assert.equal(r.body.me.name, 'Nguyễn Văn An');
});

test('API cần token; PIN sai bị từ chối', async () => {
  assert.equal((await call('GET', '/api/me')).status, 401);
  assert.equal((await call('POST', '/api/staff/login', { pin: '0000' })).status, 401);
  const tok = await login('B25DCCC000');
  assert.equal((await call('GET', '/api/admin/stats', null, tok)).status, 401, 'token sinh viên không vào được trang quản lý');
});

test('mã QR: hợp lệ, hết hạn, bị sửa', async () => {
  const tok = await login('B25DCCC001');
  const r = await call('GET', '/api/me/qr', null, tok);
  assert.match(r.body.code, /^PQ1\.B25DCCC001\.\d+\.[\w-]{16}$/);
  assert.match(r.body.svg, /^<svg/);
  const old = makeQr('B25DCCC001', Date.now() - 3 * QR_WINDOW * 1000).code;
  assert.equal((await call('POST', '/api/gate/in', { code: old }, staff)).body.error, 'EXPIRED');
  const forged = r.body.code.replace('B25DCCC001', 'B25DCCC002');
  assert.equal((await call('POST', '/api/gate/in', { code: forged }, staff)).body.error, 'INVALID');
  assert.equal((await call('POST', '/api/gate/in', { code: 'hello' }, staff)).body.error, 'INVALID');
});

test('luồng đầy đủ: vào → không vào lại được → ra trừ ví → lịch sử', async () => {
  const tok = await login('B25DCCC001');
  const before = (await call('GET', '/api/me', null, tok)).body;
  const zonesBefore = (await call('GET', '/api/zones')).body;
  const inn = await call('POST', '/api/gate/in', { code: await qr(tok) }, staff);
  assert.equal(inn.status, 200);
  const best = zonesBefore.reduce((a, b) => (b.free > a.free ? b : a));
  assert.equal(inn.body.zone, best.id, 'chọn khu còn nhiều chỗ nhất');
  const zAfter = (await call('GET', '/api/zones')).body.find(z => z.id === best.id);
  assert.equal(zAfter.free, best.free - 1);
  assert.equal((await call('POST', '/api/gate/in', { code: await qr(tok) }, staff)).body.error, 'ALREADY_INSIDE');
  assert.equal((await call('GET', '/api/me', null, tok)).body.inside.zone, best.id);

  const out = await call('POST', '/api/gate/out', { code: await qr(tok) }, staff);
  assert.equal(out.body.pay, 'wallet');
  assert.equal(out.body.fee, FEE);
  const done = await call('POST', '/api/gate/confirm', { sessionId: out.body.sessionId }, staff);
  assert.equal(done.status, 200);
  assert.equal(done.body.student.balance, before.balance - FEE);
  assert.equal(done.body.student.inside, null);
  assert.equal((await call('POST', '/api/gate/confirm', { sessionId: out.body.sessionId }, staff)).body.error, 'ALREADY_OUT');
  const hist = (await call('GET', '/api/me/history', null, tok)).body;
  assert.equal(hist[0].fee, FEE);
  const txs = (await call('GET', '/api/me/tx', null, tok)).body;
  assert.equal(txs[0].amount, -FEE);
});

test('ví không đủ → từ chối ra; bảo vệ thu tiền mặt được', async () => {
  const tok = await login('B25DCCC003'); // số dư 2.000đ
  await call('POST', '/api/gate/in', { code: await qr(tok) }, staff);
  const out = await call('POST', '/api/gate/out', { code: await qr(tok) }, staff);
  assert.equal(out.body.error, 'INSUFFICIENT');
  const sid = (await call('GET', '/api/me', null, tok)).body.inside.sessionId;
  const cash = await call('POST', '/api/gate/confirm', { sessionId: sid, cash: true }, staff);
  assert.equal(cash.body.pay, 'cash');
  assert.equal(cash.body.student.balance, 2000, 'trả tiền mặt không trừ ví');
});

test('nạp tiền và vé tháng: ra không mất phí', async () => {
  const tok = await login('B25DCCC002'); // 0đ
  assert.equal((await call('POST', '/api/me/topup', { amount: 12345 }, tok)).body.error, 'BAD_AMOUNT');
  assert.equal((await call('POST', '/api/me/pass', { method: 'wallet' }, tok)).body.error, 'INSUFFICIENT');
  const t = await call('POST', '/api/me/topup', { amount: 100000 }, tok);
  assert.equal(t.body.balance, 100000);
  const p = await call('POST', '/api/me/pass', { method: 'wallet' }, tok);
  assert.equal(p.body.balance, 100000 - PASS_PRICE);
  assert.ok(p.body.passUntil > Date.now() + 29 * 864e5);
  await call('POST', '/api/gate/in', { code: await qr(tok) }, staff);
  const out = await call('POST', '/api/gate/out', { code: await qr(tok) }, staff);
  assert.equal(out.body.pay, 'pass');
  const done = await call('POST', '/api/gate/confirm', { sessionId: out.body.sessionId }, staff);
  assert.equal(done.body.fee, 0);
  assert.equal(done.body.student.balance, 100000 - PASS_PRICE);
});

test('quản lý: thống kê, xe trong bãi, tìm SV, nhật ký, chỉnh khu', async () => {
  const s = (await call('GET', '/api/admin/stats', null, staff)).body;
  assert.equal(s.hourly.length, 24);
  assert.ok(s.count >= 3);
  assert.ok(s.revenue >= FEE && s.cash >= FEE);
  assert.ok(Array.isArray((await call('GET', '/api/admin/inside', null, staff)).body));
  assert.equal((await call('GET', '/api/admin/find?q=29X1', null, staff)).body[0].id, 'B25DCCC000');
  const ev = (await call('GET', '/api/admin/events', null, staff)).body;
  assert.ok(ev.some(e => e.kind === 'scan_in') && ev.some(e => e.kind === 'reject'));
  const z = (await call('POST', '/api/admin/zones/T3', { other: 10 }, staff)).body.find(z => z.id === 'T3');
  assert.equal(z.used, 10);
});
