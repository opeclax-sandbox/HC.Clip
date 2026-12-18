const CHILD_SAFETY_TERMS = [
  "hoc-sinh", "học-sinh", "cap-3", "cap3", "high-school", "schoolgirl",
  "schoolboy", "student", "teen", "underage", "minor", "child", "kid",
  "loli", "shota", "preteen", "pedo"
];

function classifyMediaUrl(url) {
  const path = url.pathname.toLowerCase();
  if (/\.mp4$/.test(path)) return "mp4";
  if (/\.webm$/.test(path)) return "webm";
  if (/\.m3u8$/.test(path)) return "hls";
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com" || host === "youtu.be" ||
      host === "vimeo.com" || host === "player.vimeo.com" || host === "dailymotion.com" || host === "dai.ly") return "official-embed";
  return "movie-page-or-unknown";
}

export function reviewSourceUrls(input) {
  const lines = String(input || "").split(/[\r\n\t ,]+/).map(value => value.trim()).filter(Boolean);
  const unique = new Map();
  for (const raw of lines) {
    let parsed; try { parsed = new URL(raw.includes("://") ? raw : `https://${raw}`); } catch {
      unique.set(raw, { url: raw, status: "invalid", media_type: "unknown", reason: "URL không hợp lệ" });
      continue;
    }
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
      unique.set(raw, { url: raw, status: "invalid", media_type: "unknown", reason: "Chỉ chấp nhận URL HTTP(S) công khai" });
      continue;
    }
    const normalized = parsed.href;
    if (unique.has(normalized)) continue;
    const haystack = `${parsed.hostname}${parsed.pathname}${parsed.search}`.toLowerCase();
    const flagged = CHILD_SAFETY_TERMS.find(term => haystack.includes(term));
    const media_type = classifyMediaUrl(parsed);
    unique.set(normalized, flagged
      ? { url: normalized, status: "blocked", media_type, reason: "Bị chặn do dấu hiệu liên quan nội dung trẻ vị thành niên" }
      : { url: normalized, status: "review", media_type, reason: media_type === "movie-page-or-unknown"
        ? "Link trang phim/không xác định định dạng; cần adapter hợp lệ, kiểm tra nội dung và quyền phân phối"
        : "Nhận diện định dạng được, nhưng chưa xác minh phát được, độ tuổi, sự đồng thuận và quyền phân phối" });
  }
  return [...unique.values()];
}
