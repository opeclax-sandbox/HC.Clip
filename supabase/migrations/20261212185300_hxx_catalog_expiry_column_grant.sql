-- Allow the public security-invoker search RPC to evaluate expiry without exposing private metadata.
GRANT SELECT (rights_expires_at) ON public.hxx_source_catalog TO anon, authenticated;
