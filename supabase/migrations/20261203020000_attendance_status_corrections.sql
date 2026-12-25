create table if not exists public.attendance_status_corrections (
  id bigint generated always as identity primary key,
  nim text not null,
  tanggal date not null,
  status_sebelum text not null
    check (status_sebelum in ('Hadir', 'Izin', 'Sakit', 'Alpha')),
  status_sesudah text not null
    check (status_sesudah in ('Hadir', 'Izin', 'Sakit', 'Alpha')),
  alasan text not null
    check (char_length(alasan) between 5 and 500),
  admin_nim text not null,
  created_at timestamptz not null default now()
);

create index if not exists attendance_status_corrections_date_idx
  on public.attendance_status_corrections (tanggal, created_at desc);

alter table public.attendance_status_corrections enable row level security;
grant select on table public.attendance_status_corrections to service_role;

create or replace function public.correct_attendance_status(
  p_nim text,
  p_date date,
  p_status text,
  p_reason text,
  p_admin_nim text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  user_row public.users%rowtype;
  attendance_row public.attendance%rowtype;
  attendance_exists boolean;
  previous_status text;
  normalized_reason text := btrim(coalesce(p_reason, ''));
begin
  if nullif(btrim(coalesce(p_nim, '')), '') is null then
    raise exception 'Peserta tidak valid.';
  end if;
  if p_date is null or p_date > timezone('Asia/Jakarta', now())::date then
    raise exception 'Tanggal absensi tidak valid.';
  end if;
  if extract(isodow from p_date) not between 1 and 5 then
    raise exception 'Koreksi status hanya tersedia untuk hari kerja.';
  end if;
  if p_status is null
     or p_status not in ('Hadir', 'Izin', 'Sakit', 'Alpha') then
    raise exception 'Status absensi tidak valid.';
  end if;
  if char_length(normalized_reason) < 5
     or char_length(normalized_reason) > 500 then
    raise exception 'Alasan koreksi harus 5 sampai 500 karakter.';
  end if;
  if nullif(btrim(coalesce(p_admin_nim, '')), '') is null then
    raise exception 'Akun admin tidak valid.';
  end if;

  select *
    into user_row
    from public.users
   where nim = btrim(p_nim)
     and role = 'user'
   for share;
  if not found then
    raise exception 'Peserta tidak ditemukan.';
  end if;
  if (user_row.tanggal_daftar at time zone 'Asia/Jakarta')::date > p_date then
    raise exception 'Tanggal yang dipilih sebelum peserta terdaftar.';
  end if;

  perform pg_advisory_xact_lock(hashtext(btrim(p_nim)));
  select *
    into attendance_row
    from public.attendance
   where nim = btrim(p_nim)
     and tanggal = p_date
   for update;
  attendance_exists := found;

  if attendance_exists then
    case lower(btrim(coalesce(attendance_row.status, '')))
      when 'izin' then previous_status := 'Izin';
      when 'sakit' then previous_status := 'Sakit';
      when 'alpha' then previous_status := 'Alpha';
      when 'alpa' then previous_status := 'Alpha';
      when 'hadir' then previous_status := 'Hadir';
      else
        previous_status := case
          when attendance_row.jam_masuk is not null then 'Hadir'
          else 'Alpha'
        end;
    end case;
  else
    previous_status := 'Alpha';
  end if;

  if previous_status = p_status then
    raise exception 'Status peserta sudah sama.';
  end if;

  if attendance_exists then
    update public.attendance
       set status = p_status
     where id = attendance_row.id;
  else
    insert into public.attendance (nim, nama, tanggal, status)
    values (user_row.nim, user_row.nama, p_date, p_status);
  end if;

  insert into public.attendance_status_corrections (
    nim, tanggal, status_sebelum, status_sesudah, alasan, admin_nim
  )
  values (
    user_row.nim,
    p_date,
    previous_status,
    p_status,
    normalized_reason,
    btrim(p_admin_nim)
  );

  return jsonb_build_object(
    'status', true,
    'message', 'Status absensi berhasil dikoreksi.'
  );
end;
$$;

revoke all on function public.correct_attendance_status(text, date, text, text, text)
  from public, anon, authenticated;
grant execute on function public.correct_attendance_status(text, date, text, text, text)
  to service_role;
