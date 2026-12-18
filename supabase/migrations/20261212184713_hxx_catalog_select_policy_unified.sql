-- Use a single SELECT policy for public readers and admins.
DROP POLICY IF EXISTS "Admins can read all HXX catalog" ON public.hxx_source_catalog;
DROP POLICY IF EXISTS "Public can read approved HXX catalog" ON public.hxx_source_catalog;
CREATE POLICY "Public and admins can read HXX catalog"
  ON public.hxx_source_catalog
  FOR SELECT TO anon, authenticated
  USING (
    (
      publication_status = 'published'
      AND rights_status IN ('approved_metadata', 'approved_stream')
    )
    OR private.is_admin()
  );
