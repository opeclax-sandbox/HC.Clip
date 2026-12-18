import test from "node:test";
import assert from "node:assert/strict";
import { fetchProviderCatalog } from "../src/lib/providerAdapters.js";

const originalFetch = globalThis.fetch;

test.afterEach(() => { globalThis.fetch = originalFetch; });

test("maps a public JSON catalog and follows pagination from the requested page", async () => {
  const requested = [];
  globalThis.fetch = async input => {
    const url = new URL(input);
    requested.push(Number(url.searchParams.get("page")));
    const page = Number(url.searchParams.get("page"));
    return new Response(JSON.stringify({
      items: [{
        id: String(page), title: `Video ${page}`,
        poster: "https://cdn.example.test/poster.jpg",
        sources: [{ url: `https://cdn.example.test/${page}.mp4`, type: "mp4" }]
      }],
      pagination: { pageCount: 4 }
    }), { status: 200, headers: { "content-type": "application/json" } });
  };

  const result = await fetchProviderCatalog("https://api.example.test/videos?page=3");
  assert.deepEqual(requested, [3, 4]);
  assert.equal(result.videos.length, 2);
  assert.equal(result.videos[0].sources[0].type, "mp4");
});

test("rejects non-HTTP endpoints and endpoints containing credentials", async () => {
  await assert.rejects(() => fetchProviderCatalog("file:///etc/passwd"), /Chỉ hỗ trợ API HTTP/);
  await assert.rejects(() => fetchProviderCatalog("https://user:pass@example.test/videos"), /Chỉ hỗ trợ API HTTP/);
});

test("ignores unsafe or unrecognized playback URLs instead of treating them as MP4", async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({
    videos: [{
      title: "Unsafe source",
      sources: [
        { url: "javascript:alert(1)", type: "mp4" },
        { url: "https://cdn.example.test/watch?id=123" }
      ]
    }]
  }), { status: 200, headers: { "content-type": "application/json" } });

  await assert.rejects(
    () => fetchProviderCatalog("https://api.example.test/videos"),
    /chưa tìm thấy video có nguồn phát/
  );
});
