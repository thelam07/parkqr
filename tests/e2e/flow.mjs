// Kiểm thử đầu-cuối 3 trang cùng lúc: node tests/e2e/flow.mjs <thư mục ảnh>
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PW || '/home/lam/work/travellog/client/node_modules/playwright');
process.env.PARKQR_DATA = mkdtempSync(join(tmpdir(), 'parkqr-e2e-'));
const { createApp } = await import('../../server/index.js');
const OUT = process.argv[2] || 'shots'; mkdirSync(OUT, { recursive: true });
const { server, stopSim } = createApp();
await new Promise(r => server.listen(0, r));
const B = 'http://localhost:' + server.address().port;
const b = await chromium.launch({ executablePath: '/opt/google/chrome/chrome', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const errs = [];
const page = async (vp, path) => { const p = await (await b.newContext({ viewport: vp })).newPage(); p.on('pageerror', e => errs.push(path + ': ' + e.message)); await p.goto(B + path); return p; };
const shot = (p, n) => p.screenshot({ path: join(OUT, n + '.png') });
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '-', e.message.split('\n')[0]); errs.push(name); } };

const phone = await page({ width: 390, height: 844 }, '/app/');
const gate = await page({ width: 1280, height: 800 }, '/gate/');
const admin = await page({ width: 1280, height: 800 }, '/admin/');
await step('SV đăng nhập', async () => {
  await phone.locator('input').first().fill('B25DCCC000');
  await phone.locator('input[type=password]').fill('123456');
  await phone.locator('input[type=password]').press('Enter');
  await phone.getByText(/Mã gửi xe của bạn/).first().waitFor({ timeout: 8000 });
});
for (const p of [gate, admin]) await step('PIN ' + (p === gate ? 'cổng' : 'quản lý'), async () => {
  await p.locator('input').first().fill('2468'); await p.locator('input').first().press('Enter'); await p.waitForTimeout(1500);
});
await shot(phone, '1-phone-qr'); await shot(gate, '1-gate'); await shot(admin, '1-admin');
const code = await phone.evaluate(async () => (await fetch('/api/me/qr', { headers: { authorization: 'Bearer ' + localStorage.getItem('parkqr-token-student') } }).then(r => r.json())).code);
const manual = async c => { const i = gate.locator('#code'); await i.fill(c); await i.press('Enter'); };
await step('cổng VÀO → điện thoại tự báo', async () => {
  await gate.locator('[data-mode=in]:visible').first().click().catch(() => {});
  await gate.waitForTimeout(2500);   // chờ camera chạy để chụp được ảnh xe
  await manual(code);
  await phone.getByText(/Đã gửi xe/).first().waitFor({ timeout: 5000 });
});
await shot(gate, '2-gate-in'); await shot(phone, '2-phone-in'); await gate.waitForTimeout(800); await shot(admin, '2-admin');
await step('cổng RA → đối chiếu → cho ra → điện thoại báo tạm biệt', async () => {
  await gate.waitForTimeout(4500);
  await gate.locator('[data-mode=out]:visible').first().click();
  await manual(code);
  await gate.getByText(/Cho xe ra/).first().waitFor({ timeout: 5000 });
  if (await gate.getByText('Không có ảnh lúc vào').count()) throw new Error('thiếu ảnh lúc vào');
  await shot(gate, '3-gate-check');
  await gate.getByText(/Cho xe ra/).first().click();
  await phone.getByText(/Tạm biệt/).first().waitFor({ timeout: 5000 });
});
await shot(gate, '3-gate-out'); await shot(phone, '3-phone-out');
await admin.waitForTimeout(1200); await shot(admin, '3-admin');
console.log('Lỗi JS:', errs.length ? errs : 'không có');
await b.close(); stopSim(); server.close(); process.exit(errs.length ? 1 : 0);
