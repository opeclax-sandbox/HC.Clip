-- Add evidence-backed approval fields and reset approvals when source metadata changes.
ALTER TABLE public.hxx_source_catalog
  ADD COLUMN IF NOT EXISTS rights_holder text,
  ADD COLUMN IF NOT EXISTS license_reference text,
  ADD COLUMN IF NOT EXISTS rights_evidence_url text,
  ADD COLUMN IF NOT EXISTS rights_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS performer_age_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS performer_consent_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS reviewed_by text;

ALTER TABLE public.hxx_source_catalog
  DROP CONSTRAINT IF EXISTS hxx_source_catalog_approved_rights_require_evidence,
  ADD CONSTRAINT hxx_source_catalog_approved_rights_require_evidence
  CHECK (
    rights_status NOT IN ('approved_metadata', 'approved_stream')
    OR (
      nullif(trim(rights_holder), '') IS NOT NULL
      AND nullif(trim(license_reference), '') IS NOT NULL
      AND rights_evidence_url ~ '^https://'
      AND performer_age_verified = true
      AND performer_consent_verified = true
    )
  );

ALTER TABLE public.hxx_source_catalog
  DROP CONSTRAINT IF EXISTS hxx_source_catalog_approved_stream_requires_playback,
  ADD CONSTRAINT hxx_source_catalog_approved_stream_requires_playback
  CHECK (rights_status <> 'approved_stream' OR nullif(trim(playback_url), '') IS NOT NULL);

CREATE OR REPLACE FUNCTION private.upsert_hxx_catalog_from_telegram(p_post public.telegram_posts)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, private, pg_temp
AS $$
DECLARE
  v_duration integer;
  v_title text;
  v_category text;
  v_external_id text;
  v_poster text;
BEGIN
  v_external_id := p_post.chat_id || ':' || p_post.message_id::text;
  IF p_post.media_type <> 'video' OR p_post.media_file_id IS NULL THEN
    UPDATE public.hxx_source_catalog
       SET publication_status = 'hidden', rights_status = 'pending_review', playback_url = NULL,
           rights_holder = NULL, license_reference = NULL, rights_evidence_url = NULL,
           rights_expires_at = NULL, performer_age_verified = false,
           performer_consent_verified = false, reviewed_at = NULL, reviewed_by = NULL,
           updated_at = now()
     WHERE source_id = 'telegram-hub' AND external_id = v_external_id;
    RETURN;
  END IF;

  v_title := left(coalesce(
    nullif(trim(regexp_replace(coalesce(p_post.text_content, ''), E'[\r\n\t]+', ' ', 'g')), ''),
    nullif(trim(p_post.file_name), ''),
    'Telegram video ' || p_post.message_id::text
  ), 240);
  v_category := coalesce((regexp_match(coalesce(p_post.text_content, ''), '#([[:alnum:]_]+)'))[1], 'Khác');
  v_duration := coalesce(
    CASE WHEN p_post.raw_message #>> '{video,duration}' ~ '^[0-9]+$' THEN (p_post.raw_message #>> '{video,duration}')::integer END,
    CASE WHEN p_post.raw_message #>> '{document,duration}' ~ '^[0-9]+$' THEN (p_post.raw_message #>> '{document,duration}')::integer END,
    CASE WHEN p_post.raw_message #>> '{video_note,duration}' ~ '^[0-9]+$' THEN (p_post.raw_message #>> '{video_note,duration}')::integer END
  );
  v_poster := CASE WHEN nullif(p_post.thumbnail_file_id, '') IS NOT NULL
    THEN 'https://sidvcjgfdnmspvwwalmj.supabase.co/functions/v1/telegram-media?file_id=' || p_post.thumbnail_file_id
    ELSE NULL END;

  INSERT INTO public.hxx_source_catalog (
    source_id, external_id, title, description, category, duration_seconds,
    poster_url, playback_url, source_updated_at, metadata, rights_status,
    publication_status, last_seen_at, updated_at
  ) VALUES (
    'telegram-hub', v_external_id, v_title, coalesce(p_post.text_content, ''),
    v_category, v_duration, v_poster, NULL, p_post.updated_at,
    jsonb_build_object(
      'chat_id', p_post.chat_id, 'message_id', p_post.message_id,
      'telegram_file_id', p_post.media_file_id, 'thumbnail_file_id', p_post.thumbnail_file_id,
      'file_name', p_post.file_name, 'mime_type', p_post.mime_type,
      'telegram_permalink', p_post.telegram_permalink, 'source_type', 'telegram'
    ),
    'pending_review', 'hidden', now(), now()
  )
  ON CONFLICT (source_id, external_id) DO UPDATE SET
    title = EXCLUDED.title,
    description = EXCLUDED.description,
    category = EXCLUDED.category,
    duration_seconds = EXCLUDED.duration_seconds,
    poster_url = EXCLUDED.poster_url,
    source_updated_at = EXCLUDED.source_updated_at,
    metadata = EXCLUDED.metadata,
    last_seen_at = now(),
    rights_status = CASE WHEN
      public.hxx_source_catalog.title IS DISTINCT FROM EXCLUDED.title OR
      public.hxx_source_catalog.description IS DISTINCT FROM EXCLUDED.description OR
      public.hxx_source_catalog.poster_url IS DISTINCT FROM EXCLUDED.poster_url OR
      public.hxx_source_catalog.metadata IS DISTINCT FROM EXCLUDED.metadata
      THEN 'pending_review' ELSE public.hxx_source_catalog.rights_status END,
    publication_status = CASE WHEN
      public.hxx_source_catalog.title IS DISTINCT FROM EXCLUDED.title OR
      public.hxx_source_catalog.description IS DISTINCT FROM EXCLUDED.description OR
      public.hxx_source_catalog.poster_url IS DISTINCT FROM EXCLUDED.poster_url OR
      public.hxx_source_catalog.metadata IS DISTINCT FROM EXCLUDED.metadata
      THEN 'hidden' ELSE public.hxx_source_catalog.publication_status END,
    playback_url = CASE WHEN
      public.hxx_source_catalog.title IS DISTINCT FROM EXCLUDED.title OR
      public.hxx_source_catalog.description IS DISTINCT FROM EXCLUDED.description OR
      public.hxx_source_catalog.poster_url IS DISTINCT FROM EXCLUDED.poster_url OR
      public.hxx_source_catalog.metadata IS DISTINCT FROM EXCLUDED.metadata
      THEN NULL ELSE public.hxx_source_catalog.playback_url END,
    rights_holder = CASE WHEN
      public.hxx_source_catalog.title IS DISTINCT FROM EXCLUDED.title OR
      public.hxx_source_catalog.description IS DISTINCT FROM EXCLUDED.description OR
      public.hxx_source_catalog.poster_url IS DISTINCT FROM EXCLUDED.poster_url OR
      public.hxx_source_catalog.metadata IS DISTINCT FROM EXCLUDED.metadata
      THEN NULL ELSE public.hxx_source_catalog.rights_holder END,
    license_reference = CASE WHEN
      public.hxx_source_catalog.title IS DISTINCT FROM EXCLUDED.title OR
      public.hxx_source_catalog.description IS DISTINCT FROM EXCLUDED.description OR
      public.hxx_source_catalog.poster_url IS DISTINCT FROM EXCLUDED.poster_url OR
      public.hxx_source_catalog.metadata IS DISTINCT FROM EXCLUDED.metadata
      THEN NULL ELSE public.hxx_source_catalog.license_reference END,
    rights_evidence_url = CASE WHEN
      public.hxx_source_catalog.title IS DISTINCT FROM EXCLUDED.title OR
      public.hxx_source_catalog.description IS DISTINCT FROM EXCLUDED.description OR
      public.hxx_source_catalog.poster_url IS DISTINCT FROM EXCLUDED.poster_url OR
      public.hxx_source_catalog.metadata IS DISTINCT FROM EXCLUDED.metadata
      THEN NULL ELSE public.hxx_source_catalog.rights_evidence_url END,
    rights_expires_at = CASE WHEN
      public.hxx_source_catalog.title IS DISTINCT FROM EXCLUDED.title OR
      public.hxx_source_catalog.description IS DISTINCT FROM EXCLUDED.description OR
      public.hxx_source_catalog.poster_url IS DISTINCT FROM EXCLUDED.poster_url OR
      public.hxx_source_catalog.metadata IS DISTINCT FROM EXCLUDED.metadata
      THEN NULL ELSE public.hxx_source_catalog.rights_expires_at END,
    performer_age_verified = CASE WHEN
      public.hxx_source_catalog.title IS DISTINCT FROM EXCLUDED.title OR
      public.hxx_source_catalog.description IS DISTINCT FROM EXCLUDED.description OR
      public.hxx_source_catalog.poster_url IS DISTINCT FROM EXCLUDED.poster_url OR
      public.hxx_source_catalog.metadata IS DISTINCT FROM EXCLUDED.metadata
      THEN false ELSE public.hxx_source_catalog.performer_age_verified END,
    performer_consent_verified = CASE WHEN
      public.hxx_source_catalog.title IS DISTINCT FROM EXCLUDED.title OR
      public.hxx_source_catalog.description IS DISTINCT FROM EXCLUDED.description OR
      public.hxx_source_catalog.poster_url IS DISTINCT FROM EXCLUDED.poster_url OR
      public.hxx_source_catalog.metadata IS DISTINCT FROM EXCLUDED.metadata
      THEN false ELSE public.hxx_source_catalog.performer_consent_verified END,
    reviewed_at = CASE WHEN
      public.hxx_source_catalog.title IS DISTINCT FROM EXCLUDED.title OR
      public.hxx_source_catalog.description IS DISTINCT FROM EXCLUDED.description OR
      public.hxx_source_catalog.poster_url IS DISTINCT FROM EXCLUDED.poster_url OR
      public.hxx_source_catalog.metadata IS DISTINCT FROM EXCLUDED.metadata
      THEN NULL ELSE public.hxx_source_catalog.reviewed_at END,
    reviewed_by = CASE WHEN
      public.hxx_source_catalog.title IS DISTINCT FROM EXCLUDED.title OR
      public.hxx_source_catalog.description IS DISTINCT FROM EXCLUDED.description OR
      public.hxx_source_catalog.poster_url IS DISTINCT FROM EXCLUDED.poster_url OR
      public.hxx_source_catalog.metadata IS DISTINCT FROM EXCLUDED.metadata
      THEN NULL ELSE public.hxx_source_catalog.reviewed_by END,
    updated_at = now();
END;
$$;
