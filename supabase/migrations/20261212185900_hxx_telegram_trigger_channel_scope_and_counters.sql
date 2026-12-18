-- Only sync the configured HXX Telegram channel; persist counters for future inserts/edits.
CREATE OR REPLACE FUNCTION private.sync_telegram_post_to_hxx_catalog()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, private, pg_temp
AS $$
DECLARE
  v_external_id text;
  v_existing boolean;
BEGIN
  IF NEW.chat_id <> '-1005614146810' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND
     ROW(NEW.media_type, NEW.media_file_id, NEW.thumbnail_file_id, NEW.text_content, NEW.file_name, NEW.mime_type, NEW.raw_message)
     IS NOT DISTINCT FROM
     ROW(OLD.media_type, OLD.media_file_id, OLD.thumbnail_file_id, OLD.text_content, OLD.file_name, OLD.mime_type, OLD.raw_message)
  THEN
    RETURN NEW;
  END IF;

  v_external_id := NEW.chat_id || ':' || NEW.message_id::text;
  v_existing := false;
  IF NEW.media_type = 'video' AND NEW.media_file_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.hxx_source_catalog
       WHERE source_id = 'telegram-hub' AND external_id = v_external_id
    ) INTO v_existing;
  END IF;

  PERFORM private.upsert_hxx_catalog_from_telegram(NEW);

  IF NEW.media_type = 'video' AND NEW.media_file_id IS NOT NULL THEN
    UPDATE public.hxx_import_jobs
       SET fetched_count = fetched_count + 1,
           staged_count = staged_count + CASE WHEN v_existing THEN 0 ELSE 1 END,
           duplicate_count = duplicate_count + CASE WHEN v_existing THEN 1 ELSE 0 END,
           cursor = coalesce(cursor, '{}'::jsonb) || jsonb_build_object(
             'last_post_id',
             greatest(coalesce((cursor ->> 'last_post_id')::bigint, 0), NEW.id)
           ),
           last_error = NULL,
           updated_at = now()
     WHERE id = (
       SELECT id FROM public.hxx_import_jobs
        WHERE source_id = 'telegram-hub'
        ORDER BY updated_at DESC
        LIMIT 1
     );
  END IF;
  RETURN NEW;
END;
$$;
