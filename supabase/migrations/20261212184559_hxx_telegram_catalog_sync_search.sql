-- HXX catalog ingestion from Telegram, resumable 100-row batches, and public search.
ALTER TABLE public.hxx_source_catalog
  ADD COLUMN IF NOT EXISTS poster_url text,
  ADD COLUMN IF NOT EXISTS playback_url text,
  ADD COLUMN IF NOT EXISTS source_updated_at timestamptz;

ALTER TABLE public.hxx_source_catalog
  ADD COLUMN IF NOT EXISTS search_document tsvector
  GENERATED ALWAYS AS (
    to_tsvector('simple'::regconfig,
      coalesce(title, '') || ' ' ||
      coalesce(description, '') || ' ' ||
      coalesce(category, '')
    )
  ) STORED;

CREATE INDEX IF NOT EXISTS hxx_source_catalog_search_document_gin
  ON public.hxx_source_catalog USING gin (search_document);
CREATE INDEX IF NOT EXISTS hxx_source_catalog_category_status_idx
  ON public.hxx_source_catalog (category, publication_status, rights_status, created_at DESC);
CREATE INDEX IF NOT EXISTS hxx_source_catalog_source_updated_idx
  ON public.hxx_source_catalog (source_id, source_updated_at DESC);

ALTER TABLE public.hxx_source_catalog ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can read approved HXX catalog" ON public.hxx_source_catalog;
CREATE POLICY "Public can read approved HXX catalog"
  ON public.hxx_source_catalog FOR SELECT TO anon, authenticated
  USING (
    publication_status = 'published'
    AND rights_status IN ('approved_metadata', 'approved_stream')
  );

DROP POLICY IF EXISTS "Admins can read all HXX catalog" ON public.hxx_source_catalog;
CREATE POLICY "Admins can read all HXX catalog"
  ON public.hxx_source_catalog FOR SELECT TO authenticated
  USING (private.is_admin());

REVOKE SELECT ON public.hxx_source_catalog FROM anon, authenticated;
GRANT SELECT (
  id, source_id, external_id, title, description, poster_url, category,
  release_year, duration_seconds, rights_status, publication_status,
  playback_url, created_at, updated_at, search_document
) ON public.hxx_source_catalog TO anon, authenticated;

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
       SET publication_status = 'hidden',
           rights_status = 'pending_review',
           playback_url = NULL,
           updated_at = now()
     WHERE source_id = 'telegram-hub' AND external_id = v_external_id;
    RETURN;
  END IF;

  v_title := left(
    coalesce(
      nullif(trim(regexp_replace(coalesce(p_post.text_content, ''), E'[\r\n\t]+', ' ', 'g')), ''),
      nullif(trim(p_post.file_name), ''),
      'Telegram video ' || p_post.message_id::text
    ), 240
  );
  v_category := coalesce((regexp_match(coalesce(p_post.text_content, ''), '#([[:alnum:]_]+)'))[1], 'Khác');
  v_duration := coalesce(
    CASE WHEN p_post.raw_message #>> '{video,duration}' ~ '^[0-9]+$'
      THEN (p_post.raw_message #>> '{video,duration}')::integer END,
    CASE WHEN p_post.raw_message #>> '{document,duration}' ~ '^[0-9]+$'
      THEN (p_post.raw_message #>> '{document,duration}')::integer END,
    CASE WHEN p_post.raw_message #>> '{video_note,duration}' ~ '^[0-9]+$'
      THEN (p_post.raw_message #>> '{video_note,duration}')::integer END
  );
  v_poster := CASE WHEN nullif(p_post.thumbnail_file_id, '') IS NOT NULL
    THEN 'https://sidvcjgfdnmspvwwalmj.supabase.co/functions/v1/telegram-media?file_id=' || p_post.thumbnail_file_id
    ELSE NULL END;

  INSERT INTO public.hxx_source_catalog (
    source_id, external_id, title, description, category,
    duration_seconds, poster_url, playback_url, source_updated_at,
    metadata, rights_status, publication_status, last_seen_at, updated_at
  ) VALUES (
    'telegram-hub', v_external_id, v_title, coalesce(p_post.text_content, ''),
    v_category, v_duration, v_poster, NULL, p_post.updated_at,
    jsonb_build_object(
      'chat_id', p_post.chat_id,
      'message_id', p_post.message_id,
      'telegram_file_id', p_post.media_file_id,
      'thumbnail_file_id', p_post.thumbnail_file_id,
      'file_name', p_post.file_name,
      'mime_type', p_post.mime_type,
      'telegram_permalink', p_post.telegram_permalink,
      'source_type', 'telegram'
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
    rights_status = CASE
      WHEN public.hxx_source_catalog.title IS DISTINCT FROM EXCLUDED.title
        OR public.hxx_source_catalog.description IS DISTINCT FROM EXCLUDED.description
        OR public.hxx_source_catalog.poster_url IS DISTINCT FROM EXCLUDED.poster_url
        OR public.hxx_source_catalog.metadata IS DISTINCT FROM EXCLUDED.metadata
      THEN 'pending_review'
      ELSE public.hxx_source_catalog.rights_status
    END,
    publication_status = CASE
      WHEN public.hxx_source_catalog.title IS DISTINCT FROM EXCLUDED.title
        OR public.hxx_source_catalog.description IS DISTINCT FROM EXCLUDED.description
        OR public.hxx_source_catalog.poster_url IS DISTINCT FROM EXCLUDED.poster_url
        OR public.hxx_source_catalog.metadata IS DISTINCT FROM EXCLUDED.metadata
      THEN 'hidden'
      ELSE public.hxx_source_catalog.publication_status
    END,
    playback_url = CASE
      WHEN public.hxx_source_catalog.title IS DISTINCT FROM EXCLUDED.title
        OR public.hxx_source_catalog.description IS DISTINCT FROM EXCLUDED.description
        OR public.hxx_source_catalog.poster_url IS DISTINCT FROM EXCLUDED.poster_url
        OR public.hxx_source_catalog.metadata IS DISTINCT FROM EXCLUDED.metadata
      THEN NULL
      ELSE public.hxx_source_catalog.playback_url
    END,
    updated_at = now();
END;
$$;

CREATE OR REPLACE FUNCTION private.sync_telegram_post_to_hxx_catalog()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, private, pg_temp
AS $$
BEGIN
  PERFORM private.upsert_hxx_catalog_from_telegram(NEW);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS telegram_posts_sync_hxx_catalog ON public.telegram_posts;
CREATE TRIGGER telegram_posts_sync_hxx_catalog
AFTER INSERT OR UPDATE OF media_type, media_file_id, thumbnail_file_id, text_content, file_name, mime_type, raw_message
ON public.telegram_posts
FOR EACH ROW
EXECUTE FUNCTION private.sync_telegram_post_to_hxx_catalog();

CREATE OR REPLACE FUNCTION public.hxx_sync_telegram_batch(p_job_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, private, pg_temp
AS $$
DECLARE
  v_job public.hxx_import_jobs%ROWTYPE;
  v_post public.telegram_posts%ROWTYPE;
  v_last_id bigint;
  v_batch_count integer := 0;
  v_new_count integer := 0;
  v_duplicate_count integer := 0;
  v_chat_id text;
  v_status text;
BEGIN
  SELECT * INTO v_job
    FROM public.hxx_import_jobs
   WHERE id = p_job_id AND source_id = 'telegram-hub'
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy job đồng bộ Telegram Hub.';
  END IF;

  v_last_id := coalesce((v_job.cursor ->> 'last_post_id')::bigint, 0);
  v_chat_id := coalesce(v_job.cursor ->> 'source_chat_id', '-1005614146810');

  FOR v_post IN
    SELECT *
      FROM public.telegram_posts
     WHERE chat_id = v_chat_id
       AND media_type = 'video'
       AND media_file_id IS NOT NULL
       AND id > v_last_id
     ORDER BY id ASC
     LIMIT 100
  LOOP
    v_batch_count := v_batch_count + 1;
    IF EXISTS (
      SELECT 1 FROM public.hxx_source_catalog
       WHERE source_id = 'telegram-hub'
         AND external_id = v_post.chat_id || ':' || v_post.message_id::text
    ) THEN
      v_duplicate_count := v_duplicate_count + 1;
    ELSE
      v_new_count := v_new_count + 1;
    END IF;
    PERFORM private.upsert_hxx_catalog_from_telegram(v_post);
    v_last_id := v_post.id;
  END LOOP;

  v_status := CASE WHEN v_batch_count < 100 THEN 'completed' ELSE 'running' END;
  UPDATE public.hxx_import_jobs
     SET status = v_status,
         cursor = coalesce(cursor, '{}'::jsonb) || jsonb_build_object(
           'last_post_id', v_last_id,
           'source_chat_id', v_chat_id,
           'batch_size', 100
         ),
         fetched_count = fetched_count + v_batch_count,
         staged_count = staged_count + v_new_count,
         duplicate_count = duplicate_count + v_duplicate_count,
         last_error = NULL,
         started_at = coalesce(started_at, now()),
         finished_at = CASE WHEN v_status = 'completed' THEN now() ELSE NULL END,
         updated_at = now()
   WHERE id = p_job_id;

  RETURN jsonb_build_object(
    'job_id', p_job_id,
    'source_id', 'telegram-hub',
    'batch_size', 100,
    'fetched', v_batch_count,
    'staged', v_new_count,
    'updated_or_duplicate', v_duplicate_count,
    'last_post_id', v_last_id,
    'status', v_status,
    'has_more', v_batch_count = 100
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.hxx_search_catalog(
  p_query text DEFAULT '',
  p_category text DEFAULT '',
  p_limit integer DEFAULT 24,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  id uuid, title text, description text, poster_url text, category text,
  release_year integer, duration_seconds integer, rights_status text,
  playback_url text, created_at timestamptz, total_count bigint
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT c.id, c.title, c.description, c.poster_url, c.category,
         c.release_year, c.duration_seconds, c.rights_status,
         CASE WHEN c.rights_status = 'approved_stream' THEN c.playback_url ELSE NULL END,
         c.created_at, count(*) OVER ()
    FROM public.hxx_source_catalog c
   WHERE c.publication_status = 'published'
     AND c.rights_status IN ('approved_metadata', 'approved_stream')
     AND (coalesce(trim(p_category), '') = '' OR lower(c.category) = lower(trim(p_category)))
     AND (coalesce(trim(p_query), '') = '' OR c.search_document @@ websearch_to_tsquery('simple', trim(p_query)))
   ORDER BY c.created_at DESC, c.id
   LIMIT least(greatest(coalesce(p_limit, 24), 1), 100)
   OFFSET least(greatest(coalesce(p_offset, 0), 0), 1000000);
$$;

CREATE OR REPLACE FUNCTION public.hxx_catalog_categories()
RETURNS TABLE (category text)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT DISTINCT c.category
    FROM public.hxx_source_catalog c
   WHERE c.publication_status = 'published'
     AND c.rights_status IN ('approved_metadata', 'approved_stream')
     AND nullif(trim(c.category), '') IS NOT NULL
   ORDER BY c.category;
$$;

REVOKE ALL ON FUNCTION private.upsert_hxx_catalog_from_telegram(public.telegram_posts) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.sync_telegram_post_to_hxx_catalog() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hxx_sync_telegram_batch(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hxx_sync_telegram_batch(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.hxx_search_catalog(text, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hxx_search_catalog(text, text, integer, integer) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.hxx_catalog_categories() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hxx_catalog_categories() TO anon, authenticated;
