# HC.Clip Telegram video flow

## Flow

1. The Telegram webhook stores message metadata and the bot's `file_id` in `telegram_posts`. It does not download or rehost the media.
2. An authenticated HC.Clip admin imports a post through `telegram-dashboard` using the existing Telegram OIDC admin session. The function validates that session, checks Telegram Bot API file metadata, and creates a draft in the database.
3. Telegram Bot API downloads are capped at 20 MB. Files above that limit are rejected before a draft is created; the app must not attempt alternate Telegram endpoints or private-channel scraping.
4. The playback endpoint only serves a file when its exact media URL belongs to a published video with a non-null rights attestation and a matching Telegram post/file ID.
5. Drafts remain private to the catalog until an admin publishes them. The website player can play the published MP4 URL through the existing HTML video player.

## Larger videos

For videos above Telegram's Bot API download limit, upload the original file directly through Video Studio (current project policy caps a single file at 50 MB). Public Telegram channel embedding is not implemented in this flow.

No bot token or Supabase service-role key is sent to the browser. The `telegram-dashboard` import and publish actions validate the existing Telegram OIDC admin session (or a Supabase admin JWT). The `telegram-media` Edge Function is configured with `verify_jwt = false` because its GET route is public for published media, but it checks publication and rights against the database on every request. Keep the service-role key and bot token in Supabase Edge Function Secrets only.
