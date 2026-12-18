# HC.Clip external catalog format

The importer accepts metadata and authorized playback URLs from a JSON file or a JSON endpoint. It preserves every source and episode rather than discarding all but the first source. It does not crawl arbitrary web pages or bypass CORS, signed-URL expiry, hotlink protection, DRM, authentication, or provider access controls. The source owner must authorize playback on HC.Clip.

## Minimal JSON

```json
{
  "videos": [
    {
      "title": "Authorized demo",
      "category": "Phim lẻ",
      "poster": "https://cdn.example.org/posters/sample.webp",
      "description": "Demo video with permission to embed",
      "sources": [
        { "label": "HLS", "type": "hls", "url": "https://cdn.example.org/sample/master.m3u8" },
        { "label": "MP4 backup", "type": "mp4", "url": "https://cdn.example.org/sample.mp4" },
        { "label": "Official player", "type": "embed", "url": "https://player.example.org/embed/123" }
      ]
    }
  ]
}
```

## Series and episodes

Each video may contain an `episodes` array. Each episode supports `title`, optional `episode_number`, `description`, optional `poster`, and a `sources` array (or a single `url` plus optional `type`). Supported source types are `hls`, `mp4`, `webm`, and `embed`. All source entries are stored in priority order. The player exposes episode and source selectors where applicable.

## Import and database setup

1. Apply `supabase/migrations/20261210_video_sources_and_episodes.sql` in the Supabase SQL Editor.
2. Paste the JSON into Admin → Video Studio → Nhập danh mục JSON.
3. Imported titles remain drafts. Review source ownership, age rating, content, and embed permission before publishing.

The migration creates `video_sources` and `video_episodes`, enables row-level security, permits public reads only for published videos, and permits writes only to accounts whose `profiles.role` is `admin`. It backfills the legacy `videos.video_path` into the new source table.

## Security and playback notes

- Only HTTP(S) URLs without embedded credentials are accepted.
- Do not put API secrets, passwords, or private tokens in a public JSON catalog.
- Signed playback URLs should be generated server-side and kept short-lived when the provider requires it.
- Direct MP4/WebM playback depends on browser codec support and provider CORS/hotlink policy.
- HLS playback depends on browser support; Safari can play native HLS, while other browsers may require an HLS JavaScript player.
- Embed URLs must be official provider embed endpoints and must permit framing.
- A webpage URL is not automatically a media URL. This importer does not scrape arbitrary pages to discover hidden streams.
- This repository deploys a static Vite frontend to GitHub Pages. A separate REST API requires a separately provisioned backend host.
