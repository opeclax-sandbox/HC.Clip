## Phân bố video theo category

File `catalog.json` có tổng cộng **560 video** và **8 category**. Tất cả category đều có video, không có category rỗng và không có mã category nào bị thiếu định nghĩa.

| Hạng | Slug | Nhãn category | Số video | Tỷ lệ |
|---:|---|---|---:|---:|
| 1 | `c40766` | 亚洲情色 | 389 | **69,46%** |
| 2 | `c56320` | 精品推荐 | 30 | **5,36%** |
| 3 | `c31597` | 强奸乱伦 | 27 | **4,82%** |
| 4 | `c3052` | 日本片商 | 25 | **4,46%** |
| 5 | `c16498` | 亚洲有码 | 23 | **4,11%** |
| 6 | `c96224` | 网曝系列 | 22 | **3,93%** |
| 7 | `c18425` | 日本有码 | 22 | **3,93%** |
| 8 | `c46215` | 国产主播 | 22 | **3,93%** |
|  |  | **Tổng cộng** | **560** | **100%** |

## Nhận xét chính

- Category `c40766` là nhóm áp đảo với **389 video**, chiếm gần **7/10 toàn catalog**.
- Ba category lớn nhất gồm:
  - `c40766`: 389 video
  - `c56320`: 30 video
  - `c31597`: 27 video
- Tổng ba nhóm đầu là **446 video**, tương đương **79,64%** catalog.
- Bốn nhóm nhỏ nhất có quy mô khá đồng đều:
  - `c16498`: 23 video
  - `c96224`: 22 video
  - `c18425`: 22 video
  - `c46215`: 22 video
- Bốn nhóm này cộng lại có **89 video**, chiếm **15,89%** tổng catalog.
- Category lớn nhất có số video gấp khoảng **17,7 lần** category đứng thứ hai.

## Kiểm tra tính nhất quán

Đã đối chiếu:

- `videos[].cat` với `categories[].slug`
- `videos[].cat_label` với `categories[].label`

Kết quả:

- **8/8 category có định nghĩa đầy đủ**.
- **560/560 video** có mã category hợp lệ.
- Không phát hiện category code mồ côi.
- Không phát hiện trường hợp `cat_label` bị lệch so với nhãn định nghĩa trong `categories`.
