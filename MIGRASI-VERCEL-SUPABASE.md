# Migrasi backend ke Vercel + Supabase

Perubahan ini menggantikan API Apps Script dan Google Sheets. Frontend memanggil `/api`; endpoint server mengakses Supabase dengan service-role key yang hanya tersedia di server Vercel.

## 1. Siapkan Supabase

1. Buat project baru di [Supabase](https://supabase.com/).
2. Buka **SQL Editor**, lalu jalankan isi `supabase/migrations/20261203000000_initial_schema.sql`. Jika menggunakan fitur pengajuan izin, jalankan juga `supabase/migrations/20261203010000_leave_requests.sql`. Untuk koreksi status absensi, jalankan `supabase/migrations/20261203020000_attendance_status_corrections.sql` setelah skema awal. Untuk pembatasan satu perangkat per akun, jalankan `supabase/migrations/20261203030000_single_device_login.sql` setelah migrasi sebelumnya.
3. Simpan **Project URL** dan **service_role key** dari **Project Settings → API**. Jangan masukkan service-role key ke kode frontend, commit, atau chat.
4. Migrasikan data akun dan absensi setelah tabel dibuat. Panduan format data ada di bagian **Migrasi data** di bawah.

Jika pendaftaran menampilkan `permission denied for table users`, buka **SQL Editor** di project Supabase dan jalankan:

```sql
grant usage on schema public to service_role;
grant select, insert, update, delete
  on table public.users, public.attendance
  to service_role;
grant usage, select on all sequences in schema public to service_role;
```

Kemudian, di Vercel **Settings → Environment Variables**, pastikan `SUPABASE_SERVICE_ROLE_KEY` berisi **secret/service_role key** dari project Supabase yang sama (bukan publishable key). Setelah menyimpan perubahannya, lakukan redeploy. Key itu hanya disimpan di Vercel, jangan dikirim lewat chat.

Jika absen menampilkan error bahwa kolom `jam_masuk` atau `jam_pulang` bertipe `time` tetapi ekspresi bertipe `text`, buka **SQL Editor** di Supabase, jalankan kembali seluruh isi `supabase/migrations/20261203000000_initial_schema.sql` versi terbaru, lalu coba absen lagi. Ini memperbarui fungsi database agar menulis nilai waktu dengan tipe yang benar. Fungsi absensi berada di database; redeploy Vercel saja tidak memperbaruinya.

### Pengajuan izin

- Jalankan `supabase/migrations/20261203010000_leave_requests.sql` di Supabase SQL Editor untuk membuat tabel pengajuan, bucket privat bukti izin (maksimal 3 MB; JPG/PNG/WEBP/PDF), dan fungsi persetujuan.
- User dapat mengajukan izin sakit/keperluan untuk satu hari mulai hari ini, dengan alasan dan bukti opsional. Pengajuan aktif hanya satu per user per tanggal.
- Admin meninjau pengajuan dari bagian **Pengajuan Izin** di dashboard. Persetujuan otomatis mencatat status `Sakit` atau `Izin` pada riwayat absensi. Jika user sudah absen masuk pada tanggal itu, persetujuan ditolak agar rekaman hadir tidak tertimpa.
- Setelah SQL dijalankan dan kode terbaru di-deploy ke Vercel, refresh aplikasi. Bukti disimpan di bucket privat dan hanya dapat dibuka oleh pemilik pengajuan atau admin melalui tautan sementara.

Dashboard admin juga memiliki **Riwayat Kehadiran Harian** dengan filter tanggal/status dan ringkasan Hadir, Izin, Sakit, serta Alpha. Alpha dihitung untuk Senin–Jumat bagi akun yang sudah terdaftar pada tanggal tersebut; akhir pekan dan hari libur nasional tidak diperhitungkan otomatis.

Admin dapat mengoreksi status Hadir, Izin, Sakit, atau Alpha pada hari kerja melalui tabel **Absensi Harian**. Setiap perubahan memerlukan alasan 5–500 karakter dan tersimpan sebagai riwayat koreksi bersama akun admin dan waktu perubahan. Koreksi status tidak mengubah waktu masuk/pulang hasil scan. Jalankan migrasi `supabase/migrations/20261203020000_attendance_status_corrections.sql` di Supabase SQL Editor sebelum menggunakan fitur ini.

Setelah migrasi `supabase/migrations/20261203030000_single_device_login.sql` dijalankan dan kode terbaru di-deploy, setiap akun user terikat ke browser yang pertama kali mendaftar atau login. Login dari browser/perangkat lain ditolak sampai admin memilih **Reset perangkat** pada **Data Peserta**. Reset juga membatalkan sesi aktif; perangkat yang login berikutnya menjadi perangkat terikat. Tabel **Absensi Harian** menampilkan label perangkat/browser yang terikat. Akun lama akan terikat saat login pertamanya setelah fitur diterapkan.

Sesi login disimpan per tab agar akun admin dan user dapat digunakan di tab terpisah. Refresh mempertahankan sesi pada tab tersebut; tab baru meminta login sendiri.

Di bagian **Kelola Akun User**, admin dapat menjadikan akun user sebagai admin. Akun yang dipromosikan harus login kembali; akun admin yang sudah dipromosikan ditampilkan sebagai admin dan tidak dapat diubah/dihapus dari daftar user.

## 2. Hubungkan repository dengan Vercel

1. Impor repository GitHub `Ghaazy/Absensi_Magang_KAI` ke Vercel.
2. Gunakan root directory repository (folder aplikasi), tanpa framework preset khusus bila Vercel meminta pilihan. File `api/index.js` menjadi endpoint `/api`; file statis seperti `index.html` disajikan dari root.
3. Tambahkan environment variables berikut di **Vercel → Project → Settings → Environment Variables** untuk Production dan Preview:

   | Nama | Nilai |
   | --- | --- |
   | `SUPABASE_URL` | Project URL Supabase |
   | `SUPABASE_SERVICE_ROLE_KEY` | service-role key Supabase |
   | `SESSION_SECRET` | nilai acak rahasia minimal 32 karakter |
   | `QR_SECRET` | nilai acak rahasia minimal 32 karakter |
   | `ADMIN_NIM` | NIM admin yang dipakai untuk login |
   | `ADMIN_PASSWORD` | password admin |

   Buat dua rahasia acak berbeda untuk `SESSION_SECRET` dan `QR_SECRET`, misalnya dengan password manager. Jangan memakai contoh atau password yang dipakai di akun lain.
4. Deploy. Sesudah environment variables diubah, jalankan redeploy dari Vercel supaya fungsi menerima nilainya.
5. Buka `https://<domain-vercel-anda>/api` dan pastikan muncul respons JSON dengan `"status":true`. Endpoint ini memeriksa environment variables serta koneksi ke tabel Supabase.
6. Uji login admin, pendaftaran/login user, pembuatan QR, absensi, dan riwayat sebelum mematikan Apps Script lama.

## 3. Migrasi data dari Google Sheets

Lakukan backup spreadsheet terlebih dahulu. Migrasi data tidak dilakukan otomatis oleh deployment. Jika ingin memulai dengan akun baru, **lewati impor tabel `users`**. Pengguna akan membuat akun baru melalui formulir **Daftar** setelah aplikasi Vercel aktif. Login admin menggunakan `ADMIN_NIM` dan `ADMIN_PASSWORD` yang diatur di Vercel.

### Tabel `attendance`

Template header tersedia di `supabase/import-templates/attendance.csv`. Isi salinan template itu dengan data dari sheet absensi. Kolomnya:

`nim,nama,tanggal,jam_masuk,jam_pulang,qr_masuk_slot,qr_pulang_slot,status`

Tanggal harus berformat `YYYY-MM-DD`; jam memakai `HH:MM:SS`. Isi kolom QR slot yang kosong sebagai nilai kosong/NULL. Riwayat lama dapat diimpor tanpa mengimpor akun lama. Jika NIM riwayat cocok dengan akun baru, riwayat itu akan tampil untuk akun tersebut; riwayat tetap tersimpan walau akun user dihapus.

Jika ingin memulai tanpa data absensi lama, lewati impor ini juga. Jika ingin menyimpan riwayat lama, isi dan impor CSV absensi saja. Di Supabase, buka **Table Editor**, pilih tabel `attendance`, lalu gunakan **Import data from CSV**. Pastikan mapping kolom benar dan jumlah baris setelah impor sesuai dengan spreadsheet.

## 4. Cutover

- Setelah pengujian berhasil, pastikan domain Vercel digunakan oleh pengguna dan uji aplikasi di browser/perangkat seluler.
- Pengguna lama tidak dipindahkan otomatis. Minta mereka membuat akun baru melalui formulir pendaftaran. Semua sesi Apps Script lama perlu login ulang.
- Simpan spreadsheet sebagai backup sampai data dan fungsi aplikasi tervalidasi. Jangan hapus deployment Apps Script sampai cutover selesai.
- Perubahan kode selanjutnya cukup di-push ke branch yang terhubung di Vercel; deployment otomatis mengikuti pengaturan Git Vercel.