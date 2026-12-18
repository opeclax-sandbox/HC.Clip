# `hcclip-site/public/data/catalog.json`. Cấu trúc hiện tại như sau:

## Cấu trúc cấp cao

```json
{
  "generated": 0,
  "categories": [],
  "videos": []
}
```

Thống kê thực tế:

- `generated`: số nguyên, dùng làm mốc thời điểm tạo catalog.
- `categories`: mảng **8 category**.
- `videos`: mảng **560 video**.

## Cấu trúc category

Mỗi category có 2 field:

```json
{
  "slug": "c40766",
  "label": "亚洲情色"
}
```

Các field:

- `slug`: mã category dạng chuỗi.
- `label`: tên category.

## Cấu trúc video

Mỗi item trong `videos` có các field:

```json
{
  "id": "a344429",
  "title": "...",
  "pic": "https://...jpg",
  "duration": "",
  "views": 857,
  "cat": "c40766",
  "cat_label": "...",
  "desc": "...",
  "url": "https://.../index.m3u8"
}
```

Các field gồm:

| Field | Kiểu | Tình trạng |
|---|---|---|
| `id` | string | Có ở 560/560 video |
| `title` | string | Có ở 560/560 |
| `pic` | string | Có ở 560/560 |
| `duration` | string | Có ở 560/560 nhưng chỉ 220 giá trị không rỗng |
| `views` | number | Có ở 560/560 |
| `cat` | string | Mã category |
| `cat_label` | string | Tên category đã copy vào video |
| `desc` | string | Mô tả |
| `url` | string | Có ở 560/560 |
| `src` | — | Không xuất hiện trong catalog |

## Định dạng stream video

Toàn bộ 560 stream đều có đặc điểm:

- Scheme: `https`
- Extension: `.m3u8`
- Định dạng: **HLS**
- Không có URL `.mp4` trong catalog.
- URL được lưu trực tiếp trong field `url`.
- Không thấy object stream riêng, bitrate ladder, codec, resolution hay audio track metadata.
- URL mẫu có dạng:

```text
https://<host>/<date>/<token>/index.m3u8
```

Phân bố host trong dữ liệu:

- `lsbbf12.com`: 220 URL
- `2612.lbsl2026.com`: 219 URL
- `2609.senlin2026.com`: 120 URL
- `lbpl26.com`: 1 URL

Trong source frontend, `src/lib/api.ts` thực hiện:

1. Fetch `/data/catalog.json`.
2. Đưa `video.url` vào `streamMap`.
3. `resolveStream()` trả về URL HLS tương ứng.
4. `Player.tsx` dùng `hls.js` để load và phát `.m3u8`.
5. Có cache stream trong 12 phút.
6. Có ba channel logic `/api/`, `/api2/`, `/api3/`, nhưng catalog hiện lưu URL stream trực tiếp thay vì lưu manifest nhiều nguồn.

## Các vấn đề về chuẩn hóa dữ liệu

Field `duration` chưa có schema ổn định:

- 340 video có duration rỗng.
- 219 video có giá trị `HD`, không phải thời lượng.
- 1 video có giá trị `00:00:20`.

Vì vậy, `duration` hiện đang trộn giữa:

- thời lượng thật;
- nhãn chất lượng;
- giá trị rỗng.

Nếu dùng catalog này cho Video Library, nên tách thành các field rõ ràng hơn:

```json
{
  "duration_seconds": 20,
  "quality": "HD",
  "format": "HLS",
  "stream": {
    "type": "hls",
    "url": "https://example.com/path/index.m3u8"
  }
}
```

## Lưu ý an toàn

Catalog đang chứa các URL HLS trực tiếp tới host bên ngoài, cùng dữ liệu nội dung người lớn và các nguồn chưa được xác minh quyền phân phối. Các URL này không nên được đưa vào Telegram Video Hub hiện tại, vì project Telegram đang yêu cầu:

- chỉ nội dung có license;
- không scraping;
- không phát media chưa xác minh;
- không proxy/rehost nguồn bên ngoài khi chưa có quyền phân phối.
