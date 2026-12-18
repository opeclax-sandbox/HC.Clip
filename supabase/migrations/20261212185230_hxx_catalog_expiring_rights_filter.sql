-- Enforce HTTPS evidence and hide catalog rows after their rights expire.
ALTER TABLE public.hxx_source_catalog
  DROP CONSTRAINT IF EXISTS hxx_source_catalog_approved_rights_require_evidence,
  ADD CONSTRAINT hxx_source_catalog_approved_rights_require_evidence
  CHECK (
    rights_status NOT IN ('approved_metadata', 'approved_stream')
    OR (
      nullif(trim(rights_holder), '') IS NOT NULL
      AND nullif(trim(license_reference), '') IS NOT NULL
      AND rights_evidence_url ~* '^https://'
      AND performer_age_verified = true
      AND performer_consent_verified = true
    )
  );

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
     AND (c.rights_expires_at IS NULL OR c.rights_expires_at > now())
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
     AND (c.rights_expires_at IS NULL OR c.rights_expires_at > now())
     AND nullif(trim(c.category), '') IS NOT NULL
   ORDER BY c.category;
$$;
