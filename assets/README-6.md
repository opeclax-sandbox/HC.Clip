## Phân tích sâu data flow hiện tại

Luồng hiện tại của `hcclip-site`:

```text
App.tsx
  │
  ├─ loadCatalog()
  │    └─ fetch /data/catalog.json
  │          ├─ categories[]
  │          ├─ videos[]
  │          └─ streamMap: video.id → video.url
  │
  └─ Watch.tsx
       └─ resolveStream(video.id)
             ├─ đọc cache 12 phút
             ├─ đọc streamMap
             └─ trả URL .m3u8
                    │
                    ▼
                Player.tsx
                    ├─ Hls.js loadSource()
                    ├─ attachMedia()
                    ├─ chờ MANIFEST_PARSED
                    └─ phát HTML5 <video>
```

## Các điểm nghẽn hiện tại

### 1. Catalog luôn dùng `cache: 'no-store'`

Trong `loadCatalog()`:

```ts
fetch(CATALOG_URL, { cache: 'no-store' })
```

Điều này buộc trình duyệt tải lại toàn bộ `catalog.json` mỗi lần ứng dụng khởi động, dù catalog là dữ liệu tĩnh.

Với 560 video, hiện tại payload có thể vẫn chấp nhận được, nhưng khi catalog tăng lên vài nghìn bản ghi sẽ gây:

- tăng thời gian tải ban đầu;
- tăng băng thông;
- làm chậm bước tạo `videos`, `categories` và `streamMap`;
- mất lợi ích HTTP cache của trình duyệt và CDN.

### 2. Tải toàn bộ catalog trước khi hiển thị nội dung

`App.tsx` chờ `loadCatalog()` hoàn thành rồi mới render `Home` hoặc `Watch`.

Điều này khiến:

```text
Mở trang → tải toàn bộ catalog → parse JSON → render trang
```

Thay vì:

```text
Mở trang → render shell ngay → tải catalog nền → hydrate dữ liệu
```

Đối với trang xem video, người dùng thực tế chỉ cần:

- metadata của video đang xem;
- poster;
- stream manifest;
- một nhóm video liên quan.

Không nhất thiết phải tải 560 record trước khi player bắt đầu khởi tạo.

### 3. Cache stream có lỗi logic khi đổi channel

Cache hiện được khai báo theo video ID:

```ts
const cache = new Map<string, { url: string; channel: number; at: number }>();
```

Trong `resolveStream()`:

```ts
const hit = cache.get(id);
if (hit && Date.now() - hit.at < TTL) {
  return { url: hit.url, channel: hit.channel };
}
```

Khi người dùng chọn channel khác, `resolveStream(video.id, next)` vẫn trả cache cũ vì cache không chứa `channel` trong key.

Kết quả:

- UI có thể đổi tên channel;
- nhưng URL stream thực tế không đổi;
- người dùng tưởng đã đổi nguồn nhưng vẫn phát cùng một URL.

Đây là lỗi vừa ảnh hưởng hiệu suất, vừa ảnh hưởng tính đúng đắn.

### 4. Các channel hiện chưa thực sự được dùng để tạo URL khác

`CHANNELS` chứa:

```ts
[
  { prefix: '/api/', name: 'Nguồn 1' },
  { prefix: '/api2/', name: 'Nguồn 2' },
  { prefix: '/api3/', name: 'Nguồn 3' }
]
```

Nhưng `resolveStream()` chỉ lấy:

```ts
url = streamMap.get(id)
```

và không dùng `prefix` để resolve một endpoint khác. Vì vậy ba channel hiện chủ yếu là **nhãn logic**, chưa phải ba nguồn phát thực sự.

Nếu endpoint `/api/`, `/api2/`, `/api3/` không trả URL khác nhau, thao tác “đổi nguồn” không tạo thêm giá trị.

### 5. Không có `AbortController` cho các request cạnh tranh

Nếu người dùng:

1. mở video A;
2. nhanh chóng chuyển sang video B;
3. request A trả về sau request B;

callback cũ vẫn có thể cập nhật state nếu không được kiểm soát đầy đủ. `Watch.tsx` có cờ `alive`, đây là bảo vệ cơ bản, nhưng chưa hủy request mạng thực sự.

Đối với catalog và stream resolution, nên có:

- `AbortController`;
- request ID;
- deduplication cho cùng một video;
- timeout riêng cho fetch metadata và fetch manifest.

### 6. Player khởi tạo HLS trước khi biết rõ loại playlist

`Player.tsx` xác định HLS bằng suffix:

```ts
const isHls = /\.m3u8(\?|$)/i.test(src);
```

Cách này thực dụng nhưng phụ thuộc hoàn toàn vào tên URL. Nếu server trả content type khác hoặc URL không có `.m3u8`, logic sẽ rơi vào nhánh HTML5 video.

Có thể cải thiện bằng metadata stream trong catalog:

```json
{
  "format": "HLS",
  "mime_type": "application/vnd.apple.mpegurl",
  "url": "..."
}
```

### 7. Không khai báo chiến lược preload cho video

Thẻ video hiện có:

```tsx
<video controls playsInline poster={poster}>
```

Nên khai báo rõ:

```tsx
<video
  controls
  playsInline
  preload="metadata"
  poster={poster}
/>
```

`preload="metadata"` giúp trình duyệt biết thời lượng và thông tin cơ bản mà không tải quá nhiều media trước khi người dùng bấm phát.

Trên mobile, không nên đặt `preload="auto"` mặc định vì có thể:

- tiêu tốn dữ liệu;
- cạnh tranh với ảnh poster;
- làm chậm tương tác ban đầu.

## Đề xuất tối ưu theo mức ưu tiên

### Ưu tiên P0: sửa lỗi channel cache

Nếu channel thực sự có URL riêng, cache phải bao gồm channel:

```ts
const cache = new Map<string, Map<number, CachedStream>>();
```

Hoặc key đơn giản:

```ts
const cacheKey = `${videoId}:${channel}`;
```

Pseudo-code:

```ts
const resolveStream = async (id: string, channel = 0) => {
  const key = `${id}:${channel}`;
  const cached = cache.get(key);

  if (cached && Date.now() - cached.at < TTL) {
    return cached;
  }

  const stream = await fetchChannelStream(id, channel);

  if (stream) {
    cache.set(key, {
      ...stream,
      at: Date.now(),
    });
  }

  return stream;
};
```

Nếu ba channel chỉ là placeholder, cần bỏ nhãn “đổi nguồn” hoặc hiển thị rõ:

```text
Alternate sources are not configured
```

Không nên khiến UI giả vờ rằng đã chuyển sang nguồn khác.

### Ưu tiên P0: chỉ phát stream đã xác minh

Với hệ thống production hoặc Telegram Video Hub, không nên để frontend nhận trực tiếp mọi URL HLS từ catalog.

Nên chuyển thành:

```text
Player
  → server-side stream resolver
      → kiểm tra license
      → kiểm tra source status
      → tạo signed URL ngắn hạn
      → trả manifest đã được phép
```

Schema nên có:

```json
{
  "stream": {
    "format": "HLS",
    "verified": true,
    "verified_at": "2026-12-17T...",
    "license_ref": "LIC-...",
    "expires_at": "2026-12-18T...",
    "playback_endpoint": "/api/playback/video-123"
  }
}
```

`catalog.json` hiện không có các trường này và các hostname bên ngoài chưa được xác minh.

### Ưu tiên P1: cache catalog đúng cách

Thay vì:

```ts
fetch('/data/catalog.json', { cache: 'no-store' })
```

Có thể dùng:

```ts
fetch('/data/catalog.json', {
  cache: 'default',
  headers: {
    Accept: 'application/json',
  },
});
```

Tốt hơn nữa:

- dùng `ETag`;
- dùng `Last-Modified`;
- bật `Cache-Control`;
- thêm version vào URL:

```text
/data/catalog.json?v=20261217
```

Nếu catalog được build cùng site, có thể dùng filename fingerprint:

```text
/data/catalog.abc123.json
```

và cache dài hạn:

```http
Cache-Control: public, max-age=31536000, immutable
```

### Ưu tiên P1: tách catalog index và detail

Thay vì tải cả 560 video record ngay từ đầu:

```text
/data/catalog-index.json
/data/videos/{id}.json
/data/categories.json
```

`catalog-index.json` chỉ cần:

```json
{
  "id": "a344429",
  "title": "...",
  "poster": "...",
  "category": "c40766",
  "duration_seconds": 20
}
```

Khi mở trang xem:

```text
GET /data/videos/a344429.json
```

Detail record mới chứa:

```json
{
  "description": "...",
  "stream": {
    "format": "HLS",
    "endpoint": "..."
  }
}
```

Lợi ích:

- trang chủ tải nhanh hơn;
- trang watch không phải parse toàn bộ catalog;
- stream metadata có thể có policy cache riêng;
- dễ kiểm soát quyền truy cập.

### Ưu tiên P1: deduplicate request

Nếu nhiều component cùng gọi `loadCatalog()`, nên giữ một Promise dùng chung:

```ts
let catalogPromise: Promise<Catalog> | null = null;

export function loadCatalog() {
  if (!catalogPromise) {
    catalogPromise = fetchCatalog();
  }

  return catalogPromise;
}
```

Với stream:

```ts
const pendingStreams = new Map<string, Promise<Stream | null>>();
```

Điều này tránh nhiều request trùng khi:

- `Watch.tsx` đang tải;
- related videos cũng render;
- người dùng bấm retry nhanh;
- component bị remount.

### Ưu tiên P1: dùng `AbortController`

Ví dụ cho catalog:

```ts
const controller = new AbortController();

fetch(CATALOG_URL, {
  signal: controller.signal,
  cache: 'default',
});

return () => controller.abort();
```

Cho stream resolver nên có timeout:

```ts
const controller = new AbortController();
const timeout = window.setTimeout(() => controller.abort(), 8000);

try {
  return await fetch(url, { signal: controller.signal });
} finally {
  window.clearTimeout(timeout);
}
```

### Ưu tiên P2: tối ưu Hls.js cho mobile

Cấu hình hiện tại:

```ts
new Hls({
  maxBufferLength: 30,
  enableWorker: true,
});
```

Có thể cân nhắc:

```ts
new Hls({
  enableWorker: true,
  capLevelToPlayerSize: true,
  maxBufferLength: 20,
  backBufferLength: 10,
  startFragPrefetch: false,
});
```

Ý nghĩa:

- `capLevelToPlayerSize`: tránh tải chất lượng cao hơn kích thước player.
- `maxBufferLength: 20`: giảm bộ nhớ trên mobile.
- `backBufferLength: 10`: không giữ quá nhiều đoạn đã xem.
- `startFragPrefetch: false`: không tải fragment quá sớm trước khi cần.

Thông số cụ thể cần kiểm tra với CDN, bitrate và thiết bị thực tế; không nên thay đổi mù quáng.

### Ưu tiên P2: dùng native HLS trên Safari

Safari/iOS có thể phát HLS native mà không cần Hls.js:

```ts
const canNativeHls =
  el.canPlayType('application/vnd.apple.mpegurl') !== '';

if (isHls && Hls.isSupported()) {
  // Hls.js trên Chrome/Firefox/Edge
} else if (isHls && canNativeHls) {
  // video.src = src trên Safari/iOS
} else {
  // fallback hoặc báo định dạng không hỗ trợ
}
```

Điều này tránh tải JavaScript Hls.js trên môi trường đã hỗ trợ native HLS.

### Ưu tiên P2: không tự động phát ngoài user gesture

Code hiện tại gọi:

```ts
el.play().catch(() => undefined);
```

Autoplay có thể bị chặn trên mobile và gây hành vi không nhất quán. Tốt hơn:

- hiển thị poster;
- để người dùng bấm nút Play;
- chỉ tự phát nếu browser cho phép và video muted;
- không xem lỗi autoplay là lỗi stream.

Nên tách hai trạng thái:

```text
manifest loaded
video can play
user playback started
```

Hiện tại timeout 15 giây có thể đánh dấu lỗi trong khi manifest đã tải nhưng autoplay bị browser chặn.

## Data flow đề xuất sau tối ưu

```text
App shell
  │
  ├─ tải catalog-index với HTTP cache
  │      └─ render trang ngay
  │
  ├─ mở Watch route
  │      ├─ lấy video detail theo id
  │      ├─ kiểm tra status/license server-side
  │      └─ nhận signed playback endpoint
  │
  ├─ resolve stream
  │      ├─ dedupe pending request
  │      ├─ cache theo videoId + channel
  │      ├─ AbortController + timeout
  │      └─ trả HLS manifest đã xác minh
  │
  └─ Player
         ├─ native HLS trên Safari/iOS
         ├─ Hls.js trên browser còn lại
         ├─ preload metadata
         ├─ adaptive quality theo kích thước player
         └─ báo riêng lỗi manifest / network / autoplay
```

## Schema stream nên dùng

Thay vì chỉ:

```json
{
  "url": "https://host/path/index.m3u8"
}
```

Nên chuẩn hóa:

```json
{
  "stream": {
    "format": "HLS",
    "mime_type": "application/vnd.apple.mpegurl",
    "endpoint": "/api/playback/a344429",
    "source_id": "source-01",
    "verified": true,
    "license_ref": "LIC-2026-001",
    "verified_at": "2026-12-17T15:00:00Z",
    "expires_at": "2026-12-18T15:00:00Z"
  }
}
```

Nếu có nhiều nguồn:

```json
{
  "streams": [
    {
      "source_id": "source-01",
      "priority": 1,
      "format": "HLS",
      "endpoint": "/api/playback/a344429?source=source-01",
      "verified": true
    },
    {
      "source_id": "source-02",
      "priority": 2,
      "format": "HLS",
      "endpoint": "/api/playback/a344429?source=source-02",
      "verified": false
    }
  ]
}
```

Frontend chỉ nên hiển thị và sử dụng stream có:

```text
verified === true
license_ref tồn tại
expires_at còn hiệu lực
```

## Kết luận ưu tiên

Thứ tự tối ưu nên là:

1. **Sửa cache channel** để thao tác đổi nguồn không bị giả.
2. **Không phát URL chưa xác minh**; thêm server-side verification.
3. **Bật cache HTTP cho catalog** thay vì `no-store`.
4. **Tách catalog index khỏi video detail và stream metadata**.
5. **Deduplicate request và thêm AbortController**.
6. **Dùng native HLS trên Safari/iOS**.
7. **Điều chỉnh Hls.js cho mobile và adaptive quality**.
8. **Tách lỗi manifest, network và autoplay thành các trạng thái riêng**.

Điểm quan trọng nhất là: tối ưu hiệu suất chỉ có ý nghĩa sau khi nguồn stream đã được xác minh. Với catalog hiện tại, các hostname HLS là nguồn bên ngoài chưa có author, channel hoặc license metadata, nên không nên tối ưu theo hướng proxy, rehost hoặc tích hợp vào Telegram Video Hub production.
