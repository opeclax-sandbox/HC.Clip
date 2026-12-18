export const MAX_VIDEO_UPLOAD_BYTES = 50 * 1024 * 1024;

const ALLOWED_VIDEO_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);

const ALLOWED_VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov"]);

export function validateVideoUpload(file) {
  if (!file || typeof file.size !== "number") {
    return { ok: false, error: "Hãy chọn một tệp video hợp lệ." };
  }

  if (file.size <= 0) {
    return { ok: false, error: "Tệp video đang trống." };
  }

  if (file.size > MAX_VIDEO_UPLOAD_BYTES) {
    return {
      ok: false,
      error: "Gói Supabase miễn phí chỉ cho phép tối đa 50 MB mỗi tệp. Hãy nén video xuống dưới 50 MB rồi tải lại.",
    };
  }

  const extension = String(file.name ?? "").split(".").pop()?.toLowerCase() ?? "";
  const mimeAllowed = ALLOWED_VIDEO_TYPES.has(String(file.type ?? "").toLowerCase());
  const extensionAllowed = ALLOWED_VIDEO_EXTENSIONS.has(extension);

  if (!mimeAllowed && !extensionAllowed) {
    return {
      ok: false,
      error: "Định dạng không được hỗ trợ. Hãy dùng MP4, WebM hoặc MOV.",
    };
  }

  return { ok: true, error: "" };
}


export function validateUploadSubmission({ uploadError = "", allowMetadataOnlySave = false, status = "draft", videoPath = null } = {}) {
  if (uploadError && !allowMetadataOnlySave) {
    return { ok: false, error: "Tệp video vừa chọn bị từ chối. Hãy chọn tệp hợp lệ hoặc xác nhận chỉ lưu thông tin." };
  }
  if (status === "published" && !videoPath) {
    return { ok: false, error: "Không thể xuất bản video khi chưa có nguồn phát hợp lệ." };
  }
  return { ok: true, error: "" };
}
