## Phân tích hostname và cấu trúc URL stream

Phân tích được thực hiện trên **560 URL** trong `catalog.json`, chỉ đọc metadata lưu sẵn và không truy cập các domain bên ngoài.

### Phân bố hostname

| Hostname | Số URL | Tỷ lệ | URL duy nhất |
|---|---:|---:|---:|
| `lsbbf12.com` | 220 | **39,29%** | 220 |
| `2612.lbsl2026.com` | 219 | **39,11%** | 219 |
| `2609.senlin2026.com` | 120 | **21,43%** | 120 |
| `lbpl26.com` | 1 | **0,18%** | 1 |
| **Tổng cộng** | **560** | **100%** | **560** |

Ba hostname đầu chiếm **559/560 URL**, tương đương **99,82%** catalog.

## Mẫu URL thống nhất

Toàn bộ URL đều có cấu trúc:

```text
https://<hostname>/<YYYYMMDD>/<8-character-token>/index.m3u8
```

Ví dụ đã rút gọn:

```text
https://<host>/20261214/<token>/index.m3u8
```

Đặc điểm:

- 560/560 URL dùng `https`.
- 560/560 URL trỏ tới file hoặc endpoint kết thúc bằng `index.m3u8`.
- 560/560 URL có token dài 8 ký tự trong path.
- 560/560 URL không có query string.
- 560/560 URL không có fragment.
- Không URL nào chỉ rõ port riêng.
- Có **560 full URL khác nhau** và 560 path khác nhau.

## Phân bố theo thư mục ngày

Ba giá trị ngày xuất hiện trong path:

| Ngày trong URL | Số URL | Tỷ lệ |
|---|---:|---:|
| `20261214` | 305 | **54,46%** |
| `20261215` | 130 | **23,21%** |
| `20261213` | 125 | **22,32%** |
| **Tổng cộng** | **560** | **100%** |

Phân bố theo hostname:

- `lsbbf12.com`
  - `20261214`: 174
  - `20261213`: 46

- `2612.lbsl2026.com`
  - `20261213`: 79
  - `20261214`: 66
  - `20261215`: 74

- `2609.senlin2026.com`
  - `20261214`: 65
  - `20261215`: 55

- `lbpl26.com`
  - `20261215`: 1

## Nhận định về mô hình phân phối

Dữ liệu cho thấy catalog đang dùng mô hình **phân phối HLS đa hostname hoặc đa nguồn**:

1. Mỗi video có một URL HLS riêng.
2. URL sử dụng thư mục ngày để phân nhóm hoặc lưu trữ object.
3. Token 8 ký tự có vẻ đóng vai trò định danh object hoặc thư mục stream.
4. `index.m3u8` là entry playlist HLS.
5. Ba hostname chính phân phối gần như toàn bộ nội dung, với tỷ trọng tương đối lớn ở hai hostname đầu.

Có thể xem đây là mô hình gần với:

```text
Catalog
  └── Video record
        └── HTTPS HLS URL
              └── Hostname phân phối
                    └── Date folder
                          └── Token
                                └── index.m3u8
```

## Điều không thể kết luận chỉ từ catalog

Chỉ từ URL không thể xác định chắc chắn:

- Chủ sở hữu các hostname.
- Tác giả hoặc kênh gốc của video.
- Hostname là origin server, CDN, reverse proxy hay mirror.
- Ba hostname có cùng nhà vận hành hay không.
- Thư mục ngày là ngày upload, ngày scrape, ngày encode hay ngày publish.
- `index.m3u8` là master playlist hay media playlist.
- Có bao nhiêu bitrate, resolution hoặc audio track bên trong playlist.
- URL có hoạt động hay còn hạn.

Đặc biệt, hostname hoặc tên miền **không phải bằng chứng về quyền phân phối nội dung**. Việc URL dùng HTTPS chỉ bảo vệ kết nối, không xác nhận nguồn hợp pháp.

## Kết luận

`catalog.json` hiện phản ánh một hệ thống HLS bên ngoài với:

- **4 hostname**
- **3 hostname chính chiếm 99,82%**
- **560 URL HLS duy nhất**
- Mẫu path thống nhất theo ngày, token 8 ký tự và `index.m3u8`
- Không có metadata tác giả, kênh, chủ sở hữu hoặc license

Vì vậy, các hostname này chỉ nên được ghi nhận là **stream distribution hosts chưa xác minh**, không nên đưa vào Telegram Video Hub như nguồn đã được cấp phép hoặc dùng để phát lại trực tiếp.
