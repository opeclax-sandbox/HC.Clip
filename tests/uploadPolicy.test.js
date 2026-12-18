import assert from "node:assert/strict";
import test from "node:test";
import { MAX_VIDEO_UPLOAD_BYTES, validateVideoUpload, validateUploadSubmission } from "../src/lib/uploadPolicy.js";

test("accepts supported video formats within the Supabase Free per-file limit", () => {
  for (const file of [
    { name: "clip.mp4", type: "video/mp4", size: 1024 },
    { name: "clip.webm", type: "video/webm", size: MAX_VIDEO_UPLOAD_BYTES },
    { name: "clip.mov", type: "video/quicktime", size: 1024 },
    { name: "iphone.MOV", type: "", size: 1024 },
  ]) {
    assert.deepEqual(validateVideoUpload(file), { ok: true, error: "" });
  }
});

test("rejects empty, missing, and oversized files", () => {
  assert.equal(validateVideoUpload(null).ok, false);
  assert.match(validateVideoUpload({ name: "empty.mp4", type: "video/mp4", size: 0 }).error, /trống/);
  assert.match(validateVideoUpload({ name: "large.mp4", type: "video/mp4", size: MAX_VIDEO_UPLOAD_BYTES + 1 }).error, /50 MB/);
});

test("rejects unsupported file formats", () => {
  const result = validateVideoUpload({ name: "archive.zip", type: "application/zip", size: 100 });
  assert.equal(result.ok, false);
  assert.match(result.error, /MP4, WebM hoặc MOV/);
});


test("keeps rejected uploads from silently saving until explicitly skipped", () => {
  assert.equal(validateUploadSubmission({ uploadError: "too large" }).ok, false);
  assert.equal(validateUploadSubmission({ uploadError: "too large", allowMetadataOnlySave: true }).ok, true);
});

test("prevents publishing a catalog entry without a playable source", () => {
  const result = validateUploadSubmission({ status: "published", videoPath: null });
  assert.equal(result.ok, false);
  assert.match(result.error, /nguồn phát hợp lệ/);
  assert.equal(validateUploadSubmission({ status: "published", videoPath: "https://cdn.example/video.mp4" }).ok, true);
});
