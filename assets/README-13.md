Đã triển khai module Node.js/TypeScript dùng `pg` để truy vấn và cập nhật lifecycle của `video_asset_versions`.

File chính:

- [src/asset-lifecycle-store.ts](/home/ubuntu/hls-playback-api-example/src/asset-lifecycle-store.ts)

Dependency đã thêm:

- `pg`
- `@types/pg`

Build TypeScript đã chạy thành công.

## Các thao tác được hỗ trợ

### Truy vấn

```ts
const store = new AssetLifecycleStore()

const versions = await store.listByVideo('video-demo-001')
const active = await store.getActive('video-demo-001')
```

Module hỗ trợ:

- Liệt kê toàn bộ version của video.
- Lấy version đang `active`.
- Kiểm tra asset có playback session còn hạn hay không.
- Truy vấn candidate phục vụ cleanup.

### Activate version mới

```ts
await store.activateVersion(
  'video-demo-001',
  'v4',
  48,
)
```

Thao tác này chạy trong transaction:

1. Lock active version hiện tại.
2. Chuyển version cũ sang `superseded`.
3. Gán `superseded_at`.
4. Tính `delete_after` theo grace period.
5. Chuyển version mới sang `active`.
6. Dựa thêm vào partial unique index để bảo đảm không có hai active version cùng lúc.

### Claim asset cần xoá

```ts
const candidates = await store.claimDeletionCandidates(100)
```

Query claim có các guard:

- `status = 'superseded'`.
- `delete_after <= now()`.
- Không có `legal_hold`.
- Không còn `pinned_until`.
- Không có playback session chưa revoke và chưa hết hạn.
- Dùng `FOR UPDATE SKIP LOCKED` để nhiều worker không claim trùng asset.
- Chuyển atomic từ `superseded` sang `deleting`.

### Đánh dấu xoá thành công

Chỉ gọi sau khi object storage đã xoá thành công:

```ts
await store.markDeleted(asset.id)
```

Thao tác này chuyển:

```text
deleting → deleted
```

và ghi `deleted_at`.

### Ghi nhận lỗi xoá

```ts
await store.markDeletionFailed(
  asset.id,
  'Object storage timeout',
)
```

Thao tác này:

- chuyển asset sang `failed`;
- tăng `delete_attempts`;
- lưu `last_error`.

Có thể đưa asset lỗi trở lại queue bằng:

```ts
await store.requeueFailed(asset.id)
```

## Ví dụ cleanup flow

```ts
const store = new AssetLifecycleStore({
  connectionString: process.env.DATABASE_URL,
  maxConnections: 10,
})

try {
  const candidates = await store.claimDeletionCandidates(100)

  for (const asset of candidates) {
    try {
      await objectStorage.deletePrefix(
        asset.storageBucket,
        asset.storagePrefix,
      )

      await store.markDeleted(asset.id)
    } catch (error) {
      await store.markDeletionFailed(asset.id, String(error))
    }
  }
} finally {
  await store.close()
}
```

`DATABASE_URL` cần được cấu hình, ví dụ:

```env
DATABASE_URL=postgresql://app_user:password@127.0.0.1:5432/hls_catalog
```

Module chưa chạy integration test với PostgreSQL runtime trong sandbox; hiện đã xác nhận TypeScript compilation thành công. Khi kết nối thực tế, cần chạy migration PostgreSQL trước và bảo đảm bảng `playback_sessions` đã lưu `asset_version` tương ứng với Redis session store.
