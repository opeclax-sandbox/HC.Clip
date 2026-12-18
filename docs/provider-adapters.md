# Kết nối provider API cho HC.Clip

HC.Clip hỗ trợ adapter JSON công khai ở phía trình duyệt. Trong Admin → Video Studio → **Kết nối API của nhà cung cấp**, nhập endpoint JSON rồi chọn **Đọc API và xem trước**. Kết quả được chuyển vào khung JSON để rà soát; chỉ khi bấm **Kiểm tra và nhập JSON** thì bản ghi mới được lưu vào Supabase ở trạng thái draft.

## Endpoint tương thích

- Phải là HTTP(S) công khai, không chứa username/password.
- Máy chủ phải cho phép CORS từ origin HC.Clip.
- Trả về JSON array trực tiếp hoặc danh sách trong một trong các khóa `items`, `videos`, `data`, `results`, `list`, `records`. Các wrapper phổ biến `data.items` và `data.videos` cũng được nhận diện.
- Phân trang tùy chọn: endpoint nhận query `page`; metadata có thể dùng `pageCount`, `totalPages`, `last_page` hoặc `pages`. Một lần đọc tối đa 10 trang.
- Không gửi cookie hay thông tin đăng nhập.

## Ánh xạ trường phổ biến

| HC.Clip | Các tên trường nhận diện |
|---|---|
| Tiêu đề | `title`, `name`, `video_title`, `movie_name` |
| ID | `id`, `video_id`, `vod_id` |
| Poster | `poster`, `image`, `cover`, `pic`, `vod_pic` |
| Mô tả | `description`, `intro`, `summary`, `content` |
| Thể loại | `category`, `genre`, `type_name`, `class_name` |
| Nguồn phát | `sources`, `play_urls`, `streams`, `links`; hoặc `url`, `src`, `file`, `play_url`, `video_url` |
| Tập phim | `episodes`, `parts`, `playlist` |

Nguồn phát có thể là URL dạng chuỗi hoặc object có `url/src/file/play_url/video_url`; loại nguồn nhận diện HLS (.m3u8), WebM, embed/iframe hoặc MP4 khi có MIME/đuôi tệp rõ ràng. Nguồn không nhận diện được sẽ bị bỏ qua thay vì mặc định coi là MP4. Với HLS, HC.Clip dùng HLS gốc khi trình duyệt hỗ trợ (ví dụ Safari); trình duyệt khác dùng HLS.js. Máy chủ phát vẫn phải cho phép CORS đối với manifest và các segment.

## Khi nào cần adapter riêng?

Mỗi nhà cung cấp có thể dùng tên trường, cấu trúc JSON, token, phân trang, chữ ký URL hoặc API riêng. Nếu API không khớp cấu trúc phổ biến, cần viết adapter riêng dựa trên tài liệu API chính thức và quyền truy cập được cấp. Không thể biến URL trang HTML thành video chỉ bằng cách dán URL vào đây.

## Giới hạn và an toàn

- Đây là trình đọc API JSON, không phải trình quét website hay trình bóc tách HTML.
- Không vượt đăng nhập, paywall, DRM, token, CORS hoặc giới hạn hotlink.
- Chỉ kết nối nguồn mà HC.Clip được phép nhúng/phân phối; xác minh tuổi, sự đồng thuận và quy trình gỡ nội dung trước khi xuất bản.
- Bản ghi nhập vào luôn ở trạng thái draft để quản trị viên kiểm tra poster, metadata và playback.
- Endpoint phải bật CORS cho GitHub Pages origin của HC.Clip. Nếu không, nhà cung cấp cần cung cấp API chính thức có CORS hoặc backend relay được ủy quyền; không dùng proxy mở.

## Phát HLS

- Trình duyệt hỗ trợ HLS gốc phát trực tiếp bằng HTML video.
- Trình duyệt Chromium/Firefox dùng `hls.js` khi Media Source Extensions được hỗ trợ.
- Nếu trình duyệt không hỗ trợ HLS/MSE hoặc server chặn CORS, phát sẽ báo lỗi và thử nguồn dự phòng tiếp theo nếu có.
- Chất lượng thực tế còn phụ thuộc codec, manifest, segment, CORS và chính sách hotlink của máy chủ nguồn.
