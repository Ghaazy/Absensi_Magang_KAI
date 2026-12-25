alter table public.users
  add column if not exists device_id text,
  add column if not exists device_label text;
