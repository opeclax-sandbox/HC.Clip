# HC.Clip Telegram video flow

## Flow

1. The Telegram webhook stores message metadata and the bot's `file_id` in `telegram_posts`. It does not download or rehost the media.
2. An authenticated HC.Clip admin imports a post through the `telegram-media` Edge Function. The function validates the Supabase user session and the admin role, then checks the Telegram Bot API file metadata before creating a draft through `import_telegram_video`.
3. Telegram Bot API downloads are capped at 20 MB. Files above that limit are rejected before a draft is created; the app must not attempt alternate Telegram endpoints or private-channel scraping.
4. The playback endpoint only serves a file when its exact media URL belongs to a published video with a non-null rights attestation and a matching Telegram post/file ID.
5. Drafts remain private to the catalog until an admin publishes them. The website player can play the published MP4 URL through the existing HTML video player.

## Larger videos

For videos above Telegram's Bot API download limit, use one of these authorized paths:
- Upload the original file directly in Video Studio (current Supabase Free upload policy in this project caps a single file at 50 MB).
- Embed a post from a public Telegram channel when the channel owner permits embedding and the post is public. Private channel posts are not made public by this workflow.

No bot token or Supabase service-role key is sent to the browser. The Edge Function is configured with `verify_jwt = false` because the GET route is intentionally public for published media; its POST import route independently validates the caller's Supabase JWT and admin role. Keep the service-role key and bot token in Supabase Edge Function Secrets only.
