create or replace function public.import_telegram_video(
  p_post_id bigint,
  p_media_url text,
  p_rights_confirmed boolean
) returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_post public.telegram_posts%rowtype;
  v_video_id uuid;
  v_slug text;
  v_source_type text;
  v_title text;
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  ) then
    raise exception 'admin_required' using errcode = '42501';
  end if;

  if p_rights_confirmed is distinct from true then
    raise exception 'rights_confirmation_required' using errcode = '22023';
  end if;

  select * into v_post
  from public.telegram_posts
  where id = p_post_id
  for update;

  if not found or v_post.media_type <> 'video' or nullif(v_post.media_file_id, '') is null then
    raise exception 'telegram_video_not_found' using errcode = '22023';
  end if;

  if p_media_url is null
     or p_media_url not like 'https://%'
     or right(p_media_url, length('/functions/v1/telegram-media?file_id=' || v_post.media_file_id))
        <> '/functions/v1/telegram-media?file_id=' || v_post.media_file_id then
    raise exception 'invalid_telegram_media_url' using errcode = '22023';
  end if;

  v_slug := 'telegram-' || regexp_replace(v_post.chat_id, '[^a-zA-Z0-9]+', '-', 'g')
            || '-' || v_post.message_id::text;

  if exists (select 1 from public.videos where telegram_post_id = p_post_id or slug = v_slug) then
    raise exception 'telegram_video_already_imported' using errcode = '23505';
  end if;

  v_source_type := case
    when lower(coalesce(v_post.mime_type, '')) like '%webm%' then 'webm'
    when lower(coalesce(v_post.mime_type, '')) like '%mpegurl%'
      or lower(coalesce(v_post.mime_type, '')) like '%m3u8%' then 'hls'
    else 'mp4'
  end;

  v_title := nullif(btrim(v_post.text_content), '');
  if v_title is not null then
    v_title := regexp_replace(v_title, E'[\\r\\n]+', ' ', 'g');
    v_title := left(v_title, 120);
  else
    v_title := 'Telegram video #' || v_post.message_id::text;
  end if;

  insert into public.videos (
    title, slug, description, genre, release_year, rating, status,
    poster_path, video_path, created_by, telegram_post_id,
    telegram_rights_confirmed_at, telegram_rights_confirmed_by
  ) values (
    v_title,
    v_slug,
    'Nội dung nhập từ Telegram. Bản nháp cần được kiểm duyệt trước khi xuất bản.',
    'Khác',
    coalesce(date_part('year', v_post.message_date)::integer, date_part('year', now())::integer),
    '18+',
    'draft',
    null,
    p_media_url,
    auth.uid(),
    p_post_id,
    now(),
    auth.uid()
  ) returning id into v_video_id;

  insert into public.video_sources (
    video_id, label, source_type, source_url, priority
  ) values (
    v_video_id, 'Telegram', v_source_type, p_media_url, 0
  );

  return v_video_id;
end;
$$;

revoke all on function public.import_telegram_video(bigint, text, boolean) from public, anon;
grant execute on function public.import_telegram_video(bigint, text, boolean) to authenticated;
