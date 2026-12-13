import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.9.6";

const URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";
const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const GEMINI_KEY = Deno.env.get("GEMINI_API_KEY") ?? "";
const OIDC_CLIENT_ID = Deno.env.get("TELEGRAM_OIDC_CLIENT_ID") ?? "";
const OIDC_CLIENT_SECRET = Deno.env.get("TELEGRAM_OIDC_CLIENT_SECRET") ?? "";
const SITE_URL = Deno.env.get("HC_CLIP_SITE_URL") ?? "https://websitexcode.github.io/HC.Clip";
const CALLBACK_URL = Deno.env.get("TELEGRAM_OIDC_REDIRECT_URI") ?? URL + "/functions/v1/telegram-dashboard?action=callback";
const TELEGRAM_ISSUER = "https://oauth.telegram.org";
const TELEGRAM_JWKS = createRemoteJWKSet(new globalThis.URL(TELEGRAM_ISSUER + "/.well-known/jwks.json"));
const API = "https://api.telegram.org/bot" + BOT_TOKEN;
const adminDb = createClient(URL, SERVICE, { auth: { persistSession: false } });
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json"
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: cors });

const ADMIN_ID = "9026672779";
const hash = async (value: string) => {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map(x => x.toString(16).padStart(2,"0")).join("");
};
const randomToken = (bytes = 32) => {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...data)).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
};
async function readSetting(key: string) {
  const { data, error } = await adminDb.from("telegram_bot_settings").select("value").eq("key",key).maybeSingle();
  if (error) throw error;
  return data?.value ?? null;
}
async function writeSetting(key: string, value: string | null) {
  if (value === null) {
    const { error } = await adminDb.from("telegram_bot_settings").delete().eq("key",key);
    if (error) throw error;
  } else {
    const { error } = await adminDb.from("telegram_bot_settings").upsert({key,value,updated_at:new Date().toISOString()});
    if (error) throw error;
  }
}

async function authenticate(req: Request) {
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token || !SERVICE) throw new Error("Thiếu phiên Telegram hoặc cấu hình máy chủ.");
  const key = "telegram_admin_session_" + await hash(token);
  const raw = await readSetting(key);
  if (!raw) {
    if (!ANON) throw new Error("Phiên Telegram không hợp lệ hoặc đã đăng xuất.");
    const userDb = createClient(URL, ANON, {
      global: { headers: { Authorization: header } },
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const { data: authData, error: authError } = await userDb.auth.getUser(token);
    if (authError || !authData.user) throw new Error("Phiên quản trị không hợp lệ hoặc đã hết hạn.");
    const { data: profile, error: profileError } = await userDb.from("profiles")
      .select("role").eq("id", authData.user.id).maybeSingle();
    if (profileError || profile?.role !== "admin") throw new Error("Tài khoản không có quyền quản trị HC.Clip.");
    return { telegram_id: ADMIN_ID, auth_method: "supabase", user_id: authData.user.id };
  }
  let session: any;
  try { session = JSON.parse(raw); } catch { throw new Error("Phiên Telegram không hợp lệ."); }
  if (session.telegram_id !== ADMIN_ID || Date.parse(session.expires_at) <= Date.now()) {
    await writeSetting(key, null);
    throw new Error("Phiên Telegram đã hết hạn. Hãy đăng nhập lại.");
  }
  return session;
}


function b64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
}
async function sha256b64(value: string) {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
}
async function startOidc() {
  if (!OIDC_CLIENT_ID || !OIDC_CLIENT_SECRET) return Response.redirect(SITE_URL + "/?auth_error=telegram_oidc_not_configured#/admin",302);
  const state = randomToken(32), nonce = randomToken(32), verifier = randomToken(48);
  const expires_at = new Date(Date.now()+5*60*1000).toISOString();
  await writeSetting("telegram_oidc_state_"+await hash(state), JSON.stringify({nonce,verifier,expires_at}));
  const auth = new globalThis.URL(TELEGRAM_ISSUER + "/auth");
  auth.search = new URLSearchParams({
    client_id: OIDC_CLIENT_ID, redirect_uri: CALLBACK_URL, response_type:"code",
    scope:"openid profile", state, nonce, code_challenge:await sha256b64(verifier),
    code_challenge_method:"S256"
  }).toString();
  return Response.redirect(auth.toString(),302);
}
async function finishOidc(req: Request) {
  const url = new globalThis.URL(req.url);
  if (url.searchParams.get("error")) return Response.redirect(SITE_URL + "/?auth_error=" + encodeURIComponent(url.searchParams.get("error")!) + "#/admin",302);
  const code = url.searchParams.get("code") ?? "";
  const state = url.searchParams.get("state") ?? "";
  if (!code || !state) return Response.redirect(SITE_URL + "/?auth_error=missing_callback_parameters#/admin",302);
  const stateKey = "telegram_oidc_state_"+await hash(state);
  const stateRaw = await readSetting(stateKey);
  await writeSetting(stateKey,null);
  if (!stateRaw) return Response.redirect(SITE_URL + "/?auth_error=invalid_or_expired_state#/admin",302);
  const saved = JSON.parse(stateRaw);
  if (Date.parse(saved.expires_at) <= Date.now()) return Response.redirect(SITE_URL + "/?auth_error=expired_state#/admin",302);
  const basic = btoa(OIDC_CLIENT_ID + ":" + OIDC_CLIENT_SECRET);
  const tokenResponse = await fetch(TELEGRAM_ISSUER + "/token", {
    method:"POST", headers:{"content-type":"application/x-www-form-urlencoded","authorization":"Basic " + basic},
    body:new URLSearchParams({grant_type:"authorization_code",code,redirect_uri:CALLBACK_URL,client_id:OIDC_CLIENT_ID,code_verifier:saved.verifier})
  });
  const tokens = await tokenResponse.json();
  if (!tokenResponse.ok || !tokens.id_token) throw new Error(tokens.error_description || tokens.error || "Telegram không cấp ID token.");
  const { payload } = await jwtVerify(tokens.id_token, TELEGRAM_JWKS, {
    issuer:TELEGRAM_ISSUER, audience:OIDC_CLIENT_ID, algorithms:["RS256","ES256"], requiredClaims:["exp","sub"]
  });
  if (payload.nonce !== saved.nonce) throw new Error("Telegram OIDC nonce không hợp lệ.");
  if (String(payload.sub) !== ADMIN_ID) throw new Error("Tài khoản Telegram này không có quyền quản trị HC.CLIP.");
  const sessionToken = randomToken(32);
  const expires_at = new Date(Date.now()+8*60*60*1000).toISOString();
  await writeSetting("telegram_admin_session_"+await hash(sessionToken), JSON.stringify({telegram_id:ADMIN_ID,expires_at,auth_method:"telegram_oidc"}));
  const handoff = randomToken(32);
  await writeSetting("telegram_admin_handoff_"+await hash(handoff), JSON.stringify({session_token:sessionToken,expires_at:new Date(Date.now()+90*1000).toISOString()}));
  return Response.redirect(SITE_URL + "/?session_handoff=" + encodeURIComponent(handoff) + "#/admin",302);
}
async function telegram(method: string, body?: Record<string, unknown>) {
  const response = await fetch(API + "/" + method, body ? {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  } : {});
  const result = await response.json();
  if (!result.ok) throw new Error(result.description ?? "Telegram API " + method + " failed");
  return result.result;
}

async function targets(): Promise<string[]> {
  const { data, error } = await adminDb.from("telegram_bot_settings").select("key,value")
    .in("key", ["publish_targets","channel_id","channel_2_id","group_id"]);
  if (error) throw error;
  const settings = Object.fromEntries((data ?? []).map((row: any) => [row.key, row.value]));
  let list: string[] = [];
  try { if (settings.publish_targets) list = JSON.parse(settings.publish_targets); } catch { list = []; }
  if (!Array.isArray(list) || !list.length) list = ["channel_id","channel_2_id","group_id"].map(k => settings[k]).filter(Boolean);
  return [...new Set(list.map(String))];
}

async function makeDraft(post: any) {
  if (!GEMINI_KEY) throw new Error("Chưa cấu hình GEMINI_API_KEY trong Supabase Edge Function Secrets.");
  const destinations = await targets();
  const prompt = `Bạn là biên tập viên HC.CLIP. Chỉ dựa trên dữ liệu sau, không bịa nội dung, nguồn gốc, diễn viên hay quyền sở hữu. Viết tiếng Việt ngắn gọn và trả JSON hợp lệ: {"title":"...","telegram_caption":"...","channel_caption":"...","hashtags":["..."]}. Nội dung người gửi: ${String(post.text_content ?? "").slice(0,1500)}. Tên tệp: ${post.file_name ?? "video"}. MIME: ${post.mime_type ?? "video"}. Số kênh: ${destinations.length}.`;
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=" + GEMINI_KEY, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 0.35 } })
  });
  const payload = await response.json();
  if (!response.ok) throw new Error("Gemini API: " + (payload.error?.message ?? response.status));
  const raw = payload.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "";
  let draft: any;
  try { draft = JSON.parse(raw); } catch { throw new Error("Gemini trả về JSON không hợp lệ."); }
  if (!draft.title || !draft.telegram_caption || !draft.channel_caption || !Array.isArray(draft.hashtags)) throw new Error("AI chưa tạo đủ nội dung.");
  const saved = { ...draft, created_at: new Date().toISOString(), targets: destinations };
  const { error } = await adminDb.from("telegram_bot_settings").upsert({
    key: "editorial_draft_" + post.id, value: JSON.stringify(saved), updated_at: new Date().toISOString()
  });
  if (error) throw error;
  return saved;
}

async function importTelegramVideo(postId: string) {
  if (!BOT_TOKEN || !SERVICE) throw new Error("Telegram import chưa được cấu hình đầy đủ.");
  if (!/^\d+$/.test(postId)) throw new Error("Mã bài Telegram không hợp lệ.");
  const { data: post, error: postError } = await adminDb.from("telegram_posts")
    .select("id,chat_id,message_id,message_date,media_file_id,media_type,mime_type")
    .eq("id", postId).maybeSingle();
  if (postError) throw postError;
  if (!post || post.media_type !== "video" || !post.media_file_id) throw new Error("Không tìm thấy video Telegram hợp lệ.");

  const { data: existing, error: existingError } = await adminDb.from("videos")
    .select("id").eq("telegram_post_id", postId).maybeSingle();
  if (existingError) throw existingError;
  if (existing?.id) return { video_id: existing.id, already_imported: true };

  let file: any;
  try {
    file = await telegram("getFile", { file_id: post.media_file_id });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Telegram không cung cấp tệp.";
    if (/too big|file is too big|20\s*mb/i.test(message)) {
      throw new Error("Telegram Bot API chỉ cho bot tải tệp tối đa 20 MB. Video này chưa được nhập; hãy tải tệp gốc trực tiếp vào Video Studio (giới hạn 50 MB trên cấu hình Free hiện tại).");
    }
    throw new Error("Không thể kiểm tra video qua Telegram: " + message);
  }
  if (!file?.file_path) throw new Error("Telegram không trả về đường dẫn tải video.");
  if (Number(file.file_size ?? 0) > 20 * 1024 * 1024) {
    throw new Error("Video vượt giới hạn tải xuống 20 MB của Telegram Bot API. Hãy tải tệp gốc trực tiếp vào Video Studio (giới hạn 50 MB trên cấu hình Free hiện tại).");
  }

  const fileId = String(post.media_file_id);
  const mediaUrl = URL + "/functions/v1/telegram-media?file_id=" + encodeURIComponent(fileId);
  const chatSlug = String(post.chat_id).replace(/[^a-zA-Z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "chat";
  const slug = "telegram-" + chatSlug + "-" + String(post.message_id);
  const sourceType = String(post.mime_type ?? "").toLowerCase().includes("webm") ? "webm" : "mp4";
  const { data: video, error: videoError } = await adminDb.from("videos").insert({
    title: "Telegram video #" + String(post.message_id),
    slug,
    description: "Nội dung nhập từ Telegram. Bản nháp cần được kiểm duyệt trước khi xuất bản.",
    genre: "Khác",
    release_year: post.message_date ? new Date(post.message_date).getUTCFullYear() : new Date().getUTCFullYear(),
    rating: "18+",
    status: "draft",
    video_path: mediaUrl,
    telegram_post_id: post.id,
    telegram_rights_confirmed_at: new Date().toISOString()
  }).select("id").single();
  if (videoError) throw videoError;

  const { error: sourceError } = await adminDb.from("video_sources").insert({
    video_id: video.id,
    label: "Telegram",
    source_type: sourceType,
    source_url: mediaUrl,
    priority: 0,
    is_active: true
  });
  if (sourceError) {
    await adminDb.from("videos").delete().eq("id", video.id);
    throw sourceError;
  }
  return { video_id: video.id, already_imported: false, file_size: file.file_size ?? null };
}

async function status() {
  const [me, webhook, destinations] = await Promise.all([
    telegram("getMe"), telegram("getWebhookInfo"), targets()
  ]);
  const checks = await Promise.all(destinations.map(async target => {
    try {
      const chat = await telegram("getChat", { chat_id: target });
      const member = await telegram("getChatMember", { chat_id: chat.id, user_id: me.id });
      return { target, title: chat.title ?? chat.username ?? target, status: member.status,
        can_post_messages: member.can_post_messages ?? null, can_send_messages: member.can_send_messages ?? null,
        allowed: member.status === "creator" || member.status === "administrator" && member.can_post_messages !== false };
    } catch (e) { return { target, allowed: false, error: e instanceof Error ? e.message : "Không kiểm tra được" }; }
  }));
  return { bot: { id: me.id, username: me.username }, webhook: { url: webhook.url, pending_update_count: webhook.pending_update_count },
    gemini_configured: !!GEMINI_KEY, targets: destinations, target_checks: checks };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const requestUrl = new globalThis.URL(req.url);
  if (req.method === "GET" && requestUrl.searchParams.get("action") === "login_start") return await startOidc();
  if (req.method === "GET" && requestUrl.searchParams.get("action") === "callback") {
    try { return await finishOidc(req); }
    catch (e) { return Response.redirect(SITE_URL + "/?auth_error=" + encodeURIComponent(e instanceof Error ? e.message : "telegram_callback_failed") + "#/admin",302); }
  }
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);
  try {
    const body = await req.json();
    if (body.action === "consume_handoff") {
      const handoff = String(body.handoff ?? "");
      if (!handoff) throw new Error("Thiếu dữ liệu bàn giao phiên đăng nhập.");
      const key = "telegram_admin_handoff_"+await hash(handoff);
      const raw = await readSetting(key);
      await writeSetting(key,null);
      if (!raw) throw new Error("Liên kết bàn giao phiên đã dùng hoặc hết hạn.");
      const pending = JSON.parse(raw);
      if (Date.parse(pending.expires_at) <= Date.now()) throw new Error("Liên kết bàn giao phiên đã hết hạn.");
      return json({ok:true,session_token:pending.session_token});
    }
    await authenticate(req);
    if (body.action === "logout") {
      const token = (req.headers.get("authorization") ?? "").slice(7);
      await writeSetting("telegram_admin_session_"+await hash(token),null);
      return json({ok:true});
    }
    if (body.action === "queue") {
      const [{ data, error }, { data: imported, error: importedError }] = await Promise.all([
        adminDb.from("telegram_posts").select("id,message_id,message_date,sender_name,text_content,media_type,media_file_id,thumbnail_file_id,file_name,mime_type,telegram_permalink").eq("media_type","video").not("media_file_id","is",null).order("message_date",{ascending:false}).limit(100),
        adminDb.from("videos").select("telegram_post_id").not("telegram_post_id","is",null)
      ]);
      if(error) throw error;
      if(importedError) throw importedError;
      const importedIds = new Set((imported ?? []).map((row: any) => String(row.telegram_post_id)));
      return json({ok:true,posts:(data ?? []).filter((post: any) => !importedIds.has(String(post.id)))});
    }
    if (body.action === "studio_queue") {
      const { data, error } = await adminDb.from("videos")
        .select("id,title,slug,description,video_path,status,created_at,telegram_post_id,telegram_rights_confirmed_at")
        .not("telegram_post_id","is",null)
        .eq("status","draft")
        .order("created_at",{ascending:false})
        .limit(100);
      if(error) throw error;
      return json({ok:true,videos:data ?? []});
    }
    if (body.action === "publish_site") {
      if (body.rights_confirmed !== true || body.consent_confirmed !== true || body.age_confirmed !== true) {
        throw new Error("Cần xác nhận quyền phân phối, đồng thuận và điều kiện độ tuổi trước khi xuất bản website.");
      }
      const videoId = String(body.video_id ?? "");
      const { data: video, error: videoError } = await adminDb.from("videos")
        .select("id,status,video_path,telegram_post_id,telegram_rights_confirmed_at")
        .eq("id",videoId).maybeSingle();
      if(videoError) throw videoError;
      if(!video || video.status !== "draft" || !video.telegram_post_id || !video.telegram_rights_confirmed_at) {
        throw new Error("Chỉ có thể xuất bản bản nháp Telegram đã được xác nhận quyền.");
      }
      const { data: source, error: sourceError } = await adminDb.from("video_sources")
        .select("id,source_url,is_active")
        .eq("video_id",video.id).eq("is_active",true).maybeSingle();
      if(sourceError) throw sourceError;
      if(!source || source.source_url !== video.video_path) throw new Error("Nguồn phát chưa hợp lệ hoặc không khớp bản ghi video.");
      const { data: published, error: publishError } = await adminDb.from("videos")
        .update({status:"published"})
        .eq("id",video.id).eq("status","draft")
        .select("id,title")
        .single();
      if(publishError) throw publishError;
      return json({ok:true,video:published});
    }
    if (body.action === "import") {
      if (body.rights_confirmed !== true) throw new Error("Cần xác nhận quyền phân phối, đồng thuận và độ tuổi trước khi nhập.");
      const imported = await importTelegramVideo(String(body.post_id ?? ""));
      return json({ ok: true, ...imported });
    }
    if (body.action === "status") return json({ ok: true, ...(await status()) });
    if (body.action === "ai") {
      const { data: post, error } = await adminDb.from("telegram_posts")
        .select("id,text_content,file_name,mime_type,media_type").eq("id", String(body.post_id ?? "")).maybeSingle();
      if (error) throw error;
      if (!post || post.media_type !== "video") throw new Error("Không tìm thấy video trong hàng chờ.");
      return json({ ok: true, draft: await makeDraft(post) });
    }
    if (body.action === "publish") {
      if (body.rights_confirmed !== true || body.consent_confirmed !== true || body.age_confirmed !== true) throw new Error("Cần xác nhận đầy đủ quyền sử dụng, sự đồng ý của người liên quan và điều kiện độ tuổi trước khi đăng.");
      const { data: post, error } = await adminDb.from("telegram_posts")
        .select("id,media_file_id,media_type").eq("id", String(body.post_id ?? "")).maybeSingle();
      if (error) throw error;
      if (!post || post.media_type !== "video" || !post.media_file_id) throw new Error("Video không hợp lệ hoặc thiếu file_id.");
      const { data: saved, error: draftError } = await adminDb.from("telegram_bot_settings")
        .select("value").eq("key", "editorial_draft_" + post.id).maybeSingle();
      if (draftError) throw draftError;
      if (!saved?.value) throw new Error("Chưa có bản AI. Hãy tạo nội dung trước.");
      const draft = JSON.parse(saved.value);
      const destinations = await targets();
      if (!destinations.length) throw new Error("Chưa cấu hình kênh đăng.");
      const publishKey = "telegram_publish_once_" + post.id;
      const priorPublish = await readSetting(publishKey);
      if (priorPublish) throw new Error("Video này đã có yêu cầu đăng trước đó hoặc kết quả chưa xác định. Không gửi lại để tránh đăng trùng.");
      await writeSetting(publishKey, JSON.stringify({status:"in_progress",started_at:new Date().toISOString(),targets:destinations}));
      const results = await Promise.all(destinations.map(async target => {
        try {
          const sent = await telegram("sendVideo", { chat_id: target, video: post.media_file_id,
            caption: String(draft.channel_caption).slice(0, 1000), supports_streaming: true });
          return { target, ok: true, message_id: sent.message_id };
        } catch (e) { return { target, ok: false, error: e instanceof Error ? e.message : "Gửi thất bại" }; }
      }));
      await writeSetting(publishKey, JSON.stringify({status:"completed",completed_at:new Date().toISOString(),results}));
      return json({ ok: true, results });
    }
    return json({ ok: false, error: "Action không hợp lệ." }, 400);
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : "Lỗi máy chủ." }, 200);
  }
});
