# PTIT ParkQR

Gửi xe máy bằng mã QR cho sinh viên Học viện: không cần vé thẻ, không tiền mặt, biết trước chỗ trống.
Bản chạy local để demo (Node.js + Express + SQLite + Socket.IO). Thanh toán là **giả lập**.

## Chạy
```bash
npm install
npm run dev          # http://localhost:3000
```
| Trang | Địa chỉ | Dùng trên |
|---|---|---|
| App sinh viên | `/app/` | điện thoại (cùng wifi: `http://<IP laptop>:3000/app/`, IP in ra khi chạy) |
| Trạm cổng | `/gate/` | laptop có webcam, **mở bằng `localhost`** (trình duyệt chỉ cho dùng camera trên localhost/HTTPS) |
| Quản lý | `/admin/` | laptop |

Tài khoản mẫu: `B25DCCC000` … `B25DCCC003`, mật khẩu `123456` (B25DCCC003 chỉ có 2.000đ để thử ví không đủ). PIN trạm cổng/quản lý: `2468`.
`npm run seed` xoá dữ liệu và tạo lại. `npm test` chạy test API.

## Kịch bản demo
1. Điện thoại đăng nhập app → tab **Mã QR**.
2. Laptop mở **Trạm cổng** chế độ VÀO, đưa mã vào webcam → cổng báo "Mời vào · Gợi ý: Bãi thư viện" (chỉ gợi ý khu, không gán chỗ), điện thoại tự hiện "Đã gửi xe".
3. Tab **Chỗ trống** trên điện thoại: số chỗ đổi ngay; bật "Mô phỏng" ở trang quản lý để thấy số liệu chạy.
4. Cổng chế độ RA, quét lại → bảo vệ so ảnh lúc vào với xe thật → "Cho xe ra" → ví tự trừ 3.000đ, điện thoại báo "Tạm biệt".
5. Thử sự cố: SV `B25DCCC003` ví không đủ → cổng từ chối → bảo vệ thu tiền mặt.

## Cách hoạt động
- **Mã QR động chống gửi hộ:** `PQ1.<MSV>.<chu kỳ 30 s>.<HMAC-SHA256>`. Khoá bí mật chỉ ở máy chủ (`data/secret.key`); mã đổi mỗi 30 giây, hết hạn sau tối đa 60 giây, sửa MSV thì sai chữ ký. Ảnh chụp màn hình gửi cho người khác sẽ không dùng được lâu.
- **Gợi ý khu:** bãi gồm nhà xe 3 tầng + bãi cạnh thư viện (~2.100 chỗ, ước lượng); khi vào, hệ thống gợi ý nơi còn nhiều chỗ nhất, sinh viên tự chọn chỗ để.
- **Camera ở cổng:** đọc QR và chụp ảnh xe lúc vào; lúc ra bảo vệ đối chiếu ảnh.
- **Thanh toán:** quét ra mới trừ tiền (sau khi bảo vệ xác nhận). Vé tháng: không trừ tiền mỗi lượt.
- **Realtime:** Socket.IO đẩy số chỗ trống cho mọi người, đẩy "đã gửi / đã ra" tới đúng điện thoại của sinh viên.

Chi tiết API: [API.md](API.md). Cấu trúc: `server/` (API, nghiệp vụ, CSDL), `public/` (3 trang, không cần build), `tests/`, `data/` (tự tạo, không commit).

## Giới hạn của bản demo
Thanh toán giả lập (chưa nối ngân hàng/VNPay), chưa nhận dạng biển số tự động, số xe "không dùng app" trong mỗi khu là ước lượng nhập tay, đăng nhập dùng tài khoản mẫu chứ chưa nối hệ thống tài khoản của Học viện.
