# Plan — Giới hạn 1 Tài Khoản, 1 Thiết Bị Tại 1 Thời Điểm (Single-Device JWT Session)

> **Ngày lập:** 2026-11-25
> **Phạm vi:** Backend (`NestJS` + `PostgreSQL` + `Redis`) + Frontend (`Next.js 16` `proxy.ts`, `apiFetch`, `AuthProvider`, `LoginForm`, `next-intl` vi/en) + Unit Tests
> **Quyết định kiến trúc đã chốt:**
> - **Độ trễ đá thiết bị cũ:** Đá ngay lập tức ở mọi request API (kiểm tra `sid` qua Redis O(1) + fallback PostgreSQL).
> - **Lưu trữ trạng thái phiên:** PostgreSQL làm nguồn chính (`users` table) + Cache lên Redis (`hanzi-redis`). Không văng toàn hệ thống khi Redis restart; chạy dev local không bật Redis vẫn hoạt động bình thường.
> - **Phạm vi áp dụng:** Học viên (`FREE` / `VIP`) và Giáo viên (`TEACHER`). **Miễn trừ `ADMIN`**.

---

## 1. Phân tích hiện trạng Codebase & Các bẫy kỹ thuật cần xử lý

Qua rà soát module `auth` và frontend hiện tại, có **5 điểm cốt lõi** cần thiết kế khéo để không phát sinh lỗi dây chuyền:

1. **HttpOnly Cookie Architecture (`auth.controller.ts` & `client.ts`)**:
   - Hiện tại hệ thống chỉ có 1 cookie `access_token` sống `7 ngày`, chưa có `refresh_token`.
   - Khi hạ hạn `access_token` xuống **10 phút** và thêm `refresh_token` **7 ngày**, cả hai đều phải đặt trong **HttpOnly Cookie** (`access_token` + `refresh_token`) để giữ nguyên chuẩn chống XSS của dự án.
2. **Next.js Edge/Server Proxy (`frontend/src/proxy.ts`)**:
   - Hiện `proxy.ts` chỉ đọc `access_token` và kiểm tra `exp > Date.now()`. Nếu user để tab nghỉ > 10 phút rồi tải lại `/dashboard`, `access_token` hết hạn sẽ khiến `proxy.ts` đá nhầm về `/login` trước khi client kịp gọi `/auth/refresh`.
   - **Giải pháp:** `proxy.ts` coi phiên còn hợp lệ nếu `access_token` còn hạn **HOẶC** `refresh_token` còn hạn, sau đó `apiFetch` ở client tự động gọi `POST /api/v1/auth/refresh` minh bạch.
3. **Bẫy tự hủy phiên thiết bị mới khi Logout (`auth-context.tsx` → `POST /auth/logout`)**:
   - Khi Thiết bị A bị đá (`401 SESSION_REPLACED`), client Thiết bị A gọi `POST /auth/logout` để xóa cookie HttpOnly trên trình duyệt A.
   - **Nếu `/auth/logout` xóa mù `user:{id}:sid` trên server mà không so khớp `sid`**, Thiết bị A sẽ vô tình xóa luôn `sid` mới của Thiết bị B!
   - **Giải pháp:** `/auth/logout` luôn `clearCookie` cho trình duyệt gọi nó, nhưng **chỉ xóa `sid` / `refresh_jti` trong DB & Redis nếu `token.sid === active_session_id`**.
4. **Bẫy False-Positive `TOKEN_REUSE_DETECTED` khi nhiều request/tab chạy song song**:
   - Khi `access_token` hết hạn sau 10 phút, trang Dashboard có thể bắn 4 API cùng lúc (hoặc mở 2 tab cùng trình duyệt). Nếu cả 4 request cùng gọi `/auth/refresh` với cùng `jti` cũ, 3 request đến sau sẽ bị nhận nhầm là đánh cắp token (`TOKEN_REUSE_DETECTED`).
   - **Giải pháp:** Dùng **Single-Flight Refresh Promise + Web Locks API (`navigator.locks`)** trong `frontend/src/lib/api/client.ts` để tuần tự hóa việc refresh giữa các request và các tab trên cùng trình duyệt.
5. **`HttpExceptionFilter` hiện đang làm mất mã lỗi `code` (`backend/src/common/filters/http-exception.filter.ts`)**:
   - Hiện filter chỉ trả `{ data: null, message, statusCode, ... }`, làm rơi trường `code` khi ném `UnauthorizedException({ code: 'SESSION_REPLACED', message })`.
   - **Giải pháp:** Bổ sung trích xuất và trả về trường `code` (nếu có) trong JSON lỗi để client bắt chính xác `SESSION_REPLACED`, `TOKEN_REUSE_DETECTED`, `TOKEN_EXPIRED`.

---

## 2. Thiết kế Dữ liệu, Redis Keys & Cấu trúc Token

### 2.1. PostgreSQL (Nguồn chính — Bảng `users`)
Vì yêu cầu là **tối đa 1 phiên hợp lệ / tài khoản**, lưu trực tiếp 3 cột trên bảng `users` giúp truy vấn O(1) theo PK `id`, không phát sinh bảng phụ phình dữ liệu:

| Cột mới trên `users` | Kiểu dữ liệu | Mô tả |
| :--- | :--- | :--- |
| `active_session_id` | `varchar(64)`, nullable | `sid` (UUID v4) của thiết bị duy nhất đang hợp lệ |
| `active_refresh_jti` | `varchar(64)`, nullable | `jti` (UUID v4) của refresh token hiện hành (rotation) |
| `session_expires_at` | `timestamptz`, nullable | Thời điểm hết hạn phiên (7 ngày, trượt theo lần refresh) |

### 2.2. Redis Cache (`hanzi-redis` — O(1) Lookup ở mọi request)
Sử dụng `ioredis` kết nối qua `REDIS_URL` (chế độ graceful degradation: nếu Redis mất kết nối hoặc môi trường dev tắt Redis, tự động fallback đọc/ghi trực tiếp PostgreSQL mà không crash request):

```text
user:{id}:sid          -> <active_session_id>    (EX 604800 - 7 ngày)
user:{id}:refresh_jti  -> <active_refresh_jti>   (EX 604800 - 7 ngày)
```

### 2.3. Cấu trúc JWT Claims & HttpOnly Cookies

| Loại Token | Cookie Name | Claims | Hạn JWT (`exp`) | Secret ký |
| :--- | :--- | :--- | :--- | :--- |
| **Access Token** (Student / Teacher) | `access_token` | `{ sub, email, role, sid, type: 'access' }` | **10 phút** (`JWT_ACCESS_TTL=10m`) | `JWT_SECRET` |
| **Refresh Token** (Student / Teacher) | `refresh_token` | `{ sub, email, role, sid, jti, type: 'refresh' }` | **7 ngày** (`JWT_REFRESH_TTL=7d`) | `JWT_REFRESH_SECRET` *(fallback dẫn xuất HMAC từ `JWT_SECRET`)* |
| **Access Token** (`ADMIN` — miễn trừ) | `access_token` | `{ sub, email, role: 'ADMIN', type: 'access' }` | **1 ngày** (`1d`, giữ nguyên) | `JWT_SECRET` |

---

## 3. Sơ đồ luồng hoạt động (Sequence Diagram)

```mermaid
sequenceDiagram
    actor DevA as Thiết bị A (Cũ)
    actor DevB as Thiết bị B (Mới)
    participant FE as Next.js (proxy + apiFetch)
    participant BE as NestJS Auth / Guard
    participant Redis as Redis Cache
    participant DB as PostgreSQL (users)

    DevA->>BE: POST /auth/login
    BE->>DB: Lưu sid_1, jti_1, expires=+7d
    BE->>Redis: SET user:{id}:sid = sid_1, refresh_jti = jti_1
    BE-->>DevA: Set-Cookie access_token(sid_1, 10m) + refresh_token(sid_1, jti_1, 7d)

    DevB->>BE: POST /auth/login (cùng tài khoản)
    BE->>DB: Ghi đè sid_2, jti_2, expires=+7d
    BE->>Redis: Ghi đè user:{id}:sid = sid_2, refresh_jti = jti_2
    BE-->>DevB: Set-Cookie access_token(sid_2, 10m) + refresh_token(sid_2, jti_2, 7d)

    DevA->>BE: Gọi bất kỳ API nào (mang access_token chứa sid_1)
    BE->>Redis: GET user:{id}:sid -> trả về sid_2 (!== sid_1)
    BE-->>DevA: 401 { code: "SESSION_REPLACED", message: "Tài khoản đã đăng nhập ở thiết bị khác" }
    DevA->>BE: POST /auth/logout (xóa cookie trình duyệt A; sid_1 !== sid_2 nên KHÔNG xóa phiên B)
    DevA->>FE: Chuyển hướng /login?reason=session_replaced + Hiện cảnh báo
```

---

## 4. Lộ trình triển khai theo từng Phase

| Phase | Nội dung | Các file tác động chính | Trạng thái |
| :--- | :--- | :--- | :--- |
| **Phase 1** | Database Migration, Dependency `ioredis` & Env Config | `User` entity, migration `AddSingleDeviceSessionColumns`, `backend/package.json`, `.env.example` | ✅ Done |
| **Phase 2** | `RedisSessionStore` + `SessionService` (DB Primary + Redis Cache) | `backend/src/modules/auth/services/redis-session.store.ts`, `session.service.ts` | ✅ Done |
| **Phase 3** | Nâng cấp `AuthService`, `AuthController`, `JwtStrategy` & `HttpExceptionFilter` | `auth.service.ts`, `auth.controller.ts`, `jwt.strategy.ts`, `jwt-auth.guard.ts`, `http-exception.filter.ts`, `admin-users.service.ts` | ✅ Done |
| **Phase 4** | Frontend Silent Refresh, Web Lock, `proxy.ts` & Kick-out UX | `frontend/src/proxy.ts`, `client.ts`, `auth-context.tsx`, `login-form.tsx`, `messages/vi.json`, `messages/en.json` | ✅ Done |
| **Phase 5** | Unit Tests & Kiểm chứng thực tế Docker | `session.service.spec.ts`, `auth.service.spec.ts`, `jwt.strategy.spec.ts`, build & test Docker | ✅ Done |

---

## 5. Chi tiết kỹ thuật từng Phase

### Phase 1: Database Migration & Hạ tầng Redis
1. Cài đặt `ioredis` vào `backend/package.json`.
2. Cập nhật `backend/src/modules/auth/entities/user.entity.ts`:
   - Thêm `activeSessionId` (`select: false`), `activeRefreshJti` (`select: false`), `sessionExpiresAt` (`select: false`) để không bao giờ vô tình serialize ra API response.
3. Tạo migration `backend/src/database/migrations/1790200000000-AddSingleDeviceSessionColumns.ts`:
   - `ALTER TABLE "users" ADD COLUMN "active_session_id" character varying(64), ADD COLUMN "active_refresh_jti" character varying(64), ADD COLUMN "session_expires_at" TIMESTAMP WITH TIME ZONE;`
4. Cập nhật `backend/.env.example`:
   - `REDIS_URL=redis://localhost:6379`
   - `JWT_ACCESS_TTL=10m`
   - `JWT_REFRESH_TTL=7d`
   - `JWT_REFRESH_SECRET=` *(tùy chọn, mặc định dẫn xuất an toàn từ `JWT_SECRET`)*
5. Cập nhật `backend/docker-compose.yml`:
   - Bật `command: ["redis-server", "--appendonly", "yes"]` kèm volume `hanzi_redisdata:/data` cho `hanzi-redis` để bền vững AOF.

---

### Phase 2: `SessionService` (PostgreSQL Source-of-Truth + Redis Cache)
Tạo `backend/src/modules/auth/services/session.service.ts` & `redis-session.store.ts` (< 200 dòng/file):
- **`issueNewSession(userId: string, ttlSeconds = 604800): Promise<{ sid: string; jti: string }>`**:
  - Sinh `sid = randomUUID()`, `jti = randomUUID()`.
  - Ghi đè vào bảng `users` (`active_session_id = sid`, `active_refresh_jti = jti`, `session_expires_at = now + 7d`).
  - Ghi đè lên Redis `user:{id}:sid` và `user:{id}:refresh_jti` với `EX 604800`.
- **`assertValidAccessSession(userId: string, tokenSid?: string): Promise<void>`**:
  - Thiếu `tokenSid` → ném `401 { code: 'SESSION_REPLACED' }`.
  - Đọc `GET user:{id}:sid` trên Redis:
    - Nếu Redis hit: so khớp `cachedSid === tokenSid`. Sai hoặc bằng sentinel `'__REVOKED__'` → ném `401 SESSION_REPLACED`.
    - Nếu Redis miss / lỗi kết nối: đọc `active_session_id, session_expires_at` từ PostgreSQL. Nếu hợp lệ → warm lại Redis cache; nếu null / hết hạn / khác `tokenSid` → ném `401 SESSION_REPLACED`.
- **`rotateRefreshToken(userId: string, tokenSid: string, presentedJti: string, ttlSeconds = 604800): Promise<{ sid: string; jti: string }>`**:
  - Chạy trong `dataSource.transaction` với `SELECT ... FOR UPDATE` trên dòng `users` của `userId`:
    1. Nếu `!user.activeSessionId || user.activeSessionId !== tokenSid` hoặc đã quá `session_expires_at` → ném `401 { code: 'SESSION_REPLACED', message: 'Tài khoản đã đăng nhập ở thiết bị khác.' }`.
    2. Kiểm tra `user.activeRefreshJti === presentedJti`:
       - **Không khớp (`!==`)** → Phát hiện dùng lại refresh token cũ (copy token sang máy khác)! Xóa trắng `active_session_id = null`, `active_refresh_jti = null`, `session_expires_at = null` trong DB + xóa `user:{id}:sid`, `user:{id}:refresh_jti` trên Redis → ném `401 { code: 'TOKEN_REUSE_DETECTED', message: 'Phát hiện phiên đăng nhập bất thường ở nhiều nơi. Vui lòng đăng nhập lại.' }`.
       - **Khớp (`===`)** → Sinh `newJti = randomUUID()`, cập nhật `active_refresh_jti = newJti`, gia hạn `session_expires_at = now + 7d` (sliding session) trong DB + cập nhật Redis → trả `{ sid: tokenSid, jti: newJti }`.
- **`revokeSessionIfMatch(userId: string, callerSid?: string)`** (dùng cho `POST /auth/logout`):
  - Chỉ xóa `active_session_id` & `active_refresh_jti` trong DB + Redis khi `callerSid` khớp với phiên đang active.
- **`revokeAllUserSessions(userId: string)`** (dùng khi Admin khóa tài khoản / đổi role, hoặc user đổi mật khẩu):
  - Xóa ngay phiên trên cả DB & Redis (đặt sentinel/DEL trên Redis) để đá tức thì.

---

### Phase 3: Nâng cấp Endpoints Auth, Guard & Exception Filter
1. **`HttpExceptionFilter`** (`backend/src/common/filters/http-exception.filter.ts`):
   - Khi `exResponse` là object có thuộc tính `code` (string), giữ nguyên trường `code` trong body JSON trả về `{ data: null, code, message, statusCode, timestamp, path }`.
2. **`JwtAuthGuard` & `JwtStrategy`**:
   - Khi `access_token` hết hạn (`TokenExpiredError` trong `handleRequest` của `JwtAuthGuard`), trả `401 { code: 'TOKEN_EXPIRED', message: 'Access token expired' }` để phân biệt rõ với `SESSION_REPLACED`.
   - Trong `JwtStrategy.validate(payload)`:
     - Chặn nếu `payload.type && payload.type !== 'access'`.
     - Kiểm tra trạng thái `BANNED` (trả `code: 'ACCOUNT_BANNED'`).
     - Nếu `payload.role !== Role.ADMIN`: gọi `await this.sessionService.assertValidAccessSession(payload.sub, payload.sid)`.
3. **`AuthService` & `AuthController`**:
   - Áp dụng cấp cặp `{ accessToken, refreshToken, exp }` cho cả 3 luồng đăng nhập:
     - `POST /auth/login`
     - `POST /auth/register/verify-otp`
     - `POST /auth/forgot-password/reset`
   - Khi `PATCH /auth/change-password`: cấp lại `sid` mới và set lại cookie mới cho thiết bị vừa đổi mật khẩu (đồng thời đá thiết bị khác nếu có).
   - **Thêm endpoint mới `@Public() @Post('refresh')`** (`/api/v1/auth/refresh`):
     - Đọc cookie `refresh_token`, verify chữ ký + kiểm tra `payload.type === 'refresh'`.
     - Nếu `role === Role.ADMIN` (miễn trừ) hoặc gọi `rotateRefreshToken(sub, sid, jti)` thành công → ký cặp `access_token` + `refresh_token` mới, gắn vào HttpOnly cookies, trả `{ data: { exp } }`.
     - Nếu lỗi (`SESSION_REPLACED` / `TOKEN_REUSE_DETECTED` / hết hạn) → xóa cả 2 cookies trên response và ném `401` kèm `code` tương ứng.
   - **Cập nhật `POST /auth/logout`**:
     - Giải mã nhẹ (`jwtService.decode` hoặc verify ignoreExpiration) từ cookie `access_token` / `refresh_token` để lấy `{ sub, sid }`, gọi `revokeSessionIfMatch(sub, sid)`, và `clearCookie` cả `access_token` lẫn `refresh_token`.
4. **`AdminUsersService`**:
   - Khi Admin ban user (`banUser`), gọi `sessionService.revokeAllUserSessions(userId)` để đá ngay lập tức mà không chờ cache.

---

### Phase 4: Phía Client (Next.js 16)
1. **`frontend/src/proxy.ts`**:
   - Đọc thêm `refresh_token` cookie.
   - Xác định `authed` từ `access_token` (nếu còn hạn) **hoặc** `refresh_token` (nếu còn hạn, lấy `role` từ payload của token còn hạn). Nhờ đó user quay lại sau > 10 phút không bị văng ở tầng routing, trang tải lên sẽ tự silent-refresh mượt mà.
2. **`frontend/src/lib/api/client.ts`**:
   - Mở rộng `ApiError` thêm trường `code?: string`.
   - Cài đặt cơ chế **Silent Refresh + Single-Flight + Cross-Tab Web Lock (`navigator.locks`)**:
     - Khi gặp `401` trên request có `auth: true`:
       - Nếu `code === 'SESSION_REPLACED' || code === 'TOKEN_REUSE_DETECTED'` → phát sự kiện `hanzi:session-kicked` ngay, **không** gọi refresh.
       - Nếu `code === 'ACCOUNT_BANNED'` → giữ cảnh báo khóa tài khoản và phát `hanzi:unauthorized`.
       - Các `401` còn lại (`TOKEN_EXPIRED` hoặc vừa hết cookie `access_token`) → vào hàm `tryRefreshSession()` được bọc bởi `refreshInFlight` & `navigator.locks?.request('hanzi-auth-refresh', ...)`:
         - Nếu refresh trả `200` → tự động gọi lại đúng request vừa bị `401` (1 lần duy nhất) và trả dữ liệu bình thường cho UI (học viên đang làm bài kiểm tra / học từ vựng hoàn toàn không bị gián đoạn!).
         - Nếu refresh trả `401` kèm `SESSION_REPLACED` / `TOKEN_REUSE_DETECTED` → phát `hanzi:session-kicked`.
         - Nếu refresh thất bại vì hết hạn 7 ngày → phát `hanzi:unauthorized`.
3. **`frontend/src/lib/auth/auth-context.tsx` & `login-form.tsx`**:
   - Gỡ bỏ `setupAuthTimer(exp)` cũ (vì trước đây timer đó tự logout cứng khi `access_token` hết hạn; nay đã có silent refresh 7 ngày).
   - Lắng nghe `hanzi:session-kicked` (có cờ chống lặp khi nhiều API fail cùng lúc):
     - Xóa `user`, gọi `authApi.logout()` để dọn cookie trình duyệt cũ, chuyển hướng sang `/login?reason=session_replaced` (hoặc `token_reuse`).
   - Trên `LoginForm` (`frontend/src/features/auth/components/login-form.tsx`):
     - Đọc query `reason=session_replaced | token_reuse` và hiển thị hộp cảnh báo nổi bật màu hổ phách/đỏ:
       - *"Tài khoản của bạn đã được đăng nhập ở một thiết bị khác. Vui lòng đăng nhập lại nếu đó là bạn."* (đa ngôn ngữ `vi` / `en`).

---

## 6. Kịch bản Kiểm thử (Test Cases)

| # | Kịch bản | Kết quả kỳ vọng |
| :--- | :--- | :--- |
| 1 | Học viên đăng nhập trên Chrome (Thiết bị A), sau đó đăng nhập cùng tài khoản trên Edge/Incognito (Thiết bị B) | Thiết bị B vào học bình thường. Thiết bị A bấm sang trang/API bất kỳ nhận ngay `401 SESSION_REPLACED`, hiện thông báo *"Tài khoản đã đăng nhập ở thiết bị khác"* và về `/login` |
| 2 | Thiết bị A bị đá và gọi `POST /auth/logout` | Cookie trên Thiết bị A bị xóa, nhưng phiên của Thiết bị B **vẫn hoạt động bình thường** |
| 3 | Sau 10 phút `access_token` hết hạn trên Thiết bị B (đang làm bài tập) | `apiFetch` tự gọi `POST /auth/refresh`, xoay vòng `jti` mới, retry API thành công không gián đoạn |
| 4 | Copy cookie `refresh_token` sang máy khác và cả 2 máy cùng gọi `/auth/refresh` | Máy dùng lại `jti` cũ khiến server phát hiện mismatch → xóa sạch `sid`, trả `401 TOKEN_REUSE_DETECTED`, đá cả phiên bị lộ |
| 5 | Mở 3 tab cùng trình duyệt khi `access_token` vừa hết hạn | Nhờ `navigator.locks` + single-flight promise, chỉ 1 request `/auth/refresh` được gửi đi, không bị false-positive `TOKEN_REUSE_DETECTED` |
| 6 | Tắt container `hanzi-redis` đột ngột rồi gọi API | `SessionService` tự fallback đọc `active_session_id` từ PostgreSQL, học viên không bị văng |
| 7 | Tài khoản `ADMIN` đăng nhập trên 2 trình duyệt | Cả 2 trình duyệt của Admin vẫn dùng song song bình thường (theo cấu hình miễn trừ Admin) |
