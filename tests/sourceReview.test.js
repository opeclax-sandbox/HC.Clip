import test from "node:test";
import assert from "node:assert/strict";
import { reviewSourceUrls } from "../src/lib/sourceReview.js";

test("splits newline and comma separated URLs without corrupting https", () => {
  const rows = reviewSourceUrls("https://cdn.example.com/a.mp4\nhttps://cdn.example.com/b.webm, https://cdn.example.com/c.m3u8");
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(row => row.media_type), ["mp4", "webm", "hls"]);
});

test("recognizes official embed hosts with www prefix", () => {
  const [row] = reviewSourceUrls("https://www.vimeo.com/123456");
  assert.equal(row.media_type, "official-embed");
});

test("blocks URLs containing child-safety cues before import", () => {
  const [row] = reviewSourceUrls("https://cdn.example.com/cap-3/video.mp4");
  assert.equal(row.status, "blocked");
  assert.equal(row.media_type, "mp4");
});

test("does not treat ordinary provider pages as direct playable media", () => {
  const [row] = reviewSourceUrls("https://example.com/watch/123");
  assert.equal(row.media_type, "movie-page-or-unknown");
  assert.equal(row.status, "review");
});
