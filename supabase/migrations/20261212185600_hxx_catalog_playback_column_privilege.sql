-- Do not grant direct table access to playback URLs; expose them only through the rights-filtered RPC.
REVOKE SELECT (playback_url) ON public.hxx_source_catalog FROM anon, authenticated;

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
SECURITY DEFINER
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

REVOKE ALL ON FUNCTION public.hxx_search_catalog(text, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hxx_search_catalog(text, text, integer, integer) TO anon, authenticated;
