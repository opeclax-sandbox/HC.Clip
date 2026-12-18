-- The category RPC returns only categories with current, evidence-backed approvals.
CREATE OR REPLACE FUNCTION public.hxx_catalog_categories()
RETURNS TABLE (category text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT DISTINCT c.category
    FROM public.hxx_source_catalog c
   WHERE c.publication_status = 'published'
     AND c.rights_status IN ('approved_metadata', 'approved_stream')
     AND (c.rights_expires_at IS NULL OR c.rights_expires_at > now())
     AND nullif(trim(c.rights_holder), '') IS NOT NULL
     AND nullif(trim(c.license_reference), '') IS NOT NULL
     AND c.rights_evidence_url ~* '^https://'
     AND c.performer_age_verified = true
     AND c.performer_consent_verified = true
     AND nullif(trim(c.category), '') IS NOT NULL
   ORDER BY c.category;
$$;
REVOKE ALL ON FUNCTION public.hxx_catalog_categories() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hxx_catalog_categories() TO anon, authenticated;
