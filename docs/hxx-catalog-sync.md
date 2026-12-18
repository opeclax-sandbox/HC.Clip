# HXX catalog sync

## What it does

- Reads video posts already ingested into `public.telegram_posts` from the configured HC.Clip channel.
- Processes at most 100 rows per request.
- Uses `chat_id:message_id` as the stable external ID and upserts into `public.hxx_source_catalog`.
- Persists `last_post_id`, counts and status in `public.hxx_import_jobs`; a later run resumes from the saved cursor.
- A database trigger mirrors future Telegram post inserts/edits into the catalog and re-checks changed metadata.
- Search and category listing use indexed PostgreSQL functions: `hxx_search_catalog` and `hxx_catalog_categories`.

## Admin operation

Open HC.Clip → Bot Control → **Đồng bộ HXX**. The panel reuses the existing Telegram admin session. It can resume the 100-row import, inspect the pending review queue, preview a Telegram item, edit its category, and record a review decision. Expired approvals are automatically hidden and returned to the pending queue when the admin opens it.

Approvals require a rights holder, license/contract reference, HTTPS evidence URL, and explicit performer-age and consent checks. Metadata-only approval publishes catalog information but keeps playback disabled. Stream approval creates a catalog-ID playback URL; rejection keeps the item hidden.

The panel calls:

`POST /functions/v1/hxx-catalog-sync`

Body actions: `status`, `pending`, `sync`, and `review`. The review action accepts `metadata`, `stream`, or `reject` decisions plus the required rights evidence fields.

Each sync call commits one 100-row batch. The dashboard processes up to ten batches per click, then can be clicked again. If the browser or network stops, the next click resumes from the persisted cursor.

## Catalog and publication rules

Imported rows are always created as `rights_status = 'pending_review'` and `publication_status = 'hidden'`. No playback URL is created during import. The Telegram file ID is kept in private JSON metadata; the poster URL is stored separately. Changed metadata resets approval, clears evidence and hides the row again.

Only rows marked published with `approved_metadata` or `approved_stream` and non-expired rights are returned by the public search RPC. The playback URL is returned only for `approved_stream` through the filtered search RPC; anonymous users cannot select the raw `playback_url` or private Telegram file ID directly from the table. Both public RPCs also require current HTTPS rights evidence plus age and consent verification. `hxx-playback?id=<catalog-uuid>` checks publication state, rights state and expiry on every request before proxying Telegram media. The public listing and Telegram cursor use dedicated B-tree indexes; full-text search uses a GIN index. Admins must verify distribution rights, performer age and consent before changing those states.

## Public HXX website

The HXX homepage calls `hxx_catalog_categories()` and `hxx_search_catalog(query, category, limit, offset)` using the existing Supabase publishable key. Page size is 24; the API clamps limits to 100 and uses a GIN full-text index plus category/status indexes.


## Telegram public reader

The public reader no longer selects `telegram_posts` directly. It uses `hxx_telegram_feed`, which returns safe metadata and thumbnail URLs but never raw video file IDs or `raw_message`. A video playback URL is included only for a published, non-expired, evidence-backed `approved_stream` item. Direct anonymous/authenticated table privileges and the old unrestricted read policy are revoked.


The automatic post trigger is scoped to the configured channel ID only. It ignores no-op updates, updates catalog metadata when a Telegram post changes, and advances the saved job cursor/counters for newly ingested or changed video posts.
