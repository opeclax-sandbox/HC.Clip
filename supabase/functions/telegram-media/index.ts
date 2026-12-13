import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";
const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const API = `https://api.telegram.org/bot${BOT_TOKEN}`;
const MAX_TELEGRAM_DOWNLOAD_BYTES = 20 * 1024 * 1024;
const adminDb = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, apikey, Content-Type, Range, x-client-info",
  "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function getTelegramFile(fileId: string) {
  const response = await fetch(`${API}/getFile?file_id=${encodeURIComponent(fileId)}`);
  const payload = await response.json();
  if (!response.ok || !payload.ok || !payload.result?.file_path) {
    const description = String(payload.description ?? "Telegram không cung cấp đường dẫn tải tệp.");
    if (/too big|file is too big|20\s*mb/i.test(description)) {
      throw new Response("Telegram Bot API chỉ cho bot tải tệp tối đa 20 MB. Hãy dùng bài đăng kênh công khai hoặc tải tệp trực tiếp vào Video Studio.", { status: 413, headers: cors });
    }
    throw new Response(description, { status: 422, headers: cors });
  }
  const size = Number(payload.result.file_size ?? 0);
  if (size > MAX_TELEGRAM_DOWNLOAD_BYTES) {
    throw new Response("Video vượt giới hạn tải xuống 20 MB của Telegram Bot API. Hãy dùng bài đăng kênh công khai hoặc tải tệp trực tiếp vào Video Studio.", { status: 413, headers: cors });
  }
  return payload.result as { file_path: string; file_size?: number };
}

async function importTelegramPost(req: Request) {
  if (!SERVICE_KEY || !ANON_KEY || !BOT_TOKEN) return json({ ok: false, error: "Telegram import chưa được cấu hình đầy đủ." }, 503);
  const authorization = req.headers.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) return json({ ok: false, error: "Cần đăng nhập admin để nhập video Telegram." }, 401);

  const userDb = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await userDb.auth.getUser(token);
  if (authError || !authData.user) return json({ ok: false, error: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn." }, 401);

  const { data: profile, error: profileError } = await userDb.from("profiles")
    .select("role").eq("id", authData.user.id).maybeSingle();
  if (profileError || profile?.role !== "admin") return json({ ok: false, error: "Chỉ admin HC.Clip mới được nhập video Telegram." }, 403);

  let body: any;
  try { body = await req.json(); } catch { return json({ ok: false, error: "JSON không hợp lệ." }, 400); }
  if (body.action !== "import" || body.rights_confirmed !== true) {
    return json({ ok: false, error: "Yêu cầu nhập hoặc xác nhận quyền sử dụng không hợp lệ." }, 400);
  }
  const postId = String(body.post_id ?? "");
  if (!/^\d+$/.test(postId)) return json({ ok: false, error: "Mã bài Telegram không hợp lệ." }, 400);

  const { data: post, error: postError } = await adminDb.from("telegram_posts")
    .select("id,media_file_id,media_type").eq("id", postId).maybeSingle();
  if (postError) return json({ ok: false, error: "Không đọc được bài Telegram." }, 500);
  if (!post || post.media_type !== "video" || !post.media_file_id) {
    return json({ ok: false, error: "Không tìm thấy video Telegram hợp lệ." }, 404);
  }

  let file: { file_path: string; file_size?: number };
  try { file = await getTelegramFile(post.media_file_id); }
  catch (error) {
    if (error instanceof Response) return new Response(await error.text(), { status: error.status, headers: cors });
    return json({ ok: false, error: "Không thể kiểm tra tệp qua Telegram." }, 502);
  }

  const mediaUrl = `${SUPABASE_URL}/functions/v1/telegram-media?file_id=${encodeURIComponent(post.media_file_id)}`;
  const { data: videoId, error: importError } = await userDb.rpc("import_telegram_video", {
    p_post_id: postId,
    p_media_url: mediaUrl,
    p_rights_confirmed: true,
  });
  if (importError) return json({ ok: false, error: importError.message || "Không thể tạo bản nháp Telegram." }, 400);
  return json({ ok: true, video_id: videoId, file_size: file.file_size ?? null, max_download_bytes: MAX_TELEGRAM_DOWNLOAD_BYTES });
}

async function streamPublishedTelegramVideo(req: Request) {
  if (!SERVICE_KEY || !BOT_TOKEN) return new Response("Telegram media service is not configured", { status: 503, headers: cors });
  const fileId = new URL(req.url).searchParams.get("file_id") ?? "";
  if (!fileId || fileId.length > 2048) return new Response("Missing file_id", { status: 400, headers: cors });

  const mediaUrl = `${SUPABASE_URL}/functions/v1/telegram-media?file_id=${encodeURIComponent(fileId)}`;
  const { data: approved, error: approvalError } = await adminDb.from("videos")
    .select("id,telegram_post_id")
    .eq("video_path", mediaUrl)
    .eq("status", "published")
    .not("telegram_rights_confirmed_at", "is", null)
    .not("telegram_post_id", "is", null)
    .limit(1)
    .maybeSingle();
  if (approvalError || !approved?.telegram_post_id) return new Response("Video not found", { status: 404, headers: cors });

  const { data: post, error: postError } = await adminDb.from("telegram_posts")
    .select("id")
    .eq("id", approved.telegram_post_id)
    .eq("media_file_id", fileId)
    .eq("media_type", "video")
    .maybeSingle();
  if (postError || !post) return new Response("Video not found", { status: 404, headers: cors });

  let file: { file_path: string; file_size?: number };
  try { file = await getTelegramFile(fileId); }
  catch (error) {
    if (error instanceof Response) return new Response(await error.text(), { status: error.status, headers: cors });
    return new Response("Unable to resolve Telegram media", { status: 502, headers: cors });
  }

  const upstreamHeaders = new Headers();
  const range = req.headers.get("range");
  if (range) upstreamHeaders.set("Range", range);
  const upstream = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${file.file_path}`, {
    method: req.method,
    headers: upstreamHeaders,
  });
  const headers = new Headers(cors);
  for (const name of ["content-type", "content-length", "content-range", "accept-ranges", "last-modified"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set("Cache-Control", "public, max-age=300");
  return new Response(req.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method === "POST") return await importTelegramPost(req);
  if (req.method === "GET" || req.method === "HEAD") return await streamPublishedTelegramVideo(req);
  return new Response("Method not allowed", { status: 405, headers: cors });
});
