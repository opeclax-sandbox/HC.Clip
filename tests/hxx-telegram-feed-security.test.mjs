import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const reader = await readFile(new URL("../src/components/TelegramReader.jsx", import.meta.url), "utf8");
const migration = await readFile(new URL("../supabase/migrations/20261212185800_hxx_telegram_feed_hide_raw_media_ids.sql", import.meta.url), "utf8");

test("public Telegram reader uses the safe feed RPC", () => {
  assert.match(reader, /rpc\(["']hxx_telegram_feed["']/);
  assert.match(reader, /post\.playback_url/);
  assert.doesNotMatch(reader, /media_file_id|thumbnail_file_id|raw_message/);
});

test("raw Telegram table access is revoked and playback is rights-filtered", () => {
  assert.match(migration, /REVOKE ALL PRIVILEGES ON TABLE public\.telegram_posts FROM anon, authenticated/);
  assert.match(migration, /rights_status = 'approved_stream'/);
  assert.match(migration, /performer_age_verified = true/);
  assert.match(migration, /performer_consent_verified = true/);
  assert.match(migration, /hxx-playback\?id=/);
});
