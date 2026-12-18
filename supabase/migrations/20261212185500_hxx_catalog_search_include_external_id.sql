-- Include stable Telegram message IDs in the public catalog's full-text search document.
DROP INDEX IF EXISTS public.hxx_source_catalog_search_document_gin;
ALTER TABLE public.hxx_source_catalog DROP COLUMN IF EXISTS search_document;
ALTER TABLE public.hxx_source_catalog
  ADD COLUMN search_document tsvector
  GENERATED ALWAYS AS (
    to_tsvector('simple'::regconfig,
      coalesce(title, '') || ' ' ||
      coalesce(external_id, '') || ' ' ||
      coalesce(description, '') || ' ' ||
      coalesce(category, '')
    )
  ) STORED;
CREATE INDEX hxx_source_catalog_search_document_gin
  ON public.hxx_source_catalog USING gin (search_document);
GRANT SELECT (search_document) ON public.hxx_source_catalog TO anon, authenticated;
