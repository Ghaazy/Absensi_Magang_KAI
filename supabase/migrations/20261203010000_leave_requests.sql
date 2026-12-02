create table if not exists public.leave_requests (
  id bigint generated always as identity primary key,
  nim text not null,
  nama text not null,
  jenis text not null check (jenis in ('sakit', 'keperluan')),
  tanggal date not null,
  alasan text not null check (char_length(alasan) between 5 and 1000),
  evidence_path text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  catatan_admin text not null default ''
    check (char_length(catatan_admin) <= 500),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

create index if not exists leave_requests_nim_date_idx
  on public.leave_requests (nim, tanggal desc);

create index if not exists leave_requests_status_created_idx
  on public.leave_requests (status, created_at desc);

create unique index if not exists leave_requests_one_active_day_idx
  on public.leave_requests (nim, tanggal)
  where status in ('pending', 'approved');

alter table public.leave_requests enable row level security;
grant select, insert, update, delete on table public.leave_requests to service_role;
grant usage, select on sequence public.leave_requests_id_seq to service_role;

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'leave-evidence',
  'leave-evidence',
  false,
  3145728,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update
  set public = false,
      file_size_limit = 3145728,
      allowed_mime_types = excluded.allowed_mime_types;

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
    if attendance_exists and attendance_row.status in ('Sakit', 'Izin') then
      raise exception 'Izin untuk hari ini sudah disetujui admin.';
    end if;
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

create or replace function public.review_leave_request(
  p_request_id bigint,
  p_decision text,
  p_admin_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  leave_row public.leave_requests%rowtype;
  attendance_row public.attendance%rowtype;
begin
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Keputusan izin tidak valid.';
  end if;
  if char_length(coalesce(p_admin_note, '')) > 500 then
    raise exception 'Catatan admin maksimal 500 karakter.';
  end if;

  select *
    into leave_row
    from public.leave_requests
   where id = p_request_id
   for update;
  if not found then
    raise exception 'Pengajuan izin tidak ditemukan.';
  end if;
  if leave_row.status <> 'pending' then
    raise exception 'Pengajuan izin ini sudah diproses.';
  end if;

  if p_decision = 'approved' then
    perform pg_advisory_xact_lock(hashtext(leave_row.nim));
    select *
      into attendance_row
      from public.attendance
     where nim = leave_row.nim
       and tanggal = leave_row.tanggal
     for update;
    if found and attendance_row.jam_masuk is not null then
      raise exception 'User sudah tercatat hadir pada tanggal izin.';
    end if;

    insert into public.attendance (
      nim, nama, tanggal, status
    )
    values (
      leave_row.nim,
      leave_row.nama,
      leave_row.tanggal,
      case leave_row.jenis when 'sakit' then 'Sakit' else 'Izin' end
    )
    on conflict (nim, tanggal) do update
      set nama = excluded.nama,
          status = excluded.status
      where public.attendance.jam_masuk is null;
  end if;

  update public.leave_requests
     set status = p_decision,
         catatan_admin = coalesce(p_admin_note, ''),
         reviewed_at = now()
   where id = p_request_id;

  return jsonb_build_object(
    'status', true,
    'message',
      case p_decision
        when 'approved' then 'Pengajuan izin disetujui.'
        else 'Pengajuan izin ditolak.'
      end
  );
end;
$$;

revoke all on function public.review_leave_request(bigint, text, text)
  from public, anon, authenticated;
grant execute on function public.review_leave_request(bigint, text, text)
  to service_role;

revoke all on function public.mark_attendance(text, text, text, bigint)
  from public, anon, authenticated;
grant execute on function public.mark_attendance(text, text, text, bigint)
  to service_role;
