import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const db = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Range, Content-Type",
  "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: cors });
  }
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return new Response("Playback service is not configured", { status: 503, headers: cors });
  }

  try {
    const id = new URL(req.url).searchParams.get("id") ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      return new Response("Invalid catalog ID", { status: 400, headers: cors });
    }

    const { data: item, error } = await db.from("hxx_source_catalog")
      .select("metadata,rights_status,publication_status,rights_expires_at,rights_holder,license_reference,rights_evidence_url,performer_age_verified,performer_consent_verified")
      .eq("id", id).maybeSingle();
    if (error) throw error;
    if (!item || item.publication_status !== "published" || item.rights_status !== "approved_stream" || !String(item.rights_holder ?? "").trim() || !String(item.license_reference ?? "").trim() || !/^https:\/\//i.test(String(item.rights_evidence_url ?? "")) || item.performer_age_verified !== true || item.performer_consent_verified !== true) {
      return new Response("Video is not approved for playback", { status: 404, headers: cors });
    }
    if (item.rights_expires_at && Date.parse(item.rights_expires_at) <= Date.now()) {
      return new Response("Distribution rights have expired", { status: 410, headers: cors });
    }

    const fileId = String(item.metadata?.telegram_file_id ?? "");
    if (!fileId) return new Response("Playback source is unavailable", { status: 404, headers: cors });

    const upstreamUrl = SUPABASE_URL + "/functions/v1/telegram-media?file_id=" + encodeURIComponent(fileId);
    const upstreamHeaders = new Headers();
    const range = req.headers.get("range");
    if (range) upstreamHeaders.set("Range", range);
    const upstream = await fetch(upstreamUrl, {
      method: req.method,
      headers: upstreamHeaders,
    });
    const headers = new Headers(cors);
    for (const name of ["content-type", "content-length", "content-range", "accept-ranges", "last-modified"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    headers.set("Cache-Control", "no-store, max-age=0");
    return new Response(req.method === "HEAD" ? null : upstream.body, {
      status: upstream.status,
      headers,
    });
  } catch {
    return new Response("Unable to load approved playback source", { status: 502, headers: cors });
  }
});
