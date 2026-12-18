const allowedProtocols = new Set(["http:", "https:"]);
const allowedTypes = new Set(["hls", "mp4", "webm", "embed"]);

function safeUrl(value, field, required = false) {
  if (!value && !required) return "";
  let parsed;
  try { parsed = new URL(value); } catch { throw new Error(`Invalid URL in ${field}`); }
  if (!allowedProtocols.has(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error(`Unsupported or credentialed URL in ${field}`);
  }
  return parsed.href;
}

function normalizeStreams(streams, title, field = "sources") {
  return (Array.isArray(streams) ? streams : []).map((stream, streamIndex) => {
    const url = safeUrl(stream.url, `${field}[${streamIndex}].url`, true);
    const inferred = url.toLowerCase().includes(".m3u8") ? "hls"
      : url.toLowerCase().includes(".webm") ? "webm" : "mp4";
    const type = String(stream.type || inferred).toLowerCase();
    if (!allowedTypes.has(type)) throw new Error(`Unsupported source type for ${title}: ${type}`);
    return { label: String(stream.label || `Line ${streamIndex + 1}`), url, type };
  });
}

function normalizeSource(source, index) {
  if (!source || typeof source !== "object") throw new Error(`Invalid video at index ${index}`);
  const title = String(source.title || "").trim();
  if (!title) throw new Error(`Video at index ${index} is missing title`);
  const streams = Array.isArray(source.sources) ? source.sources
    : (source.url ? [{ label: "Default", url: source.url, type: source.type }] : []);
  const episodes = Array.isArray(source.episodes) ? source.episodes.map((episode, episodeIndex) => {
    const episodeTitle = String(episode.title || `Tập ${episodeIndex + 1}`).trim();
    const episodeStreams = episode.sources || (episode.url ? [{ url: episode.url, type: episode.type }] : []);
    return {
      title: episodeTitle,
      episode_number: Number(episode.episode_number || episode.number || episodeIndex + 1),
      description: String(episode.description || ""),
      poster: safeUrl(episode.poster || "", "episode poster"),
      sources: normalizeStreams(episodeStreams, `${title} / ${episodeTitle}`, "episode sources")
    };
  }) : [];
  const normalizedSources = normalizeStreams(streams, title);
  if (!normalizedSources.length && !episodes.some(episode => episode.sources.length)) {
    throw new Error(`Video "${title}" has no playable source`);
  }
  return {
    id: String(source.id || `import-${index + 1}`), title,
    slug: String(source.slug || title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")),
    description: String(source.description || ""), genre: String(source.category || source.genre || "Khác"),
    year: source.year || "—", duration: source.duration || "Video", rating: String(source.rating || "18+"),
    match: "HC.CLIP", image: safeUrl(source.poster || source.image, "poster"),
    episodes, sources: normalizedSources
  };
}

export function parseExternalCatalog(input) {
  const payload = typeof input === "string" ? JSON.parse(input) : input;
  const records = Array.isArray(payload) ? payload : payload?.videos;
  if (!Array.isArray(records)) throw new Error('JSON must be an array or an object with a "videos" array');
  return records.map(normalizeSource);
}

export async function loadExternalCatalog(url) {
  const safe = safeUrl(url, "catalog URL", true);
  const response = await fetch(safe, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`Catalog request failed: HTTP ${response.status}`);
  return parseExternalCatalog(await response.json());
}


const DIRECT_MEDIA_EXTENSIONS = new Map([
  [".mp4", "mp4"], [".webm", "webm"], [".m3u8", "hls"]
]);

function getExtension(pathname) {
  const match = pathname.toLowerCase().match(/\.(mp4|webm|m3u8)$/);
  return match ? "." + match[1] : "";
}

function officialEmbed(url) {
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  let id = "";
  if (host === "youtu.be") id = url.pathname.split("/").filter(Boolean)[0] || "";
  else if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
    if (url.pathname === "/watch") id = url.searchParams.get("v") || "";
    else if (/^\/(embed|shorts|live)\//.test(url.pathname)) id = url.pathname.split("/")[2] || "";
  }
  if (id && /^[A-Za-z0-9_-]{6,20}$/.test(id)) {
    return { type: "embed", url: "https://www.youtube-nocookie.com/embed/" + id, provider: "YouTube" };
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const match = url.pathname.match(/(?:video\/)?(\d{6,12})/);
    if (match) return { type: "embed", url: "https://player.vimeo.com/video/" + match[1], provider: "Vimeo" };
  }
  if (host === "dailymotion.com" || host === "dai.ly") {
    const match = url.pathname.match(/(?:video\/)?([A-Za-z0-9]+)/);
    if (match) return { type: "embed", url: "https://www.dailymotion.com/embed/video/" + match[1], provider: "Dailymotion" };
  }
  return null;
}

export function parseSourceUrlList(input) {
  const lines = String(input || "").split(/[\r\n\t ,]+/).map(value => value.trim()).filter(Boolean);
  const seen = new Set();
  const supported = [];
  const needsReview = [];
  const blockedTerms = ["hoc-sinh", "học-sinh", "cap-3", "cap3", "high-school", "schoolgirl", "schoolboy", "underage", "minor", "child", "kid", "loli", "shota", "preteen", "pedo"];
  for (const raw of lines) {
    let url;
    try { url = new URL(raw.includes("://") ? raw : "https://" + raw); } catch {
      needsReview.push({ url: raw, reason: "URL không hợp lệ" }); continue;
    }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      needsReview.push({ url: raw, reason: "Chỉ chấp nhận URL HTTP(S) không chứa thông tin đăng nhập" }); continue;
    }
    const normalized = url.href;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    const pathAndHost = (url.hostname + url.pathname + url.search).toLowerCase();
    const flagged = blockedTerms.find(term => pathAndHost.includes(term));
    if (flagged) { needsReview.push({ url: normalized, reason: "Bị chặn do từ khóa an toàn: " + flagged }); continue; }
    const extension = getExtension(url.pathname);
    const type = DIRECT_MEDIA_EXTENSIONS.get(extension);
    const embed = officialEmbed(url);
    if (!type && !embed) {
      needsReview.push({ url: normalized, reason: "Chưa có adapter nhúng chính thức. Cần kiểm tra thủ công; không tự thu thập hoặc vượt hạn chế của website." });
      continue;
    }
    const cleanPath = url.pathname.split("/").filter(Boolean).pop() || url.hostname;
    let title = cleanPath.replace(/\.(mp4|webm|m3u8)$/i, "").replace(/[-_]+/g, " ").slice(0, 120);
    try { title = decodeURIComponent(title); } catch {}
    title = title || url.hostname;
    const slug = title.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    supported.push({
      title, slug, description: "Nhập từ " + (embed?.provider || "liên kết media trực tiếp") + "; cần xác minh quyền phân phối trước khi xuất bản.",
      genre: "Khác", year: "—", duration: "Video", rating: "18+", match: "HC.CLIP", image: "",
      episodes: [], sources: [{ label: embed?.provider || "Nguồn trực tiếp", url: embed?.url || normalized, type: embed?.type || type }]
    });
  }
  return { supported, needsReview };
}
