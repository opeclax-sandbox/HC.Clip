Đã hoàn thành slide deck 8 trang tổng quan cấu trúc dữ liệu của `hcclip-site`.

Nội dung deck:

1. **Cover**: HC.Clip · Kiến trúc dữ liệu, kèm ảnh data center tông tối.
2. **Bức tranh tổng quan**: 4 KPI (560 video, 8 category, 4 hostname, 100% HLS) và 3 điểm chính.
3. **Schema catalog.json**: code block cấu trúc `generated` / `categories` / `videos` cùng giải thích từng khoá.
4. **Video record · 9 field**: bảng độ phủ và ghi chú chất lượng dữ liệu của từng field.
5. **Phân bố theo category**: biểu đồ cột native với số lượng thực tế và 3 insight tỷ lệ.
6. **Hostname phân phối stream**: biểu đồ cột theo host, mẫu URL `host/YYYYMMDD/token/index.m3u8` và các giới hạn suy luận.
7. **Từ catalog đến player**: 5 bước data flow `loadCatalog → streamMap → resolveStream → Watch → Player`.
8. **Chất lượng dữ liệu và ranh giới sử dụng**: 3 rủi ro chính (duration không chuẩn hoá, thiếu author/license, stream chưa xác minh) kèm schema đề xuất.

Deck dùng palette tối `#07070A` với accent vàng `#F5B301`, font Be Vietnam Pro, thẻ góc vuông viền 1px, không gradient hay đổ bóng — bám theo tinh thần dashboard kỹ thuật của Telegram Video Hub. Các URL stream đầy đủ không được đưa vào slide; chỉ mô tả cấu trúc và hostname ở mức phân tích.

[HC.Clip Data Architecture Overview](manus-resource://manus-slides/deck/hc-clip-data-architecture-overvi-mxrbr43p-852c901e)
