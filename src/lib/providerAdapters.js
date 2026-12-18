const HTTP_PROTOCOLS = new Set(["http:", "https:"]);
function safeEndpoint(value) {
  let url; try { url = new URL(value); } catch { throw new Error("URL API không hợp lệ."); }
  if (!HTTP_PROTOCOLS.has(url.protocol) || url.username || url.password) throw new Error("Chỉ hỗ trợ API HTTP(S) công khai, không chứa thông tin đăng nhập.");
  return url;
}
function firstValue(object, keys) {
  for (const key of keys) { const value = key.split(".").reduce((current, part) => current?.[part], object); if (value !== undefined && value !== null && value !== "") return value; }
  return "";
}
function findRecords(payload) {
  if (Array.isArray(payload)) return payload;
  for (const key of ["items", "videos", "data", "results", "list", "records"]) {
    const value = payload?.[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === "object") for (const nested of ["items", "videos", "list", "results", "records"]) if (Array.isArray(value[nested])) return value[nested];
  }
  throw new Error("API không trả về danh sách video JSON dạng array (items/videos/data/results).");
}
function mapStream(stream, index = 0) {
  const raw = typeof stream === "string" ? stream : firstValue(stream, ["url", "src", "file", "play_url", "playUrl", "video_url", "videoUrl", "link", "urlpath"]);
  if (!raw) return null;
  let parsed;
  try { parsed = new URL(String(raw)); } catch { return null; }
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) return null;
  const url = parsed.href;
  const hint = String(typeof stream === "object" ? firstValue(stream, ["type", "format", "mime", "source_type"]) : "").toLowerCase();
  const path = parsed.pathname.toLowerCase();
  const type = hint.includes("m3u8") || hint === "hls" || path.endsWith(".m3u8") ? "hls"
    : hint.includes("webm") || path.endsWith(".webm") ? "webm"
    : hint.includes("embed") || hint.includes("iframe") ? "embed"
    : hint.includes("mp4") || path.endsWith(".mp4") ? "mp4" : "";
  if (!type) return null;
  return { label: String(typeof stream === "object" ? firstValue(stream, ["label", "name", "quality"]) || `Nguồn ${index + 1}` : `Nguồn ${index + 1}`), url, type };
}
function mapVideo(record, index) {
  const title = String(firstValue(record, ["title", "name", "video_title", "movie_name"])).trim();
  if (!title) return null;
  const rawSources = firstValue(record, ["sources", "play_urls", "streams", "links", "playSources", "vod_play_sources"]), single = firstValue(record, ["url", "src", "file", "play_url", "playUrl", "video_url", "videoUrl"]);
  const sources = (Array.isArray(rawSources) ? rawSources : rawSources ? [rawSources] : single ? [single] : []).map(mapStream).filter(Boolean);
  const rawEpisodes = firstValue(record, ["episodes", "parts", "playlist", "children"]);
  const episodes = (Array.isArray(rawEpisodes) ? rawEpisodes : []).map((episode, episodeIndex) => {
    const raw = firstValue(episode, ["sources", "play_urls", "streams", "links"]), one = firstValue(episode, ["url", "src", "file", "play_url", "video_url"]);
    return { title: String(firstValue(episode, ["title", "name"]) || `Tập ${episodeIndex + 1}`), episode_number: Number(firstValue(episode, ["episode_number", "number", "index"]) || episodeIndex + 1), description: String(firstValue(episode, ["description", "intro", "summary"])), poster: String(firstValue(episode, ["poster", "image", "cover"])), sources: (Array.isArray(raw) ? raw : raw ? [raw] : one ? [one] : []).map(mapStream).filter(Boolean) };
  });
  return { id: String(firstValue(record, ["id", "video_id", "vod_id"]) || `api-${index + 1}`), title, slug: String(firstValue(record, ["slug", "id", "video_id", "vod_id"]) || title.toLowerCase().replace(/[^a-z0-9]+/g, "-")), description: String(firstValue(record, ["description", "intro", "summary", "content"])), category: String(firstValue(record, ["category", "genre", "type_name", "class_name"]) || "Khác"), year: firstValue(record, ["year", "release_year", "vod_year"]), rating: String(firstValue(record, ["rating", "age_rating"]) || "18+"), poster: String(firstValue(record, ["poster", "image", "cover", "pic", "vod_pic"])), sources, episodes };
}
export async function fetchProviderCatalog(endpoint, { maxPages = 10 } = {}) {
  const base = safeEndpoint(endpoint), all = [];
  const startPage = Math.max(1, Number(base.searchParams.get("page")) || 1);
  let pageCount = startPage;
  for (let offset = 0; offset < Math.min(maxPages, 10); offset += 1) {
    const page = startPage + offset;
    const url = new URL(base); url.searchParams.set("page", String(page));
    const response = await fetch(url, { headers: { Accept: "application/json" }, credentials: "omit", redirect: "error" });
    if (!response.ok) throw new Error(`API trả về HTTP ${response.status} tại trang ${page}.`);
    const payload = await response.json(), records = findRecords(payload); all.push(...records);
    const meta = payload?.pagination || payload?.meta || payload?.data?.pagination || {};
    const pages = Number(firstValue(meta, ["pageCount", "page_count", "totalPages", "total_pages", "last_page", "pages"]) || firstValue(payload, ["pageCount", "page_count", "totalPages", "total_pages", "last_page"]) || page);
    pageCount = Number.isFinite(pages) && pages >= page ? pages : page;
    if (page >= pageCount || records.length === 0) break;
  }
  const videos = all.map(mapVideo).filter(Boolean).filter(item => item.sources.length || item.episodes.some(ep => ep.sources.length));
  if (!videos.length) throw new Error("Đã đọc JSON nhưng chưa tìm thấy video có nguồn phát. API này cần adapter riêng hoặc quyền truy cập.");
  return { videos, totalFetched: all.length, pageCount };
}
