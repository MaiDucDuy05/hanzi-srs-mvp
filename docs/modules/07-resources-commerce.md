# Module: Tài liệu & Thương mại (Resources & Commerce)

## 1. Tổng quan Module
Hỗ trợ lưu trữ tài liệu tham khảo (Slide, Đề thi PDF) và luồng thanh toán mua gói VIP thủ công (Chuyển khoản).

## 2. Chi tiết Nghiệp vụ & Tiêu chí nghiệm thu

### **FR-24: Thư viện tài liệu (PPT/PDF)**
**Nghiệp vụ chi tiết:**
* Là kho tài nguyên bổ trợ ngoài lộ trình học chính. Admin hoặc Teacher có thể tải tài liệu lên.
* Phân loại tài liệu thành 2 nhãn: `Free` và `VIP`.

**Tiêu chí nghiệm thu (AC):**
* Định dạng cho phép: `.pdf`, `.ppt`, `.pptx`. Dung lượng max `50MB`.
* Tài liệu `Free`: Ai cũng tải được.
* Tài liệu `VIP`: Nút Download bị khóa với Free User, click vào sẽ popup bảng giá VIP.
* Tính năng bảo mật (Chống chia sẻ link): Khi VIP user click tải, backend trả về một URL tải xuống tạm thời từ AWS S3 (Presigned URL) có hạn sử dụng 15 phút.

### **FR-26: Đăng ký nâng cấp VIP (Tích hợp Cổng thanh toán SePay VietQR)**
**Nghiệp vụ chi tiết:**
* Thanh toán tự động qua chuyển khoản ngân hàng quét mã **VietQR động SePay** (`https://qr.sepay.vn/img`) kết hợp **SePay Webhook** (`POST /api/v1/payments/sepay/webhook` xác thực bằng `Authorization: Apikey <SEPAY_WEBHOOK_API_KEY>`).
* Vẫn duy trì luồng đối soát thủ công cho Admin khi học viên ghi sai nội dung chuyển khoản hoặc chuyển thiếu tiền.

**Tiêu chí nghiệm thu (AC):**
* Giao diện Pricing hiển thị các gói (`1_MONTH`, `6_MONTHS`, `1_YEAR`) lấy giá động từ `system_configs` (`COMMERCE`).
* Khi học viên chọn gói, hệ thống tạo `payment_orders` (`MTVIPxxxxxxxx`, TTL 15 phút) và render mã VietQR kèm nút sao chép nhanh thông tin CK.
* SePay gửi webhook `transferType = in`: hệ thống chống trùng lặp qua `payment_transactions(provider, provider_tx_id)`, khóa dòng đơn hàng (`SELECT ... FOR UPDATE`), kích hoạt/cộng dồn `subscriptions` (`plan = VIP, scope = []`) và gửi email tự động qua `MailService`.
* Frontend tự động polling mỗi 3 giây trên modal QR và gọi `auth.refresh()` mở khóa VIP ngay khi nhận tiền.

### **FR-25: Liên hệ tư vấn học**
**Tiêu chí nghiệm thu (AC):**
* Form nhập: Họ tên, Số điện thoại, Email, Nhu cầu (Mua tài liệu, Đăng ký học online).
* Submit form lưu vào database bảng `leads`.
* Trạng thái mặc định là "Chưa xử lý". Có thể chuyển thành "Đã liên hệ" bởi Admin.
