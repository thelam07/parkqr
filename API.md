# PTIT ParkQR – API (bản local)

Chạy: `npm run dev` → http://localhost:3000. Dữ liệu ở `data/` (SQLite `parkqr.db`, ảnh `photos/`). `npm run seed` để tạo lại dữ liệu mẫu.
Tài khoản sinh viên mẫu `B25DCCC000`…`B25DCCC003`, mật khẩu `123456`. PIN trạm cổng/quản lý `2468` (biến môi trường `STAFF_PIN`).

Mọi lỗi trả `{ error: MÃ, message: 'câu tiếng Việt cho người dùng' }` với HTTP 4xx. Token gửi bằng `Authorization: Bearer <token>`.
Ảnh: `GET /api/photos/<tên>?token=<staff token>`. Thời gian là ms (Date.now()). Tiền là số nguyên đồng.

## Đối tượng
- **Me** (sinh viên): `{ id, name, plate, balance, passUntil (0 = không có), inside: null | { sessionId, zone, row, tIn }, fee, passPrice, passDays }`

> `zone` là **khu được gợi ý** lúc vào (khu còn nhiều chỗ nhất); hệ thống không gán chỗ cụ thể. `row` luôn = 0 (giữ để tương thích).
- **Zone**: `{ id: 'T1' | 'T2' | 'T3' | 'TV', name: 'Tầng 1'… 'Bãi thư viện', cap, used, free, other (xe không dùng app), app (xe dùng app đang trong khu) }`

## Công khai
| | |
|---|---|
| `POST /api/login {id, password}` | `{ token, me }` · 401 BAD_LOGIN |
| `POST /api/staff/login {pin}` | `{ token }` · 401 BAD_PIN |
| `GET /api/zones` | `Zone[]` |
| `GET /api/config` | `{ topupAmounts: [20000, 50000, 100000, 200000] }` |

## Sinh viên (token student)
| | |
|---|---|
| `GET /api/me` | Me |
| `GET /api/me/qr` | `{ code, expiresIn (giây còn lại), svg }` – mã đổi mỗi 30 s, chấp nhận thêm 1 chu kỳ |
| `GET /api/me/history` | `[{ id, zone, row, tIn, tOut, fee, pay }]` mới nhất trước (tOut null = đang gửi) |
| `GET /api/me/tx` | `[{ id, t, kind: topup|fee|pass, amount, label }]` |
| `POST /api/me/topup {amount}` | Me · BAD_AMOUNT |
| `POST /api/me/pass {method: 'wallet'|'bank'}` | Me · INSUFFICIENT |

## Trạm cổng & quản lý (token staff)
| | |
|---|---|
| `POST /api/gate/in {code, photo?}` | `{ sessionId, student: Me, zone, row, tIn, photoIn }` · photo = dataURL `image/jpeg` (≤2 MB) · lỗi EXPIRED, INVALID, ALREADY_INSIDE, FULL |
| `POST /api/gate/out {code}` | KIỂM TRA, chưa thu tiền: `{ sessionId, student, zone, row, tIn, photoIn, fee, pay: wallet|pass }` · lỗi EXPIRED, INVALID, NOT_INSIDE, INSUFFICIENT (kèm `student, sessionId, photoIn, zone, row, tIn`) |
| `POST /api/gate/hold {sessionId, note?}` | bảo vệ giữ xe vì không khớp ảnh → ghi nhật ký mức error → `{ ok: true }` |
| `POST /api/gate/confirm {sessionId, cash?, photo?}` | bảo vệ bấm "Cho xe ra": thu tiền → `{ sessionId, student, zone, row, tIn, tOut, fee, pay }` · `cash: true` = thu tiền mặt (sự cố: mất điện thoại, ví không đủ) · ALREADY_OUT |
| `GET /api/admin/stats` | `{ fee, passPrice, hourly: [{h, in, out}×24], count, revenue, cash, passSales, passRevenue, zones, insideCount }` (hôm nay) |
| `GET /api/admin/inside` | `[{ sessionId, studentId, name, plate, zone, row, tIn, photoIn }]` |
| `GET /api/admin/events` | `[{ id, t, level: info|warn|error, kind, studentId, message }]` 50 mới nhất |
| `GET /api/admin/find?q=` | tìm theo MSV / tên / biển số: `[{ id, name, plate, inside }]` |
| `POST /api/admin/zones/:id {other}` | chỉnh số xe không dùng app trong khu → `Zone[]` |
| `GET/POST /api/admin/sim {on}` | bật/tắt mô phỏng xe khác ra vào (đổi số chỗ mỗi 3 s) |

## Realtime (Socket.IO, `io({ auth: { token } })`)
- `zones` → `Zone[]` (mọi người, khi có thay đổi và lúc kết nối)
- `me` → `{ type: 'in' | 'out', ...kết quả gate/in hoặc gate/confirm }` (chỉ tới đúng sinh viên đó)
- `event` → một dòng nhật ký (chỉ staff)

## Frontend dùng chung
`public/shared/api.js`: `PQ.client(role)` → `{ api(method, path, body), login, staffLogin, logout, socket(), photo(name), token, onLogout }`, `PQ.fmt.{money,time,date,dur,pay}`, `PQ.esc` (escape HTML – BẮT BUỘC cho dữ liệu từ server).
