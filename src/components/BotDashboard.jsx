import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Bot, CheckCircle2, CircleAlert, Clapperboard, ExternalLink, LoaderCircle, Play, RadioTower, RefreshCw, Send, Settings2, Sparkles, Video } from "lucide-react";


const API_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/telegram-dashboard`;
const CATALOG_SYNC_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/hxx-catalog-sync`;
const API_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY;
const sessionToken = () => localStorage.getItem("hcclip_telegram_admin_session") || "";
const MEDIA_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/telegram-media`;
const mediaUrl = id => id ? `${MEDIA_URL}?file_id=${encodeURIComponent(id)}` : "";

function Stat({ icon: Icon, label, value, detail }) {
  return <article className="bot-stat"><span className="bot-stat-icon"><Icon size={18}/></span><div><small>{label}</small><strong>{value}</strong><p>{detail}</p></div></article>;
}

export default function BotDashboard({ onBack }) {
  const [posts, setPosts] = useState([]);
  const [studioVideos, setStudioVideos] = useState([]);
  const [selectedStudioId, setSelectedStudioId] = useState("");
  const [studioLoading, setStudioLoading] = useState(false);
  const [drafts, setDrafts] = useState({});
  const [selectedId, setSelectedId] = useState("");
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState("queue");
  const [catalogSync, setCatalogSync] = useState(null);
  const [syncingCatalog, setSyncingCatalog] = useState(false);
  const [pendingCatalog, setPendingCatalog] = useState([]);
  const [selectedCatalogId, setSelectedCatalogId] = useState("");
  const [reviewForm, setReviewForm] = useState({
    category: "Khác", rights_holder: "", license_reference: "",
    rights_evidence_url: "", rights_expires_at: "",
    performer_age_verified: false, performer_consent_verified: false,
  });
  const [reviewingCatalog, setReviewingCatalog] = useState(false);

  const callBot = useCallback(async (dashboard_action, payload = {}) => {
    const response = await fetch(API_URL, {method:"POST",headers:{"content-type":"application/json",apikey:API_KEY,authorization:`Bearer ${sessionToken()}`},body:JSON.stringify({action:dashboard_action,...payload})});
    const data = await response.json();
    if (!response.ok || !data?.ok) throw new Error(data?.error || "Không kết nối được máy chủ bot.");
    return data;
  }, []);

  const callCatalogSync = useCallback(async (action, payload = {}) => {
    const response = await fetch(CATALOG_SYNC_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        apikey: API_KEY,
        authorization: `Bearer ${sessionToken()}`,
      },
      body: JSON.stringify({ action, ...payload }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data?.ok) throw new Error(data?.error || "Không kết nối được bộ đồng bộ HXX.");
    return data;
  }, []);

  const refreshPendingCatalog = useCallback(async () => {
    try {
      const result = await callCatalogSync("pending");
      setPendingCatalog(result.items || []);
      setSelectedCatalogId(current => current && result.items?.some(item => item.id === current)
        ? current : (result.items?.[0]?.id || ""));
    } catch (e) {
      setError(e.message);
    }
  }, [callCatalogSync]);

  const refreshCatalogSyncStatus = useCallback(async () => {
    try {
      const result = await callCatalogSync("status");
      setCatalogSync(result);
      setError("");
    } catch (e) {
      setError(e.message);
    }
  }, [callCatalogSync]);

  async function syncCatalog() {
    setSyncingCatalog(true); setError(""); setNotice("");
    let fetched = 0, staged = 0, updated = 0, result = null;
    try {
      // Each request commits one durable batch of 100. If the browser closes,
      // the next run resumes from the saved cursor in hxx_import_jobs.
      for (let batchIndex = 0; batchIndex < 10; batchIndex += 1) {
        result = await callCatalogSync("sync");
        setCatalogSync(result);
        fetched += Number(result.batch?.fetched || 0);
        staged += Number(result.batch?.staged || 0);
        updated += Number(result.batch?.updated_or_duplicate || 0);
        if (!result.batch?.has_more) break;
      }
      const more = Boolean(result?.batch?.has_more);
      setNotice(`Đã xử lý ${fetched} video trong ${Math.ceil(fetched / 100) || 0} lô; thêm mới ${staged}, cập nhật/trùng ${updated}. ${more ? "Còn dữ liệu — bấm tiếp tục để chạy từ con trỏ đã lưu." : "Đã đến cuối danh sách."}`);
    } catch (e) {
      setError(e.message || "Đồng bộ HXX bị gián đoạn. Tiến độ các lô đã hoàn tất vẫn được lưu.");
    } finally {
      setSyncingCatalog(false);
      await refreshCatalogSyncStatus();
      await refreshPendingCatalog();
    }
  }

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const data = await callBot("queue");
      setPosts(data.posts || []);
      setSelectedId(current => current && data.posts?.some(p => p.id === current) ? current : (data.posts?.[0]?.id || ""));
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }, [callBot]);


  const refreshStudio = useCallback(async () => {
    setStudioLoading(true);
    try {
      const result = await callBot("studio_queue");
      setStudioVideos(result.videos || []);
      setSelectedStudioId(current => current && result.videos?.some(video => video.id === current)
        ? current : (result.videos?.[0]?.id || ""));
    } catch (e) { setError(e.message); }
    finally { setStudioLoading(false); }
  }, [callBot]);

  const refreshStatus = useCallback(async () => {
    try { const result = await callBot("status"); setStatus(result); setError(""); }
    catch (e) { setStatus({ ok: false, error: e.message }); setError(e.message); }
  }, [callBot]);

  useEffect(() => { load(); refreshStatus(); refreshCatalogSyncStatus(); refreshPendingCatalog(); refreshStudio(); }, [load, refreshStatus, refreshCatalogSyncStatus, refreshPendingCatalog, refreshStudio]);

  const selected = posts.find(post => post.id === selectedId);
  const selectedStudio = studioVideos.find(video => video.id === selectedStudioId);
  const selectedCatalog = pendingCatalog.find(item => item.id === selectedCatalogId);

  useEffect(() => {
    if (!selectedCatalog) return;
    setReviewForm({
      category: selectedCatalog.category || "Khác",
      rights_holder: "", license_reference: "", rights_evidence_url: "",
      rights_expires_at: "", performer_age_verified: false, performer_consent_verified: false,
    });
  }, [selectedCatalogId]);
  const visible = useMemo(() => posts.filter(post => `${post.text_content || ""} ${post.file_name || ""} ${post.sender_name || ""}`.toLowerCase().includes(query.toLowerCase())), [posts, query]);
  const withDraft = Object.keys(drafts).length;

  async function importToStudio() {
    if (!selected) return;
    const confirmed = window.confirm("Xác nhận HC.CLIP có quyền sử dụng/phân phối video, đã có sự đồng thuận hợp lệ và đã xác minh điều kiện độ tuổi. Video sẽ được nhập thành bản nháp, chưa phát công khai.");
    if (!confirmed) return;
    setBusy("import"); setError(""); setNotice("");
    try {
      const result = await callBot("import", { post_id: selected.id, rights_confirmed: true });
      setNotice(result.already_imported ? "Video này đã có trong Video Studio." : "Đã nhập video vào Video Studio ở trạng thái BẢN NHÁP. Chưa phát trên website.");
      await load();
      await refreshStudio();
      setTab("studio");
    } catch (e) { setError(e.message || "Không thể nhập video vào Video Studio."); }
    finally { setBusy(""); }
  }

  async function publishToSite() {
    if (!selectedStudio) return;
    const confirmed = window.confirm("Xác nhận lần cuối: HC.CLIP có quyền phân phối video, đã có đồng thuận hợp lệ và đã xác minh độ tuổi. Xuất bản video này lên trình phát website?");
    if (!confirmed) return;
    setBusy("site_publish"); setError(""); setNotice("");
    try {
      const result = await callBot("publish_site", {
        video_id: selectedStudio.id,
        rights_confirmed: true,
        consent_confirmed: true,
        age_confirmed: true
      });
      setNotice(`Đã xuất bản “${result.video?.title || selectedStudio.title}”. Website sẽ cập nhật danh mục và trình phát tự động.`);
      await refreshStudio();
    } catch (e) { setError(e.message || "Không thể xuất bản video lên website."); }
    finally { setBusy(""); }
  }

  async function makeAI() {
    if (!selected) return;
    setBusy("ai"); setError(""); setNotice("");
    try {
      const result = await callBot("ai", { post_id: selected.id });
      setDrafts(old => ({ ...old, [selected.id]: result.draft }));
      setNotice("AI đã soạn nội dung. Kiểm tra lại trước khi đăng.");
      setSelectedId(selected.id); setTab("editor");
    } catch (e) { setError(e.message); }
    finally { setBusy(""); }
  }

  async function publish() {
    if (!selected) return;
    const confirmed = window.confirm("Xác nhận đầy đủ: HC.CLIP có quyền sử dụng/phân phối video; đã có sự đồng ý hợp lệ của người xuất hiện/đối tượng liên quan; video đáp ứng yêu cầu độ tuổi và pháp luật. Tiếp tục đăng?");
    if (!confirmed) return;
    setBusy("publish"); setError(""); setNotice("");
    try {
      const result = await callBot("publish", { post_id: selected.id, rights_confirmed: true, consent_confirmed: true, age_confirmed: true });
      setNotice((result.results || []).map(x => `${x.target}: ${x.ok ? "Đã gửi" : x.error}`).join(" · ") || "Không có kết quả gửi.");
      await refreshStatus();
    } catch (e) { setError(e.message); }
    finally { setBusy(""); }
  }

  async function reviewCatalog(decision) {
    if (!selectedCatalog) return;
    const message = decision === "reject"
      ? "Từ chối video này và giữ video ở trạng thái ẩn?"
      : decision === "stream"
        ? "Xác nhận đã kiểm tra bằng chứng quyền phân phối, độ tuổi và sự đồng thuận; đồng thời bật phát công khai?"
        : "Xác nhận quyền sử dụng metadata, độ tuổi và sự đồng thuận; chỉ công khai thông tin, không bật phát?";
    if (!window.confirm(message)) return;
    setReviewingCatalog(true); setError(""); setNotice("");
    try {
      await callCatalogSync("review", { id: selectedCatalog.id, decision, ...reviewForm });
      setNotice(decision === "reject"
        ? "Video đã bị từ chối và vẫn được giữ ẩn."
        : decision === "stream"
          ? "Video đã được duyệt và bật nguồn phát có kiểm tra quyền ở mỗi request."
          : "Metadata đã được duyệt và xuất bản; phát video vẫn bị khóa.");
      await refreshCatalogSyncStatus();
      await refreshPendingCatalog();
    } catch (e) {
      setError(e.message || "Không lưu được quyết định duyệt.");
    } finally {
      setReviewingCatalog(false);
    }
  }

  return <main className="bot-dashboard">
    <header className="bot-topbar">
      <button className="bot-back" onClick={onBack}><ArrowLeft size={17}/> HC.CLIP</button>
      <span className="bot-top-brand"><span className="bot-brand-mark">HC</span> BOT CONTROL</span>
      <button className="bot-refresh" onClick={() => { load(); refreshStatus(); }} aria-label="Làm mới"><RefreshCw size={17}/></button><button className="bot-secondary" onClick={async()=>{try{await callBot("logout");}catch{}localStorage.removeItem("hcclip_telegram_admin_session");onBack?.();}}>Đăng xuất</button>
    </header>
    <section className="bot-heading">
      <div className="bot-heading-copy"><span className="bot-eyebrow"><Bot size={14}/> TELEGRAM AUTOMATION</span><h1>Điều khiển <em>HC.CLIP Bot</em></h1><p>Quản lý video, biên tập bằng AI và đăng lên các kênh Telegram.</p></div>
      <div className={status?.ok ? "bot-live is-online" : "bot-live"}><i/>{status?.ok ? "Đã kết nối" : "Chưa xác minh kết nối"}</div>
    </section>
    <section className="bot-stats">
      <Stat icon={Video} label="Video trong hàng chờ" value={posts.length} detail="Video đã đồng bộ từ Telegram"/>
      <Stat icon={Sparkles} label="Bản AI trong phiên" value={withDraft} detail="Nội dung đã tạo trên màn hình"/>
      <Stat icon={RadioTower} label="Đích đăng" value={status?.targets?.length ?? "—"} detail="Kênh và nhóm Telegram"/>
      <Stat icon={Bot} label="Gemini AI" value={status?.gemini_configured ? "Sẵn sàng" : "Chưa rõ"} detail={status?.gemini_configured ? "Đã phát hiện API key" : "Kiểm tra cấu hình máy chủ"}/>
    </section>
    {(error || notice) && <div className={error ? "bot-message is-error" : "bot-message"}>{error ? <CircleAlert size={17}/> : <CheckCircle2 size={17}/>}<span>{error || notice}</span></div>}
    <nav className="bot-tabs">
      <button className={tab === "queue" ? "active" : ""} onClick={() => setTab("queue")}><Video size={16}/> Hàng chờ</button>
      <button className={tab === "studio" ? "active" : ""} onClick={() => { setTab("studio"); refreshStudio(); }}><Clapperboard size={16}/> Video Studio</button>
      <button className={tab === "editor" ? "active" : ""} onClick={() => setTab("editor")}><Sparkles size={16}/> AI biên tập</button>
      <button className={tab === "settings" ? "active" : ""} onClick={() => setTab("settings")}><Settings2 size={16}/> Trạng thái</button>
      <button className={tab === "catalog" ? "active" : ""} onClick={() => { setTab("catalog"); refreshCatalogSyncStatus(); }}><Clapperboard size={16}/> Đồng bộ HXX</button>
    </nav>
    {tab === "queue" && <section className="bot-workspace">
      <div className="bot-queue">
        <div className="bot-section-head"><div><small>INBOX</small><h2>Video chờ xử lý</h2></div><span>{visible.length} video</span></div>
        <input className="bot-search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Tìm video theo tên hoặc nội dung..."/>
        {loading ? <div className="bot-empty"><LoaderCircle className="bot-spin"/> Đang tải video...</div> : visible.length ? <div className="bot-video-list">{visible.map(post => <button key={post.id} className={selectedId === post.id ? "bot-video-row selected" : "bot-video-row"} onClick={() => setSelectedId(post.id)}>
          <span className="bot-video-thumb">{post.thumbnail_file_id ? <img src={mediaUrl(post.thumbnail_file_id)} alt=""/> : <Play size={19}/>}</span>
          <span className="bot-video-copy"><strong>{post.text_content || post.file_name || `Video Telegram #${post.message_id}`}</strong><small>{post.sender_name || "Telegram"} · {new Date(post.message_date).toLocaleString("vi-VN")}</small></span>
          <span className="bot-row-arrow">›</span>
        </button>)}</div> : <div className="bot-empty"><Video size={25}/><strong>Chưa có video trong hàng chờ</strong><span>Video được gửi cho bot sẽ xuất hiện tại đây.</span></div>}
      </div>
      <aside className="bot-selected">
        {selected ? <>
          <div className="bot-preview"><video controls playsInline preload="metadata" src={mediaUrl(selected.media_file_id)} poster={mediaUrl(selected.thumbnail_file_id)}/></div>
          <span className="bot-label">VIDEO ĐANG CHỌN</span><h2>{selected.text_content || selected.file_name || `Video #${selected.message_id}`}</h2>
          <p>{selected.file_name || "Video Telegram"} · {selected.mime_type || "video"}</p>
          <div className="bot-actions"><button className="bot-primary" onClick={importToStudio} disabled={!!busy}>{busy === "import" ? <LoaderCircle className="bot-spin"/> : <Clapperboard size={17}/>} Nhập vào Video Studio</button><button className="bot-secondary" onClick={makeAI} disabled={!!busy}>{busy === "ai" ? <LoaderCircle className="bot-spin"/> : <Sparkles size={17}/>} Tạo nội dung AI</button><button className="bot-secondary" onClick={() => setTab("editor")}>Xem bản biên tập</button></div>
          <a className="bot-source-link" href={selected.telegram_permalink || "https://t.me/chat_hcclip"} target="_blank" rel="noreferrer">Mở bài gốc Telegram <ExternalLink size={14}/></a>
        </> : <div className="bot-empty">Chọn một video để xem chi tiết.</div>}
      </aside>
    </section>}
    {tab === "studio" && <section className="bot-settings">
      <div className="bot-section-head">
        <div><small>VIDEO STUDIO</small><h2>Bản nháp từ Telegram</h2></div>
        <button className="bot-secondary" onClick={refreshStudio} disabled={studioLoading}><RefreshCw size={15}/> Làm mới</button>
      </div>
      <p className="bot-caution">Video chỉ được phát trên website sau khi bản nháp đã được xác nhận quyền, đồng thuận, độ tuổi và xuất bản. Nguồn Telegram chỉ hỗ trợ tải qua Bot API tối đa 20 MB.</p>
      {studioLoading ? <div className="bot-empty"><LoaderCircle className="bot-spin"/> Đang tải Video Studio...</div> : studioVideos.length ? <div className="bot-workspace">
        <div className="bot-queue">
          <div className="bot-section-head"><div><small>DRAFTS</small><h2>Video chờ xuất bản</h2></div><span>{studioVideos.length} bản nháp</span></div>
          <div className="bot-video-list">{studioVideos.map(video => <button key={video.id} className={selectedStudioId === video.id ? "bot-video-row selected" : "bot-video-row"} onClick={() => setSelectedStudioId(video.id)}>
            <span className="bot-video-thumb"><Clapperboard size={18}/></span>
            <span className="bot-video-copy"><strong>{video.title}</strong><small>{new Date(video.created_at).toLocaleString("vi-VN")} · BẢN NHÁP</small></span>
            <span className="bot-row-arrow">›</span>
          </button>)}</div>
        </div>
        <aside className="bot-selected">
          {selectedStudio ? <>
            <span className="bot-label">VIDEO STUDIO · DRAFT</span>
            <h2>{selectedStudio.title}</h2>
            <p>Telegram post #{selectedStudio.telegram_post_id} · {selectedStudio.telegram_rights_confirmed_at ? "Đã ghi nhận xác nhận quyền" : "Chưa xác nhận quyền"}</p>
            <p>{selectedStudio.description}</p>
            <div className="bot-actions">
              <button className="bot-primary" onClick={publishToSite} disabled={!!busy || !selectedStudio.telegram_rights_confirmed_at}>
                {busy === "site_publish" ? <LoaderCircle className="bot-spin"/> : <Play size={16}/>} Xuất bản lên website
              </button>
            </div>
            <p className="bot-caution">Sau khi xuất bản, trình phát website chỉ phục vụ bài Telegram khớp với bản ghi đã duyệt. Nếu tệp vượt 20 MB, hãy tải tệp gốc trực tiếp vào Video Studio thay vì tìm cách tải vòng qua Telegram.</p>
          </> : <div className="bot-empty">Chọn một bản nháp.</div>}
        </aside>
      </div> : <div className="bot-empty"><Clapperboard size={24}/><strong>Chưa có bản nháp Telegram</strong><span>Chọn video trong Hàng chờ và bấm “Nhập vào Video Studio”.</span></div>}
    </section>}
    {tab === "editor" && <section className="bot-editor">
      <div className="bot-section-head"><div><small>AI STUDIO</small><h2>Nội dung biên tập</h2></div><span>{selected ? "Video đang chọn" : "Chưa chọn video"}</span></div>
      {selected && <div className="bot-editor-video"><Video size={16}/><strong>{selected.text_content || selected.file_name || `Video #${selected.message_id}`}</strong></div>}
      {selected && drafts[selected.id] ? <div className="bot-draft">
        <label>TIÊU ĐỀ<input readOnly value={drafts[selected.id].title || ""}/></label>
        <label>NỘI DUNG ĐĂNG<textarea readOnly rows={5} value={drafts[selected.id].channel_caption || ""}/></label>
        <div className="bot-hashtags">{(drafts[selected.id].hashtags || []).map(tag => <span key={tag}>{tag}</span>)}</div>
        <button className="bot-primary" onClick={publish} disabled={!!busy}>{busy === "publish" ? <LoaderCircle className="bot-spin"/> : <Send size={17}/>} Xác nhận đăng lên các kênh</button>
        <p className="bot-caution">Chỉ đăng nội dung mà HC.CLIP có quyền sử dụng và phân phối. Việc đăng chỉ bắt đầu sau khi mày xác nhận.</p>
      </div> : <div className="bot-empty"><Sparkles size={26}/><strong>Chưa có nội dung AI</strong><span>Chọn video trong Hàng chờ rồi bấm “Tạo nội dung AI”.</span><button className="bot-primary" disabled={!selected || !!busy} onClick={makeAI}><Sparkles size={16}/> Tạo nội dung AI</button></div>}
    </section>}
    {tab === "catalog" && <section className="bot-settings">
      <div className="bot-section-head">
        <div><small>HXX CATALOG SYNC</small><h2>Đồng bộ danh mục HXX</h2></div>
        <button className="bot-secondary" onClick={refreshCatalogSyncStatus} disabled={syncingCatalog}><RefreshCw size={15}/> Kiểm tra</button>
      </div>
      <p className="bot-caution">Nguồn: video đã nhận từ kênh Telegram HC.Clip. Mỗi lần gọi xử lý tối đa 100 video; con trỏ và bộ đếm được lưu trong Supabase để tiếp tục sau khi gián đoạn.</p>
      <div className="bot-stats">
        <Stat icon={Clapperboard} label="Bản ghi danh mục" value={catalogSync?.catalog_count ?? "—"} detail="Nguồn Telegram Hub" />
        <Stat icon={Video} label="Đã quét" value={catalogSync?.job?.fetched_count ?? 0} detail="Tổng số bài đã xử lý" />
        <Stat icon={CheckCircle2} label="Mới nhập" value={catalogSync?.job?.staged_count ?? 0} detail="Mã video mới" />
        <Stat icon={RefreshCw} label="Cập nhật/trùng" value={catalogSync?.job?.duplicate_count ?? 0} detail="Đã nhận diện bằng mã nguồn" />
      </div>
      <div className="bot-setting-row"><span>Trạng thái job</span><strong>{catalogSync?.job?.status || "Chưa tải"}</strong></div>
      <div className="bot-setting-row"><span>Con trỏ bài Telegram</span><strong>{catalogSync?.job?.cursor?.last_post_id ?? 0}</strong></div>
      <div className="bot-setting-row"><span>Kích thước lô</span><strong>100 video</strong></div>
      {catalogSync?.job?.last_error && <p className="bot-caution">{catalogSync.job.last_error}</p>}
      <div className="bot-actions">
        <button className="bot-primary" onClick={syncCatalog} disabled={syncingCatalog}>
          {syncingCatalog ? <LoaderCircle className="bot-spin"/> : <RefreshCw size={17}/>}
          {syncingCatalog ? "Đang đồng bộ..." : "Đồng bộ / tiếp tục"}
        </button>
      </div>
      <p className="bot-caution">Bản ghi mới luôn ở trạng thái ẩn và chờ duyệt quyền. Chỉ bật phát sau khi xác minh quyền phân phối, độ tuổi và sự đồng thuận.</p>
      <div className="bot-workspace">
        <div className="bot-queue">
          <div className="bot-section-head"><div><small>REVIEW QUEUE</small><h2>Video chờ duyệt</h2></div><span>{pendingCatalog.length} mục hiển thị</span></div>
          <div className="bot-video-list">
            {pendingCatalog.length ? pendingCatalog.map(item => <button key={item.id}
              className={selectedCatalogId === item.id ? "bot-video-row selected" : "bot-video-row"}
              onClick={() => setSelectedCatalogId(item.id)}>
              <span className="bot-video-thumb">{item.poster_url ? <img src={item.poster_url} alt=""/> : <Video size={18}/>}</span>
              <span className="bot-video-copy"><strong>{item.title}</strong><small>{item.category || "Chưa phân loại"} · {item.duration_seconds ? Math.floor(item.duration_seconds / 60) + " phút" : "Chưa rõ thời lượng"}</small></span>
              <span className="bot-row-arrow">›</span>
            </button>) : <div className="bot-empty"><CheckCircle2 size={24}/><strong>Không còn mục chờ duyệt trong danh sách</strong><span>Đồng bộ thêm dữ liệu hoặc tải lại trạng thái.</span></div>}
          </div>
        </div>
        <aside className="bot-selected">
          {selectedCatalog ? <>
            <div className="bot-preview">
              <video controls playsInline preload="metadata"
                src={mediaUrl(selectedCatalog.metadata?.telegram_file_id)}
                poster={selectedCatalog.poster_url || mediaUrl(selectedCatalog.metadata?.thumbnail_file_id)}/>
            </div>
            <span className="bot-label">VIDEO ĐANG KIỂM DUYỆT</span>
            <h2>{selectedCatalog.title}</h2>
            <p>{selectedCatalog.category || "Chưa phân loại"} · {selectedCatalog.duration_seconds || "?"} giây · Telegram #{selectedCatalog.metadata?.message_id || "—"}</p>
            {selectedCatalog.metadata?.telegram_permalink && <a className="bot-source-link" href={selectedCatalog.metadata.telegram_permalink} target="_blank" rel="noreferrer">Mở bài gốc Telegram <ExternalLink size={14}/></a>}
            <div className="bot-draft">
              <label>THỂ LOẠI<input value={reviewForm.category} onChange={e => setReviewForm(old => ({...old,category:e.target.value}))}/></label>
              <label>CHỦ SỞ HỮU QUYỀN<input value={reviewForm.rights_holder} onChange={e => setReviewForm(old => ({...old,rights_holder:e.target.value}))} placeholder="Tên chủ sở hữu / đơn vị cấp quyền"/></label>
              <label>MÃ GIẤY PHÉP / HỢP ĐỒNG<input value={reviewForm.license_reference} onChange={e => setReviewForm(old => ({...old,license_reference:e.target.value}))} placeholder="Mã tài liệu xác nhận quyền"/></label>
              <label>URL BẰNG CHỨNG HTTPS<input type="url" value={reviewForm.rights_evidence_url} onChange={e => setReviewForm(old => ({...old,rights_evidence_url:e.target.value}))} placeholder="https://..."/></label>
              <label>NGÀY HẾT HẠN QUYỀN (NẾU CÓ)<input type="date" value={reviewForm.rights_expires_at} onChange={e => setReviewForm(old => ({...old,rights_expires_at:e.target.value}))}/></label>
              <label className="bot-review-check"><input type="checkbox" checked={reviewForm.performer_age_verified} onChange={e => setReviewForm(old => ({...old,performer_age_verified:e.target.checked}))}/> Đã xác minh người xuất hiện đủ tuổi trưởng thành</label>
              <label className="bot-review-check"><input type="checkbox" checked={reviewForm.performer_consent_verified} onChange={e => setReviewForm(old => ({...old,performer_consent_verified:e.target.checked}))}/> Đã xác minh sự đồng thuận hợp lệ</label>
              <div className="bot-actions">
                <button className="bot-secondary" disabled={reviewingCatalog} onClick={() => reviewCatalog("metadata")}>Duyệt danh mục, khóa phát</button>
                <button className="bot-primary" disabled={reviewingCatalog} onClick={() => reviewCatalog("stream")}>{reviewingCatalog ? <LoaderCircle className="bot-spin"/> : <Play size={16}/>} Duyệt và bật phát</button>
                <button className="bot-secondary" disabled={reviewingCatalog} onClick={() => reviewCatalog("reject")}>Từ chối và ẩn</button>
              </div>
            </div>
            <p className="bot-caution">Không duyệt nếu thiếu giấy phép/bằng chứng, xác minh tuổi hoặc đồng thuận. Nguồn phát được cấp URL qua endpoint kiểm tra trạng thái và ngày hết hạn ở từng lần tải.</p>
          </> : <div className="bot-empty">Chọn video trong hàng chờ để kiểm duyệt.</div>}
        </aside>
      </div>
    </section>}
    {tab === "settings" && <section className="bot-settings">
      <div className="bot-section-head"><div><small>SYSTEM STATUS</small><h2>Kết nối & cấu hình</h2></div><button className="bot-secondary" onClick={refreshStatus}><RefreshCw size={15}/> Kiểm tra lại</button></div>
      {status?.error && <p className="bot-caution">{status.error}</p>}<div className="bot-setting-row"><span><Bot size={18}/> Telegram Bot</span><strong>{status?.bot?.username ? `@${status.bot.username}` : "Chưa xác minh"}</strong></div>
      <div className="bot-setting-row"><span><Sparkles size={18}/> Gemini API</span><strong>{status?.gemini_configured ? "Đã cấu hình" : "Chưa cấu hình / chưa xác minh"}</strong></div>
      <div className="bot-setting-row"><span><RadioTower size={18}/> Webhook</span><strong>{status?.webhook?.url ? "Đang thiết lập" : "Chưa xác minh"}</strong></div>
      <div className="bot-targets"><h3>Đích đăng đã cấu hình</h3>{(status?.target_checks || []).map(check => <div key={check.target}><RadioTower size={15}/><span>{check.title || check.target}</span><strong>{check.allowed ? "Có quyền đăng" : check.status ? "Chưa có quyền đăng" : (check.error || "Chưa xác minh")}</strong></div>)}{!status?.target_checks?.length && <p>Chưa tải được danh sách đích đăng.</p>}</div>
      <p className="bot-caution">Dashboard chỉ hiển thị trạng thái máy chủ. Quyền đăng thực tế tại từng kênh cần được xác minh riêng.</p>
    </section>}
    <footer className="bot-footer">HC.CLIP · BOT CONTROL CENTER <span>Quyền quản trị được xác thực bởi máy chủ</span></footer>
  </main>;
}
