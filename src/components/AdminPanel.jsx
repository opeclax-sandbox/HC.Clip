import { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { ArrowLeft, Film, Pencil, Plus, RefreshCw, Trash2, Upload, X } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { createVideo, deleteVideo, updateVideo, uploadVideoAsset } from "../lib/catalog.js";
import { parseExternalCatalog, parseSourceUrlList } from "../lib/externalCatalog.js";
import { reviewSourceUrls } from "../lib/sourceReview.js";
import { fetchProviderCatalog } from "../lib/providerAdapters.js";
import { validateVideoUpload, MAX_VIDEO_UPLOAD_BYTES } from "../lib/uploadPolicy.js";

const emptyForm = { title: "", slug: "", description: "", genre: "Drama", release_year: new Date().getFullYear(), duration_seconds: "", rating: "13+", status: "draft", poster_path: "", video_path: "" };
const slugify = value => value.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
async function getAdminSessionToken() {
  const telegramToken = localStorage.getItem("hcclip_telegram_admin_session");
  if (telegramToken) return telegramToken;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token || "";
}
async function requestTelegramImport(postId) {
  const token = await getAdminSessionToken();
  if (!token) throw new Error("Phiên quản trị đã hết hạn. Hãy đăng nhập lại.");
  const { data, error } = await supabase.functions.invoke("telegram-dashboard", {
    body: { action: "import", post_id: String(postId), rights_confirmed: true },
    headers: { Authorization: `Bearer ${token}` }
  });
  if (error) throw new Error(error.message || "Không thể nhập video Telegram.");
  if (!data?.ok || !data.video_id) throw new Error(data?.error || "Telegram không tạo được bản nháp.");
  return data.video_id;
}
async function createPosterFromVideo(file) {
  const objectUrl = URL.createObjectURL(file);
  try {
    const video = document.createElement("video");
    video.muted = true; video.playsInline = true; video.preload = "auto"; video.src = objectUrl;
    await new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = () => reject(new Error("Không đọc được khung hình video."));
    });
    if (video.duration > 1) {
      video.currentTime = Math.min(1, video.duration / 3);
      await new Promise(resolve => { video.onseeked = resolve; setTimeout(resolve, 1200); });
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(video.videoWidth || 640, 1280);
    canvas.height = Math.round(canvas.width * (video.videoHeight || 360) / (video.videoWidth || 640));
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", 0.82));
    return blob ? new File([blob], `${file.name.replace(/\.[^.]+$/, "") || "hcclip"}-poster.webp`, { type: "image/webp" }) : null;
  } catch { return null; }
  finally { URL.revokeObjectURL(objectUrl); }
}

const isValidPreviewUrl = value => {
  const trimmed = value.trim();
  try {
    const url = new URL(trimmed);
    return (url.protocol === "http:" || url.protocol === "https:");
  } catch {
    return false;
  }
};

export default function AdminPanel({ onClose, focusUpload = false }) {
  const [items, setItems] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState(null);
  const [videoFile, setVideoFile] = useState(null);
  const [uploadError, setUploadError] = useState("");
  const [allowMetadataOnlySave, setAllowMetadataOnlySave] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [catalogJson, setCatalogJson] = useState("");
  const [bulkUrls, setBulkUrls] = useState("");
  const [urlReview, setUrlReview] = useState([]);
  const [sourceImport, setSourceImport] = useState("");
  const [sourceReview, setSourceReview] = useState([]);
  const [providerEndpoint, setProviderEndpoint] = useState("");
  const [providerResult, setProviderResult] = useState(null);
  const [telegramPosts, setTelegramPosts] = useState([]);
  const [telegramLoading, setTelegramLoading] = useState(false);
  const [telegramRightsConfirmedIds, setTelegramRightsConfirmedIds] = useState([]);
  const [importingTelegramId, setImportingTelegramId] = useState(null);
  const [bulkTelegramRightsConfirmed, setBulkTelegramRightsConfirmed] = useState(false);
  const [importingAllTelegram, setImportingAllTelegram] = useState(false);
  const [publishingAllTelegram, setPublishingAllTelegram] = useState(false);
  const [previewUrl, setPreviewUrl] = useState("");
  const [activePreviewUrl, setActivePreviewUrl] = useState("");
  const previewRef = useRef(null);

  useEffect(() => {
    if (!focusUpload) return undefined;
    const timer = window.setTimeout(() => {
      document.getElementById("admin-video-editor")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [focusUpload]);

  useEffect(() => {
    const video = previewRef.current;
    if (!video || !activePreviewUrl) return undefined;
    setError("");
    if (!/\.m3u8(?:$|[?#])/i.test(activePreviewUrl)) {
      video.src = activePreviewUrl;
      return undefined;
    }
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = activePreviewUrl;
      return undefined;
    }
    if (!Hls.isSupported()) {
      setError("Trình duyệt không hỗ trợ HLS. Hãy thử Safari hoặc trình duyệt hỗ trợ HLS.");
      return undefined;
    }
    const hls = new Hls({ enableWorker: true, lowLatencyMode: false });
    hls.loadSource(activePreviewUrl);
    hls.attachMedia(video);
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (data.fatal) setError("Không tải được luồng HLS. Nguồn có thể hết hạn hoặc máy chủ chặn CORS/Referer.");
    });
    return () => hls.destroy();
  }, [activePreviewUrl]);

  function analyzeBulkUrls() {
    const reviewed = reviewSourceUrls(bulkUrls);
    setUrlReview(reviewed);
    setNotice(`Đã phân tích ${reviewed.length} URL duy nhất: ${reviewed.filter(x => x.status === "blocked").length} bị chặn, ${reviewed.filter(x => x.status === "review").length} chờ kiểm duyệt.`);
  }


  async function inspectProviderApi() {
    setBusy(true); setError(""); setNotice(""); setProviderResult(null);
    try {
      const result = await fetchProviderCatalog(providerEndpoint, { maxPages: 10 });
      setProviderResult(result);
      setCatalogJson(JSON.stringify({ videos: result.videos }, null, 2));
      setNotice(`Đã đọc ${result.totalFetched} bản ghi qua ${result.pageCount} trang; nhận diện được ${result.videos.length} video có nguồn phát. Hãy kiểm tra JSON rồi bấm nhập danh mục.`);
    } catch (e) { setError(e.message || "Không đọc được API provider."); }
    finally { setBusy(false); }
  }

  async function importCatalog() {
    setBusy(true); setError(""); setNotice("");
    try {
      const records = parseExternalCatalog(catalogJson);
      if (!records.length) throw new Error("Tệp JSON không có video để nhập.");
      let imported = 0;
      for (const item of records) {
        const firstSource = item.sources[0] || item.episodes.flatMap(ep => ep.sources)[0];
        const video = await createVideo({
          title: item.title, slug: item.slug, description: item.description,
          genre: item.genre, release_year: Number(item.year) || null,
          rating: item.rating, status: "draft", poster_path: item.image || null,
          video_path: firstSource?.url || null
        });
        try {
          if (item.sources.length) {
            const { error: sourceError } = await supabase.from("video_sources").insert(
              item.sources.map((source, priority) => ({
                video_id: video.id, label: source.label, source_type: source.type,
                source_url: source.url, priority
              }))
            );
            if (sourceError) throw sourceError;
          }
          for (const [episodeIndex, episode] of item.episodes.entries()) {
            const { data: savedEpisode, error: episodeError } = await supabase
              .from("video_episodes")
              .insert({
                video_id: video.id, title: episode.title,
                episode_number: episode.episode_number || episodeIndex + 1,
                description: episode.description, poster_path: episode.poster || null
              }).select("id").single();
            if (episodeError) throw episodeError;
            if (episode.sources.length) {
              const { error: episodeSourceError } = await supabase.from("video_sources").insert(
                episode.sources.map((source, priority) => ({
                  video_id: video.id, episode_id: savedEpisode.id, label: source.label,
                  source_type: source.type, source_url: source.url, priority
                }))
              );
              if (episodeSourceError) throw episodeSourceError;
            }
          }
          imported += 1;
        } catch (detailError) {
          await supabase.from("videos").delete().eq("id", video.id);
          throw new Error(`Không lưu được nguồn/tập của "${item.title}". Hãy chạy migration SQL trước. Chi tiết: ${detailError.message}`);
        }
      }
      setNotice(`Đã nhập ${imported} video cùng toàn bộ nguồn dự phòng và tập phim ở trạng thái bản nháp. Kiểm tra quyền phân phối trước khi xuất bản.`);
      setCatalogJson(""); await load();
    } catch (e) { setError(e.message || "Không thể nhập danh mục JSON."); }
    finally { setBusy(false); }
  }


  async function importSourceUrls() {
    setBusy(true); setError(""); setNotice("");
    try {
      const { supported, needsReview } = parseSourceUrlList(sourceImport);
      setSourceReview(needsReview);
      if (!supported.length) {
        setNotice(`Không có URL tương thích để nhập. ${needsReview.length} URL cần kiểm tra thủ công.`);
        return;
      }
      let imported = 0;
      for (const item of supported) {
        const firstSource = item.sources[0];
        const video = await createVideo({
          title: item.title, slug: `${item.slug}-${Date.now().toString(36)}-${imported + 1}`,
          description: item.description, genre: item.genre, rating: item.rating,
          status: "draft", poster_path: null, video_path: firstSource.url
        });
        try {
          const { error: sourceError } = await supabase.from("video_sources").insert(
            item.sources.map((source, priority) => ({
              video_id: video.id, label: source.label, source_type: source.type,
              source_url: source.url, priority
            }))
          );
          if (sourceError) throw sourceError;
          imported += 1;
        } catch (detailError) {
          await supabase.from("videos").delete().eq("id", video.id);
          throw new Error(`Không lưu được nguồn của "${item.title}". Hãy chạy migration SQL trước. Chi tiết: ${detailError.message}`);
        }
      }
      setNotice(`Đã nhập ${imported} video tương thích ở trạng thái bản nháp. ${needsReview.length} URL được giữ lại để kiểm tra thủ công.`);
      setSourceImport(""); await load();
    } catch (e) { setError(e.message || "Không thể phân tích danh sách URL."); }
    finally { setBusy(false); }
  }

  async function load() {
    setError("");
    const { data, error: queryError } = await supabase.from("videos")
      .select("id,title,slug,description,poster_path,video_path,genre,release_year,duration_seconds,rating,status,created_at")
      .order("created_at", { ascending: false });
    if (queryError) setError(queryError.message);
    else setItems(data ?? []);
  }
  useEffect(() => { load(); loadTelegramVideos(); }, []);

  async function loadTelegramVideos() {
    if (!supabase?.supabaseUrl) return;
    setTelegramLoading(true);
    try {
      const token = await getAdminSessionToken();
      if (!token) throw new Error("Phiên quản trị đã hết hạn. Hãy đăng nhập lại.");
      const { data, error } = await supabase.functions.invoke("telegram-dashboard", {
        body: { action: "queue" },
        headers: { Authorization: `Bearer ${token}` }
      });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.error || "Không tải được hàng chờ Telegram.");
      setTelegramPosts(data.posts || []);
    } catch (e) {
      setError(`Không tải được video Telegram: ${e.message || "Lỗi máy chủ"}`);
    } finally {
      setTelegramLoading(false);
    }
  }

  async function importTelegramPost(post) {
    if (!telegramRightsConfirmedIds.includes(String(post.id))) {
      setError("Xác nhận quyền sử dụng, sự đồng thuận và độ tuổi riêng cho video này trước khi nhập.");
      return;
    }
    setImportingTelegramId(post.id); setError(""); setNotice("");
    try {
      const videoId = await requestTelegramImport(post.id);
      setTelegramPosts(current => current.filter(item => String(item.id) !== String(post.id)));
      setTelegramRightsConfirmedIds(current => current.filter(id => id !== String(post.id)));
      setNotice(`Đã nhập Telegram #${post.message_id} vào Video Studio ở trạng thái BẢN NHÁP. Mã video: ${videoId}. Chưa xuất bản ra trang chủ.`);
      await load();
    } catch (e) {
      setError(e.message || "Không thể nhập video Telegram. Không tạo bản nháp dở dang; hãy thử lại sau khi xử lý lỗi.");
    } finally { setImportingTelegramId(null); }
  }

  async function importAllTelegramPosts() {
    if (!bulkTelegramRightsConfirmed) {
      setError("Xác nhận quyền phân phối, sự đồng thuận hợp lệ và độ tuổi cho toàn bộ danh sách trước khi nhập hàng loạt.");
      return;
    }
    if (!telegramPosts.length) return;
    setImportingAllTelegram(true); setError(""); setNotice("");
    let imported = 0;
    let failed = 0;
    try {
      for (const post of telegramPosts) {
        setImportingTelegramId(post.id);
        try {
          await requestTelegramImport(post.id);
          imported += 1;
        } catch {
          failed += 1;
        }
      }
      setBulkTelegramRightsConfirmed(false);
      setTelegramRightsConfirmedIds([]);
      await loadTelegramVideos();
      await load();
      if (failed) setError(`Đã nhập ${imported} video; ${failed} video không thể nhập. Danh sách còn lại được giữ để thử lại.`);
      else setNotice(`Đã nhập toàn bộ ${imported} video Telegram ở trạng thái BẢN NHÁP. Chưa tự động xuất bản.`);
    } catch (e) {
      setError(e.message || "Không thể nhập hàng loạt video Telegram.");
    } finally {
      setImportingTelegramId(null);
      setImportingAllTelegram(false);
    }
  }

  async function publishAllTelegramPosts() {
    if (!bulkTelegramRightsConfirmed) {
      setError("Xác nhận lại quyền, đồng thuận và độ tuổi cho tất cả video Telegram trước khi xuất bản.");
      return;
    }
    setPublishingAllTelegram(true); setError(""); setNotice("");
    try {
      const { data: telegramVideos, error: queryError } = await supabase
        .from("videos")
        .select("id")
        .not("telegram_post_id", "is", null)
        .eq("status", "draft");
      if (queryError) throw queryError;
      let published = 0;
      for (const item of telegramVideos || []) {
        await updateVideo(item.id, { status: "published" });
        published += 1;
      }
      setBulkTelegramRightsConfirmed(false);
      await load();
      setNotice(`Đã xuất bản ${published} video Telegram lên trang chủ.`);
    } catch (e) {
      setError(e.message || "Không thể xuất bản hàng loạt video Telegram.");
    } finally {
      setPublishingAllTelegram(false);
    }
  }

  function startEdit(item) {
    setEditing(item.id); setForm({ ...emptyForm, ...item });
    setVideoFile(null); setUploadError(""); setAllowMetadataOnlySave(false); setNotice(""); setError("");
  }
  function resetForm() {
    setEditing(null); setForm(emptyForm); setVideoFile(null); setUploadError(""); setAllowMetadataOnlySave(false);
  }
  async function save(event) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      let video_path = form.video_path || null;
      let poster_path = form.poster_path || null;
      if (videoFile) {
        const validation = validateVideoUpload(videoFile);
        if (!validation.ok) throw new Error(validation.error);
        video_path = await uploadVideoAsset(videoFile, "videos");
        const generatedPoster = await createPosterFromVideo(videoFile);
        if (generatedPoster) poster_path = await uploadVideoAsset(generatedPoster, "posters");
      }
      const uploadDecision = validateUploadSubmission({
        uploadError, allowMetadataOnlySave, status: form.status, videoPath: video_path
      });
      if (!uploadDecision.ok) throw new Error(uploadDecision.error);
      const payload = {
        title: form.title.trim(), slug: (form.slug || slugify(form.title)).trim(),
        description: form.description.trim(), genre: form.genre,
        release_year: form.release_year ? Number(form.release_year) : null,
        duration_seconds: form.duration_seconds ? Number(form.duration_seconds) : null,
        rating: form.rating, status: form.status, video_path, poster_path,
        ...(editing ? {} : { created_by: (await supabase.auth.getUser()).data.user?.id }),
      };
      if (editing) await updateVideo(editing, payload); else await createVideo(payload);
      setNotice(editing ? "Đã cập nhật video." : "Đã tạo video mới."); resetForm(); await load();
    } catch (e) { setError(e.message || "Không thể lưu video."); }
    finally { setBusy(false); }
  }
  async function remove(item) {
    if (!window.confirm(`Xóa video “${item.title}”? Thao tác này không thể hoàn tác.`)) return;
    setBusy(true); setError("");
    try { await deleteVideo(item.id); setNotice("Đã xóa video khỏi danh mục."); if (editing === item.id) resetForm(); await load(); }
    catch (e) { setError(e.message || "Không thể xóa video."); }
    finally { setBusy(false); }
  }
  async function setStatus(item, status) {
    setBusy(true); setError("");
    try { await updateVideo(item.id, { status }); setNotice(status === "published" ? "Đã xuất bản video." : status === "archived" ? "Đã lưu trữ video." : "Đã chuyển video về bản nháp."); await load(); }
    catch (e) { setError(e.message || "Không thể đổi trạng thái."); }
    finally { setBusy(false); }
  }

  return <div className="admin-overlay"><section className="admin-panel">
    <header className="admin-header"><div><button className="admin-back" onClick={onClose}><ArrowLeft size={17}/> Quay lại HC.Clip</button><p className="section-kicker">QUẢN TRỊ NỘI DUNG</p><h1>Video Studio</h1></div><button className="modal-close admin-close" onClick={onClose} aria-label="Đóng"><X/></button></header>
    <div className="admin-stats"><div><Film/><strong>{items.length}</strong><span>Tổng video</span></div><div><strong>{items.filter(v => v.status === "published").length}</strong><span>Đã xuất bản</span></div><div><strong>{items.filter(v => v.status === "draft").length}</strong><span>Bản nháp</span></div></div>
    {(error || notice) && <p className={error ? "admin-alert error" : "admin-alert"}>{error || notice}</p>}
    <section className="admin-import"><div className="admin-list-head"><h2>Nhập video từ Telegram</h2><span>TELEGRAM → DRAFT</span></div>
      <p>Đọc video đã đồng bộ từ Telegram. Mỗi video nhập thành bản nháp; chỉ phát sau khi admin xuất bản và xác nhận quyền phân phối, đồng thuận, độ tuổi. Bot API chỉ cho tải xuống tối đa 20 MB; video lớn hơn cần tải trực tiếp vào Video Studio (giới hạn upload Free hiện tại 50 MB) nhúng bài đăng Telegram công khai chưa được tích hợp trong phiên bản này.</p>
      <div className="admin-list-head"><strong>{telegramLoading ? "Đang tải video Telegram…" : `${telegramPosts.length} video đang chờ nhập`}</strong><button className="admin-secondary" disabled={telegramLoading} onClick={loadTelegramVideos}><RefreshCw size={15}/> Làm mới</button></div>
      <label className="admin-check"><input type="checkbox" checked={bulkTelegramRightsConfirmed} onChange={event => setBulkTelegramRightsConfirmed(event.target.checked)}/> Đã kiểm tra quyền, đồng thuận và xác minh đủ 18 tuổi cho toàn bộ danh sách</label>
      <div className="admin-list-head">
        <button className="admin-secondary" disabled={!bulkTelegramRightsConfirmed || telegramLoading || importingAllTelegram || publishingAllTelegram || telegramPosts.length === 0} onClick={importAllTelegramPosts}>{importingAllTelegram ? "Đang nhập toàn bộ…" : "Nhập tất cả bản nháp"}</button>
        <button className="admin-secondary" disabled={!bulkTelegramRightsConfirmed || telegramLoading || importingAllTelegram || publishingAllTelegram} onClick={publishAllTelegramPosts}>{publishingAllTelegram ? "Đang xuất bản…" : "Xuất bản tất cả video Telegram"}</button>
      </div>
      {telegramPosts.map(post => <article className="admin-row" key={post.id}>
        <div className="admin-row-copy"><strong>Telegram video #{post.message_id}</strong><span>{new Date(post.message_date).toLocaleString("vi-VN")} · {post.mime_type || "video/mp4"}</span></div>
        <label className="admin-check"><input type="checkbox" checked={telegramRightsConfirmedIds.includes(String(post.id))} onChange={event => setTelegramRightsConfirmedIds(current => event.target.checked ? [...current, String(post.id)] : current.filter(id => id !== String(post.id)))}/> Đã kiểm tra quyền, đồng thuận và xác minh đủ 18 tuổi</label>
        <button className="admin-secondary" disabled={!telegramRightsConfirmedIds.includes(String(post.id)) || importingTelegramId !== null} onClick={() => importTelegramPost(post)}>{importingTelegramId === post.id ? "Đang nhập…" : "Nhập bản nháp"}</button>
      </article>)}
      {!telegramLoading && telegramPosts.length === 0 && <p className="admin-empty">Không còn video nào trong danh sách chờ nhập.</p>}
    </section>
    <section className="admin-import"><div className="admin-list-head"><h2>Xem thử video trực tiếp</h2><span>HLS / MP4 / WEBM</span></div>
      <p>Dán link media trực tiếp để phát thử ngay tại đây. Khung này không tự lưu hoặc xuất bản video.</p>
      <input value={previewUrl} onChange={e => setPreviewUrl(e.target.value)} placeholder="https://server.example/video/index.m3u8" />
      <button
        className="admin-secondary"
        disabled={!isValidPreviewUrl(previewUrl)}
        onClick={() => {
          if (!isValidPreviewUrl(previewUrl)) return;
          setError("");
          setActivePreviewUrl(previewUrl.trim());
          if (previewRef.current) {
            previewRef.current.pause();
            previewRef.current.removeAttribute("src");
            previewRef.current.load();
          }
        }}
      >Xem thử video</button>
      {activePreviewUrl && <video ref={previewRef} controls playsInline preload="metadata" style={{ display: "block", width: "100%", maxHeight: "min(60vh, 520px)", marginTop: 14, background: "#000", borderRadius: 10 }} />}
    </section>
    <section className="admin-import"><div className="admin-list-head"><h2>Kiểm tra hàng loạt URL</h2><span>URL REVIEW</span></div>
      <p>Dán URL, mỗi dòng một địa chỉ. Hệ thống loại trùng và chặn URL có từ khóa liên quan trẻ vị thành niên. URL còn lại vẫn phải được kiểm tra thủ công về nội dung, độ tuổi và quyền nhúng/phân phối; công cụ không tự thu thập trang bên ngoài.</p>
      <textarea rows="5" value={bulkUrls} onChange={e => setBulkUrls(e.target.value)} placeholder={"https://example.com/video/123\nhttps://example.org/embed/456"} />
      <button className="admin-secondary" disabled={!bulkUrls.trim()} onClick={analyzeBulkUrls}>Phân tích danh sách URL</button>
      {urlReview.length > 0 && <div className="url-review-results">
        <div className="admin-stats"><div><strong>{urlReview.length}</strong><span>URL duy nhất</span></div><div><strong>{urlReview.filter(x => x.status === "blocked").length}</strong><span>Bị chặn</span></div><div><strong>{urlReview.filter(x => x.status === "review").length}</strong><span>Chờ duyệt</span></div></div>
        {urlReview.map((item, index) => <div className="admin-row" key={item.url + index}><div className="admin-row-copy"><strong>{item.url}</strong><span>{item.reason}</span></div><span className={item.status === "blocked" ? "url-status blocked" : "url-status review"}>{item.status === "blocked" ? "ĐÃ CHẶN" : item.status === "invalid" ? "KHÔNG HỢP LỆ" : "CHỜ DUYỆT"}</span></div>)}
      </div>}
    </section>

    <section className="admin-import"><div className="admin-list-head"><h2>Nhập video từ URL trang</h2><span>URL → SOURCE</span></div>
      <p>Dán URL trực tiếp MP4/WebM/HLS hoặc trang video từ YouTube, Vimeo, Dailymotion. Hệ thống chỉ nhận link media trực tiếp và đường nhúng chính thức của các nền tảng này. Link website khác không bị quét tự động và sẽ được giữ ở danh sách kiểm tra. Video mới luôn ở bản nháp.</p>
      <textarea rows="6" value={sourceImport} onChange={e => setSourceImport(e.target.value)} placeholder={"https://cdn.example.com/video.mp4\nhttps://www.youtube.com/watch?v=VIDEO_ID\nhttps://vimeo.com/123456789"} />
      <button className="admin-secondary" disabled={busy || !sourceImport.trim()} onClick={importSourceUrls}>Nhận diện và nhập URL tương thích</button>
      {sourceReview.length > 0 && <div className="url-review-results"><strong>{sourceReview.length} URL cần kiểm tra thủ công</strong>
        {sourceReview.map((item, index) => <div className="admin-row" key={item.url + index}><div className="admin-row-copy"><strong>{item.url}</strong><span>{item.reason}</span></div><span className="url-status review">KIỂM TRA</span></div>)}
      </div>}
    </section>


    <section className="admin-import"><div className="admin-list-head"><h2>Kết nối API của nhà cung cấp</h2><span>PROVIDER ADAPTER</span></div>
      <p>Dán endpoint API JSON công khai của nhà cung cấp (không phải URL trang phim). Adapter đọc các cấu trúc phổ biến như items/videos/data/results, ánh xạ tiêu đề, poster, danh mục, nguồn MP4/WebM/HLS/embed và tập phim. API phải cho phép CORS từ HC.Clip. Tối đa 10 trang mỗi lần; không gửi cookie, không vượt đăng nhập/DRM và không quét HTML.</p>
      <input value={providerEndpoint} onChange={e => setProviderEndpoint(e.target.value)} placeholder="https://api.example.com/videos?page=1" />
      <button className="admin-secondary" disabled={busy || !providerEndpoint.trim()} onClick={inspectProviderApi}>Đọc API và xem trước</button>
      {providerResult && <p>Đã đọc {providerResult.totalFetched} bản ghi · {providerResult.videos.length} video có nguồn phát · {providerResult.pageCount} trang. Dữ liệu JSON đã đưa xuống khung nhập bên dưới để bạn rà soát trước khi lưu.</p>}
    </section>

    <section className="admin-import"><div className="admin-list-head"><h2>Nhập danh mục JSON</h2><span>JSON</span></div><p>Dán danh sách video theo định dạng HC.Clip. Các mục nhập sẽ ở trạng thái bản nháp.</p><textarea rows="7" value={catalogJson} onChange={e => setCatalogJson(e.target.value)} placeholder={'{"videos":[{"title":"Tên video","poster":"https://...","sources":[{"url":"https://...mp4","type":"mp4"}]}]}'} /><button className="admin-secondary" disabled={busy || !catalogJson.trim()} onClick={importCatalog}>Kiểm tra và nhập JSON</button></section><div className="admin-layout"><section className="admin-list"><div className="admin-list-head"><h2>Thư viện video</h2><button className="admin-secondary" onClick={load}><RefreshCw size={15}/> Làm mới</button></div>
      {items.length === 0 && <p className="admin-empty">Chưa có video. Hãy tạo nội dung đầu tiên.</p>}
      {items.map(item => <article className="admin-row" key={item.id}><div className="admin-thumb"><Film size={20}/></div><div className="admin-row-copy"><strong>{item.title}</strong><span>{item.genre} · {item.release_year || "—"} · {item.status}</span></div><button className="admin-icon" title="Chỉnh sửa" onClick={() => startEdit(item)}><Pencil size={16}/></button>
        {item.status !== "published" ? <button className="admin-secondary" disabled={busy} onClick={() => setStatus(item,"published")}>Xuất bản</button> : <button className="admin-secondary" disabled={busy} onClick={() => setStatus(item,"draft")}>Gỡ</button>}
        <button className="admin-icon danger" title="Xóa" disabled={busy} onClick={() => remove(item)}><Trash2 size={16}/></button></article>)}
    </section><section className="admin-editor" id="admin-video-editor"><div className="admin-list-head"><h2>{editing ? "Chỉnh sửa video" : "Thêm video mới"}</h2>{editing && <button className="admin-secondary" onClick={resetForm}>Tạo mới</button>}</div>
      <form className="admin-form" onSubmit={save}>
        <label>Tên video<input required value={form.title} onChange={e => setForm({ ...form, title: e.target.value, slug: editing ? form.slug : slugify(e.target.value) })} placeholder="Tên nội dung"/></label>
        <label>Đường dẫn (slug)<input required value={form.slug} onChange={e => setForm({ ...form, slug: e.target.value })} placeholder="ten-video"/></label>
        <label>Mô tả<textarea rows="3" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })}/></label>
        <div className="admin-fields"><label>Thể loại<input value={form.genre} onChange={e => setForm({ ...form, genre: e.target.value })}/></label><label>Năm<input type="number" value={form.release_year ?? ""} onChange={e => setForm({ ...form, release_year: e.target.value })}/></label><label>Thời lượng (giây)<input type="number" min="0" value={form.duration_seconds ?? ""} onChange={e => setForm({ ...form, duration_seconds: e.target.value })}/></label><label>Phân loại<select value={form.rating} onChange={e => setForm({ ...form, rating: e.target.value })}><option>Tất cả</option><option>13+</option><option>16+</option><option>18+</option></select></label></div>
        <label className="admin-upload"><span><Upload size={17}/> Tệp video (MP4/WebM/MOV)</span><input type="file" accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov" onChange={e => { const file = e.target.files?.[0] || null; if (!file) return; const result = validateVideoUpload(file); if (!result.ok) { setVideoFile(null); setUploadError(result.error); setAllowMetadataOnlySave(false); e.target.value = ""; setError(result.error); } else { setUploadError(""); setAllowMetadataOnlySave(false); setError(""); setVideoFile(file); } }}/>{videoFile && <small>{videoFile.name} · {(videoFile.size / (1024 * 1024)).toFixed(1)} MB</small>}</label>
        {uploadError && <div className="admin-alert error"><span>{uploadError}</span><button type="button" className="admin-secondary" onClick={() => { setAllowMetadataOnlySave(true); setUploadError(""); setError(""); }}>Bỏ qua tệp lỗi, chỉ lưu thông tin</button></div>}
        <p className="admin-auto-poster">Giới hạn gói miễn phí: tối đa {(MAX_VIDEO_UPLOAD_BYTES / (1024 * 1024)).toFixed(0)} MB/tệp. Tổng dung lượng Storage miễn phí là 1 GB; hãy tối ưu video trước khi tải lên. HC.Clip tự tạo poster từ khung hình video.</p>
        <label>Trạng thái<select value={form.status} onChange={e => setForm({ ...form, status: e.target.value })}><option value="draft">Bản nháp</option><option value="published">Xuất bản</option><option value="archived">Lưu trữ</option></select></label>
        <button className="btn btn-light admin-save" disabled={busy}>{busy ? "Đang lưu..." : editing ? "Lưu thay đổi" : <><Plus size={17}/> Tạo video</>}</button>
      </form><p className="admin-footnote">Chỉ tải lên video mà HC.Clip có quyền lưu trữ và phân phối. Ảnh đại diện được tự động trích xuất từ video. Bucket lưu trữ đang ở chế độ riêng tư.</p>
    </section></div>
  </section></div>;
}
