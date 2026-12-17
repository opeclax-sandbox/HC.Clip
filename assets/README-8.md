Đã tạo mã nguồn mẫu Node.js/Express cho API tạo playback session và ký signed URL HLS.

Các thành phần chính:

- `POST /api/v1/videos/:videoId/playback-sessions`
  - Kiểm tra video published.
  - Kiểm tra source thuộc video và có `verificationStatus=verified`.
  - Kiểm tra license còn `active`, chưa hết hạn.
  - Tạo session với TTL giới hạn.
  - Ký URL HLS bằng HMAC-SHA-256.
- `GET /internal/verify-playback-token`
  - Mẫu endpoint để CDN/playback gateway kiểm tra chữ ký và session.
- `DELETE /api/v1/playback-sessions/:sessionId`
  - Thu hồi playback session.
- `GET /health`
  - Health check.

Đã kiểm thử thành công:

- TypeScript build pass.
- Tạo playback session pass.
- Xác minh signed token pass.
- Revoke session trả HTTP 204.
- Token bị từ chối sau khi revoke.
- Không có bot token hoặc raw secret trong source.
- Không kết nối hoặc phát stream external thật; CDN URL là placeholder được cấu hình qua environment.

File bàn giao:

- [Source `src/server.ts`](/home/ubuntu/hls-playback-api-example/src/server.ts)
- [README và hướng dẫn chạy](/home/ubuntu/hls-playback-api-example/README.md)
- [Package manifest](/home/ubuntu/hls-playback-api-example/package.json)
- [Environment mẫu](/home/ubuntu/hls-playback-api-example/.env.example)
- [TypeScript config](/home/ubuntu/hls-playback-api-example/tsconfig.json)
- [Package lock](/home/ubuntu/hls-playback-api-example/package-lock.json)

Lưu ý: đây là sample in-memory. Khi đưa vào production cần thay bằng PostgreSQL, Secret Manager/KMS, CDN có cơ chế verify token cho cả manifest và HLS segments, authentication thực tế, rate limit và bảng audit/license/source verification.
