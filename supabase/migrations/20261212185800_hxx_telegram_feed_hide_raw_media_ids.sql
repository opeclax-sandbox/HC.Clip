-- Stop exposing raw Telegram media IDs and unrestricted writes through the public Data API.
DROP POLICY IF EXISTS "Public can read Telegram channel posts" ON public.telegram_posts;

REVOKE ALL PRIVILEGES ON TABLE public.telegram_posts FROM anon, authenticated;
REVOKE
  SELECT (id, chat_id, message_id, message_date, sender_name, text_content, media_type, media_file_id, thumbnail_file_id, file_name, mime_type, telegram_permalink, raw_message, created_at, updated_at),
  INSERT (id, chat_id, message_id, message_date, sender_name, text_content, media_type, media_file_id, thumbnail_file_id, file_name, mime_type, telegram_permalink, raw_message, created_at, updated_at),
  UPDATE (id, chat_id, message_id, message_date, sender_name, text_content, media_type, media_file_id, thumbnail_file_id, file_name, mime_type, telegram_permalink, raw_message, created_at, updated_at),
  REFERENCES (id, chat_id, message_id, message_date, sender_name, text_content, media_type, media_file_id, thumbnail_file_id, file_name, mime_type, telegram_permalink, raw_message, created_at, updated_at)
ON TABLE public.telegram_posts FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.hxx_telegram_feed(
  p_limit integer DEFAULT 1000,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  id bigint, message_id bigint, message_date timestamptz, sender_name text,
  text_content text, media_type text, poster_url text, file_name text,
  mime_type text, telegram_permalink text, playback_url text,
  catalog_status text, total_count bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p.id, p.message_id, p.message_date, p.sender_name, p.text_content, p.media_type,
    CASE
      WHEN p.media_type = 'video' THEN c.poster_url
      WHEN p.thumbnail_file_id IS NOT NULL
        THEN 'https://sidvcjgfdnmspvwwalmj.supabase.co/functions/v1/telegram-media?file_id=' || p.thumbnail_file_id
      ELSE NULL
    END AS poster_url,
    p.file_name, p.mime_type, p.telegram_permalink,
    CASE
      WHEN c.id IS NOT NULL
        AND c.publication_status = 'published'
        AND c.rights_status = 'approved_stream'
        AND (c.rights_expires_at IS NULL OR c.rights_expires_at > now())
        AND nullif(trim(c.rights_holder), '') IS NOT NULL
        AND nullif(trim(c.license_reference), '') IS NOT NULL
        AND c.rights_evidence_url ~* '^https://'
        AND c.performer_age_verified = true
        AND c.performer_consent_verified = true
      THEN 'https://sidvcjgfdnmspvwwalmj.supabase.co/functions/v1/hxx-playback?id=' || c.id::text
      ELSE NULL
    END AS playback_url,
    coalesce(c.rights_status, 'not_imported') AS catalog_status,
    count(*) OVER () AS total_count
  FROM public.telegram_posts p
  LEFT JOIN public.hxx_source_catalog c
    ON c.source_id = 'telegram-hub'
   AND c.external_id = p.chat_id || ':' || p.message_id::text
  WHERE p.chat_id = '-1005614146810'
  ORDER BY p.message_date DESC, p.id DESC
  LIMIT least(greatest(coalesce(p_limit, 1000), 1), 1000)
  OFFSET least(greatest(coalesce(p_offset, 0), 0), 1000000);
$$;

REVOKE ALL ON FUNCTION public.hxx_telegram_feed(integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hxx_telegram_feed(integer, integer) TO anon, authenticated;
