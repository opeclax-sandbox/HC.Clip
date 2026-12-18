-- Index the public listing and the resumable Telegram ingestion cursor.
CREATE INDEX IF NOT EXISTS hxx_source_catalog_public_listing_idx
  ON public.hxx_source_catalog (publication_status, rights_status, created_at DESC, id);
CREATE INDEX IF NOT EXISTS telegram_posts_hxx_sync_idx
  ON public.telegram_posts (chat_id, media_type, id)
  WHERE media_file_id IS NOT NULL;
