create table if not exists public.users (
  nim text primary key,
  nama text not null,
  email text not null default '',
  divisi text not null default '',
  password_hash text not null,
  tanggal_daftar timestamptz not null default now(),
  role text not null default 'user' check (role in ('user', 'admin')),
  must_change_password boolean not null default false,
  session_version integer not null default 0 check (session_version >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.attendance (
  id bigint generated always as identity primary key,
  nim text not null,
  nama text not null,
  tanggal date not null,
  jam_masuk time,
  jam_pulang time,
  qr_masuk_slot bigint,
  qr_pulang_slot bigint,
  status text not null default 'Hadir',
  created_at timestamptz not null default now(),
  unique (nim, tanggal)
);

create index if not exists attendance_date_idx
  on public.attendance (tanggal desc);

create index if not exists attendance_nim_date_idx
  on public.attendance (nim, tanggal desc);

alter table public.users enable row level security;
alter table public.attendance enable row level security;

grant usage on schema public to service_role;
grant select, insert, update, delete
  on table public.users, public.attendance
  to service_role;
grant usage, select on all sequences in schema public to service_role;

create or replace function public.mark_attendance(
  p_nim text,
  p_nama text,
  p_action text,
  p_qr_slot bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  current_day date := timezone('Asia/Jakarta', now())::date;
  current_wib_time time := timezone('Asia/Jakarta', now())::time;
  attendance_row public.attendance%rowtype;
  attendance_exists boolean;
begin
  if p_action not in ('absen_masuk', 'absen_pulang') then
    raise exception 'Aksi absensi tidak valid.';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_nim));
  select *
    into attendance_row
    from public.attendance
   where nim = p_nim
     and tanggal = current_day
   for update;
  attendance_exists := found;

  if p_action = 'absen_masuk' then
    if attendance_exists and attendance_row.jam_masuk is not null then
      raise exception 'Anda sudah absen masuk hari ini.';
    end if;

    if attendance_exists then
      update public.attendance
         set nama = p_nama,
             jam_masuk = current_wib_time,
             qr_masuk_slot = p_qr_slot,
             status = 'Hadir'
       where id = attendance_row.id;
    else
      insert into public.attendance (
        nim, nama, tanggal, jam_masuk, qr_masuk_slot, status
      )
      values (
        p_nim, p_nama, current_day, current_wib_time, p_qr_slot, 'Hadir'
      );
    end if;

    return jsonb_build_object('status', true, 'message', 'Absen masuk berhasil.');
  end if;

  if not attendance_exists or attendance_row.jam_masuk is null then
    raise exception 'Data absen masuk hari ini tidak ditemukan.';
  end if;
  if attendance_row.jam_pulang is not null then
    raise exception 'Anda sudah absen pulang hari ini.';
  end if;

  update public.attendance
     set jam_pulang = current_wib_time,
         qr_pulang_slot = p_qr_slot,
         status = 'Hadir'
   where id = attendance_row.id;

  return jsonb_build_object('status', true, 'message', 'Absen pulang berhasil.');
end;
$$;

revoke all on function public.mark_attendance(text, text, text, bigint)
  from public, anon, authenticated;
grant execute on function public.mark_attendance(text, text, text, bigint)
  to service_role;
