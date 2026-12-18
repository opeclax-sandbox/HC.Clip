# Thiết kế automation dọn asset version cũ

Mục tiêu là xoá các HLS asset đã bị thay thế nhưng vẫn bảo đảm:

- Không xoá `active_asset_version`.
- Không xoá asset chưa hết grace period.
- Không xoá asset còn playback session hoạt động.
- Không xoá asset đang được pin để rollback.
- Có dry-run, audit log, lock chống chạy trùng và retry.
- Có thể khôi phục metadata hoặc dừng quy trình trước khi xoá vật lý.

## Kiến trúc đề xuất

```text
Scheduler
  │
  ├── CronJob / Kubernetes CronJob
  ├── Managed Scheduler
  └── Scheduled CI/CD bằng OIDC
          │
          ▼
Asset Cleanup Worker
          │
          ├── Distributed lock
          ├── Query PostgreSQL candidates
          ├── Kiểm tra active version
          ├── Kiểm tra grace period
          ├── Kiểm tra active playback sessions
          ├── Ghi audit/deletion job
          └── Xoá Object Storage theo batch
                          │
                          ▼
              S3-compatible Object Storage
```

Đây là công việc backend định kỳ thuộc application/platform infrastructure. Với production, nên ưu tiên **Kubernetes CronJob hoặc managed scheduler**. Cron hệ điều hành phù hợp cho một VM đơn lẻ. Scheduled CI/CD nên dùng cho hệ thống nhỏ hoặc khi repository đã là nơi quản lý vận hành chính.

---

# 1. Data model cần có

Nên quản lý từng asset version độc lập thay vì suy luận trực tiếp từ object storage.

```sql
CREATE TABLE video_asset_versions (
  id UUID PRIMARY KEY,
  video_id TEXT NOT NULL,
  asset_version TEXT NOT NULL,
  storage_prefix TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('processing', 'ready', 'active', 'superseded', 'deleting', 'deleted', 'failed')
  ),
  published_at TIMESTAMPTZ,
  superseded_at TIMESTAMPTZ,
  delete_after TIMESTAMPTZ,
  pinned_until TIMESTAMPTZ,
  deletion_started_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (video_id, asset_version)
);
```

Khi version mới được publish:

```text
v4 = active
v3 = superseded
v3.delete_after = now + grace_period
```

Không nên quyết định xoá chỉ dựa trên ngày tạo object. Metadata trong database phải là nguồn quyết định chính; object storage listing chỉ dùng để kiểm tra hoặc phát hiện orphan.

---

# 2. Bổ sung asset version vào playback session

Session hiện tại có `videoId` và `sourceId`, nhưng để bảo đảm không xoá asset đang được phát, nên bổ sung:

```ts
export type PlaybackSession = {
  id: string
  videoId: string
  assetVersion: string
  sourceId: string
  userId: string
  tokenHash: string
  createdAt: number
  expiresAt: number
  revokedAt?: number
}
```

Khi tạo playback session:

```text
video_id = vid_123
asset_version = v4
session_id = ps_abc
```

Có thể kiểm tra active session theo hai cách.

## Cách A: PostgreSQL là nguồn chính

Lưu bảng:

```sql
CREATE TABLE playback_sessions (
  session_id TEXT PRIMARY KEY,
  video_id TEXT NOT NULL,
  asset_version TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

Candidate chỉ được xoá khi:

```sql
NOT EXISTS (
  SELECT 1
  FROM playback_sessions s
  WHERE s.video_id = a.video_id
    AND s.asset_version = a.asset_version
    AND s.expires_at > now()
    AND s.revoked_at IS NULL
)
```

Đây là cách dễ audit và đáng tin cậy hơn.

## Cách B: Redis secondary index

Nếu muốn kiểm tra nhanh bằng Redis, tạo set:

```text
hls-playback:asset:{video_id}:{asset_version}:sessions
```

Khi tạo session:

```text
SADD hls-playback:asset:vid_123:v4 ps_abc
EXPIRE hls-playback:asset:vid_123:v4 172800
```

Khi revoke hoặc kết thúc session:

```text
SREM hls-playback:asset:vid_123:v4 ps_abc
```

Không nên dùng `KEYS *` trong cleanup job. Nếu cần quét Redis, dùng `SCAN`, nhưng PostgreSQL vẫn nên là nguồn audit chính.

---

# 3. Quy tắc candidate an toàn

Một asset chỉ đủ điều kiện xoá khi thỏa tất cả điều kiện:

```text
status = superseded
AND delete_after <= now()
AND asset_version != current active version
AND pinned_until IS NULL OR pinned_until <= now()
AND không còn playback session active
AND không có deletion job đang chạy
AND asset không bị legal hold
```

Có thể biểu diễn bằng query:

```sql
SELECT a.*
FROM video_asset_versions a
JOIN videos v ON v.id = a.video_id
WHERE a.status = 'superseded'
  AND a.delete_after <= now()
  AND a.deleted_at IS NULL
  AND (
    a.pinned_until IS NULL
    OR a.pinned_until <= now()
  )
  AND a.asset_version <> v.active_asset_version
  AND NOT EXISTS (
    SELECT 1
    FROM playback_sessions s
    WHERE s.video_id = a.video_id
      AND s.asset_version = a.asset_version
      AND s.expires_at > now()
      AND s.revoked_at IS NULL
  )
ORDER BY a.delete_after ASC
LIMIT 500;
```

Nên khóa row khi claim:

```sql
SELECT id
FROM video_asset_versions
WHERE ...
FOR UPDATE SKIP LOCKED;
```

Cách này cho phép nhiều worker chạy an toàn mà không xử lý cùng một asset.

---

# 4. Grace period

Grace period phải lớn hơn thời gian sống tối đa của:

- signed playback token;
- Redis playback session;
- CDN cache cũ;
- client có thể giữ playlist;
- thời gian rollback vận hành.

Công thức thực tế:

```text
grace_period >= max(
  playback_session_ttl,
  signed_token_ttl,
  playlist_cache_ttl,
  rollback_window
) + safety_margin
```

Ví dụ:

```text
session TTL:       10 phút
signed token TTL:  10 phút
playlist cache:    5 phút
rollback window:   24 giờ
safety margin:     12 giờ
--------------------------------
grace period:      48 giờ
```

Khuyến nghị ban đầu:

```text
GRACE_PERIOD_HOURS=48
```

Với video quan trọng hoặc hệ thống chưa có rollback tốt, dùng 7 ngày.

---

# 5. Quy trình cleanup hai pha

## Pha 1: candidate scan và mark

Worker không xoá ngay. Nó:

1. lấy candidate từ database;
2. kiểm tra lại `active_asset_version`;
3. kiểm tra playback session;
4. kiểm tra `legal_hold` hoặc `pinned_until`;
5. chuyển trạng thái:

```text
superseded → deleting
```

6. ghi `deletion_started_at`;
7. tạo audit record.

## Pha 2: xoá object vật lý

Worker xoá toàn bộ object dưới:

```text
storage_prefix = hls/vid_123/v3/
```

Sau đó:

```text
deleting → deleted
deleted_at = now()
```

Nếu xoá thất bại:

```text
deleting → failed
```

và lưu lỗi để retry.

Không nên xoá metadata database trước object storage. Nếu database record bị xoá trước, sẽ mất thông tin để retry hoặc audit.

---

# 6. Bảo vệ chống xoá nhầm

Cleanup worker nên có các guard sau:

```ts
function canDelete(asset: AssetVersion, context: DeleteContext): boolean {
  if (asset.status !== 'superseded') return false
  if (asset.assetVersion === context.activeVersion) return false
  if (asset.deleteAfter > context.now) return false
  if (asset.pinnedUntil && asset.pinnedUntil > context.now) return false
  if (context.activeSessionCount > 0) return false
  if (asset.legalHold) return false
  return true
}
```

Các điều kiện bổ sung:

- `DRY_RUN=true` mặc định trong lần triển khai đầu.
- giới hạn số asset mỗi lần chạy;
- giới hạn số object mỗi batch;
- reject nếu prefix không đúng pattern;
- reject nếu prefix rỗng hoặc quá rộng;
- reject nếu asset path không chứa `video_id` và `asset_version`;
- không cho phép xoá root bucket hoặc prefix cấp cao;
- không xoá object ngoài bucket đã cấu hình.

Ví dụ prefix hợp lệ:

```text
hls/vid_123/v3/
```

Prefix không hợp lệ:

```text
hls/
/
bucket-root
```

---

# 7. Pseudocode worker

```ts
async function runCleanup(options: CleanupOptions) {
  const lock = await acquireDistributedLock('hls-asset-cleanup', 30 * 60)

  if (!lock.acquired) {
    console.log(JSON.stringify({
      event: 'cleanup_skipped',
      reason: 'lock_held'
    }))
    return
  }

  try {
    const candidates = await db.findDeletionCandidates({
      gracePeriodHours: options.gracePeriodHours,
      batchSize: options.batchSize
    })

    for (const asset of candidates) {
      const latest = await db.getAssetForUpdate(asset.id)

      if (!latest || !await revalidateDeletionGuards(latest)) {
        await db.recordAudit({
          assetId: asset.id,
          action: 'delete_skipped',
          reason: 'guard_failed'
        })
        continue
      }

      if (options.dryRun) {
        await db.recordAudit({
          assetId: asset.id,
          action: 'delete_dry_run',
          storagePrefix: latest.storagePrefix
        })
        continue
      }

      await db.markDeleting(latest.id)

      try {
        await objectStorage.deletePrefix(latest.storagePrefix, {
          batchSize: 1000,
          maxRetries: 3
        })

        await db.markDeleted(latest.id)

        await db.recordAudit({
          assetId: latest.id,
          action: 'asset_deleted',
          storagePrefix: latest.storagePrefix
        })
      } catch (error) {
        await db.markDeletionFailed(latest.id, String(error))

        await db.recordAudit({
          assetId: latest.id,
          action: 'delete_failed',
          error: String(error)
        })
      }
    }
  } finally {
    await releaseDistributedLock(lock)
  }
}
```

Distributed lock có thể dùng:

- PostgreSQL advisory lock;
- Redis `SET lock-key value NX EX 1800`;
- Kubernetes Lease;
- CI/CD concurrency group.

Nếu đã dùng Redis, PostgreSQL advisory lock vẫn phù hợp vì cleanup candidate thuộc database.

---

# 8. Cron trên VM

Nếu hệ thống chạy trên một VM duy nhất, dùng `flock` để chống chạy trùng:

```cron
15 03 * * * ubuntu \
  flock -n /var/run/hls-asset-cleanup.lock \
  /opt/hls-api/bin/asset-cleanup \
    --grace-hours=48 \
    --batch-size=500 \
    --delete \
    >> /var/log/hls-asset-cleanup.log 2>&1
```

Khuyến nghị chạy lúc tải thấp, ví dụ 03:15 UTC.

Lần đầu chạy:

```bash
/opt/hls-api/bin/asset-cleanup \
  --grace-hours=48 \
  --batch-size=100 \
  --dry-run
```

Sau khi xem audit report:

```bash
/opt/hls-api/bin/asset-cleanup \
  --grace-hours=48 \
  --batch-size=500 \
  --delete
```

Cron phù hợp khi:

- chỉ có một runtime host;
- credentials đã được inject qua environment/Secret Manager;
- có log aggregation;
- không cần autoscaling worker.

Không nên chạy cron trong web process bằng `setInterval`, vì khi scale nhiều instance sẽ tạo nhiều cleanup worker trùng nhau.

---

# 9. Kubernetes CronJob

Đây là lựa chọn phù hợp hơn cho production containerized:

```yaml
apiVersion: batch/v1
kind: CronJob
metadata:
  name: hls-asset-cleanup
spec:
  schedule: "15 3 * * *"
  concurrencyPolicy: Forbid
  startingDeadlineSeconds: 1800
  successfulJobsHistoryLimit: 3
  failedJobsHistoryLimit: 5
  jobTemplate:
    spec:
      backoffLimit: 3
      activeDeadlineSeconds: 1800
      template:
        spec:
          restartPolicy: Never
          serviceAccountName: hls-asset-cleanup
          containers:
            - name: cleanup
              image: registry.example.com/hls-api:2026-12-17
              command:
                - node
                - dist/jobs/asset-cleanup.js
              args:
                - --grace-hours=48
                - --batch-size=500
                - --delete
              envFrom:
                - secretRef:
                    name: hls-api-runtime
              resources:
                requests:
                  cpu: 100m
                  memory: 256Mi
                limits:
                  cpu: 1
                  memory: 1Gi
```

Điểm quan trọng:

- `concurrencyPolicy: Forbid`;
- `activeDeadlineSeconds` để job không chạy vô hạn;
- `backoffLimit` giới hạn retry;
- dùng workload identity hoặc IAM role thay vì access key hardcode;
- chỉ cấp quyền `List/Get/DeleteObject` trong prefix cần thiết;
- không cấp quyền xoá toàn bucket.

---

# 10. Scheduled CI/CD

Scheduled CI/CD phù hợp khi:

- repository đã quản lý migration và cleanup script;
- cloud provider hỗ trợ OIDC;
- muốn audit qua pipeline;
- tần suất chỉ một lần mỗi ngày;
- không muốn chạy thêm infrastructure worker.

Ví dụ GitHub Actions:

```yaml
name: HLS asset cleanup

on:
  schedule:
    - cron: "15 3 * * *"
  workflow_dispatch:
    inputs:
      dry_run:
        description: "Only report candidates"
        required: true
        default: true
        type: boolean

concurrency:
  group: hls-asset-cleanup
  cancel-in-progress: false

jobs:
  cleanup:
    runs-on: ubuntu-latest
    permissions:
      id-token: write
      contents: read

    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm

      - run: npm ci

      - name: Configure cloud identity
        uses: cloud-provider/configure-oidc@v1
        with:
          role-to-assume: arn:cloud:iam::ACCOUNT:role/hls-asset-cleanup

      - name: Run cleanup
        env:
          DATABASE_URL: ${{ secrets.DATABASE_URL }}
          REDIS_URL: ${{ secrets.REDIS_URL }}
          OBJECT_STORAGE_BUCKET: licensed-hls-assets
          GRACE_PERIOD_HOURS: "48"
        run: |
          if [ "${{ inputs.dry_run }}" = "true" ]; then
            npm run asset-cleanup -- --dry-run --batch-size=100
          else
            npm run asset-cleanup -- --delete --batch-size=500
          fi
```

Không nên lưu access key dài hạn trong CI secrets nếu OIDC có thể sử dụng.

Scheduled CI/CD có một hạn chế: nếu runner hoặc provider outage xảy ra, job có thể bị trễ. Cleanup không nên là critical path của playback.

---

# 11. Object Storage lifecycle policy

Nên dùng lifecycle policy như lớp bảo vệ thứ hai, không phải nguồn quyết định chính.

Ví dụ:

```text
prefix: hls-trash/
expire after: 7 days
```

Thay vì xoá trực tiếp asset production:

```text
hls/vid_123/v3/
```

có thể:

1. cleanup worker xác nhận asset đủ điều kiện;
2. chuyển object sang:

```text
hls-trash/vid_123/v3/
```

3. lifecycle policy xoá sau 7 ngày.

Tuy nhiên, rename/move trong S3 thực chất là copy rồi delete, nên có thêm chi phí và thời gian. Cách này phù hợp khi yêu cầu rollback cao.

Một mô hình khác:

```text
active asset → mark deleting → delete trực tiếp
```

và giữ metadata tombstone trong database 30 ngày.

---

# 12. Audit và alerting

Mỗi lần chạy nên tạo summary:

```json
{
  "job": "hls-asset-cleanup",
  "run_id": "cleanup_20261217_031500",
  "mode": "delete",
  "candidates": 42,
  "deleted": 39,
  "skipped_active_session": 2,
  "skipped_guard_failed": 1,
  "failed": 0,
  "objects_deleted": 12840,
  "bytes_reclaimed": 48392010240,
  "duration_ms": 184320
}
```

Cần alert khi:

- cleanup job fail;
- số lượng candidate tăng liên tục;
- có asset ở trạng thái `deleting` quá lâu;
- deletion failure rate vượt ngưỡng;
- object storage delete permission bị từ chối;
- active version bị phát hiện trong candidate;
- bytes xoá bất thường;
- Redis/PostgreSQL không truy cập được.

Không log signed URL, token, cookie hoặc origin credentials.

---

# 13. Retry và idempotency

Object deletion phải idempotent:

- xoá object không tồn tại được coi là thành công;
- retry riêng từng batch;
- không retry vô hạn;
- lưu `last_error` và `attempt_count`;
- exponential backoff.

Ví dụ:

```text
attempt 1: 30 giây
attempt 2: 2 phút
attempt 3: 10 phút
```

Nếu job bị kill sau khi xoá một phần:

```text
status = deleting
```

lần chạy sau tiếp tục xoá cùng prefix. Không đánh dấu `deleted` cho tới khi list prefix xác nhận không còn object hoặc provider trả về trạng thái hoàn tất.

---

# 14. Runbook vận hành

## Dry-run

```bash
npm run asset-cleanup -- \
  --grace-hours=48 \
  --batch-size=100 \
  --dry-run
```

## Kiểm tra một asset

```bash
npm run asset-cleanup -- \
  --video-id=vid_123 \
  --asset-version=v3 \
  --inspect
```

## Pause cleanup

Tạm dừng CronJob:

```bash
kubectl patch cronjob hls-asset-cleanup \
  -p '{"spec":{"suspend":true}}'
```

## Khôi phục asset chưa bị xoá vật lý

Nếu asset đã chuyển `superseded → deleting` nhưng chưa xoá:

```sql
UPDATE video_asset_versions
SET status = 'superseded',
    deletion_started_at = NULL
WHERE video_id = 'vid_123'
  AND asset_version = 'v3';
```

Không tự động khôi phục nếu object đã bị xoá.

---

# 15. Cấu hình khuyến nghị ban đầu

```env
ASSET_CLEANUP_ENABLED=true
ASSET_CLEANUP_SCHEDULE=15 3 * * *
ASSET_CLEANUP_GRACE_HOURS=48
ASSET_CLEANUP_BATCH_SIZE=500
ASSET_CLEANUP_DRY_RUN=false
ASSET_CLEANUP_MAX_OBJECTS_PER_RUN=50000
ASSET_CLEANUP_LOCK_TTL_SECONDS=1800
ASSET_CLEANUP_REQUIRE_NO_ACTIVE_SESSIONS=true
ASSET_CLEANUP_REQUIRE_NOT_PINNED=true
```

Trong lần triển khai đầu:

```env
ASSET_CLEANUP_DRY_RUN=true
```

Chạy dry-run trong ít nhất vài chu kỳ, đối chiếu audit với catalog và playback logs, sau đó mới bật xoá vật lý.

## Khuyến nghị cuối

Với hệ thống HLS đang dùng Redis session và Object Storage, phương án cân bằng nhất là:

1. **Kubernetes CronJob hoặc managed scheduler mỗi ngày**.
2. **PostgreSQL giữ asset version và deletion state**.
3. **Playback session lưu `assetVersion`**.
4. **Grace period mặc định 48 giờ**.
5. **Distributed lock và `FOR UPDATE SKIP LOCKED`**.
6. **Dry-run trước, sau đó xoá theo batch**.
7. **Object Storage lifecycle policy làm lớp bảo vệ bổ sung**.
8. **Không xoá asset nếu còn session active, đang active, pinned hoặc legal hold**.
