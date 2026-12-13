import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const API = `https://api.telegram.org/bot${BOT_TOKEN}`;
const MAX_TELEGRAM_DOWNLOAD_BYTES = 20 * 1024 * 1024;
const adminDb = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Range, Content-Type",
  "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
};

async function getTelegramFile(fileId: string) {
  const response = await fetch(`${API}/getFile?file_id=${encodeURIComponent(fileId)}`);
  const payload = await response.json();
  if (!response.ok || !payload.ok || !payload.result?.file_path) {
    const description = String(payload.description ?? "Telegram không cung cấp đường dẫn tải tệp.");
    if (/too big|file is too big|20\s*mb/i.test(description)) {
      return { error: "Telegram Bot API chỉ cho bot tải tệp tối đa 20 MB.", status: 413 };
    }
    return { error: description, status: 502 };
  }
  if (Number(payload.result.file_size ?? 0) > MAX_TELEGRAM_DOWNLOAD_BYTES) {
    return { error: "Video vượt giới hạn tải xuống 20 MB của Telegram Bot API.", status: 413 };
  }
  return { file: payload.result as { file_path: string; file_size?: number } };
}

Deno.serve(async (req: Request) => {
  const headers = new Headers(cors);
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers });
  }
  if (!SUPABASE_URL || !SERVICE_KEY || !BOT_TOKEN) {
    return new Response("Telegram media service is not configured", { status: 503, headers });
  }

  const fileId = new URL(req.url).searchParams.get("file_id") ?? "";
  if (!fileId || fileId.length > 2048) return new Response("Missing file_id", { status: 400, headers });

  const mediaUrl = `${SUPABASE_URL}/functions/v1/telegram-media?file_id=${encodeURIComponent(fileId)}`;
  const { data: approved, error: approvalError } = await adminDb.from("videos")
    .select("id,telegram_post_id")
    .eq("video_path", mediaUrl)
    .eq("status", "published")
    .not("telegram_rights_confirmed_at", "is", null)
    .not("telegram_post_id", "is", null)
    .limit(1)
    .maybeSingle();
  if (approvalError || !approved?.telegram_post_id) {
    return new Response("Video not found", { status: 404, headers });
  }

  const { data: post, error: postError } = await adminDb.from("telegram_posts")
    .select("id")
    .eq("id", approved.telegram_post_id)
    .eq("media_file_id", fileId)
    .eq("media_type", "video")
    .maybeSingle();
  if (postError || !post) return new Response("Video not found", { status: 404, headers });

  const resolved = await getTelegramFile(fileId);
  if (resolved.error) return new Response(resolved.error, { status: resolved.status, headers });

  const upstreamHeaders = new Headers();
  const range = req.headers.get("range");
  if (range) upstreamHeaders.set("Range", range);
  const upstream = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${resolved.file!.file_path}`, {
    method: req.method,
    headers: upstreamHeaders,
  });
  for (const name of ["content-type", "content-length", "content-range", "accept-ranges", "last-modified"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set("Cache-Control", "public, max-age=300");
  return new Response(req.method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    headers,
  });
});
