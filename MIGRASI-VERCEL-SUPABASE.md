# Migrasi backend ke Vercel + Supabase

Perubahan ini menggantikan API Apps Script dan Google Sheets. Frontend memanggil `/api`; endpoint server mengakses Supabase dengan service-role key yang hanya tersedia di server Vercel.

## 1. Siapkan Supabase

1. Buat project baru di [Supabase](https://supabase.com/).
2. Buka **SQL Editor**, lalu jalankan isi `supabase/migrations/20261203000000_initial_schema.sql`.
3. Simpan **Project URL** dan **service_role key** dari **Project Settings → API**. Jangan masukkan service-role key ke kode frontend, commit, atau chat.
4. Migrasikan data akun dan absensi setelah tabel dibuat. Panduan format data ada di bagian **Migrasi data** di bawah.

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

Lakukan backup spreadsheet terlebih dahulu. Migrasi data tidak dilakukan otomatis oleh deployment.

### Tabel `users`

Siapkan CSV dengan kolom berikut, menggunakan nama kolom database:

`nim,nama,email,divisi,password_hash,tanggal_daftar,role,must_change_password,session_version`

- Salin nilai NIM, nama, email, divisi, tanggal daftar, role, dan status ganti password dari sheet pengguna.
- Isi `password_hash` dengan nilai dari kolom **Password Hash** (kolom ini mungkin tersembunyi di Google Sheets). Hash lama `sha256$...` tetap dapat dipakai untuk login pertama dan akan diperkuat otomatis setelah login.
- Format `tanggal_daftar` sebagai ISO 8601 dengan zona waktu, misalnya `2025-01-30T10:15:00+07:00`; jika tidak tersedia, isi waktu saat ini.
- Jangan ekspor/unggah kolom sandi yang berisi teks biasa. Jika sebuah akun hanya memiliki sandi biasa tanpa hash, reset sandinya sesudah migrasi.
- Isi kolom yang kosong: `email`/`divisi` dengan teks kosong, `role` dengan `user`, `must_change_password` dengan `false`, dan `session_version` dengan `0`.
- Jangan impor akun admin lama sebagai user. Login admin baru menggunakan `ADMIN_NIM` dan `ADMIN_PASSWORD` di Vercel.

### Tabel `attendance`

Siapkan CSV dengan kolom:

`nim,nama,tanggal,jam_masuk,jam_pulang,qr_masuk_slot,qr_pulang_slot,status`

Tanggal harus berformat `YYYY-MM-DD`; jam memakai `HH:MM:SS`. Isi kolom QR slot yang kosong sebagai nilai kosong/NULL. Impor riwayat absensi terlebih dahulu, lalu akun, atau pastikan nilai NIM akun konsisten. Riwayat tetap tersimpan walau akun user dihapus.

Di Supabase, buka **Table Editor**, pilih tabel yang sesuai, lalu gunakan **Import data from CSV**. Pastikan mapping kolom benar dan jumlah baris setelah impor sesuai dengan spreadsheet.

## 4. Cutover

- Setelah pengujian berhasil, pastikan domain Vercel digunakan oleh pengguna dan uji aplikasi di browser/perangkat seluler.
- Semua pengguna perlu login ulang karena token sesi Apps Script tidak dapat digunakan oleh backend baru.
- Simpan spreadsheet sebagai backup sampai data dan fungsi aplikasi tervalidasi. Jangan hapus deployment Apps Script sampai cutover selesai.
- Perubahan kode selanjutnya cukup di-push ke branch yang terhubung di Vercel; deployment otomatis mengikuti pengaturan Git Vercel.
