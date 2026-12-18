# HC.Clip independent MVP — implementation plan

## Current repository baseline

The existing product is a React 18 + Vite static frontend. It has Supabase Auth, a Supabase-backed video catalog/admin panel, and GitHub Pages deployment. The production branch must remain unchanged until a separately hosted preview has passed acceptance tests.

## MVP components

1. Mobile-first catalog UI: categories, search, poster grid, details and player.
2. Metadata model: videos, categories, episodes, and multiple authorized playback sources.
3. Admin UI: authenticated create/edit/archive/publish, poster management, JSON import, and bilingual Vietnamese/Simplified Chinese labels.
4. REST API: read catalog, category, search, pagination, detail, episode and source endpoints; protected admin mutations.
5. Sync worker: scheduled provider adapters that only use documented/authorized APIs or feeds.
6. Playback: HLS, MP4 and WebM, with manual source switching and clear playback errors.

## Required external provisioning before independent deployment

- A backend host/account for REST endpoints and scheduled jobs.
- A database instance and its private connection string.
- A frontend preview host/project.
- A domain or provider subdomain for the preview (optional until acceptance).
- Provider authorization and valid test streams that permit third-party playback.

Do not store database credentials, service-role keys, or provider secrets in browser code or Git. Do not change clipviet.live DNS or the existing GitHub Pages production deployment during MVP testing.

## Acceptance gates

- Build succeeds from a clean install.
- Admin authentication and role checks work server-side.
- JSON import rejects malformed records and unsafe URL schemes.
- Authorized HLS and MP4 samples play on iOS Safari and Android Chrome.
- Series episodes and alternate sources can be selected.
- Public users cannot access admin mutations.
- Preview URL and deployment logs are supplied before production cutover.
