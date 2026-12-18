import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ADMIN_TELEGRAM_ID = "9026672779";
const db = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors });

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function requireAdmin(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token || !SERVICE_KEY) throw new Error("Thiếu phiên quản trị Telegram hoặc cấu hình máy chủ.");
  const key = "telegram_admin_session_" + await sha256(token);
  const { data, error } = await db.from("telegram_bot_settings")
    .select("value").eq("key", key).maybeSingle();
  if (error) throw error;
  if (!data?.value) throw new Error("Phiên Telegram không hợp lệ hoặc đã đăng xuất.");
  let session: { telegram_id?: string; expires_at?: string };
  try { session = JSON.parse(data.value); } catch { throw new Error("Phiên Telegram không hợp lệ."); }
  if (session.telegram_id !== ADMIN_TELEGRAM_ID || !session.expires_at || Date.parse(session.expires_at) <= Date.now()) {
    await db.from("telegram_bot_settings").delete().eq("key", key);
    throw new Error("Phiên Telegram đã hết hạn hoặc không có quyền quản trị.");
  }
  return true;
}

async function getJob() {
  const { data, error } = await db.from("hxx_import_jobs")
    .select("id,source_id,status,cursor,fetched_count,staged_count,duplicate_count,rejected_count,last_error,started_at,finished_at,updated_at")
    .eq("source_id", "telegram-hub")
    .order("updated_at", { ascending: false })
    .limit(1).maybeSingle();
  if (error) throw error;
  if (data) return data;
  const { data: created, error: createError } = await db.from("hxx_import_jobs").insert({
    source_id: "telegram-hub",
    status: "queued",
    cursor: { last_post_id: 0, source_chat_id: "-1005614146810", batch_size: 100 },
  }).select().single();
  if (createError) throw createError;
  return created;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);
  try {
    await requireAdmin(req);
    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? "status");
    const job = await getJob();

    if (action === "status") {
      const { count, error } = await db.from("hxx_source_catalog")
        .select("id", { count: "exact", head: true }).eq("source_id", "telegram-hub");
      if (error) throw error;
      const { count: pendingCount, error: pendingError } = await db.from("hxx_source_catalog")
        .select("id", { count: "exact", head: true })
        .eq("source_id", "telegram-hub").eq("rights_status", "pending_review");
      if (pendingError) throw pendingError;
      return json({ ok: true, job, catalog_count: count ?? 0, pending_count: pendingCount ?? 0, batch_size: 100 });
    }

    if (action === "pending") {
      const now = new Date().toISOString();
      const { error: expiryError } = await db.from("hxx_source_catalog").update({
        rights_status: "pending_review", publication_status: "hidden",
        playback_url: null, updated_at: now,
      }).eq("source_id", "telegram-hub")
        .in("rights_status", ["approved_metadata", "approved_stream"])
        .lte("rights_expires_at", now);
      if (expiryError) throw expiryError;
      const { data: items, error } = await db.from("hxx_source_catalog")
        .select("id,title,description,category,duration_seconds,poster_url,metadata,created_at")
        .eq("source_id", "telegram-hub")
        .eq("rights_status", "pending_review")
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return json({ ok: true, items: items ?? [] });
    }

    if (action === "review") {
      const id = String(body.id ?? "");
      const decision = String(body.decision ?? "");
      if (!id) return json({ ok: false, error: "Thiếu mã video cần duyệt." }, 400);
      const { data: item, error: itemError } = await db.from("hxx_source_catalog")
        .select("id,metadata")
        .eq("id", id).eq("source_id", "telegram-hub").eq("rights_status", "pending_review").single();
      if (itemError) throw itemError;

      if (decision === "reject") {
        const { error } = await db.from("hxx_source_catalog").update({
          rights_status: "rejected", publication_status: "hidden", playback_url: null,
          reviewed_at: new Date().toISOString(), reviewed_by: ADMIN_TELEGRAM_ID, updated_at: new Date().toISOString(),
        }).eq("id", id);
        if (error) throw error;
        return json({ ok: true, decision, id });
      }

      if (decision !== "metadata" && decision !== "stream") {
        return json({ ok: false, error: "Quyết định duyệt không hợp lệ." }, 400);
      }
      const rightsHolder = String(body.rights_holder ?? "").trim().slice(0, 240);
      const licenseReference = String(body.license_reference ?? "").trim().slice(0, 240);
      const evidenceUrl = String(body.rights_evidence_url ?? "").trim();
      const ageVerified = body.performer_age_verified === true;
      const consentVerified = body.performer_consent_verified === true;
      if (!rightsHolder || !licenseReference || !/^https:\/\//i.test(evidenceUrl) || !ageVerified || !consentVerified) {
        return json({ ok: false, error: "Cần chủ sở hữu quyền, mã giấy phép, URL bằng chứng HTTPS và xác nhận đủ tuổi/đồng thuận." }, 400);
      }
      let expiresAt: string | null = null;
      if (body.rights_expires_at) {
        const date = new Date(String(body.rights_expires_at));
        if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) {
          return json({ ok: false, error: "Ngày hết hạn quyền không hợp lệ hoặc đã qua." }, 400);
        }
        expiresAt = date.toISOString();
      }
      const fileId = String(item.metadata?.telegram_file_id ?? "");
      if (decision === "stream" && !fileId) {
        return json({ ok: false, error: "Bản ghi không có Telegram file ID để tạo nguồn phát." }, 400);
      }
      const patch: Record<string, unknown> = {
        rights_status: decision === "stream" ? "approved_stream" : "approved_metadata",
        publication_status: "published",
        playback_url: decision === "stream"
          ? `${SUPABASE_URL}/functions/v1/hxx-playback?id=${encodeURIComponent(id)}`
          : null,
        rights_holder: rightsHolder,
        license_reference: licenseReference,
        rights_evidence_url: evidenceUrl,
        rights_expires_at: expiresAt,
        performer_age_verified: ageVerified,
        performer_consent_verified: consentVerified,
        reviewed_at: new Date().toISOString(),
        reviewed_by: ADMIN_TELEGRAM_ID,
        updated_at: new Date().toISOString(),
      };
      if (body.category !== undefined) patch.category = String(body.category).trim().slice(0, 120) || "Khác";
      if (body.title !== undefined) patch.title = String(body.title).trim().slice(0, 240);
      if (body.description !== undefined) patch.description = String(body.description).trim().slice(0, 10000);
      const { error } = await db.from("hxx_source_catalog").update(patch).eq("id", id);
      if (error) throw error;
      return json({ ok: true, decision, id });
    }

    if (action !== "sync") return json({ ok: false, error: "Action không hợp lệ." }, 400);

    const { data: batch, error: batchError } = await db.rpc("hxx_sync_telegram_batch", { p_job_id: job.id });
    if (batchError) throw batchError;
    const { data: updatedJob, error: jobError } = await db.from("hxx_import_jobs")
      .select("id,source_id,status,cursor,fetched_count,staged_count,duplicate_count,rejected_count,last_error,started_at,finished_at,updated_at")
      .eq("id", job.id).single();
    if (jobError) throw jobError;
    const { count, error: countError } = await db.from("hxx_source_catalog")
      .select("id", { count: "exact", head: true }).eq("source_id", "telegram-hub");
    if (countError) throw countError;
    return json({ ok: true, batch, job: updatedJob, catalog_count: count ?? 0 });
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : "Lỗi máy chủ." }, 401);
  }
});
