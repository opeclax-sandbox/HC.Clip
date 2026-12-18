# HC.Clip backend setup (Supabase)

HC.Clip is live at https://websitexcode.github.io/HC.Clip/ and connected to the Supabase project `sidvcjgfdnmspvwwalmj` (Seoul region). The project URL and publishable key are prefilled in `.env.example`; the publishable key is safe for browser use when Row Level Security is enabled. Never put a `service_role` or secret key in a `VITE_*` variable or browser code.

## 1. Configure the frontend

Copy `.env.example` to `.env.local`. Keep `.env.local` out of Git. The app accepts `VITE_SUPABASE_PUBLISHABLE_KEY` (preferred) and the legacy `VITE_SUPABASE_ANON_KEY` name.

## 2. Database migrations

The migrations in `supabase/migrations/` create:
- `profiles`: user profile and role
- `videos`: title, metadata, asset paths and publication status
- `favorites`: per-user saved videos
- `watch_progress`: per-user playback progress
- `video-assets`: private Storage bucket for authorized media

All public tables have Row Level Security enabled. Visitors can read published video metadata. Only admins can manage videos and media. The admin-check function is placed in the non-exposed `private` schema; the signup trigger function cannot be invoked through the Data API.

## 3. Create the first administrator

Register your own account in HC.Clip. Find its UUID in Supabase **Authentication → Users**. In the SQL Editor, run this statement with that UUID:

```sql
update public.profiles
set role = 'admin'
where id = 'YOUR_AUTH_USER_UUID';
```

Do not expose admin-role changes through public signup or client-side metadata.

## 4. Authentication URLs

In **Authentication → URL Configuration**, set the Site URL to the deployed HC.Clip URL and add local/deployed callback URLs to the Redirect URLs allowlist. This must be completed after choosing the hosting domain.

## 5. Telegram admin dashboard

The admin dashboard uses Telegram OpenID Connect. Configure the Telegram Login/OIDC client and register this exact callback URL with Telegram:

```text
https://sidvcjgfdnmspvwwalmj.supabase.co/functions/v1/telegram-dashboard?action=callback
```

Set these Supabase Edge Function secrets for `telegram-dashboard`:

- `TELEGRAM_OIDC_CLIENT_ID` and `TELEGRAM_OIDC_CLIENT_SECRET`: credentials from the Telegram OIDC client
- `TELEGRAM_OIDC_REDIRECT_URI`: the registered callback URL above (must match exactly)
- `HC_CLIP_SITE_URL`: deployed HC.Clip base URL, for example `https://websitexcode.github.io/HC.Clip`

The function validates Telegram's signed ID token and only grants access to the configured administrator's Telegram account. Keep the OIDC client secret and Supabase service-role key server-side; never add them to `.env.local` variables prefixed with `VITE_`.

## 6. Local development

```bash
cp .env.example .env.local
npm install
npm run dev
```

After signing in as the administrator, use the **Admin** shortcut in the top navigation to open Video Studio. Create a draft or publish immediately, upload a video and poster, edit metadata, change publication state, or delete a catalog record. The home page loads published rows and playback uses short-lived signed Storage URLs.

## Media and production notes

- Upload only video and artwork that HC.Clip has permission to store and distribute.
- The Storage bucket is private; do not make the video bucket public.
- The current browser upload helper is suitable for an MVP. For large files, implement resumable TUS uploads or use a dedicated video platform/CDN with transcoding and adaptive HLS/DASH.
- Generate short-lived signed URLs only after checking the viewer's entitlement.
- Add moderation, audit logs, billing controls and backups before production scale.
