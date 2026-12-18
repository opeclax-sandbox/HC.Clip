Đã thay thế session store in-memory bằng Redis-backed store trong API mẫu.

## Thay đổi chính

- Thêm package `redis` phiên bản `5.x`.
- Tạo module [src/session-store.ts](/home/ubuntu/hls-playback-api-example/src/session-store.ts) với:
  - `connectSessionStore()`
  - `saveSession()`
  - `getSession()`
  - `revokeSession()`
  - `pingSessionStore()`
  - `closeSessionStore()`
- Session được lưu theo key:

```text
<REDIS_KEY_PREFIX>:session:<session_id>
```

- Redis key tự động hết hạn theo `expiresAt`.
- Revoke session cập nhật `revokedAt` nhưng giữ TTL còn lại, giúp playback gateway từ chối token ngay lập tức.
- `/health` hiện kiểm tra cả trạng thái Redis và trả HTTP `503` nếu Redis không sẵn sàng.
- Server kết nối Redis trước khi bắt đầu listen và đóng kết nối Redis khi nhận `SIGINT` hoặc `SIGTERM`.
- Không log `REDIS_URL`, signed token, bot token hoặc credential.

## Environment mới

Đã bổ sung:

```env
REDIS_URL=redis://127.0.0.1:6379
REDIS_KEY_PREFIX=hls-playback
```

Với Redis managed/remote nên dùng:

```env
REDIS_URL=rediss://...
```

và lưu giá trị trong Secret Manager, không commit `.env`.

## Kiểm tra

- TypeScript build: **pass**.
- Package lock đã cập nhật.
- Redis integration test chưa chạy được trong sandbox vì môi trường không có binary `redis-server`; không có Redis service nào được để lại.
- Logic Redis connection, TTL, revoke và health check đã được tích hợp vào source.

Các file liên quan:

- [Redis session store](/home/ubuntu/hls-playback-api-example/src/session-store.ts)
- [Express API server](/home/ubuntu/hls-playback-api-example/src/server.ts)
- [README hướng dẫn Redis](/home/ubuntu/hls-playback-api-example/README.md)
- [Environment mẫu](/home/ubuntu/hls-playback-api-example/.env.example)
- [Package manifest](/home/ubuntu/hls-playback-api-example/package.json)
- [Package lock](/home/ubuntu/hls-playback-api-example/package-lock.json)

Session state hiện đã sẵn sàng để scale nhiều API instance, nhưng catalog/license/source repository vẫn đang là in-memory demo và cần chuyển sang PostgreSQL trước khi dùng production.
