Đã tạo migration PostgreSQL chi tiết cho asset version và playback session.

Các file:

- [Migration tạo bảng và index](/home/ubuntu/hls-playback-api-example/migrations/001_create_playback_asset_tables.up.sql)
- [Migration rollback](/home/ubuntu/hls-playback-api-example/migrations/001_create_playback_asset_tables.down.sql)

## Nội dung migration

### `video_asset_versions`

Bao gồm:

- `video_id`
- `asset_version`
- `storage_bucket`
- `storage_prefix`
- `manifest_path`
- `source_id`
- lifecycle status:
  - `processing`
  - `ready`
  - `active`
  - `superseded`
  - `deleting`
  - `deleted`
  - `failed`
- `delete_after`
- `pinned_until`
- `legal_hold`
- `deletion_started_at`
- `deleted_at`
- `delete_attempts`
- `last_error`
- `created_at`
- `updated_at`

Constraint quan trọng:

- Mỗi `(video_id, asset_version)` là duy nhất.
- Mỗi `(storage_bucket, storage_prefix)` là duy nhất.
- Mỗi video chỉ có tối đa một version `active`.
- Asset `deleted` bắt buộc có `deleted_at`.
- Asset `deleting` bắt buộc có `deletion_started_at`.
- `delete_after` không thể trước `superseded_at`.
- Không chấp nhận ID hoặc storage path rỗng.

### `playback_sessions`

Bao gồm:

- `session_id`
- `video_id`
- `asset_version`
- `source_id`
- `user_id`
- `token_hash`
- `created_at`
- `expires_at`
- `revoked_at`
- `last_seen_at`
- `metadata`

Raw signed token không được lưu; chỉ lưu `token_hash`.

### Index chính

- Partial unique index bảo đảm một active asset version trên mỗi video.
- Cleanup candidates theo `delete_after`.
- Lookup active version theo `video_id` và `status`.
- Kiểm tra session đang dùng asset:

```sql
(video_id, asset_version, expires_at)
WHERE revoked_at IS NULL
```

- Cleanup session hết hạn.
- Tra cứu session theo user và source.

Migration cũng tạo view:

```sql
active_playback_sessions
```

View này chỉ trả về session chưa revoke và chưa hết hạn, giúp cleanup worker kiểm tra asset đang còn được sử dụng.

Đã xác nhận cả hai file tồn tại và migration có đầy đủ transaction, table, index, view và rollback. Chưa chạy migration trên PostgreSQL runtime thực tế trong sandbox.
