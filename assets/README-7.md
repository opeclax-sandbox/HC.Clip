Dưới đây là cấu trúc backend đề xuất cho `hcclip-site` nếu chuyển từ static Vite sang hệ thống có **stream verification**, **license validation** và **signed playback URL**.

Mục tiêu chính:

- Không để browser nhận credential nguồn hoặc bot token.
- Không phát stream chưa được xác minh.
- Chỉ tạo signed URL khi video, source và license đều hợp lệ.
- Có thể thu hồi session playback.
- Ghi audit đầy đủ nhưng không lưu token nhạy cảm trong log.

---

# 1. Kiến trúc tổng thể

```text
Browser / Player
      │
      │ 1. Request playback session
      ▼
API Backend
      │
      ├── Auth & authorization
      ├── Video catalog service
      ├── License service
      ├── Source verification service
      ├── Signed URL service
      └── Audit service
              │
              ├── PostgreSQL
              ├── Object storage / CDN đã kiểm soát
              ├── Secret manager / KMS
              └── Telegram Bot API adapter nếu cần
```

Luồng playback an toàn:

```text
User
  │
  ├─ GET video metadata
  │
  ├─ POST playback session
  │       │
  │       ├─ kiểm tra quyền user
  │       ├─ kiểm tra source verified
  │       ├─ kiểm tra license active
  │       ├─ tạo playback session
  │       └─ tạo signed URL ngắn hạn
  │
  └─ Player tải HLS qua signed URL
```

Browser chỉ nhận:

```json
{
  "session_id": "ps_...",
  "playback_url": "https://cdn.example.com/signed/...",
  "format": "HLS",
  "expires_at": "2026-12-17T16:10:00Z"
}
```

Browser không nhận:

- origin URL chưa xác minh;
- API key;
- signing secret;
- Telegram bot token;
- database credential;
- private storage path;
- license document private URL.

---

# 2. Các trạng thái nghiệp vụ

## Source verification

```text
pending_review
rights_requested
rights_verified
technical_verified
verified
rejected
expired
disabled
```

Chỉ source ở trạng thái `verified` mới được phát.

Điều kiện để `verified`:

```text
distribution_rights_confirmed = true
license_status = active
technical_check_status = passed
source_disabled = false
```

Không nên tự động chuyển source sang `verified` chỉ vì URL trả HTTP 200. HTTP 200 không chứng minh quyền phân phối.

## License

```text
draft
pending_review
active
expiring
expired
revoked
rejected
```

## Playback session

```text
created
started
active
expired
revoked
completed
```

---

# 3. Schema database đề xuất

PostgreSQL là lựa chọn phù hợp vì cần:

- transaction;
- foreign key;
- enum/status;
- JSONB cho verification evidence;
- index theo status và expiry;
- audit query.

## `organizations`

Nếu hệ thống chỉ có một administrator, bảng này vẫn giúp mở rộng multi-tenant sau này.

```sql
CREATE TABLE organizations (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

## `users`

```sql
CREATE TABLE users (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES organizations(id),
  email TEXT NOT NULL,
  role TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, email)
);
```

Role nên giới hạn ở backend:

```text
owner
admin
reviewer
operator
viewer
```

## `videos`

Bảng catalog chính, không lưu raw signed URL.

```sql
CREATE TABLE videos (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES organizations(id),
  external_id TEXT,
  title TEXT NOT NULL,
  description TEXT,
  poster_url TEXT,
  duration_seconds INTEGER,
  format TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  category_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
```

Các giá trị `format` có thể là:

```text
HLS
MP4
```

Không nên dùng field `duration` dạng text vì dữ liệu hiện tại đang trộn:

```text
""
"HD"
"00:00:20"
```

Nên chuyển thành:

```text
duration_seconds = 20
quality = "HD"
```

## `categories`

```sql
CREATE TABLE categories (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES organizations(id),
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, slug)
);
```

## `licenses`

Bảng license là điều kiện nghiệp vụ quan trọng nhất.

```sql
CREATE TABLE licenses (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES organizations(id),
  license_ref TEXT NOT NULL,
  rights_holder TEXT,
  scope TEXT NOT NULL,
  territory TEXT,
  allowed_channels JSONB NOT NULL DEFAULT '[]',
  starts_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'pending_review',
  document_storage_key TEXT,
  notes TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, license_ref)
);
```

Các `allowed_channels` có thể chứa:

```json
[
  "telegram_bot",
  "web_preview",
  "internal_dashboard"
]
```

Không nên lưu tài liệu license bằng public URL. Chỉ lưu:

```text
private storage key
```

và tạo URL download riêng khi user có quyền.

## `video_licenses`

Một video có thể liên kết nhiều license theo thời gian.

```sql
CREATE TABLE video_licenses (
  video_id UUID NOT NULL REFERENCES videos(id),
  license_id UUID NOT NULL REFERENCES licenses(id),
  relation_type TEXT NOT NULL DEFAULT 'distribution',
  is_primary BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (video_id, license_id)
);
```

## `stream_sources`

Lưu thông tin source, nhưng hạn chế raw URL.

```sql
CREATE TABLE stream_sources (
  id UUID PRIMARY KEY,
  video_id UUID NOT NULL REFERENCES videos(id),
  source_type TEXT NOT NULL,
  delivery_format TEXT NOT NULL,
  origin_reference TEXT,
  playback_asset_key TEXT,
  source_label TEXT,
  verification_status TEXT NOT NULL DEFAULT 'pending_review',
  technical_status TEXT NOT NULL DEFAULT 'unknown',
  distribution_rights_confirmed BOOLEAN NOT NULL DEFAULT false,
  is_enabled BOOLEAN NOT NULL DEFAULT false,
  last_verified_at TIMESTAMPTZ,
  verification_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

`source_type` có thể là:

```text
managed_storage
licensed_cdn
telegram_bot_api
telegram_file
external_origin
```

Khuyến nghị:

- `managed_storage`: ưu tiên.
- `licensed_cdn`: chấp nhận nếu có hợp đồng/quyền rõ ràng.
- `telegram_bot_api`: dùng adapter server-side.
- `external_origin`: mặc định disabled, cần review thủ công.

`origin_reference` không nên trả cho browser. Có thể chứa:

```text
private object key
encrypted provider reference
Telegram file_id server-side
```

Không nên lưu:

```text
raw bot token
signing private key
provider password
```

## `source_verifications`

Lưu từng lần kiểm tra, không ghi đè lịch sử.

```sql
CREATE TABLE source_verifications (
  id UUID PRIMARY KEY,
  source_id UUID NOT NULL REFERENCES stream_sources(id),
  verification_type TEXT NOT NULL,
  result TEXT NOT NULL,
  checked_by UUID REFERENCES users(id),
  evidence JSONB NOT NULL DEFAULT '{}',
  failure_code TEXT,
  notes TEXT,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

`verification_type`:

```text
rights_review
ownership_review
technical_probe
manifest_check
license_expiry_check
telegram_scope_check
```

`evidence` có thể chứa metadata an toàn:

```json
{
  "manifest_format": "HLS",
  "mime_type": "application/vnd.apple.mpegurl",
  "duration_seconds": 120,
  "checked_host": "managed-cdn.example",
  "http_status": 200
}
```

Không nên lưu:

- full origin token;
- Authorization header;
- cookie;
- private signed URL;
- raw response có secret.

## `stream_manifests`

Nếu HLS manifest được quản lý riêng:

```sql
CREATE TABLE stream_manifests (
  id UUID PRIMARY KEY,
  source_id UUID NOT NULL REFERENCES stream_sources(id),
  manifest_type TEXT NOT NULL,
  storage_key TEXT,
  mime_type TEXT NOT NULL,
  codec_summary TEXT,
  width INTEGER,
  height INTEGER,
  bitrate_min INTEGER,
  bitrate_max INTEGER,
  duration_seconds INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

`storage_key` có thể là:

```text
licensed/video-123/master.m3u8
```

Không nên expose trực tiếp storage key cho client.

## `playback_sessions`

```sql
CREATE TABLE playback_sessions (
  id UUID PRIMARY KEY,
  video_id UUID NOT NULL REFERENCES videos(id),
  source_id UUID NOT NULL REFERENCES stream_sources(id),
  user_id UUID REFERENCES users(id),
  session_token_hash TEXT NOT NULL,
  scope TEXT NOT NULL,
  client_type TEXT,
  ip_hash TEXT,
  user_agent_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
);
```

Không lưu raw session token. Chỉ lưu hash:

```text
session_token_hash = SHA-256(token)
```

Index nên có:

```sql
CREATE INDEX idx_playback_sessions_expiry
ON playback_sessions (expires_at);

CREATE INDEX idx_playback_sessions_video
ON playback_sessions (video_id, created_at DESC);
```

## `playback_events`

```sql
CREATE TABLE playback_events (
  id BIGSERIAL PRIMARY KEY,
  playback_session_id UUID NOT NULL REFERENCES playback_sessions(id),
  event_type TEXT NOT NULL,
  position_seconds INTEGER,
  client_type TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

Event nên giới hạn, tránh ghi mỗi frame:

```text
started
manifest_loaded
first_frame
buffering
error
completed
revoked
```

## `audit_events`

```sql
CREATE TABLE audit_events (
  id BIGSERIAL PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES organizations(id),
  actor_user_id UUID REFERENCES users(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID,
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

Metadata audit nên được redact:

```json
{
  "source_id": "src_...",
  "previous_status": "pending_review",
  "new_status": "verified"
}
```

Không ghi:

```json
{
  "bot_token": "...",
  "signed_url": "...",
  "authorization": "Bearer ..."
}
```

---

# 4. API backend đề xuất

## Catalog API

### Lấy danh sách video

```http
GET /api/v1/videos
```

Query:

```text
?category_id=...
&status=published
&format=HLS
&page=1
&page_size=24
```

Response:

```json
{
  "items": [
    {
      "id": "vid_123",
      "title": "Approved trailer",
      "poster_url": "/media/posters/vid_123.jpg",
      "duration_seconds": 138,
      "format": "HLS",
      "category": {
        "id": "cat_1",
        "name": "Trailers"
      },
      "playback_available": true
    }
  ],
  "page": 1,
  "page_size": 24,
  "total": 560
}
```

Không trả:

```text
origin_reference
raw source URL
Telegram bot token
license document private path
```

### Lấy chi tiết video

```http
GET /api/v1/videos/:video_id
```

Response nên có trạng thái playback, không có raw origin:

```json
{
  "id": "vid_123",
  "title": "Approved trailer",
  "duration_seconds": 138,
  "format": "HLS",
  "rights": {
    "status": "active",
    "territory": "global",
    "expires_at": "2027-01-31T23:59:59Z"
  },
  "playback": {
    "available": true,
    "requires_session": true
  }
}
```

## Admin source API

### Tạo source

```http
POST /api/v1/admin/videos/:video_id/sources
```

Body:

```json
{
  "source_type": "managed_storage",
  "delivery_format": "HLS",
  "source_label": "Approved CDN origin",
  "license_id": "lic_123"
}
```

### Yêu cầu review

```http
POST /api/v1/admin/sources/:source_id/review
```

Body:

```json
{
  "decision": "approve",
  "distribution_rights_confirmed": true,
  "notes": "License document reviewed"
}
```

### Xem lịch sử verification

```http
GET /api/v1/admin/sources/:source_id/verifications
```

### Thu hồi source

```http
POST /api/v1/admin/sources/:source_id/revoke
```

Body:

```json
{
  "reason": "License expired"
}
```

Ngay khi revoke:

- `is_enabled = false`;
- `verification_status = disabled` hoặc `expired`;
- mọi playback session mới bị từ chối;
- session đang hoạt động có thể bị revoke nếu cần.

## Playback API

### Tạo playback session

```http
POST /api/v1/videos/:video_id/playback-sessions
```

Body:

```json
{
  "source_id": "src_123",
  "client": "web"
}
```

Backend kiểm tra:

```text
user active
video published
source enabled
source verification_status = verified
license status = active
license chưa hết hạn
territory hợp lệ
channel được phép
```

Response:

```json
{
  "session_id": "ps_123",
  "format": "HLS",
  "playback_url": "https://cdn.example.com/signed/...",
  "expires_at": "2026-12-17T16:12:00Z",
  "heartbeat_interval_seconds": 60
}
```

### Thu hồi session

```http
DELETE /api/v1/playback-sessions/:session_id
```

### Heartbeat

```http
POST /api/v1/playback-sessions/:session_id/heartbeat
```

Dùng để:

- cập nhật `last_seen`;
- phát hiện session bỏ lâu;
- kiểm soát số session đồng thời;
- không cần ghi event mỗi giây.

## Playback endpoint nội bộ

Nếu sử dụng CDN/object storage đã kiểm soát:

```http
GET /internal/playback/sign
```

Endpoint này chỉ gọi từ backend, không public trực tiếp.

---

# 5. Signed URL design

## Payload đề xuất

Signed token nên chứa tối thiểu:

```json
{
  "sub": "video:vid_123",
  "source_id": "src_123",
  "session_id": "ps_123",
  "scope": "hls:read",
  "aud": "licensed-cdn",
  "iat": 1765987200,
  "exp": 1765987920,
  "jti": "unique-token-id"
}
```

Không đưa vào token:

- bot token;
- license document content;
- raw origin credential;
- thông tin cá nhân không cần thiết.

## Thời hạn

Gợi ý:

- signed manifest URL: 5–15 phút;
- signed segment access: cùng session token hoặc signed cookie;
- playback session: 15–30 phút, gia hạn bằng heartbeat;
- admin download license document: 1–5 phút.

## HLS cần ký cả segment

Chỉ ký URL của `master.m3u8` là chưa đủ nếu playlist chứa segment URL chưa được bảo vệ.

Có ba mô hình:

### Mô hình A: CDN signed cookie

Phù hợp khi CDN hỗ trợ:

```text
browser nhận cookie ngắn hạn
master.m3u8 và segments dùng cùng policy
```

### Mô hình B: signed query cho manifest và segment

Backend hoặc packager tạo playlist có signed URL cho từng segment:

```text
segment-001.ts?token=...
segment-002.ts?token=...
```

Nhược điểm:

- URL dài;
- khó rotate;
- playlist phải được generate động.

### Mô hình C: managed playback gateway

```text
Player → /api/playback/session/ps_123/manifest.m3u8
```

Gateway kiểm tra session rồi proxy tới storage đã được phép.

Mô hình này chỉ phù hợp khi:

- source đã được xác minh;
- proxy/rehost nằm trong quyền phân phối;
- có rate limit;
- có giới hạn băng thông;
- không dùng để bypass access control của bên thứ ba.

Với `hcclip-site` hiện tại, không nên bật gateway cho các hostname external chưa xác minh.

---

# 6. Security requirements

## Secrets

Signing key, storage credential và Telegram credential phải nằm trong:

- secret manager;
- environment server-side;
- KMS/HSM nếu có.

Không được:

- bundle vào frontend;
- lưu trong `catalog.json`;
- log trong error;
- đưa vào browser localStorage;
- gửi trong response catalog.

## URL safety

Mọi URL stream ngoài hệ thống phải trải qua:

```text
source ownership review
license review
technical review
expiry check
```

Không coi các điều sau là bằng chứng hợp pháp:

- HTTPS;
- URL có `.m3u8`;
- host trả HTTP 200;
- video có poster;
- URL đang phát được.

## Rate limiting

Nên giới hạn:

```text
POST playback-sessions: 10 requests / minute / user
heartbeat: 1 request / 30–60 seconds
admin verification: role-based only
```

Thêm giới hạn:

- số playback session đồng thời;
- số IP theo user;
- số lần retry source;
- số request manifest.

## Revoke

Khi license hết hạn hoặc source bị thu hồi:

1. đánh dấu source `expired` hoặc `disabled`;
2. không tạo session mới;
3. revoke session đang active;
4. xoá/đổi CDN signing policy nếu cần;
5. ghi audit event;
6. giữ evidence để kiểm tra sau này.

---

# 7. Index và background jobs

## Index nên có

```sql
CREATE INDEX idx_videos_status
ON videos (organization_id, status);

CREATE INDEX idx_sources_verification
ON stream_sources (verification_status, is_enabled);

CREATE INDEX idx_licenses_expiry
ON licenses (status, expires_at);

CREATE INDEX idx_videos_category
ON videos (category_id, status);
```

## Background jobs

Nên có worker riêng cho:

- cảnh báo license sắp hết hạn;
- chuyển license sang `expired`;
- revoke playback session hết hạn;
- xoá cache signed URL;
- tổng hợp playback metrics;
- kiểm tra source kỹ thuật **chỉ sau khi rights review đã được duyệt**.

Không nên có job tự động đi crawl hoặc probe toàn bộ external origin chưa được cấp quyền.

---

# 8. Mapping từ project hiện tại sang backend mới

| Thành phần hiện tại | Thành phần backend đề xuất |
|---|---|
| `catalog.json` | `videos`, `categories`, `stream_sources` |
| `video.url` | `origin_reference` hoặc `playback_asset_key`, không expose trực tiếp |
| `streamMap` | cache server-side hoặc cache client chỉ chứa session URL |
| `resolveStream()` | `POST /playback-sessions` |
| `CHANNELS` | `stream_sources` có priority và verification status |
| `Player.tsx` | nhận `playback_url` ngắn hạn |
| `loadCatalog()` | `GET /api/v1/videos` có pagination |
| `duration` | `duration_seconds` và `quality` tách riêng |
| `cat` / `cat_label` | foreign key `category_id` |
| external HLS URL | chỉ được dùng sau rights + technical verification |

---

# 9. Kiến trúc khuyến nghị cuối cùng

Đối với phiên bản an toàn và dễ vận hành:

```text
PostgreSQL
  ├── videos
  ├── categories
  ├── licenses
  ├── video_licenses
  ├── stream_sources
  ├── source_verifications
  ├── playback_sessions
  └── audit_events

Backend API
  ├── catalog API
  ├── admin verification API
  ├── license API
  ├── playback session API
  └── audit API

Storage/CDN
  ├── posters
  ├── HLS manifests
  └── HLS segments

Secret Manager
  ├── CDN signing key
  ├── Telegram Bot API credential
  └── provider credentials

Frontend
  ├── nhận metadata an toàn
  ├── request playback session
  ├── phát signed URL
  └── không biết origin credential
```

## Kết luận

Ba thay đổi quan trọng nhất so với kiến trúc hiện tại là:

1. Thay `video.url` raw bằng `source_id` và `playback endpoint`.
2. Thêm lớp `license + source verification` trước khi tạo playback session.
3. Để backend/CDN tạo signed URL ngắn hạn, không để frontend tự xử lý credential.

Với catalog hiện tại, chưa nên tạo signed URL cho các stream external chỉ dựa vào hostname. Signed URL chỉ nên cấp cho nội dung đã xác minh quyền phân phối hoặc đã được đưa vào storage/CDN mà hệ thống có quyền quản lý.
