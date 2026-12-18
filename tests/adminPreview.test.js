import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test, { before } from "node:test";
import { transformWithEsbuild } from "vite";

const componentUrl = new URL("../src/components/AdminPanel.jsx", import.meta.url);
const requireFromComponent = createRequire(componentUrl);
const mp4 = "https://media.example.test/clip.mp4";
const hls = "https://media.example.test/live.m3u8";
let loadComponent;

before(async () => {
  const source = await readFile(componentUrl, "utf8");
  const { code } = await transformWithEsbuild(source, fileURLToPath(componentUrl), {
    jsx: "automatic",
    format: "cjs"
  });
  loadComponent = new Function("require", "module", code);
});

function findElement(node, predicate) {
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = findElement(child, predicate);
      if (match) return match;
    }
  } else if (node?.props) {
    return predicate(node) ? node : findElement(node.props.children, predicate);
  }
}

function mountPreview(t, { nativeHls = "", jsHls = false } = {}) {
  const states = [];
  const refs = [];
  const effects = [];
  let stateIndex, refIndex, effectIndex, tree;
  const pendingEffects = [];
  const media = {
    src: "",
    canPlayType: t.mock.fn(() => nativeHls),
    pause: t.mock.fn(),
    removeAttribute: t.mock.fn(name => {
      if (name === "src") media.src = "";
    }),
    load: t.mock.fn()
  };

  const players = [];
  class MockHls {
    static Events = { ERROR: "hlsError" };
    static isSupported = t.mock.fn(() => jsHls);
    loadSource = t.mock.fn();
    attachMedia = t.mock.fn();
    destroy = t.mock.fn();
    listeners = new Map();
    on(event, listener) { this.listeners.set(event, listener); }
    emitError(fatal) {
      this.listeners.get(MockHls.Events.ERROR)?.(MockHls.Events.ERROR, { fatal });
    }
    constructor() { players.push(this); }
  }

  const readCatalog = t.mock.fn(table => {
    assert.equal(table, "videos");
    return { select: () => ({ order: async () => ({ data: [] }) }) };
  });

  // Run the component's hooks and event handlers with a fake media element.
  // Attach the ref before flushing effects, as React does after a render.
  const hooks = {
    useState(initial) {
      const index = stateIndex++;
      if (!(index in states)) states[index] = initial;
      return [states[index], value => { states[index] = value; }];
    },
    useRef(initial) {
      const index = refIndex++;
      return refs[index] ??= { current: initial };
    },
    useEffect(callback, deps) {
      const index = effectIndex++;
      const previous = effects[index];
      if (previous && deps.length === previous.deps.length &&
          deps.every((value, i) => Object.is(value, previous.deps[i]))) return;
      pendingEffects.push(() => {
        previous?.cleanup?.();
        effects[index] = { deps, cleanup: callback() };
      });
    }
  };

  const module = { exports: {} };
  const rejectWrite = () => assert.fail("Preview must not mutate the catalog");
  loadComponent(id => {
    if (id === "react") return hooks;
    if (id === "hls.js") return MockHls;
    if (id === "../lib/supabase.js") return { supabase: { from: readCatalog } };
    if (id === "../lib/catalog.js") return {
      createVideo: rejectWrite, deleteVideo: rejectWrite,
      updateVideo: rejectWrite, uploadVideoAsset: rejectWrite
    };
    return requireFromComponent(id);
  }, module);

  const video = () => findElement(tree, node => node.type === "video");
  const input = () => findElement(tree, node =>
    node.type === "input" && node.props.placeholder === "https://server.example/video/index.m3u8"
  ).props;
  const button = () => findElement(tree, node =>
    node.type === "button" && node.props.children === "Xem thử video"
  ).props;
  function render() {
    stateIndex = refIndex = effectIndex = 0;
    tree = module.exports.default({ onClose() {} });
    if (video()) video().ref.current = media;
    for (const effect of pendingEffects.splice(0)) effect();
  }
  let mounted = true;
  function unmount() {
    if (!mounted) return;
    mounted = false;
    for (const effect of effects) effect.cleanup?.();
  }
  t.after(unmount);
  render();

  return {
    media, players, readCatalog, input, button, video, render, unmount,
    isHlsSupported: MockHls.isSupported,
    error: () => findElement(tree, node => node.props.className === "admin-alert error")?.props.children,
    enter(url) {
      input().onChange({ target: { value: url } });
      render();
    },
    preview() {
      assert.equal(button().disabled, false);
      button().onClick();
      render();
      render(); // Surface state updates scheduled by effects.
    }
  };
}

test("starts with a blank preview and never exposes a preset third-party media URL", t => {
  const panel = mountPreview(t);
  assert.equal(panel.input().value, "");
  assert.equal(panel.button().disabled, true);
  assert.equal(panel.video(), undefined);
  assert.equal(panel.media.src, "");
  assert.equal(panel.isHlsSupported.mock.callCount(), 0);

  panel.enter(mp4);
  assert.equal(panel.video(), undefined);
  panel.preview();
  assert.equal(panel.media.src, mp4);
  assert.equal(panel.readCatalog.mock.callCount(), 1, "only the initial catalog read is expected");
});

test("disables preview for blank, relative and non-HTTP URLs", t => {
  const panel = mountPreview(t);
  for (const url of ["", "   ", "/clip.mp4", "ftp://media.example.test/clip.mp4", "javascript:alert(1)"]) {
    panel.enter(url);
    assert.equal(panel.button().disabled, true, JSON.stringify(url));
    assert.equal(panel.video(), undefined);
  }
});

test("plays trimmed MP4 and WebM URLs directly and resets the old media when switching", t => {
  const panel = mountPreview(t);
  panel.enter(`  ${mp4}  `);
  panel.preview();
  assert.equal(panel.media.src, mp4);
  assert.equal(panel.video().props.controls, true);
  assert.equal(panel.video().props.playsInline, true);

  const webm = "HTTP://media.example.test/clip.webm";
  panel.enter(webm);
  assert.equal(panel.media.src, mp4, "editing the input leaves the current preview playing");
  panel.preview();
  assert.equal(panel.media.src, webm);
  assert.equal(panel.media.pause.mock.callCount(), 1);
  assert.deepEqual(panel.media.removeAttribute.mock.calls.map(call => call.arguments), [["src"]]);
  assert.equal(panel.media.load.mock.callCount(), 1);
  assert.equal(panel.media.canPlayType.mock.callCount(), 0);
  assert.equal(panel.isHlsSupported.mock.callCount(), 0);
});

test("prefers native HLS for an uppercase playlist with a query and fragment", t => {
  const panel = mountPreview(t, { nativeHls: "maybe", jsHls: true });
  const url = "https://media.example.test/LIVE.M3U8?token=test#start";
  panel.enter(url);
  panel.preview();
  assert.equal(panel.media.src, url);
  assert.deepEqual(panel.media.canPlayType.mock.calls.map(call => call.arguments), [
    ["application/vnd.apple.mpegurl"]
  ]);
  assert.equal(panel.isHlsSupported.mock.callCount(), 0);
  assert.equal(panel.players.length, 0);
});

test("attaches hls.js and only reports fatal stream errors", t => {
  const panel = mountPreview(t, { jsHls: true });
  const url = `${hls}#start`;
  panel.enter(url);
  panel.preview();
  assert.equal(panel.players.length, 1);
  const [player] = panel.players;
  assert.deepEqual(player.loadSource.mock.calls.map(call => call.arguments), [[url]]);
  assert.deepEqual(player.attachMedia.mock.calls.map(call => call.arguments), [[panel.media]]);

  player.emitError(false);
  panel.render();
  assert.equal(panel.error(), undefined);
  player.emitError(true);
  panel.render();
  assert.match(panel.error(), /Không tải được luồng HLS/);
});

test("reports unsupported HLS and clears the error on a subsequent direct preview", t => {
  const panel = mountPreview(t);
  panel.enter(hls);
  panel.preview();
  assert.match(panel.error(), /Trình duyệt không hỗ trợ HLS/);
  assert.equal(panel.players.length, 0);
  assert.equal(panel.media.src, "");

  panel.enter(mp4);
  panel.preview();
  assert.equal(panel.media.src, mp4);
  assert.equal(panel.error(), undefined);
});

test("destroys the previous hls.js player when switching and the current player on unmount", t => {
  const panel = mountPreview(t, { jsHls: true });
  panel.enter(hls);
  panel.preview();
  const first = panel.players[0];
  assert.ok(first);

  panel.enter(`${hls}?quality=high`);
  assert.equal(first.destroy.mock.callCount(), 0);
  panel.preview();
  assert.equal(panel.players.length, 2);
  assert.equal(first.destroy.mock.callCount(), 1);
  const second = panel.players[1];
  assert.equal(second.destroy.mock.callCount(), 0);

  panel.unmount();
  assert.equal(first.destroy.mock.callCount(), 1);
  assert.equal(second.destroy.mock.callCount(), 1);
});
