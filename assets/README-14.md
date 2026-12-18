Query claim deletion candidates đã có index phù hợp trong migration trước:

```sql
CREATE INDEX IF NOT EXISTS playback_sessions_asset_expiry_idx
  ON playback_sessions (video_id, asset_version, expires_at)
  WHERE revoked_at IS NULL;
```

Index này hỗ trợ trực tiếp điều kiện:

```sql
s.video_id = a.video_id
AND s.asset_version = a.asset_version
AND s.revoked_at IS NULL
AND s.expires_at > now()
```

Thứ tự cột được chọn để PostgreSQL:

1. tìm nhanh theo `video_id`;
2. lọc tiếp theo `asset_version`;
3. thực hiện range scan theo `expires_at`;
4. loại bỏ revoked session ngay từ partial index.

Không thêm một index trùng cấu trúc vì sẽ làm tăng chi phí ghi và vacuum mà không cải thiện query plan.

Ngoài ra migration đã có index riêng cho việc dọn session hết hạn:

```sql
CREATE INDEX IF NOT EXISTS playback_sessions_expiry_idx
  ON playback_sessions (expires_at)
  WHERE revoked_at IS NULL;
```

Sau khi migrate hoặc khi dữ liệu session tăng đáng kể, nên chạy:

```sql
ANALYZE playback_sessions;
ANALYZE video_asset_versions;
```

Có thể kiểm tra query planner bằng:

```sql
EXPLAIN (ANALYZE, BUFFERS)
WITH candidates AS (
  SELECT a.id
  FROM video_asset_versions AS a
  WHERE a.status = 'superseded'
    AND a.delete_after <= now()
    AND a.deleted_at IS NULL
    AND a.legal_hold = FALSE
    AND (a.pinned_until IS NULL OR a.pinned_until <= now())
    AND NOT EXISTS (
      SELECT 1
      FROM playback_sessions AS s
      WHERE s.video_id = a.video_id
        AND s.asset_version = a.asset_version
        AND s.revoked_at IS NULL
        AND s.expires_at > now()
    )
  ORDER BY a.delete_after ASC, a.id ASC
  LIMIT 100
  FOR UPDATE SKIP LOCKED
)
SELECT *
FROM candidates;
```

Expected plan là PostgreSQL sử dụng:

```text
playback_sessions_asset_expiry_idx
```

cho phần `NOT EXISTS`, thay vì sequential scan trên toàn bộ `playback_sessions`. Index hỗ trợ đã có trong [migration PostgreSQL](/home/ubuntu/hls-playback-api-example/migrations/001_create_playback_asset_tables.up.sql), và không tạo thêm index trùng lặp.
