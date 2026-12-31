# CaffConvert

Konverter dan pengunduh media web satu layar untuk tautan publik **YouTube** (MP3/MP4), **TikTok** (MP3/MP4), dan **Instagram Story Beta** (MP4/gambar). Dirancang tanpa iklan pop-up, dengan tema terang/gelap dinamis, autentikasi opsional khusus `@gmail.com` / `@googlemail.com`, riwayat konversi, dan penghapusan otomatis file sementara setelah 30 menit.

## Arsitektur

CaffConvert dipisah menjadi dua layanan agar pemrosesan media tidak menabrak batas ukuran respons atau waktu eksekusi Vercel Functions:

1. **Web App & API Gateway (Vercel, Bun Runtime):** Next.js 16 (App Router, TypeScript strict), Tailwind CSS v4, Radix UI, Motion, Phosphor Icons, `jose` (JWT), dan **Prisma ORM 7** (`@prisma/adapter-pg` + `pg`) ke **Prisma Postgres**.
2. **Media Worker Service (`worker/`, Bun + Docker):** Server HTTP ringan yang menjalankan `yt-dlp` dan `ffmpeg` melalui array argumen `Bun.spawn`, mengunggah hasil sementara ke **Cloudflare R2**, lalu mengirim status progres ke `/api/internal/worker-webhook` memakai Service JWT (`HS256`).

Alur akses pengguna:

- **Tamu (tanpa login):** langsung memakai konverter untuk YouTube, TikTok, dan Instagram Story publik.
- **Pengguna terautentikasi (opsional, khusus `@gmail.com` / `@googlemail.com`):** login via Google OAuth 2.0 atau email/kata sandi di `/login` dan `/register` untuk membuka `/history` dan unduh ulang instan atau konversi ulang otomatis.

## Struktur Direktori

```text
caffconvert/
├── prisma.config.ts           # Konfigurasi Prisma ORM 7 (schema, migrations, seed)
├── prisma/
│   └── schema.prisma          # Model User, RefreshToken, ConversionJob, PlatformHealth, ChangelogEntry
├── vercel.json                # Konfigurasi Bun Runtime 1.x di Vercel
├── next.config.ts             # Konfigurasi Next.js dan remotePatterns thumbnail
├── .env.example               # Template environment variables (tanpa nilai rahasia)
├── src/
│   ├── generated/prisma/      # Output prisma generate (tidak dilacak Git)
│   ├── design-system/         # Token warna, theme.css, typography, dan primitif UI
│   ├── lib/
│   │   ├── db/                # Lazy Prisma singleton (index.ts) dan seed.ts
│   │   ├── security/          # JWT (jose), scrypt password, cookies, URL validator, rate limit
│   │   ├── storage/r2.ts      # Presigned URL dan penghapusan objek Cloudflare R2
│   │   ├── worker-client.ts   # HTTP client ke Media Worker dengan Service JWT
│   │   ├── i18n/id.ts         # Kamus teks antarmuka Bahasa Indonesia
│   │   └── types/domain.ts    # Tipe bersama API, UI, dan webhook
│   ├── features/              # Modul converter, history, auth, faq, layout
│   ├── proxy.ts               # Proteksi rute /history (Next.js 16 proxy)
│   └── app/                   # Halaman App Router dan route handler /api/**
└── worker/                    # Service Media Worker terpisah (Bun + Docker + yt-dlp + ffmpeg)
```

## Setup Lokal

### Prasyarat

- **Bun** >= 1.2 (proyek diuji pada Bun 1.4.4)
- **Node.js** >= 20 (opsional, untuk perintah CLI/Prisma/ESLint)
- Database **PostgreSQL** atau **Prisma Postgres**
- Bucket **Cloudflare R2** (opsional untuk pengujian UI lokal, wajib untuk unggah/unduh file nyata)
- **Docker** (atau `yt-dlp` + `ffmpeg` lokal) untuk menjalankan `worker/`

### 1. Instal Dependensi & Siapkan `.env`

```bash
bun install
cp .env.example .env
```

`bun install` otomatis menjalankan `postinstall` (`prisma generate`) dan menghasilkan client di `src/generated/prisma/`.

### 2. Generate 5 Secret Wajib

Buat lima string hex acak terpisah (minimal 32 byte) untuk `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `WORKER_JWT_SECRET`, `DOWNLOAD_JWT_SECRET`, dan `IP_HASH_SALT`:

```bash
# Menggunakan Bun
bun -e "console.log(crypto.getRandomValues(new Uint8Array(32)).toHex())"

# Menggunakan Node.js
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# Menggunakan OpenSSL
openssl rand -hex 32
```

Samakan nilai `WORKER_JWT_SECRET` di `.env` root dan di `worker/.env`.

### 3. Konfigurasi Google OAuth 2.0

1. Buka Google Cloud Console, buat OAuth 2.0 Client ID tipe **Web application**.
2. Daftarkan authorized redirect URI:
   - Lokal: `http://localhost:3000/api/auth/google/callback`
   - Produksi: `https://<domain-anda>/api/auth/google/callback`
3. Isi `GOOGLE_CLIENT_ID` dan `GOOGLE_CLIENT_SECRET` di `.env`.

### 4. Konfigurasi Cloudflare R2

1. Buat bucket R2 (contoh: `caff-convert`).
2. Tambahkan **Object Lifecycle Rule** untuk menghapus objek secara otomatis setelah selesai dipakai (selaras masa simpan 30 menit).
3. Buat API Token R2 dengan izin baca/tulis pada bucket tersebut, lalu isi `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, dan `R2_BUCKET_NAME`.

### 5. Sinkronisasi Database (Prisma ORM 7)

Pastikan `PRISMA_DATABASE_URL` atau `POSTGRES_URL` sudah mengarah ke koneksi PostgreSQL langsung untuk operasi CLI:

```bash
bun run db:generate     # Generate Prisma Client ke src/generated/prisma
bun run db:push         # Sinkronkan schema ke database pengembangan
bun run db:seed         # Isi platform_health dan entri changelog awal
bun run db:studio       # Buka Prisma Studio (opsional)
```

Untuk alur produksi berbasis migrasi:

```bash
bun run db:migrate:dev  # Buat migrasi baru saat pengembangan
bun run db:migrate      # Jalankan migrasi terdeploy (prisma migrate deploy)
```

Catatan: tambahkan constraint SQL `CHECK (progress_pct BETWEEN 0 AND 100)` pada tabel `conversion_jobs` di migrasi awal agar validasi progres juga terjaga di level database.

### 6. Jalankan Web App

```bash
bun run dev
```

Aplikasi berjalan di `http://localhost:3000`. Pemeriksaan statis:

```bash
bun run typecheck
bun run lint
```

### 7. Jalankan Media Worker (`worker/`)

```bash
cd worker
cp .env.example .env
bun install
bun run dev
```

Atau bangun dan jalankan dengan Docker (sudah menyertakan `yt-dlp` dan `ffmpeg`):

```bash
cd worker
docker build -t caffconvert-worker .
docker run --rm -p 8080:8080 --env-file .env caffconvert-worker
```

Pastikan `WORKER_BASE_URL` di root mengarah ke worker (`http://127.0.0.1:8080` saat lokal), dan `WEBHOOK_URL` di `worker/.env` mengarah ke `<NEXT_PUBLIC_APP_URL>/api/internal/worker-webhook`.

## Deploy ke Vercel

1. Hubungkan repositori ke Vercel. `vercel.json` sudah menetapkan `"bunVersion": "1.x"` dan `"framework": "nextjs"`.
2. Hubungkan integrasi **Prisma Postgres** atau isi `PRISMA_DATABASE_URL`, `DATABASE_URL_POOLED`, dan `POSTGRES_URL` di Environment Variables Vercel.
3. Isi seluruh variabel lain sesuai `.env.example` (set `NEXT_PUBLIC_APP_URL` ke domain produksi Vercel, dan `WORKER_BASE_URL` ke URL HTTPS worker yang di-host di VPS, Railway, atau Fly.io).
4. Setelah migrasi database dijalankan (`bun run db:migrate` atau `bun run db:push`) dan seed terisi (`bun run db:seed`), verifikasi endpoint `/api/health`.

## Keamanan & Batas Operasional

- **Autentikasi hybrid khusus Gmail:** Google OAuth 2.0 dan registrasi/login manual memvalidasi pola `@gmail.com` / `@googlemail.com`. Kata sandi disimpan dengan `node:crypto` `scrypt` + salt 16 byte dan dibandingkan memakai `timingSafeEqual`.
- **Dual JWT & rotasi:** Access Token (`15m`, `Path=/`) dan Refresh Token (`7d`, `Path=/api/auth`) disimpan sebagai cookie `HttpOnly; SameSite=Lax` (`Secure` di produksi). Pemakaian ulang Refresh Token yang sudah dicabut memicu pencabutan seluruh sesi pengguna.
- **Anti-SSRF & anti-command injection:** Validasi URL hanya mengizinkan `https:` pada hostname YouTube, TikTok, dan Instagram yang didaftarkan. Worker memblokir resolusi DNS ke IP privat/loopback/link-local/CGNAT/reserved dan menjalankan `yt-dlp`/`ffmpeg` tanpa shell.
- **Batas permintaan:** Tamu dibatasi 15 cek metadata/menit, 5 konversi/10 menit, dan 2 job aktif; pengguna Gmail mendapat 30 cek metadata/menit, 10 konversi/10 menit, dan 3 job aktif.
- **Masa simpan file:** objek di Cloudflare R2 ditujukan untuk masa simpan 30 menit dan diunduh lewat Download JWT (`15m`) yang diarahkan ke presigned URL (`300s`).

## Lisensi

Hak cipta CaffConvert. Gunakan hanya untuk konten publik yang Anda miliki izin atau hak untuk menyimpannya.
