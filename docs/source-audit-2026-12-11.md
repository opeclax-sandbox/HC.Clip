# HC.Clip source archive audit — 2026-12-11

## Scope
Reviewed the text files in the supplied `HC.Clip.zip` and `Lưu trữ.zip` archives. Extracted and deduplicated HTTP(S) URL strings without opening or playing any of the external pages or streams.

## Findings
- 131 unique URLs were found across the two archives.
- 0 URLs were identifiable as direct MP4, WebM, or HLS media URLs by URL path extension.
- 131 URLs were therefore classified as movie pages or unknown URLs.
- 42 URLs contained child/minor-related safety cues and were excluded from further consideration.
- The remaining 89 URLs were not accepted as approved sources: the archive does not establish content age, performer consent, copyright, distribution rights, or permission to embed.
- No external URL was tested for playback. No external source was imported into Supabase.

## Decision
The archive does not contain a source that can responsibly be marked playable and rights-cleared. Keep the video source and episode tables empty until an administrator has documentary evidence of rights and the source has passed technical checks. Do not bypass provider restrictions, hotlink controls, or age/safety controls.

## Application changes in this branch
- Remove the demo flower video as a silent fallback when no playback source exists.
- Do not show the demo featured hero when the live catalog has loaded and is empty.
- Reset source fallback selection when changing episodes.
- Enrich URL review output with media classification: MP4, WebM, HLS, official embed, or movie page/unknown.
- Keep all non-blocked links in review; a recognized URL format is not proof of playback or distribution rights.

## What remains unverified
- Real playback and provider availability cannot be certified without a rights-cleared test source.
- Production deployment should occur only after the GitHub Actions test/build workflow passes.
