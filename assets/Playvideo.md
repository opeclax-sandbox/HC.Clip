Đã thiết kế và triển khai trang **Play Video / Playback Control Room** tại route:

```text
/play
```

## Thành phần chính

- Player shell HLS với giao diện dark developer-style.
- Trạng thái rõ ràng:
  - `DEMO PLAYER SHELL`
  - `NO MEDIA REQUEST`
  - `PLAYBACK_SESSION / NOT_CREATED`
  - `SESSION LOCKED`
- Nút `Request playback session` chỉ thay đổi local demo state, không gửi request hoặc tải media thật.
- Session gate với 3 bước:
  - Source verified
  - License active
  - Signed HLS URL
- Bộ chọn video từ demo catalog.
- Metadata asset:
  - category
  - resolution
  - duration
  - delivery format/size
  - rights
  - catalog ID
- Delivery path cho kiến trúc tương lai:
  - Playback API
  - CDN edge
  - Licensed origin
- Link tới:
  - Authorized Sources
  - Playback Diagnostics
  - Video Library
- Responsive layout cho desktop và mobile.
- Route manifest đã bổ sung `/play`.

## Kiểm tra

- `npm run build`: pass.
- HTTP `/play`: `200`.
- `/manus-routes.json`: `200`, route `/play` tồn tại.
- Đã kiểm tra screenshot desktop 1440px và mobile 390px.
- Không có media URL, signed token, Telegram token hoặc origin request nào được tạo.
- Chưa publish production và chưa ghi checkpoint mới.

Các file đã cập nhật:

- [Play Video implementation trong App.tsx](/home/ubuntu/telehub/src/App.tsx)
- [Play Video styles trong styles.css](/home/ubuntu/telehub/src/styles.css)
- [Navigation/data model trong data.ts](/home/ubuntu/telehub/src/data.ts)
- [Route manifest](/home/ubuntu/telehub/public/manus-routes.json)
