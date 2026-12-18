import { useEffect, useMemo, useRef, useState } from "react";
import Hls from "hls.js";
import { Bell, Check, ChevronDown, ChevronRight, Clapperboard, Info, Maximize, Menu, Play, Plus, Search, Settings, Sparkles, ThumbsUp, Upload, Volume2, X } from "lucide-react";
import { catalog, categories } from "./data/catalog.js";
import AuthModal from "./components/AuthModal.jsx";
import AdminPanel from "./components/AdminPanel.jsx";
import AdminLoginPage from "./components/AdminLoginPage.jsx";
import TelegramReader from "./components/TelegramReader.jsx";
import BotDashboard from "./components/BotDashboard.jsx";
import { isSupabaseConfigured, supabase } from "./lib/supabase.js";
import { getPublishedVideos, getVideoPlaybackUrl } from "./lib/catalog.js";


function App() {
  const [activeCategory, setActiveCategory] = useState("Tất cả");
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [selected, setSelected] = useState(null);
  const [saved, setSaved] = useState([]);
  const [showSaved, setShowSaved] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [remoteCatalog, setRemoteCatalog] = useState(null);
  const [playbackUrl, setPlaybackUrl] = useState("");
  const [playbackSources, setPlaybackSources] = useState([]);
  const [episodes, setEpisodes] = useState([]);
  const [activeEpisode, setActiveEpisode] = useState("");
  const [activeSourceIndex, setActiveSourceIndex] = useState(0);
  const [resolvedSourceUrl, setResolvedSourceUrl] = useState("");
  const [playbackError, setPlaybackError] = useState("");
  const videoElementRef = useRef(null);
  const videoStageRef = useRef(null);
  const hlsInstanceRef = useRef(null);
  const [qualityLevels, setQualityLevels] = useState([]);
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
  const [activeQuality, setActiveQuality] = useState(-1);
  const [isVideoPlaying, setIsVideoPlaying] = useState(false);
  const [user, setUser] = useState(null);
  const [ageConfirmed, setAgeConfirmed] = useState(() => {
    try { return window.localStorage.getItem("hcclip-age-confirmed") === "yes"; }
    catch { return false; }
  });
  const [ageDenied, setAgeDenied] = useState(false);
  const [adminRoute, setAdminRoute] = useState(() => window.location.hash === "#/admin" || new URLSearchParams(window.location.search).get("admin") === "1");
  const [telegramRoute, setTelegramRoute] = useState(() => window.location.hash === "#/telegram");
  const [botRoute, setBotRoute] = useState(() => window.location.hash === "#/bot");

  useEffect(() => {
    const syncRoute = () => {
      setAdminRoute(window.location.hash === "#/admin" || new URLSearchParams(window.location.search).get("admin") === "1");
      setTelegramRoute(window.location.hash === "#/telegram");
      setBotRoute(window.location.hash === "#/bot");
    };
    window.addEventListener("hashchange", syncRoute);
    return () => window.removeEventListener("hashchange", syncRoute);
  }, []);

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setUser(data.session?.user ?? null));
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => setUser(session?.user ?? null));
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    let alive = true;
    async function checkRole() {
      if (!supabase || !user) { setIsAdmin(false); return; }
      const { data } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
      if (alive) setIsAdmin(data?.role === "admin");
    }
    checkRole();
    return () => { alive = false; };
  }, [user]);
  const activeCatalog = remoteCatalog === null ? catalog : remoteCatalog;
  const featured = activeCatalog[0] || null;

  const visible = useMemo(() => activeCatalog.filter(item => {
    const matchesCategory = activeCategory === "Tất cả" || item.genre === activeCategory;
    const matchesQuery = item.title.toLowerCase().includes(query.toLowerCase());
    const matchesSaved = !showSaved || saved.includes(item.id);
    return matchesCategory && matchesQuery && matchesSaved;
  }), [activeCatalog, activeCategory, query, showSaved, saved]);

  const toggleSaved = id => setSaved(old => old.includes(id) ? old.filter(x => x !== id) : [...old, id]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let alive = true;
    let refreshing = false;
    const refreshPublishedCatalog = async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        const rows = await getPublishedVideos();
        const mapped = await Promise.all(rows.map(async row => {
          let image = "";
          if (row.poster_path) {
            if (/^https?:\/\//i.test(row.poster_path)) image = row.poster_path;
            else { try { image = await getVideoPlaybackUrl(row.poster_path, 1800); } catch { /* poster optional */ } }
          }
          return { ...row, image, year: row.release_year || "—", match: "HC.CLIP", duration: row.duration_seconds ? `${Math.floor(row.duration_seconds / 60)} phút` : "Video" };
        }));
        if (alive) setRemoteCatalog(mapped);
      } catch {
        if (alive && remoteCatalog === null) setRemoteCatalog([]);
      } finally { refreshing = false; }
    };
    refreshPublishedCatalog();
    const interval = window.setInterval(refreshPublishedCatalog, 30000);
    const channel = supabase.channel("hcclip-homepage-published")
      .on("postgres_changes", { event: "*", schema: "public", table: "videos" }, refreshPublishedCatalog)
      .subscribe();
    return () => {
      alive = false;
      window.clearInterval(interval);
      supabase.removeChannel(channel);
    };
  }, [isSupabaseConfigured]);

  useEffect(() => {
    let alive = true;
    setPlaybackUrl(""); setPlaybackSources([]); setEpisodes([]); setPlaybackError("");
    setActiveEpisode(""); setActiveSourceIndex(0);
    async function loadPlayback() {
      if (!selected?.id || !isSupabaseConfigured) {
        if (selected?.video_path) setPlaybackUrl(/^https?:\/\//i.test(selected.video_path) ? selected.video_path : await getVideoPlaybackUrl(selected.video_path, 1800));
        return;
      }
      const [{ data: sources, error: sourceError }, { data: episodeRows }] = await Promise.all([
        supabase.from("video_sources").select("id,label,source_type,source_url,priority,episode_id").eq("video_id", selected.id).eq("is_active", true).order("priority"),
        supabase.from("video_episodes").select("id,title,episode_number").eq("video_id", selected.id).order("episode_number")
      ]);
      if (!alive) return;
      // Anonymous viewers may read published videos but not the admin source table.
      // Fall back to the published videos.video_path field when source rows are RLS-hidden.
      if (sourceError && sourceError.code !== "42P01" && sourceError.code !== "42501") throw sourceError;
      const visibleSources = sourceError?.code === "42501" ? [] : (sources || []);
      setPlaybackSources(visibleSources); setEpisodes(episodeRows || []);
      // Series without a standalone source open on their first episode.
      if (!visibleSources.some(source => !source.episode_id) && episodeRows?.length) {
        setActiveEpisode(episodeRows[0].id);
      }
      if (!visibleSources.length && selected.video_path) setPlaybackUrl(/^https?:\/\//i.test(selected.video_path) ? selected.video_path : await getVideoPlaybackUrl(selected.video_path, 1800));
    }
    loadPlayback().catch(() => { if (alive) setPlaybackUrl(""); });
    return () => { alive = false; };
  }, [selected]);

  useEffect(() => { setActiveSourceIndex(0); }, [activeEpisode]);

  const episodeSources = playbackSources.filter(source => source.episode_id === (activeEpisode || null));
  const currentSources = episodeSources.length ? episodeSources : playbackSources.filter(source => !source.episode_id);
  const currentSource = currentSources[activeSourceIndex];
  useEffect(() => {
    let alive = true;
    setResolvedSourceUrl("");
    setPlaybackError("");
    if (!currentSource?.source_url) return () => { alive = false; };
    const raw = currentSource.source_url;
    const resolve = /^https?:\/\//i.test(raw) ? Promise.resolve(raw) : getVideoPlaybackUrl(raw, 1800);
    resolve.then(url => { if (alive) setResolvedSourceUrl(url); }).catch(() => { if (alive) setResolvedSourceUrl(""); });
    return () => { alive = false; };
  }, [currentSource?.id, currentSource?.source_url]);
  const currentPlaybackUrl = resolvedSourceUrl || playbackUrl;
  const isHlsSource = currentSource?.source_type === "hls" || /\.m3u8(?:$|[?#])/i.test(currentPlaybackUrl);

  function advancePlaybackSource() {
    setActiveSourceIndex(index => {
      if (index + 1 < currentSources.length) {
        setPlaybackError("Nguồn phát hiện tại gặp lỗi. HC.Clip đang chuyển sang nguồn dự phòng.");
        return index + 1;
      }
      setPlaybackError(currentSources.length
        ? "Tất cả nguồn phát của mục này đều không khả dụng. Hãy thử chọn tập hoặc nguồn khác."
        : "Chưa có nguồn phát khả dụng cho mục này.");
      return index;
    });
  }

  useEffect(() => {
    const video = videoElementRef.current;
    setQualityLevels([]);
    setActiveQuality(-1);
    setIsVideoPlaying(false);
    if (!video || !currentPlaybackUrl || currentSource?.source_type === "embed") return undefined;
    if (!isHlsSource) { video.src = currentPlaybackUrl; return undefined; }
    if (video.canPlayType("application/vnd.apple.mpegurl")) { video.src = currentPlaybackUrl; return undefined; }
    if (!Hls.isSupported()) {
      setPlaybackError("Trình duyệt này không hỗ trợ HLS. Hãy thử Safari hoặc trình duyệt tương thích.");
      return undefined;
    }
    const hls = new Hls({ enableWorker: true, lowLatencyMode: false });
    hlsInstanceRef.current = hls;
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      setQualityLevels(hls.levels.map((level, index) => ({ index, height: level.height, bitrate: level.bitrate })));
    });
    hls.loadSource(currentPlaybackUrl);
    hls.attachMedia(video);
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (data.fatal) {
        hls.destroy();
        hlsInstanceRef.current = null;
        advancePlaybackSource();
      }
    });
    return () => {
      hls.destroy();
      if (hlsInstanceRef.current === hls) hlsInstanceRef.current = null;
    };
  }, [currentPlaybackUrl, currentSource?.id, currentSource?.source_type, isHlsSource]);

  if (!ageConfirmed && !adminRoute && !botRoute) {
    return <main className="age-gate" role="dialog" aria-modal="true" aria-labelledby="age-gate-title">
      <section className="age-gate-card">
        <div className="age-gate-mark">18+</div>
        <p className="section-kicker">HC.CLIP · AGE RESTRICTED</p>
        <h1 id="age-gate-title">{ageDenied ? "Bạn không thể truy cập HC.Clip" : "Nội dung chỉ dành cho người trưởng thành"}</h1>
        <p>{ageDenied
          ? "HC.Clip không cho phép người dưới 18 tuổi truy cập. Vui lòng đóng trang này."
          : "Trang web chỉ dành cho người từ đủ 18 tuổi trở lên. Người dưới 18 tuổi không được phép truy cập, đăng ký hoặc sử dụng dịch vụ."}</p>
        {!ageDenied && <><p className="age-gate-legal">Khi tiếp tục, bạn xác nhận mình đã đủ 18 tuổi và đồng ý tuân thủ điều khoản sử dụng cùng quy định pháp luật hiện hành.</p>
          <button className="btn btn-light age-gate-continue" onClick={() => {
            try { window.localStorage.setItem("hcclip-age-confirmed", "yes"); } catch {}
            setAgeConfirmed(true);
          }}>Tôi đã đủ 18 tuổi – Tiếp tục</button>
          <button className="age-gate-exit" onClick={() => setAgeDenied(true)}>Tôi chưa đủ 18 tuổi – Thoát</button>
        </>}
        <small>Thông báo xác nhận độ tuổi không thay thế biện pháp xác minh tuổi theo yêu cầu pháp luật.</small>
      </section>
    </main>;
  }

  if (adminRoute) return <AdminLoginPage onBack={() => { window.location.hash = ""; setAdminRoute(false); }} renderAuthorized={() => <BotDashboard onBack={() => { window.location.hash = ""; setAdminRoute(false); }} />} />;
  if (botRoute) return <AdminLoginPage onBack={() => { window.location.hash = ""; setBotRoute(false); }} renderAuthorized={() => <BotDashboard onBack={() => { window.location.hash = ""; setBotRoute(false); }} />} />;
  if (telegramRoute) return <TelegramReader isAdmin={isAdmin} onBack={() => { window.location.hash = ""; setTelegramRoute(false); }} />;

  return <div className="app-shell">
    <header className="topbar">
      <a className="brand" href="#" onClick={() => { setActiveCategory("Tất cả"); setShowSaved(false); }}><span className="brand-mark">HC</span><span>CLIP</span></a>
      <button className="mobile-menu icon-btn" onClick={() => setMobileMenu(!mobileMenu)} aria-label="Mở menu"><Menu /></button>
      <nav className={mobileMenu ? "nav-links open" : "nav-links"}>
        <button className={!showSaved && activeCategory === "Tất cả" ? "nav-active" : ""} onClick={() => {setShowSaved(false);setActiveCategory("Tất cả");}}>Trang chủ</button>
        <button onClick={() => {setShowSaved(false);setActiveCategory("Documentary");}}>Khám phá</button>
        <button onClick={() => { window.location.hash = "/telegram"; setTelegramRoute(true); }}>Telegram Reader</button>
        {isAdmin && <button onClick={() => { window.location.hash = "/bot"; setBotRoute(true); }}>Bot Dashboard</button>}
        <button className={showSaved ? "nav-active" : ""} onClick={() => setShowSaved(true)}>Danh sách của tôi</button>
      </nav>
      <div className="top-actions">
        <div className={searchOpen ? "search-box expanded" : "search-box"}>
          <button className="icon-btn" onClick={() => {setSearchOpen(!searchOpen);setQuery("");}} aria-label="Tìm kiếm"><Search size={19}/></button>
          {searchOpen && <input autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder="Tên phim, thể loại..." />}
        </div>
        <button className="icon-btn notification" aria-label="Thông báo"><Bell size={19}/></button>
        {isAdmin && <button className="admin-shortcut" onClick={() => setAdminOpen(true)}><Upload size={14}/> Tải video</button>}
        <button className="profile" onClick={() => setAuthOpen(true)} aria-label="Tài khoản"><span>{user?.email?.[0]?.toUpperCase() || "H"}</span><ChevronDown size={14}/></button>
      </div>
    </header>

    <main>
      {featured && !showSaved && !query && activeCategory === "Tất cả" && <section className="hero" style={{backgroundImage: featured.image ? `linear-gradient(90deg, #090909 0%, rgba(9,9,9,.78) 38%, rgba(9,9,9,.12) 78%), linear-gradient(0deg, #090909 0%, transparent 38%), url(${featured.image})` : `linear-gradient(135deg, #211522, #09080c)`}}>
        <div className="hero-content">
          <div className="eyebrow"><Sparkles size={14}/> HC.CLIP ORIGINAL</div>
          <div className="hero-kicker">PHIM NỔI BẬT</div>
          <h1>{featured.title}</h1>
          <p className="hero-meta"><span className="match">{featured.match}</span><span>{featured.year}</span><span className="age">{featured.rating}</span><span>{featured.duration}</span></p>
          <p className="hero-description">{featured.description} Một trải nghiệm điện ảnh dành riêng cho những tâm hồn thích khám phá.</p>
          <div className="hero-buttons">
            <button className="btn btn-light" onClick={() => setSelected(featured)}><Play size={19} fill="currentColor"/> Phát ngay</button>
            <button className="btn btn-glass" onClick={() => setSelected(featured)}><Info size={19}/> Thông tin</button>
          </div>
        </div>
        <div className="hero-bottom"><span>01 <i/> 04</span><span className="sound"><Volume2 size={17}/> Âm thanh</span></div>
      </section>}

      {isAdmin && <section className="home-upload-cta">
        <div className="home-upload-icon"><Upload size={22}/></div>
        <div className="home-upload-copy"><span>KHU VỰC QUẢN TRỊ</span><h2>Đăng video mới lên HC.Clip</h2><p>Tải video MP4, WebM hoặc MOV, thêm poster và thông tin. Nội dung mới sẽ lưu ở bản nháp để bạn kiểm tra trước khi xuất bản.</p></div>
        <button className="home-upload-button" onClick={() => setAdminOpen(true)}><Upload size={17}/> Tải video lên</button>
      </section>}

      <section className="catalog-section">
        <div className="section-heading">
          <div><p className="section-kicker">{showSaved ? "THƯ VIỆN CÁ NHÂN" : "TUYỂN CHỌN DÀNH CHO BẠN"}</p><h2>{showSaved ? "Danh sách của tôi" : query ? "Kết quả tìm kiếm" : activeCategory === "Tất cả" ? "Đang thịnh hành" : activeCategory}</h2></div>
          <button className="browse-link" onClick={() => {setShowSaved(false);setActiveCategory("Tất cả");}}>Xem tất cả <ChevronRight size={16}/></button>
        </div>
        <div className="category-strip">{categories.map(cat => <button key={cat} className={activeCategory === cat && !showSaved ? "chip selected" : "chip"} onClick={() => {setActiveCategory(cat);setShowSaved(false);}}>{cat}</button>)}</div>
        <div className="movie-grid">
          {visible.map((item, index) => <article className="movie-card" key={item.id} style={{animationDelay: `${index * 45}ms`}}>
            <button className="poster" onClick={() => setSelected(item)} style={{backgroundImage: item.image ? `url(${item.image})` : `linear-gradient(135deg, #241722, #0b0a0d)`}}>
              <span className="poster-shade"/><span className="play-circle"><Play fill="currentColor" size={19}/></span><span className="poster-tag">{item.genre}</span>
            </button>
            <div className="card-info"><div><h3>{item.title}</h3><p><span>{item.match}</span><span>{item.year}</span><span>{item.duration}</span></p></div>
              <button className={saved.includes(item.id) ? "save-btn saved" : "save-btn"} onClick={() => toggleSaved(item.id)} aria-label="Lưu vào danh sách">{saved.includes(item.id) ? <Check size={17}/> : <Plus size={17}/>}</button>
            </div>
          </article>)}
        </div>
        {visible.length === 0 && <div className="empty-state"><Clapperboard size={36}/><h3>Chưa có nội dung phù hợp</h3><p>Thử đổi từ khóa hoặc chọn danh mục khác nhé.</p><button className="btn btn-glass" onClick={() => {setQuery("");setShowSaved(false);setActiveCategory("Tất cả");}}>Khám phá nội dung</button></div>}
      </section>

      {featured && <section className="feature-band"><div className="feature-icon"><Clapperboard size={24}/></div><div><span>TRẢI NGHIỆM HC.CLIP</span><h2>Một thế giới video. Một nơi để khám phá.</h2><p>Giao diện xem video được thiết kế cho mọi màn hình.</p></div><button onClick={() => setSelected(featured)}>Khám phá <ChevronRight size={16}/></button></section>}
    </main>

    <footer><a className="footer-brand" href="#">HC.CLIP</a><span>© 2026 HC.Clip · {isSupabaseConfigured ? "Backend đã cấu hình" : "Demo giao diện"}</span><span>Chỉ phát nội dung đã được kiểm duyệt và cấp quyền.</span><a className="footer-admin-link" href="#/admin">Đăng nhập quản trị</a></footer>

    {authOpen && <AuthModal user={user} onClose={() => setAuthOpen(false)} onSignedOut={() => {setUser(null);setIsAdmin(false);}} />}
    {adminOpen && isAdmin && <AdminPanel focusUpload onClose={() => setAdminOpen(false)} />}
    {selected && <div className="modal-backdrop" role="presentation" onMouseDown={e => {if(e.target === e.currentTarget) setSelected(null);}}>
      <section className="player-modal" role="dialog" aria-modal="true" aria-label={selected.title}>
        <button className="modal-close" onClick={() => setSelected(null)} aria-label="Đóng"><X/></button>
        <div className="video-stage" ref={videoStageRef}>{currentSource?.source_type === "embed"
          ? <iframe title={selected.title} src={currentPlaybackUrl} allow="autoplay; fullscreen; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin"/>
          : <><video ref={videoElementRef} key={currentSource?.id || currentPlaybackUrl} controls autoPlay playsInline onPlay={() => setIsVideoPlaying(true)} onPause={() => setIsVideoPlaying(false)} poster={selected.image} src={!currentSource && !isHlsSource ? currentPlaybackUrl || undefined : undefined} onError={advancePlaybackSource}>Trình duyệt không hỗ trợ video.</video><div className="hc-player-brand">HC.CLIP</div><div className="hc-player-tools"><button className="hc-player-tool hc-play-tool" onClick={async () => { const video = videoElementRef.current; if (!video) return; if (video.paused) { try { await video.play(); } catch { setPlaybackError("Không thể phát video này."); } } else video.pause(); }} aria-label={isVideoPlaying ? "Tạm dừng" : "Phát video"}>{isVideoPlaying ? "Ⅱ" : <Play size={16} fill="currentColor"/>}<span>{isVideoPlaying ? "Tạm dừng" : "Phát HC.CLIP"}</span></button><div className="hc-quality-wrap"><button className="hc-player-tool" onClick={() => setQualityMenuOpen(open => !open)} aria-label="Cài đặt chất lượng"><Settings size={17}/><span>Cài đặt</span></button>{qualityMenuOpen && <div className="hc-quality-menu"><strong>Chất lượng phát</strong><button className={activeQuality === -1 ? "active" : ""} onClick={() => { if (hlsInstanceRef.current) hlsInstanceRef.current.currentLevel = -1; setActiveQuality(-1); setQualityMenuOpen(false); }}>Tự động</button>{qualityLevels.map(level => <button key={level.index} className={activeQuality === level.index ? "active" : ""} onClick={() => { if (hlsInstanceRef.current) hlsInstanceRef.current.currentLevel = level.index; setActiveQuality(level.index); setQualityMenuOpen(false); }}>{level.height ? `${level.height}p` : `${Math.round(level.bitrate / 1000)} kbps`}</button>)}{qualityLevels.length === 0 && <small>Chất lượng do trình duyệt/nguồn video quyết định.</small>}</div>}</div><button className="hc-player-tool" onClick={() => { const stage = videoStageRef.current; if (stage?.requestFullscreen) stage.requestFullscreen(); else videoElementRef.current?.webkitEnterFullscreen?.(); }} aria-label="Toàn màn hình"><Maximize size={17}/><span>Phóng to</span></button></div></>}</div>
        {playbackError && <p className="admin-alert error" role="status">{playbackError}</p>}
        {(episodes.length > 0 || currentSources.length > 1) && <div className="player-source-controls">
          {episodes.length > 0 && <label>Tập phim <select value={activeEpisode} onChange={event => { setActiveEpisode(event.target.value); setActiveSourceIndex(0); }}>
            <option value="">Nguồn phim chính</option>{episodes.map(episode => <option key={episode.id} value={episode.id}>Tập {episode.episode_number}: {episode.title}</option>)}
          </select></label>}
          {currentSources.length > 1 && <label>Nguồn phát <select value={String(activeSourceIndex)} onChange={event => setActiveSourceIndex(Number(event.target.value))}>
            {currentSources.map((source, index) => <option key={source.id} value={index}>{source.label} · {source.source_type.toUpperCase()}</option>)}
          </select></label>}
        </div>}
        <div className="modal-details"><div><span className="section-kicker">HC.CLIP · TRÌNH PHÁT VIDEO</span><h2>{selected.title}</h2><p className="hero-meta"><span className="match">{selected.match}</span><span>{selected.year}</span><span>{selected.duration}</span><span className="age">{selected.rating}</span></p><p>{selected.description}</p></div>
          <div className="modal-actions"><button className="round-action" onClick={() => toggleSaved(selected.id)}>{saved.includes(selected.id) ? <Check/> : <Plus/>}</button><button className="round-action"><ThumbsUp/></button></div>
        </div>
        
      </section>
    </div>}
  </div>;
}

export default App;