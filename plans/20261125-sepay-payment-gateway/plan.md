# Plan — Tích hợp Cổng Thanh Toán Online SePay (VIP Subscription)

> **Ngày lập:** 2026-11-25
> **Phạm vi:** Backend (`NestJS` + `TypeORM` + `PostgreSQL`) + Frontend (`Next.js App Router` + `next-intl`) + Admin Reconciliation + Cron Jobs + Testing
> **Tài liệu liên quan:** [`docs/modules/07-resources-commerce.md`](../../docs/modules/07-resources-commerce.md), [`docs/modules/resources-commerce/pr-26.md`](../../docs/modules/resources-commerce/pr-26.md)

---

## 1. Bối cảnh & Phân tích hiện trạng Repo

Qua khảo sát codebase hiện tại, luồng nâng cấp VIP đang ở trạng thái **duyệt thủ công sơ khai** và có một số khoảng trống cần xử lý khi chuyển sang thanh toán online tự động qua SePay:

1. **Backend (`backend/src/modules/subscription/`)**:
   - Đã có entity `Subscription` (`subscriptions`, có sẵn `scope: string[]` JSONB từ PR-33 — `[]` = Full VIP) và `VipUpgradeRequest` (`vip_upgrade_requests` — duyệt thủ công).
   - `auth.service.ts` và `user.service.ts` tự động truy vấn bảng `subscriptions` (`status = ACTIVE`, `plan = VIP`) để trả về `user.vipValidUntil` qua `GET /auth/me`. Khi webhook kích hoạt `Subscription`, FE chỉ cần gọi `auth.refresh()` là mở khóa VIP ngay lập tức.
   - **Lỗ hổng & nợ kỹ thuật cần khắc phục**:
     - `VipUpgradeController.create` đang nhận `userId` và `amount` từ client body thay vì lấy `userId` từ JWT và giá từ `SystemConfig`.
     - `AdminSubscriptionService` dùng `mockSendEmail` (`console.log`) thay vì `MailService` thật (`backend/src/modules/mail/mail.service.ts`), và chưa bọc transaction khi kích hoạt VIP.
     - `RevenueService` (`backend/src/modules/admin/services/revenue.service.ts`) đang ước tính doanh thu bằng `count * 9.99 USD` thay vì cộng tổng giao dịch VND thực tế.
     - `seed-system-configs.ts` có `VIP_PRICE_MONTHLY` (`99000`) và `VIP_PRICE_YEARLY` (`990000`), còn thiếu `VIP_PRICE_SIX_MONTHS`.
     - `MaintenanceMiddleware` (`backend/src/modules/config/maintenance.middleware.ts`) đang chặn mọi route `/api/*` khi bảo trì — **cần whitelist endpoint webhook SePay** để không đánh rơi tiền thật.
2. **Frontend (`frontend/src/`)**:
   - `UpgradeVipFeature` (`frontend/src/features/student/upgrade-vip-feature.tsx`) hiện chỉ là form chọn gói + ghi chú gửi `amount: 0`, chưa có bảng giá, chưa hiển thị VietQR và chưa có trạng thái thanh toán realtime.
   - `VipPaywallCard` (`frontend/src/features/ui/components/vip-paywall-card.tsx`) đang link tới `/upgrade-vip` trong khi route thực tế là `/dashboard/upgrade-vip`.
   - `AdminSubscriptionsPage` (`frontend/src/app/[locale]/admin/subscriptions/page.tsx`) mới chỉ quản lý `VipUpgradeRequest` thủ công, chưa có giao diện xem đơn hàng SePay và đối soát giao dịch lỗi.

---

## 2. Lựa chọn phương thức tích hợp SePay (ADR)

SePay cung cấp 2 phương thức tích hợp chính. Plan thiết kế theo **Payment Gateway Provider Strategy** để triển khai **Mode A làm mặc định**, đồng thời mở rộng dễ dàng sang **Mode B** hoặc cổng khác (VNPay/MoMo) về sau:

| Tiêu chí | **Mode A: SePay VietQR + Webhook (Khuyến nghị)** | **Mode B: SePay Payment Gateway (`sepay-pg-node` + IPN)** |
| :--- | :--- | :--- |
| **Trải nghiệm UX** | Quét VietQR động ngay trên trang Checkout, tự động xác nhận sau 3–10 giây, không rời website | Redirect form POST sang trang Hosted Checkout của SePay rồi quay về `success_url` |
| **Chi phí giao dịch** | 0% phí cổng (tiền về thẳng TK ngân hàng cá nhân/doanh nghiệp) | Theo biểu phí merchant PG (hỗ trợ thêm thẻ nếu đăng ký) |
| **Xác thực Callback** | Header `Authorization: Apikey <SEPAY_WEBHOOK_API_KEY>` (hỗ trợ tùy chọn HMAC-SHA256) | Header `x-secret-key` + HMAC signature từ SDK `sepay-pg-node` |
| **Phù hợp với repo** | Tối ưu nhất cho MVP EdTech tại VN, khớp hoàn toàn đặc tả PR-26 | Phù hợp nếu muốn chấp nhận thanh toán thẻ ATM/Visa/Mastercard qua SePay PG |

> **Quyết định mặc định (ADR-1):** Triển khai **Mode A (SePay VietQR + Webhook)** qua interface `PaymentGatewayProvider`. Nếu sau này cần bật **Mode B (`sepay-pg-node`)**, chỉ cần thêm 1 adapter `SepayPgProvider` + endpoint `POST /payments/sepay/ipn` mà không đụng vào schema đơn hàng hay logic kích hoạt VIP.

---

## 3. Luồng thanh toán End-to-End

```mermaid
sequenceDiagram
    actor User as Học viên
    participant FE as Next.js Frontend
    participant BE as NestJS Backend
    participant DB as PostgreSQL
    participant SePay as SePay Server

    User->>FE: Chọn gói VIP (1T / 6T / 1N) & bấm Thanh toán
    FE->>BE: POST /api/v1/payments/orders { plan }
    BE->>DB: Lấy giá từ SystemConfig, tạo PaymentOrder (PENDING, TTL 15p)
    BE-->>FE: { orderCode, amount, expiresAt, qrUrl, bankInfo }
    FE->>User: Hiển thị QR VietQR động + Copy STK/Nội dung CK + Countdown

    loop Polling mỗi 3s (hoặc WebSocket)
        FE->>BE: GET /api/v1/payments/orders/:orderCode/status
        BE-->>FE: { status: "PENDING" }
    end

    User->>SePay: Quét QR & chuyển khoản trên App Ngân hàng
    SePay->>BE: POST /api/v1/payments/sepay/webhook (Authorization: Apikey ...)
    BE->>BE: Verify API Key (timingSafeEqual) & transferType === 'in'
    BE->>DB: Transaction: Insert PaymentTransaction (unique provider_tx_id)
    BE->>DB: Lock PaymentOrder FOR UPDATE, kiểm tra amount, set PAID
    BE->>DB: Kích hoạt/cộng dồn Subscription (plan=VIP, scope=[])
    BE-->>SePay: HTTP 200 { "success": true }
    BE--)User: Gửi email xác nhận VIP (MailService - async)

    FE->>BE: GET /api/v1/payments/orders/:orderCode/status
    BE-->>FE: { status: "PAID", vipExpiresAt }
    FE->>BE: auth.refresh() -> GET /api/v1/auth/me
    FE->>User: Thông báo thành công & mở khóa toàn bộ nội dung VIP
```

---

## 4. Lộ trình triển khai theo từng Phase

| Phase | Nội dung | Phạm vi chính | Trạng thái |
| :--- | :--- | :--- | :--- |
| **Phase 1** | Database Schema, Migration & System Config | `payment_orders`, `payment_transactions`, seed giá & bank config, `.env.example` | ✅ Done |
| **Phase 2** | Shared VIP Activation & Email Service | `SubscriptionActivationService`, `MailService` VIP templates, bỏ `mockSendEmail` | ✅ Done |
| **Phase 3** | Payment Module & Order APIs | `payment/` module, `SepayVietQrProvider`, tạo/xem/hủy đơn, public pricing API | ✅ Done |
| **Phase 4** | SePay Webhook, Bảo mật & Đối soát | `SepayWebhookGuard`, idempotency, row-lock tx, xử lý thiếu tiền/trễ hạn, whitelist `MaintenanceMiddleware` | ✅ Done |
| **Phase 5** | Admin Payment Management, Revenue & Cron Jobs | Admin APIs quản lý đơn & đối soát thủ công, fix `RevenueService`, cron hết hạn đơn & VIP | ✅ Done |
| **Phase 6** | Frontend Checkout Flow (Student) | Refactor `UpgradeVipFeature`, Pricing cards, QR Checkout modal, polling, fix broken link | ✅ Done |
| **Phase 7** | Frontend Admin Dashboard & Settings | Tabs đơn hàng SePay & đối soát trong `/admin/subscriptions`, cấu hình bank/giá ở `/admin/settings`, i18n vi/en | ✅ Done |
| **Phase 8** | Testing, Local Tunnel & Go-Live Checklist | Unit tests (Jest), frontend typecheck, tài liệu hướng dẫn | ✅ Done |

---

## 5. Chi tiết kỹ thuật từng Phase

### Phase 1: Database Schema, Migration & Configuration
- **Tạo Migration mới** (`backend/src/database/migrations/<timestamp>-AddSepayPaymentTables.ts`):
  1. Bảng **`payment_orders`**:
     - `id` (`uuid` PK), `order_code` (`varchar(32)` UNIQUE NOT NULL — format `MTVIP` + 8 ký tự in hoa không dấu, VD: `MTVIP8K3N9P2Q`).
     - `user_id` (`uuid` FK → `users.id`), `plan` (`varchar(20)`: `1_MONTH | 6_MONTHS | 1_YEAR`).
     - `amount` (`int` NOT NULL — VND nguyên), `paid_amount` (`int` DEFAULT `0`), `currency` (`varchar(3)` DEFAULT `'VND'`).
     - `provider` (`varchar(20)` DEFAULT `'SEPAY_VIETQR'`).
     - `status` (`varchar(20)` DEFAULT `'PENDING'`: `PENDING | PAID | UNDERPAID | EXPIRED | CANCELLED | REFUNDED`).
     - `payment_meta` (`jsonb` — snapshot thông tin ngân hàng & QR URL lúc tạo đơn).
     - `subscription_id` (`uuid` nullable FK → `subscriptions.id`).
     - `expires_at` (`timestamptz` NOT NULL), `paid_at` (`timestamptz` nullable), `created_at`, `updated_at`.
     - Indexes: `idx_payment_orders_user_status (user_id, status)`, `idx_payment_orders_status_expires (status, expires_at)`.
  2. Bảng **`payment_transactions`** (sổ cái webhook thô, append-only):
     - `id` (`uuid` PK), `provider` (`varchar(20)`), `provider_tx_id` (`varchar(100)` NOT NULL — SePay `id`).
     - Constraint **UNIQUE `(provider, provider_tx_id)`** đảm bảo idempotency ở tầng DB.
     - `reference_code` (`varchar(100)` nullable — mã FT ngân hàng), `order_id` (`uuid` nullable FK → `payment_orders.id`).
     - `order_code_extracted` (`varchar(50)` nullable), `gateway_bank` (`varchar(50)`), `account_number` (`varchar(50)`).
     - `transfer_type` (`varchar(10)` — `in | out`), `transfer_amount` (`int`), `content` (`text`), `transaction_date` (`timestamptz`).
     - `reconcile_status` (`varchar(20)`: `MATCHED | UNMATCHED | UNDERPAID | OVERPAID | IGNORED | MANUAL_MATCHED`).
     - `raw_payload` (`jsonb`), `processed_at` (`timestamptz`), `created_at`, `updated_at`.
- **Enums mới** (`backend/src/common/enums/payment.enums.ts`):
  - `PaymentProvider`, `PaymentOrderStatus`, `TransactionReconcileStatus`.
- **Cập nhật `seed-system-configs.ts` (Group `COMMERCE`)**:
  - Thêm `VIP_PRICE_SIX_MONTHS` (`499000`), `PAYMENT_ORDER_TTL_MINUTES` (`15`).
  - Thêm thông tin ngân hàng hiển thị: `SEPAY_BANK_CODE` (VD: `MB`, `VCB`), `SEPAY_ACCOUNT_NUMBER`, `SEPAY_ACCOUNT_NAME`, `SEPAY_ORDER_PREFIX` (`MTVIP`).
- **Biến môi trường (`backend/.env.example`)** *(Secrets tuyệt đối không lưu trong DB `system_configs`)*:
  ```env
  # SePay Payment Gateway
  SEPAY_WEBHOOK_API_KEY=change_me_to_sepay_webhook_api_key
  SEPAY_ALLOWED_IPS=
  # Optional Mode B (SePay PG SDK):
  # SEPAY_PG_ENV=sandbox
  # SEPAY_MERCHANT_ID=
  # SEPAY_SECRET_KEY=
  ```

---

### Phase 2: Shared VIP Activation & Mail Service
- **Tạo `SubscriptionActivationService`** (`backend/src/modules/subscription/subscription-activation.service.ts`):
  - Hàm `activateOrExtendFullVip(em: EntityManager, userId: string, plan: VipPackagePlan): Promise<Subscription>`:
    - Chạy trong `EntityManager` của transaction cha (đảm bảo nguyên tử giữa `payment_orders` và `subscriptions`).
    - Lock bản ghi Full VIP của user (`plan = VIP` và `scope = '[]'::jsonb`) bằng `pessimistic_write` để tránh race condition khi webhook hoặc admin bấm song song.
    - Nếu user đang có Full VIP còn hạn (`expiresAt > now`) → cộng dồn `1 / 6 / 12` tháng vào `expiresAt`.
    - Nếu chưa có hoặc đã hết hạn → set `startsAt = now`, `expiresAt = now + months`, `status = ACTIVE`, `scope = []`.
- **Cập nhật `MailService`** (`backend/src/modules/mail/mail.service.ts`):
  - Thêm các template email thương hiệu *Mầm Tre Hoa Ngữ*:
    - `sendVipActivatedEmail(to, fullName, plan, amount, expiresAt, orderCode)`
    - `sendVipUnderpaidEmail(to, fullName, orderCode, paidAmount, remainingAmount)`
    - `sendVipExpiringReminderEmail(to, fullName, expiresAt)`
    - `sendVipExpiredEmail(to, fullName)`
- **Refactor `AdminSubscriptionService`**:
  - Gọi `SubscriptionActivationService` trong `dataSource.transaction(...)` và thay `mockSendEmail` bằng `MailService` thật.
- **Bảo mật `VipUpgradeController`**:
  - Lấy `userId` từ `@CurrentUser('sub')` thay vì tin `dto.userId`.

---

### Phase 3: Payment Module & Student Checkout APIs
Tạo module mới **`backend/src/modules/payment/`** (tách file modular dưới 200 dòng/file theo chuẩn `AGENTS.md`):
```text
backend/src/modules/payment/
├── payment.module.ts
├── entities/
│   ├── payment-order.entity.ts
│   └── payment-transaction.entity.ts
├── dto/
│   ├── create-payment-order.dto.ts
│   ├── sepay-webhook.dto.ts
│   └── admin-payment-query.dto.ts
├── providers/
│   ├── payment-gateway.interface.ts
│   └── sepay-vietqr.provider.ts       # Sinh QR URL https://qr.sepay.vn/img?... & parse webhook
├── guards/
│   └── sepay-webhook.guard.ts         # Xác thực Authorization: Apikey <key> (timingSafeEqual)
├── services/
│   ├── payment-plan.service.ts        # Đọc giá gói từ ConfigCacheService + tính % tiết kiệm
│   ├── payment-order.service.ts       # Tạo/tái sử dụng/truy vấn/hủy đơn
│   ├── sepay-webhook.service.ts       # Xử lý callback, idempotency, kích hoạt VIP
│   ├── admin-payment.service.ts       # Danh sách đơn, giao dịch lỗi, đối soát thủ công
│   └── payment-cron.service.ts        # Hết hạn đơn PENDING & hết hạn/nhắc gia hạn VIP
└── controllers/
    ├── payment.controller.ts          # Student/Public endpoints
    ├── sepay-webhook.controller.ts    # Webhook endpoint (@Public)
    └── admin-payment.controller.ts    # Admin endpoints (@Roles(Role.ADMIN))
```

**Endpoints Student/Public (`PaymentController` — prefix `/api/v1/payments`)**:
| Method | Endpoint | Auth | Mô tả |
| :--- | :--- | :--- | :--- |
| `GET` | `/payments/plans` | `@Public()` | Trả danh sách 3 gói (`1_MONTH`, `6_MONTHS`, `1_YEAR`), giá VND từ `SystemConfig`, % tiết kiệm |
| `POST` | `/payments/orders` | JWT | Tạo đơn thanh toán (server tự tính giá, sinh `orderCode`, trả `qrUrl` + `bankInfo`). Tái sử dụng đơn `PENDING` còn hạn cùng gói nếu chưa hết hạn |
| `GET` | `/payments/orders/my` | JWT | Lịch sử đơn hàng của học viên hiện tại (phân trang) |
| `GET` | `/payments/orders/:orderCode/status` | JWT (Owner) | Kiểm tra trạng thái đơn (`PENDING`, `PAID`, `UNDERPAID`, `EXPIRED`) + `paidAmount` + `vipExpiresAt` (dùng cho polling) |
| `POST` | `/payments/orders/:orderCode/cancel` | JWT (Owner) | Hủy đơn đang `PENDING` nếu user muốn đổi gói |

---

### Phase 4: SePay Webhook, Security & Edge-Case Handling
- **Endpoint**: `POST /api/v1/payments/sepay/webhook`
  - Decorators: `@Public()`, `@UseGuards(SepayWebhookGuard)`, `@HttpCode(HttpStatus.OK)`.
  - Miễn trừ rate-limit quá gắt hoặc đặt throttle riêng hợp lý; **whitelist path `/api/v1/payments/sepay/webhook` trong `MaintenanceMiddleware`**.
- **`SepayWebhookGuard`**:
  - Đọc `req.headers['authorization']`, kiểm tra prefix `Apikey ` và so sánh key với `SEPAY_WEBHOOK_API_KEY` bằng `crypto.timingSafeEqual` (so sánh buffer cùng độ dài, chống timing attack).
  - Nếu `SEPAY_ALLOWED_IPS` được cấu hình → kiểm tra thêm IP nguồn.
  - Sai xác thực → trả `401 Unauthorized` và ghi log cảnh báo bảo mật.
- **Logic xử lý mọi tình huống thực tế (`SepayWebhookService`)**:
  1. **Giao dịch tiền ra (`transferType !== 'in'`)**: Lưu hoặc bỏ qua với `IGNORED`, trả `200 { success: true }`.
  2. **Webhook bắn lặp (Retry / Idempotency)**: Bắt lỗi unique `(provider, provider_tx_id)` (PostgreSQL code `23505`) → trả ngay `200 { success: true }`, tuyệt đối không cộng dồn VIP 2 lần.
  3. **Trích xuất mã đơn**: Ưu tiên `payload.code` (nếu khớp prefix), fallback regex `/MTVIP[A-Z0-9]{8}/i` trên `payload.content` (chuẩn hóa bỏ khoảng trắng/dấu gạch ngang).
  4. **Sai nội dung CK (không tìm thấy đơn)**: Lưu `payment_transactions` với `reconcile_status = UNMATCHED`, trả `200` để SePay không retry vô hạn, hiển thị trong mục "Cần đối soát" cho Admin.
  5. **Chuyển thiếu tiền (`order.paidAmount + transferAmount < order.amount`)**: Cập nhật `order.paidAmount`, đặt `order.status = UNDERPAID`, gửi email báo học viên số tiền còn thiếu (học viên chuyển bù cùng nội dung CK sẽ tự động đủ tiền và kích hoạt VIP!).
  6. **Chuyển đủ hoặc dư tiền (`>= order.amount`)**:
     - Cho phép kích hoạt kể cả khi đơn ở trạng thái `PENDING`, `UNDERPAID` hoặc vừa `EXPIRED` trong vòng 24h (**late-payment grace** — tránh tình trạng tiền đã vào tài khoản mà khách không có VIP).
     - Ghi nhận `reconcile_status = OVERPAID` nếu chuyển dư để Admin biết.
     - Cập nhật `order.status = PAID`, kích hoạt/gia hạn `Subscription` trong cùng transaction.
  7. **Đơn đã `PAID` trước đó mà nhận thêm tiền**: Không cộng VIP lần 2, lưu `reconcile_status = OVERPAID` để Admin hoàn tiền/xử lý.
  8. **Lỗi ngoài ý muốn (DB timeout)**: Rollback transaction, trả `500` để SePay tự động retry theo cơ chế backoff.

---

### Phase 5: Admin Payment APIs, Revenue Fix & Cron Jobs
- **Endpoints Admin (`AdminPaymentController` — prefix `/api/v1/admin/payments`, `@Roles(Role.ADMIN)`)**:
  - `GET /admin/payments/orders`: Danh sách đơn hàng (filter `status`, `plan`, search `orderCode`/email, phân trang).
  - `GET /admin/payments/transactions`: Danh sách giao dịch webhook thô (filter `reconcileStatus`, đặc biệt lọc nhanh `UNMATCHED` / `UNDERPAID`).
  - `POST /admin/payments/transactions/:txId/reconcile`: Admin gán giao dịch `UNMATCHED` vào 1 `orderCode` (hoặc tạo đơn bù cho `userId + plan`) và kích hoạt VIP, ghi `AuditLogService`.
- **Cập nhật `RevenueService` & `AdminSubscriptionService.getStats()`**:
  - Tính doanh thu tháng hiện tại & tháng trước bằng `SUM(paid_amount)` từ `payment_orders` (`status = PAID`) cộng với các `vip_upgrade_requests` thủ công (`status = APPROVED`), thống nhất đơn vị **VND**.
- **Cron Jobs (`PaymentCronService`)**:
  - `@Cron('*/5 * * * *')`: Đánh dấu `EXPIRED` cho `payment_orders` có `status = PENDING` và `expires_at < NOW()`.
  - `@Cron('0 0 * * *')`: Chuyển các `subscriptions` quá hạn (sau `VIP_GRACE_PERIOD_DAYS`) sang `EXPIRED` + gửi email thông báo hết hạn.
  - `@Cron('0 9 * * *')`: Tìm các VIP sắp hết hạn trong 3 ngày tới → gửi email nhắc gia hạn (chống gửi lặp trong cùng kỳ).

---

### Phase 6: Frontend Student Checkout Experience
- **API Client mới**: `frontend/src/lib/api/endpoints/payment.ts` + types trong `frontend/src/lib/api/types.ts`.
- **Refactor `UpgradeVipFeature`** (`frontend/src/features/student/upgrade-vip-feature.tsx`) và tách nhỏ component:
  - `frontend/src/features/payment/components/vip-pricing-cards.tsx`: 3 thẻ gói VIP lấy giá động từ `/payments/plans`, badge "Phổ biến nhất" / "Tiết kiệm X%", hiển thị hạn VIP hiện tại nếu user đã là VIP ("Gia hạn VIP").
  - `frontend/src/features/payment/components/sepay-qr-checkout-modal.tsx`:
    - Hiển thị ảnh QR động (`https://qr.sepay.vn/img?...`) + trạng thái loading/fallback + nút Tải mã QR.
    - Bảng thông tin chuyển khoản có nút **Copy 1 chạm** (Ngân hàng, Số tài khoản, Chủ tài khoản, Số tiền, Nội dung CK nổi bật màu cảnh báo).
    - Đồng hồ đếm ngược 15 phút (`expiresAt`).
    - Polling `/payments/orders/:orderCode/status` mỗi 3 giây:
      - `PENDING`: Indicator "Đang tự động kiểm tra giao dịch..."
      - `UNDERPAID`: Banner cảnh báo đã nhận X đ, cần chuyển thêm Y đ cùng nội dung CK.
      - `PAID`: Gọi `refresh()` từ `useAuth()`, hiện màn hình chúc mừng + hạn VIP mới + nút "Bắt đầu học ngay".
      - `EXPIRED`: Nút "Tạo mã QR mới".
  - `frontend/src/features/payment/components/payment-history-list.tsx`: Lịch sử đơn hàng của học viên (mã đơn, gói, số tiền, trạng thái, nút mở lại QR nếu còn `PENDING`).
- **Fix đường dẫn bị lệch**:
  - Kiểm tra và cập nhật `href="/upgrade-vip"` → `href="/dashboard/upgrade-vip"` trong `vip-paywall-card.tsx` và `vip-lock-modal.tsx` (nếu có).
- **Cấu hình Next.js**: Dùng thẻ `<img>` chuẩn (hoặc thêm `qr.sepay.vn` vào `images.remotePatterns` trong `frontend/next.config.ts`).

---

### Phase 7: Frontend Admin Dashboard, Settings & i18n
- **Cập nhật `/admin/subscriptions`**:
  - Chuyển sang layout 3 tabs:
    1. **Đơn hàng SePay** (bảng `payment_orders` kèm chi tiết giao dịch ngân hàng, filter trạng thái, tìm kiếm theo mã đơn).
    2. **Giao dịch cần đối soát** (`UNMATCHED` / `UNDERPAID` với modal gán đơn/user & kích hoạt VIP).
    3. **Yêu cầu thủ công** (giữ nguyên bảng `VipUpgradeRequest` cũ cho các trường hợp chuyển khoản ngoài luồng).
- **Admin Settings (`/admin/settings`)**:
  - Đảm bảo nhóm cấu hình `COMMERCE` hiển thị đẹp các key mới (`VIP_PRICE_MONTHLY`, `VIP_PRICE_SIX_MONTHS`, `VIP_PRICE_YEARLY`, `SEPAY_BANK_CODE`, `SEPAY_ACCOUNT_NUMBER`, `SEPAY_ACCOUNT_NAME`, `PAYMENT_ORDER_TTL_MINUTES`).
- **Localization (`next-intl`)**:
  - Bổ sung đầy đủ keys trong `frontend/src/messages/vi.json` và `frontend/src/messages/en.json` cho checkout QR, copy, countdown, underpaid, success, history.

---

### Phase 8: Testing, Local Sandbox & Go-Live Checklist
- **Unit Tests (Jest — Backend)**:
  - `sepay-webhook.guard.spec.ts`: API key hợp lệ, sai key, thiếu header, IP whitelist.
  - `sepay-webhook.service.spec.ts`:
    - Thanh toán đủ → tạo mới VIP / cộng dồn VIP đang hoạt động.
    - Webhook trùng lặp (`provider_tx_id` duplicate) → idempotent, không cộng thêm tháng.
    - Chuyển thiếu tiền → `UNDERPAID`, sau đó chuyển bù lần 2 → đủ tiền → `PAID` & kích hoạt VIP.
    - Chuyển sai nội dung → `UNMATCHED`, vẫn trả HTTP 200.
    - Tiền ra (`transferType: 'out'`) → `IGNORED`, trả HTTP 200.
    - Thanh toán trễ sau khi đơn `EXPIRED` < 24h → vẫn kích hoạt VIP.
  - `payment-order.service.spec.ts`: tính giá server-side, tái sử dụng đơn `PENDING`, kiểm tra quyền sở hữu đơn.
- **Test tích hợp Local & Staging**:
  1. Script giả lập webhook (`curl` / Node script) bắn payload chuẩn SePay vào `http://localhost:8000/api/v1/payments/sepay/webhook`.
  2. Chạy tunnel (`cloudflared tunnel` hoặc `ngrok http 8000`) → dán URL `https://<tunnel>/api/v1/payments/sepay/webhook` vào [my.sepay.vn](https://my.sepay.vn) (chọn sự kiện **Có tiền vào**, chứng thực **API Key**).
  3. Tạo đơn test với giá 2,000đ–10,000đ trên môi trường dev, quét QR bằng app ngân hàng thật để verify trọn vẹn vòng đời end-to-end (tiền vào → webhook → DB → email → UI tự nhảy thành công).
- **Production Go-Live Checklist**:
  - Đảm bảo endpoint webhook chạy qua **HTTPS** hợp lệ.
  - Cấu hình `SEPAY_WEBHOOK_API_KEY` mạnh (random ≥ 32 ký tự) trên server và trên SePay Dashboard.
  - Chạy `npm run migration:run` và `npm run seed:configs` (hoặc cập nhật config trong Admin Settings).
  - Bật alert theo dõi bảng `payment_transactions` có `reconcile_status IN ('UNMATCHED', 'UNDERPAID', 'OVERPAID')`.

---

## 6. Rủi ro & Biện pháp giảm thiểu

| Rủi ro | Ảnh hưởng | Giải pháp trong Plan |
| :--- | :--- | :--- |
| SePay gửi lại Webhook nhiều lần khi mạng chậm | Cộng dồn VIP nhiều lần cho 1 giao dịch | Unique constraint `(provider, provider_tx_id)` + `SELECT ... FOR UPDATE` trong transaction |
| User sửa/cắt bớt nội dung chuyển khoản | Không khớp đơn tự động | Prefix ngắn gọn (`MTVIP` + 8 ký tự alphanumeric), regex chịu lỗi khoảng trắng, lưu `UNMATCHED` để Admin đối soát 1 click |
| User chuyển khoản sát giây cuối khi đơn vừa `EXPIRED` | Mất tiền nhưng không có VIP | Chính sách late-payment grace (24h) vẫn kích hoạt VIP tự động nếu khớp `orderCode` và đủ tiền |
| Bật chế độ bảo trì làm chặn Webhook SePay | Mất callback thanh toán thật | Whitelist `/api/v1/payments/sepay/webhook` trong `MaintenanceMiddleware` |
| Client sửa giá gói khi gọi API tạo đơn | Gian lận mua VIP giá 0đ | API tạo đơn chỉ nhận `plan`, giá luôn đọc server-side từ `SystemConfig` |

---

## 7. Câu hỏi cần xác nhận trước khi triển khai

1. **Phương thức SePay**: Bạn muốn dùng **Mode A — SePay VietQR + Webhook** (chuyển khoản QR trực tiếp ngay trên web, 0% phí cổng — *khuyến nghị*) hay **Mode B — SePay Payment Gateway SDK (`sepay-pg-node`)** (redirect sang trang thanh toán SePay + IPN)?
2. **Giá & thời hạn gói VIP mặc định**: Giữ các gói `1_MONTH` (99,000đ), `6_MONTHS` (499,000đ), `1_YEAR` (990,000đ) hay có mức giá / gói khác (ví dụ gói trọn đời, gói theo khóa HSK/YCT)?
3. **Thông báo realtime trên màn hình chờ QR**: Dùng **polling mỗi 3 giây** (đơn giản, ổn định qua mọi proxy/Next rewrite) hay kết hợp thêm **Socket.IO** (repo đã cài sẵn `socket.io`)?
4. **Luồng duyệt thủ công (`VipUpgradeRequest`) cũ**: Bạn muốn **giữ song song** làm phương án dự phòng hay **thay thế hoàn toàn** trên trang học viên bằng SePay?
