# Thiết kế Edge Cache và CDN Integration cho HLS

Mục tiêu là giảm latency và tải origin khi phát HLS, nhưng vẫn giữ các điều kiện:

- Chỉ phát source đã xác minh quyền phân phối.
- Signed URL/session được kiểm tra ở edge hoặc playback gateway.
- Không đưa bot token, origin credential hoặc raw external URL ra browser.
- Không cache nhầm nội dung private giữa các user.
- Không dùng CDN để bypass access control của nguồn bên thứ ba.

---

## 1. Kiến trúc tổng thể

```text
HLS Player
    │
    │ 1. POST playback session
    ▼
Playback API
    │
    ├── kiểm tra user
    ├── kiểm tra video/source/license
    ├── tạo Redis session
    └── ký manifest URL hoặc signed cookie
            │
            ▼
       CDN Edge
            │
            ├── verify token/cookie
            ├── kiểm tra scope/path/expiry
            ├── cache manifest ngắn hạn
            └── cache segments dài hạn
                    │
                    ▼
              Origin Shield
                    │
                    ▼
          Managed Object Storage
```

Origin chỉ nên là:

- object storage do hệ thống kiểm soát;
- licensed CDN origin;
- Telegram adapter server-side đã được authorize;
- nguồn mà tổ chức có quyền proxy/rehost rõ ràng.

Không dùng CDN để cache trực tiếp các URL external chưa xác minh.

---

# 2. Phân tách HLS asset

Một video HLS nên được lưu theo cấu trúc versioned và immutable:

```text
/hls/{video_id}/{asset_version}/master.m3u8
/hls/{video_id}/{asset_version}/720p/index.m3u8
/hls/{video_id}/{asset_version}/720p/segment-00001.m4s
/hls/{video_id}/{asset_version}/720p/segment-00002.m4s
/hls/{video_id}/{asset_version}/1080p/index.m3u8
/hls/{video_id}/{asset_version}/1080p/segment-00001.m4s
```

Ví dụ:

```text
/hls/vid_123/v4/master.m3u8
/hls/vid_123/v4/1080p/segment-00042.m4s
```

`asset_version` rất quan trọng vì giúp:

- không cần purge hàng loạt khi thay nội dung;
- tránh collision giữa bản cũ và bản mới;
- cache segment dài hạn;
- rollback nhanh về version trước;
- bảo đảm URL đã cache luôn trỏ tới đúng nội dung.

Không nên dùng URL kiểu:

```text
/hls/video-123/segment-42.m4s
```

nếu cùng path có thể bị ghi đè bởi asset mới.

---

# 3. Chiến lược cache theo loại file

## Master playlist

```http
Cache-Control: private, max-age=0, must-revalidate
```

Hoặc nếu CDN đã verify authorization trước cache:

```http
Cache-Control: public, max-age=30, s-maxage=30
```

Khuyến nghị:

- cache ngắn: 15–60 giây;
- luôn có version trong path;
- không cache chung nếu response phụ thuộc user/territory;
- không đưa user ID vào response cache.

Master playlist thường nhỏ, nên ưu tiên tính chính xác hơn cache hit rate.

## Media playlist VOD

```http
Cache-Control: public, max-age=30, s-maxage=60
```

Với VOD immutable, có thể tăng:

```http
Cache-Control: public, max-age=300, s-maxage=600
```

## Media playlist live

Nếu sau này hỗ trợ live HLS:

```http
Cache-Control: no-cache, no-store, must-revalidate
```

hoặc TTL rất thấp:

```http
Cache-Control: public, max-age=0, s-maxage=1
```

Live playlist thay đổi liên tục, không thể dùng policy như VOD.

## HLS segments

Với segment immutable:

```http
Cache-Control: public, max-age=31536000, immutable
```

Đây là nơi CDN mang lại lợi ích lớn nhất.

Điều kiện bắt buộc:

- path có version;
- segment không bị ghi đè;
- nội dung đã được kiểm tra;
- authorization được xác minh trước hoặc tại edge.

## Poster và metadata

```http
poster:
  Cache-Control: public, max-age=86400, s-maxage=604800

catalog/index:
  Cache-Control: public, max-age=60, s-maxage=300
```

Poster cũng nên có version hoặc content hash:

```text
/posters/vid_123/poster-a91f2.jpg
```

---

# 4. Signed URL và cache key

## Vấn đề signed query token

Nếu URL có token riêng cho từng user:

```text
/hls/vid_123/v4/segment-00042.m4s?token=userA-token
/hls/vid_123/v4/segment-00042.m4s?token=userB-token
```

CDN có thể coi đây là hai cache key khác nhau, dẫn tới:

- cache fragmentation;
- hit rate thấp;
- segment bị lưu lặp;
- tăng tải origin.

## Khuyến nghị

### Lựa chọn A: signed cookie

Player nhận signed cookie có scope:

```text
Path=/hls/vid_123/v4/
Expires=...
```

CDN:

1. verify cookie;
2. kiểm tra session;
3. bỏ cookie khỏi cache key;
4. cache segment theo path thuần.

Cache key:

```text
scheme + host + path
```

Không bao gồm:

```text
session cookie
user ID
playback token
```

### Lựa chọn B: token query nhưng bỏ token khỏi cache key

Nếu CDN hỗ trợ:

```text
viewer-request:
  verify token
cache-key:
  remove token query parameter
```

Flow:

```text
request token → edge verify → normalize cache key → cache segment
```

Điều kiện:

- edge phải verify trước khi cache hit được trả;
- không được bỏ qua authorization khi cache hit;
- token phải scope đúng path;
- token phải có expiry;
- token không thể dùng cho video khác.

### Lựa chọn C: playback gateway

```text
Player → /playback/session-id/path
Gateway → verify → CDN/storage
```

Chỉ nên dùng khi:

- CDN không hỗ trợ signed cookie;
- cần kiểm tra revocation realtime;
- volume chưa quá lớn;
- hệ thống chấp nhận chi phí proxy/bandwidth.

Không nên proxy/rehost source chưa xác minh.

---

# 5. Token scope

Token nên giới hạn theo:

```json
{
  "session_id": "ps_123",
  "video_id": "vid_123",
  "asset_version": "v4",
  "path_prefix": "/hls/vid_123/v4/",
  "scope": "hls:read",
  "iat": 1765987200,
  "exp": 1765987800,
  "key_id": "edge-key-2026-01"
}
```

Edge phải từ chối nếu:

- token hết hạn;
- session đã revoke trong Redis;
- `video_id` không khớp path;
- `asset_version` không khớp;
- path nằm ngoài `path_prefix`;
- scope không phải `hls:read`;
- source/license đã disabled;
- signature không hợp lệ.

Không ký token chỉ với `video_id`. Token cần ràng buộc thêm asset version hoặc path prefix để tránh reuse nhầm.

---

# 6. Redis và Edge Cache phối hợp

Redis hiện đang lưu playback session:

```text
hls-playback:session:{session_id}
```

## Khi tạo session

Playback API:

1. kiểm tra license;
2. tạo session Redis với TTL 10 phút;
3. tạo signed token;
4. trả manifest URL hoặc signed cookie.

## Khi request tại edge

Có hai mô hình:

### Edge tự verify chữ ký, không gọi Redis mỗi request

```text
Edge:
  verify HMAC
  check exp
  check scope
  serve cache
```

Ưu điểm:

- latency thấp;
- không tạo request Redis cho từng segment;
- scale tốt.

Nhược điểm:

- revoke session không có hiệu lực ngay lập tức nếu edge chỉ kiểm tra chữ ký;
- phải chấp nhận revoke delay tới TTL token.

Phù hợp khi signed URL TTL ngắn, ví dụ 5–10 phút.

### Edge gọi playback gateway/Redis

```text
Edge → gateway → Redis check → CDN response
```

Ưu điểm:

- revoke gần realtime;
- policy linh hoạt.

Nhược điểm:

- tăng latency;
- tăng chi phí;
- nếu gọi Redis cho từng segment sẽ rất tốn.

Khuyến nghị hybrid:

- verify chữ ký tại edge cho mọi request;
- chỉ gọi Redis cho manifest đầu tiên hoặc khi cần kiểm tra session;
- segment dùng signed cookie/path authorization;
- revoke nhanh bằng TTL ngắn hoặc edge denylist có TTL.

---

# 7. Quy tắc cache an toàn

## Không cache response lỗi authorization như response thành công

Đặt:

```http
Cache-Control: no-store
```

cho:

- 401;
- 403;
- token invalid;
- license expired;
- session revoked.

Không để CDN cache 403 theo một cache key quá rộng, vì có thể làm user hợp lệ nhận nhầm lỗi.

## Không dùng `Vary: Cookie` cho segment nếu muốn hit rate cao

`Vary: Cookie` tạo cache variant theo cookie và làm giảm hiệu suất.

Thay vào đó:

1. verify cookie tại edge;
2. loại cookie khỏi cache key;
3. cache nội dung segment theo path.

## Không để token trở thành cache key

Nếu dùng query token, CDN config phải loại token khỏi cache key **sau khi** đã xác minh token.

## Không cache private metadata chung

Response video detail có thể chứa:

- quyền xem;
- territory;
- license status;
- user-specific playback availability.

Nếu khác nhau theo user, dùng:

```http
Cache-Control: private, no-store
```

hoặc tách:

```text
public video metadata
private playback capability
```

---

# 8. Origin Shield

Nên bật một lớp origin shield hoặc regional cache:

```text
Edge POP
   │ cache miss
   ▼
Regional cache / Origin shield
   │ cache miss
   ▼
Object storage
```

Lợi ích:

- giảm request trực tiếp tới storage;
- tránh nhiều POP cùng tải một segment mới;
- giảm thundering herd khi video được xem nhiều;
- giảm latency giữa edge và origin.

Cấu hình nên có:

- shield region gần origin;
- request collapsing;
- stale-while-revalidate;
- retry giới hạn;
- không retry vô hạn với manifest lỗi.

---

# 9. Cache warming

Không nên preload toàn bộ catalog.

Có thể warm cache có chọn lọc:

- master playlist sau khi video được publish;
- 1–2 segment đầu của video mới;
- video có traffic cao;
- không warm video chưa có license active.

Quy trình:

```text
license verified
  → source technical check
  → asset publish
  → warm master playlist
  → optional warm first segments
  → mark playback_ready
```

Không warm bằng cách phát hoặc crawl source chưa xác minh.

---

# 10. HLS headers và CORS

## CORS

Player web cần:

```http
Access-Control-Allow-Origin: https://your-licensed-site.example
Access-Control-Allow-Methods: GET, HEAD, OPTIONS
Access-Control-Allow-Headers: Range, Origin, Accept
Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges
```

Không nên dùng:

```http
Access-Control-Allow-Origin: *
```

nếu playback URL là private hoặc có signed authorization.

## Content types

```http
master.m3u8:
  Content-Type: application/vnd.apple.mpegurl

media playlist:
  Content-Type: application/vnd.apple.mpegurl

.ts:
  Content-Type: video/mp2t

.m4s:
  Content-Type: video/iso.segment

.mp4:
  Content-Type: video/mp4
```

## Compression

- Có thể gzip/brotli manifest.
- Không nên gzip segment video.
- Bảo đảm CDN không thay đổi binary segment.
- Manifest compressed cần có `Vary: Accept-Encoding`.

---

# 11. Failure handling

## CDN cache miss

```text
edge miss
  → origin shield miss
  → origin fetch
  → validate content type
  → cache response
```

Nếu origin lỗi:

- manifest: retry ít, trả lỗi rõ;
- segment: retry 1–2 lần;
- không cache lỗi lâu;
- không fallback sang nguồn khác nếu source fallback chưa verified.

## Stale-while-revalidate

Với VOD:

```http
Cache-Control:
  public,
  max-age=60,
  s-maxage=300,
  stale-while-revalidate=60,
  stale-if-error=86400
```

Với manifest, chỉ dùng `stale-if-error` khi asset đã versioned và VOD.

Không dùng stale manifest lâu cho live stream.

---

# 12. Invalidation và publish workflow

## Không purge segment cũ nếu asset immutable

Khi cập nhật video:

```text
v4 → v5
```

Tạo path mới:

```text
/hls/vid_123/v5/master.m3u8
```

Sau đó:

1. verify asset mới;
2. cập nhật database `active_asset_version = v5`;
3. purge master metadata nếu cần;
4. giữ v4 một khoảng grace period;
5. xoá v4 sau khi không còn session active.

## Purge cần thiết

Chỉ purge:

- master playlist không versioned;
- video detail metadata;
- category/index response;
- poster alias không có hash.

Không cần purge segment immutable.

---

# 13. Observability

Nên ghi các metric sau:

## CDN metrics

- cache hit ratio;
- cache miss ratio;
- origin fetch count;
- bytes served from edge;
- bytes fetched from origin;
- 4xx/5xx;
- TTFB;
- manifest latency;
- segment latency;
- regional error rate.

## Playback metrics

- session created;
- first manifest loaded;
- first segment loaded;
- first frame;
- rebuffer count;
- playback error;
- session revoked;
- completion rate.

## Redis metrics

- latency;
- connection errors;
- memory usage;
- key expiration;
- session lookup count;
- revoke propagation delay.

Không log:

- full signed URL;
- raw token;
- cookies;
- Authorization header;
- origin credential.

Có thể log token hash prefix hoặc session ID:

```json
{
  "event": "segment_authorized",
  "session_id": "ps_123",
  "video_id": "vid_123",
  "asset_version": "v4",
  "cache_status": "HIT"
}
```

---

# 14. Cấu hình cache mẫu

## Manifest

```http
Cache-Control: public, max-age=30, s-maxage=60
ETag: "vid_123-v4-master"
Content-Type: application/vnd.apple.mpegurl
Access-Control-Allow-Origin: https://licensed-site.example
```

## VOD segment

```http
Cache-Control: public, max-age=31536000, immutable
Content-Type: video/iso.segment
Access-Control-Allow-Origin: https://licensed-site.example
```

## Auth failure

```http
Cache-Control: no-store
Content-Type: application/json
```

## Private playback session response

```http
Cache-Control: no-store
```

---

# 15. Lộ trình triển khai

## Giai đoạn 1: baseline an toàn

- managed object storage;
- versioned HLS paths;
- playback API tạo Redis session;
- signed cookie hoặc signed URL;
- CDN cache segments;
- manifest TTL ngắn;
- origin không public.

## Giai đoạn 2: edge authorization

- edge function verify HMAC;
- cache key bỏ token;
- scope token theo asset path;
- CDN CORS giới hạn domain;
- metrics cache hit/miss.

## Giai đoạn 3: resilience

- origin shield;
- request collapsing;
- multi-region storage nếu cần;
- key rotation;
- session revoke policy;
- alerting Redis/CDN/origin.

## Giai đoạn 4: optimization

- adaptive bitrate ladder;
- `capLevelToPlayerSize`;
- native HLS trên Safari;
- cache warming có chọn lọc;
- preconnect tới CDN;
- HTTP/3 nếu CDN hỗ trợ.

---

# Kiến trúc khuyến nghị

```text
Browser
  │
  ├─ POST /playback-sessions
  │       └─ API + Redis + PostgreSQL
  │
  └─ GET /hls/vid_123/v4/master.m3u8
          │
          ▼
       CDN Edge
          ├─ verify signed cookie/token
          ├─ normalize cache key
          ├─ cache manifest ngắn
          └─ cache segment dài
                  │
                  ▼
             Origin Shield
                  │
                  ▼
       Licensed Object Storage
```

## Chính sách cốt lõi

- Manifest: cache ngắn, authorization chặt.
- Segment VOD: cache dài, immutable, cache key không chứa token.
- Live playlist: TTL rất thấp hoặc không cache.
- Redis: quản lý session và revoke, không dùng làm cache media.
- PostgreSQL: quản lý video, source, license và verification.
- CDN: chỉ phân phối asset mà hệ thống có quyền kiểm soát.
- Không đưa các hostname HLS external chưa xác minh trong `catalog.json` vào CDN integration này.
