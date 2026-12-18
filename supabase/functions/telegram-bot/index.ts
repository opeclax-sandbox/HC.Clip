import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const ADMIN_ID = "9026672779";
const WEBHOOK_SECRET = "hcclip-tg-webhook-2026-12-v1";
const SETUP_KEY = "hcclip-register-webhook-20261211";
const API = `https://api.telegram.org/bot${BOT_TOKEN}`;
const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default ?? "",
  { auth: { persistSession: false, autoRefreshToken: false } }
);

async function tg(method: string, body: Record<string, unknown>) {
  const r = await fetch(`${API}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description ?? `Telegram API ${method} failed`);
  return j.result;
}
async function say(chatId: number | string, text: string, extra: Record<string, unknown> = {}) {
  return await tg("sendMessage", { chat_id: chatId, text, disable_web_page_preview: true, ...extra });
}
async function setting(key: string, value?: string) {
  if (value !== undefined) {
    const { error } = await supabase.from("telegram_bot_settings").upsert({ key, value, updated_at: new Date().toISOString() });
    if (error) throw error;
    return value;
  }
  const { data, error } = await supabase.from("telegram_bot_settings").select("value").eq("key", key).maybeSingle();
  if (error) throw error;
  return data?.value ?? null;
}
function esc(s: string) { return s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;"); }

async function addVideo(text: string) {
  const parts = text.split("|").map(x => x.trim());
  if (parts.length < 2 || !parts[0] || !/^https?:\/\//i.test(parts[1])) {
    throw new Error("Cú pháp: /add Tên video | https://link-video.mp4");
  }
  const title = parts[0], sourceUrl = parts[1];
  const slug = `tg-${crypto.randomUUID().slice(0,8)}`;
  const { data: video, error: ve } = await supabase.from("videos").insert({
    title, slug, description: "Được thêm qua Telegram Bot", status: "draft", genre: "Khác", rating: "Tất cả"
  }).select("id,title").single();
  if (ve) throw ve;
  const { data: episode, error: ee } = await supabase.from("video_episodes").insert({
    video_id: video.id, title, episode_number: 1, description: "Nguồn video được thêm từ Telegram"
  }).select("id").single();
  if (ee) throw ee;
  const { error: se } = await supabase.from("video_sources").insert({
    video_id: video.id, episode_id: episode.id, label: "Telegram", source_type: "mp4", source_url: sourceUrl, is_active: true, priority: 10
  });
  if (se) throw se;
  return video;
}
async function listVideos(chatId: number) {
  const { data, error } = await supabase.from("video_sources")
    .select("id,source_url,label,videos(id,title,status)")
    .eq("is_active", true).order("created_at", { ascending: false }).limit(20);
  if (error) throw error;
  if (!data?.length) return say(chatId, "Chưa có nguồn video nào trong HC.Clip.");
  const rows = data.map((s: any) => [{
    text: `▶ ${String(s.videos?.title ?? "Video").slice(0,42)}`,
    callback_data: `send:${s.id}`
  }]);
  await tg("sendMessage", {
    chat_id: chatId, text: "📚 Video hiện có — bấm một video để gửi vào kênh và nhóm:",
    reply_markup: { inline_keyboard: rows }
  });
}
async function sendSource(sourceId: string, adminChatId: number) {
  const { data, error } = await supabase.from("video_sources")
    .select("id,source_url,label,videos(title,description),video_episodes(title,episode_number)")
    .eq("id", sourceId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Không tìm thấy video này.");
  const title = data.videos?.title ?? data.video_episodes?.title ?? "Video HC.Clip";
  const text = `🎬 ${title}\n\n${data.source_url}\n\n#HCClip`;
  const rawTargets = await setting("publish_targets");
  let targets: string[] = [];
  if (rawTargets) {
    try { const parsed = JSON.parse(rawTargets); if (Array.isArray(parsed)) targets = parsed.map(String); } catch { /* use legacy settings */ }
  }
  if (!targets.length) {
    for (const key of ["channel_id", "channel_2_id", "group_id"]) {
      const target = await setting(key);
      if (target && !targets.includes(target)) targets.push(target);
    }
  }
  const results: string[] = [];
  for (const id of targets) {
    try {
      await say(id, text);
      results.push(id + ": OK");
    } catch (e) { results.push(id + ": lỗi " + (e instanceof Error ? e.message : "unknown")); }
  }
  await say(adminChatId, `Kết quả gửi “${title}”:\n${results.length ? results.join("\n") : "Chưa cấu hình đích đăng."}`);
}
const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY") ?? "";

async function getPublishTargets(): Promise<string[]> {
  const raw = await setting("publish_targets");
  let targets: string[] = [];
  if (raw) { try { const parsed = JSON.parse(raw); if (Array.isArray(parsed)) targets = parsed.map(String); } catch { /* fallback */ } }
  if (!targets.length) {
    for (const key of ["channel_id", "channel_2_id", "group_id"]) {
      const target = await setting(key);
      if (target && !targets.includes(target)) targets.push(target);
    }
  }
  return [...new Set(targets)];
}

async function makeEditorialDraft(post: any) {
  if (!GEMINI_API_KEY) throw new Error("Thiếu GEMINI_API_KEY trong Supabase Secrets. AI chưa được kích hoạt.");
  const targets = await getPublishTargets();
  const prompt = `Bạn là biên tập viên mạng xã hội của HC.CLIP. Viết nội dung quảng bá trung tính, không bịa thông tin về video. Chỉ dùng dữ liệu có sẵn. Tiếng Việt tự nhiên, ngắn gọn. Trả về JSON hợp lệ đúng cấu trúc: {"title":"...","telegram_caption":"...","channel_caption":"...","hashtags":["..."]}. Không khẳng định bản quyền, nguồn gốc, diễn viên, nội dung phim nếu không có dữ liệu. Nội dung gốc người gửi: ${String(post.text_content ?? "").slice(0,1500)}. Tên tệp: ${String(post.file_name ?? "video")}. MIME: ${String(post.mime_type ?? "video")}. Số đích đăng đã cấu hình: ${targets.length}.`;
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=" + GEMINI_API_KEY, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 0.35 } })
  });
  const payload = await response.json();
  if (!response.ok) throw new Error("Gemini API: " + (payload.error?.message ?? response.status));
  const raw = payload.candidates?.[0]?.content?.parts?.map((p: any)=>p.text ?? "").join("") ?? "";
  let draft: any;
  try { draft = JSON.parse(raw); } catch { throw new Error("AI trả về nội dung không đúng JSON."); }
  if (!draft.title || !draft.telegram_caption || !draft.channel_caption) throw new Error("AI chưa tạo đủ tiêu đề và caption.");
  const key = "editorial_draft_" + post.id;
  await setting(key, JSON.stringify({ ...draft, created_at: new Date().toISOString(), targets }));
  return { ...draft, targets };
}

async function publishTelegramPost(postId: string, chatId: number) {
  const { data: post, error } = await supabase.from("telegram_posts")
    .select("id,media_file_id,media_type,file_name,mime_type,text_content")
    .eq("id", postId).maybeSingle();
  if (error) throw error;
  if (!post || post.media_type !== "video" || !post.media_file_id) throw new Error("Không tìm thấy bài đăng video hợp lệ.");
  const saved = await setting("editorial_draft_" + postId);
  if (!saved) throw new Error("Chưa có nội dung AI. Hãy chạy /ai " + postId + " trước.");
  const draft = JSON.parse(saved);
  const targets = await getPublishTargets();
  if (!targets.length) throw new Error("Chưa cấu hình đích đăng.");
  const results: string[] = [];
  for (const target of targets) {
    try {
      await tg("sendVideo", { chat_id: target, video: post.media_file_id, caption: String(draft.channel_caption).slice(0, 1000), supports_streaming: true });
      results.push(target + ": OK");
    } catch (e) { results.push(target + ": lỗi " + (e instanceof Error ? e.message : "unknown")); }
  }
  await say(chatId, "Kết quả đăng video " + postId + ":\\n" + results.join("\\n"));
}


async function handleMessage(m: any) {
  const from = String(m.from?.id ?? "");
  const chatId = m.chat?.id;
  if (from !== ADMIN_ID) {
    const isPrivate = m.chat?.type === "private";
    const videoFile = m.video ?? ((m.document?.mime_type ?? "").startsWith("video/") ? m.document : null);
    if (isPrivate && videoFile) {
      const row = {
        chat_id: String(chatId),
        message_id: m.message_id,
        message_date: new Date((m.date ?? Math.floor(Date.now()/1000)) * 1000).toISOString(),
        sender_name: [m.from?.first_name, m.from?.last_name].filter(Boolean).join(" ") || "Telegram user",
        text_content: String(m.caption ?? ""),
        media_type: "video",
        media_file_id: String(videoFile.file_id),
        thumbnail_file_id: videoFile.thumbnail?.file_id ?? videoFile.thumb?.file_id ?? null,
        file_name: videoFile.file_name ?? null,
        mime_type: videoFile.mime_type ?? "video/mp4",
        telegram_permalink: null,
        raw_message: m,
        updated_at: new Date().toISOString()
      };
      const { error } = await supabase.from("telegram_posts").upsert(row, { onConflict: "chat_id,message_id" });
      if (error) await say(chatId, "Chưa lưu được video vào hàng chờ HC.Clip. Vui lòng thử lại sau.");
      else await say(chatId, "📥 HC.Clip đã nhận video và đưa vào hàng chờ kiểm duyệt. Video chưa được đăng công khai. Cảm ơn bạn!");
      return;
    }
    if (chatId) await say(chatId, isPrivate
      ? "Gửi video hoặc tệp video trực tiếp tại đây để đưa vào hàng chờ kiểm duyệt HC.Clip."
      : "Để gửi video lên HC.Clip, vui lòng nhắn riêng cho bot rồi tải video lên.");
    return;
  }
  const text = String(m.text ?? "").trim();
  if (!text) return;
  const [command, ...rest] = text.split(/\s+/);
  const arg = rest.join(" ");
  try {
    switch (command.split("@")[0].toLowerCase()) {
      case "/start":
      case "/help":
        await say(chatId, "🤖 HC.Clip Bot — quản trị video\\n\\n/add Tên video | URL — thêm video\\n/list — xem danh sách và chọn gửi\\n/setgroup — chạy trong nhóm chat_hcclip để đặt nơi nhận duy nhất\\n/send ID — gửi video vào nhóm chat_hcclip\\n/help — trợ giúp\\n\\nTất cả thao tác quản trị tập trung tại nhóm chat_hcclip. Chỉ admin mới sử dụng được.");
        break;
      case "/setgroup": {
        const target = arg || ((m.chat.type === "group" || m.chat.type === "supergroup") ? String(chatId) : "");
        if (!target) { await say(chatId, "Cú pháp: /setgroup -100... (lệnh chạy trong chat riêng với bot)."); break; }
        await setting("group_id", target);
        await say(chatId, "Đã lưu nhóm nhận video HC.Clip.");
        break;
      }
      case "/add": {
        const v = await addVideo(arg);
        await say(chatId, `Đã thêm video: ${v.title}\nID: ${v.id}`);
        break;
      }
      case "/ai": {
        if (!arg) { await say(chatId, "Cú pháp: /ai ID_bài_Telegram"); break; }
        const { data: post, error } = await supabase.from("telegram_posts").select("id,text_content,file_name,mime_type,media_type").eq("id", arg).maybeSingle();
        if (error) throw error;
        if (!post || post.media_type !== "video") throw new Error("Không tìm thấy bài đăng video.");
        const draft = await makeEditorialDraft(post);
        await say(chatId, "📝 AI đã soạn nội dung (chưa đăng):\\n\\n" + draft.title + "\\n\\nKênh: " + draft.channel_caption + "\\n\\nĐích: " + draft.targets.join(", ") + "\\n\\nKiểm tra quyền sử dụng, sau đó dùng /publish " + arg + " để đăng.");
        break;
      }
      case "/publish": {
        if (!arg) { await say(chatId, "Cú pháp: /publish ID_bài_Telegram — chỉ dùng khi bạn đã xác nhận quyền đăng video."); break; }
        await publishTelegramPost(arg, chatId);
        break;
      }
      case "/targets": {
        const raw = await setting("publish_targets");
        let targets: string[] = [];
        try { targets = raw ? JSON.parse(raw) : []; } catch { targets = []; }
        if (!targets.length) targets = (await Promise.all(["channel_id","channel_2_id","group_id"].map(k=>setting(k)))).filter(Boolean) as string[];
        await say(chatId, targets.length ? "Đích đăng đã lưu:\n" + targets.join("\n") : "Chưa có đích đăng nào.");
        break;
      }
      case "/list": await listVideos(chatId); break;
      case "/send": {
        if (!arg) { await say(chatId, "Cú pháp: /send ID nguồn video"); break; }
        await sendSource(arg, chatId);
        break;
      }
      case "/delete": {
        if (!arg) { await say(chatId, "Cú pháp: /delete ID nguồn video"); break; }
        const { error } = await supabase.from("video_sources").delete().eq("id", arg);
        if (error) throw error;
        await say(chatId, "Đã xóa nguồn video. Bản ghi phim/tập vẫn được giữ.");
        break;
      }
      default: await say(chatId, "Không hiểu lệnh. Gửi /help để xem hướng dẫn.");
    }
  } catch (e) {
    await say(chatId, "Có lỗi: " + (e instanceof Error ? e.message : "không xác định"));
  }
}
Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  if (req.method === "GET" && url.searchParams.get("status") === "1") {
    if (!BOT_TOKEN) return Response.json({ ok: false, error: "Missing TELEGRAM_BOT_TOKEN secret" }, { status: 500 });
    const [me, webhook] = await Promise.all([
      fetch(`${API}/getMe`).then(r => r.json()),
      fetch(`${API}/getWebhookInfo`).then(r => r.json())
    ]);
    return Response.json({ bot: me.result ? { username: me.result.username, id: me.result.id } : me, webhook: webhook.result ?? webhook });
  }
  if (req.method === "GET" && url.searchParams.get("setup") === "1") {
    if (url.searchParams.get("key") !== SETUP_KEY) return new Response("Forbidden", { status: 403 });
    if (!BOT_TOKEN) return Response.json({ ok: false, error: "Missing TELEGRAM_BOT_TOKEN secret" }, { status: 500 });
    const webhookUrl = "https://sidvcjgfdnmspvwwalmj.supabase.co/functions/v1/telegram-bot";
    const result = await tg("setWebhook", { url: webhookUrl, secret_token: WEBHOOK_SECRET, allowed_updates: ["message","callback_query","channel_post"], drop_pending_updates: true });
    return Response.json({ ok: true, webhook: webhookUrl, result });
  }
  if (req.method !== "POST") return new Response("HC.Clip Telegram bot is running", { status: 200 });
  if (req.headers.get("x-telegram-bot-api-secret-token") !== WEBHOOK_SECRET) return new Response("Unauthorized", { status: 401 });
  const update = await req.json();
  if (update.message) await handleMessage(update.message);
  if (update.callback_query) {
    const q = update.callback_query;
    if (String(q.from?.id ?? "") !== ADMIN_ID) {
      await tg("answerCallbackQuery", { callback_query_id: q.id, text: "Không có quyền.", show_alert: true });
    } else if (String(q.data ?? "").startsWith("send:")) {
      const sourceId = String(q.data).slice(5);
      await tg("answerCallbackQuery", { callback_query_id: q.id, text: "Đang gửi video..." });
      try { await sendSource(sourceId, q.message.chat.id); }
      catch (e) { await say(q.message.chat.id, "Lỗi gửi video: " + (e instanceof Error ? e.message : "unknown")); }
    }
  }
  return Response.json({ ok: true });
});