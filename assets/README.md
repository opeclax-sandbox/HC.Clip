# `hcclip-site`.

## 1. Framework và build tool

- **React 19.2.4**: xây dựng giao diện component-based.
- **React DOM 19.2.4**: mount ứng dụng vào DOM.
- **Vite 8.0.4**: dev server và bundler.
- **TypeScript 6.0.2**: type-checking và phát triển mã nguồn TypeScript.
- **`@vitejs/plugin-react` 6.0.1**: tích hợp React với Vite.

Project không dùng React Router. Routing được tự xây dựng bằng **URL hash**, với các route:

- `#/`
- `#/the-loai/:slug`
- `#/tim-kiem/:query`
- `#/xem/:slug`

## 2. Thư viện giao diện và tiện ích

### Styling

- **Tailwind CSS 3.4.19**
- **PostCSS 8.5.10**
- **Autoprefixer 10.5.0**
- **`tailwind-merge` 3.5.0**: gộp class Tailwind tránh xung đột.
- **`clsx` 2.1.1**: tạo className có điều kiện.
- **`class-variance-authority` 0.7.1**: được khai báo trong dependency, nhưng không thấy import trực tiếp trong phần source đã kiểm tra.

Theme Tailwind có palette riêng:

- `ink`: nền dark
- `gold`: màu vàng chủ đạo
- `ember`: màu cảnh báo/lỗi
- `text`: các cấp độ màu chữ

Font được cấu hình là **Be Vietnam Pro**, với fallback `system-ui`.

### Animation

- **Framer Motion 12.38.0**: animation và transition cho một số UI component.
- Ngoài ra Tailwind có custom animation:
  - `fade-up`
  - `fade-in`
  - `shimmer`
  - `pulse-soft`

### Icon

- **Lucide React 1.8.0**: icon cho play, search, menu, close, calendar, eye, refresh, warning, signal, arrow và các thao tác UI khác.

### HLS playback

- **hls.js 1.7.5**: tải và phát các stream `.m3u8` trong component `Player`.
- Player có:
  - phát HLS qua `Hls.isSupported()`
  - fallback phát trực tiếp bằng HTML5 video
  - retry
  - đổi channel/source
  - trạng thái loading và lỗi
  - mở URL stream bên ngoài

## 3. Component chính của ứng dụng

### Application shell

- `src/App.tsx`
  - quản lý hash routing
  - tải catalog
  - tạo layout chung
  - kết nối `Header`, `Footer`, `Home`, `Watch`
  - hiển thị loading skeleton khi catalog chưa tải xong

### Layout/site components

- `src/components/site/Header.tsx`
  - logo HC.Clip
  - navigation
  - tìm kiếm
  - chuyển ngôn ngữ Việt/Trung
  - mobile menu

- `src/components/site/Footer.tsx`
  - thông tin footer
  - community/Telegram link
  - ghi chú nội dung

- `src/components/site/PosterCard.tsx`
  - thẻ poster video
  - ảnh cover
  - tiêu đề
  - category
  - lượt xem
  - animation hover
  - link tới trang xem

- `src/components/site/Player.tsx`
  - HTML5 video player
  - HLS.js integration
  - loading state
  - error state
  - retry
  - mở stream bên ngoài

### Page components

- `src/pages/Home.tsx`
  - featured video
  - danh sách poster
  - category chips
  - tìm kiếm
  - lọc category
  - load more
  - empty state

- `src/pages/Watch.tsx`
  - trang xem video
  - chọn channel/line
  - hiển thị category, thời lượng, lượt xem
  - video liên quan
  - xử lý lỗi stream

### UI primitives có sẵn

Trong `src/components/ui/` có các component hiệu ứng và trang trí:

- `AnimatedShinyText`
- `BentoGrid`
- `BlurIn`
- `DotPattern`
- `GlowingStars`
- `GradientBorder`
- `GridPattern`
- `InfiniteMovingCards`
- `Marquee`
- `MovingBorder`
- `NumberTicker`
- `Particles`
- `Ripple`
- `Spotlight`
- `SpotlightCard`
- `TextGenerateEffect`

Ngoài ra có:

- `src/components/layout/Section.tsx`

## 4. Module dữ liệu và logic nội bộ

### Catalog/API layer

`src/lib/api.ts` chịu trách nhiệm:

- tải catalog từ `/data/catalog.json`
- chuyển raw catalog sang các type frontend
- chuyển đổi category/video
- lưu `streamMap`
- resolve stream URL
- cache stream trong 12 phút
- quản lý ba channel:
  - `/api/`
  - `/api2/`
  - `/api3/`

Module cũng có các hàm admin PocketBase:

- `getToken`
- `setToken`
- `clearToken`
- `adminLogin`
- `adminRegister`

### Type definitions

`src/lib/types.ts` định nghĩa:

- `Video`
- `Category`
- `Episode`
- `PlayLine`
- `AdminUser`

### Internationalization

`src/lib/i18n.tsx` cung cấp:

- `LangProvider`
- `useI18n`
- ngôn ngữ `vi`
- ngôn ngữ `zh`
- lưu ngôn ngữ vào `localStorage`
- cập nhật `document.documentElement.lang`

### Utility

`src/lib/utils.ts` cung cấp hàm:

- `cn()`

Hàm này kết hợp `clsx` và `tailwind-merge` để tạo className linh hoạt.

## 5. Script và dữ liệu tĩnh

### Dữ liệu

- `public/data/catalog.json`
  - catalog video
  - category
  - poster
  - duration
  - view count
  - stream URL

- `public/posters/`
  - nhiều ảnh poster JPG/PNG dùng trong catalog.

### Script Python

- `scripts/build_catalog.py`
  - xây dựng hoặc tái tạo catalog.

- `scripts/scrape.py`
  - script thu thập dữ liệu từ nguồn bên ngoài.

Theo `STATUS.md`, catalog hiện được mô tả là lấy từ các nguồn MacCMS như:

- `apiyutu.com`
- `lbapi9.com`
- `slapibf.com`

## 6. Công cụ kiểm tra và lint

Các dependency phát triển gồm:

- ESLint 9.39.4
- `@eslint/js`
- `eslint-plugin-react-hooks`
- `eslint-plugin-react-refresh`
- `typescript-eslint`
- `globals`
- `@types/node`
- `@types/react`
- `@types/react-dom`

Các npm scripts:

```bash
npm run dev
npm run build
npm run lint
npm run preview
```

## 7. Dependency được khai báo nhưng chưa thấy dùng trực tiếp

Trong source đã quét, các package sau được khai báo nhưng không thấy import trực tiếp trong các component chính:

- `@radix-ui/react-dialog`
- `@radix-ui/react-slot`
- `class-variance-authority`

Chúng có thể là dependency còn sót lại từ template hoặc dành cho các component chưa được sử dụng.

## Lưu ý về phạm vi an toàn

`hcclip-site` không cùng kiến trúc với Telegram Video Hub. Nó có:

- scraping script
- external MacCMS sources
- direct HLS stream URLs
- các endpoint `/api/`, `/api2/`, `/api3/`
- cơ chế đổi nguồn phát trực tiếp

Vì vậy, các thành phần playback và scraping của project này không nên được tích hợp vào Telegram Video Hub hiện tại, vốn đang giữ phạm vi **licensed content only**, không scraping và không phát media chưa được xác minh.
