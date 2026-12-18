import { requireSupabase } from "./supabase.js";
import { validateVideoUpload } from "./uploadPolicy.js";

export async function getPublishedVideos() {
  const client = requireSupabase();
  const { data, error } = await client
    .from("videos")
    .select("id,title,slug,description,poster_path,video_path,genre,release_year,duration_seconds,rating,created_at")
    .eq("status", "published")
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data ?? [];
}

export async function createVideo(input) {
  const client = requireSupabase();
  const { data, error } = await client
    .from("videos")
    .insert(input)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function updateVideo(id, input) {
  const client = requireSupabase();
  const { data, error } = await client
    .from("videos")
    .update(input)
    .eq("id", id)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function deleteVideo(id) {
  const client = requireSupabase();
  const { error } = await client.from("videos").delete().eq("id", id);
  if (error) throw error;
}

export async function uploadVideoAsset(file, folder = "videos") {
  const client = requireSupabase();
  if (folder === "videos") {
    const validation = validateVideoUpload(file);
    if (!validation.ok) throw new Error(validation.error);
  }
  const safeName = file.name.normalize("NFKD").replace(/[^a-zA-Z0-9._-]/g, "-");
  const path = `${folder}/${crypto.randomUUID()}-${safeName}`;
  const { data, error } = await client.storage
    .from("video-assets")
    .upload(path, file, { upsert: false, contentType: file.type || "application/octet-stream" });

  if (error) throw error;
  return data.path;
}

export async function getVideoPlaybackUrl(path, expiresIn = 3600) {
  const client = requireSupabase();
  const { data, error } = await client.storage
    .from("video-assets")
    .createSignedUrl(path, expiresIn);

  if (error) throw error;
  return data.signedUrl;
}
