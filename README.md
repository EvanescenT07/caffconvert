# CaffConvert

CaffConvert is a web application and standalone media worker for converting public YouTube, TikTok, and Instagram Story links into downloadable MP3, MP4, or image files.

Users can convert links directly in guest mode without signing in. Signing in with a `@gmail.com` or `@googlemail.com` account provides access to conversion history, instant re-downloads while files remain in temporary storage, and one-click re-conversion after expiry. Converted files expire after 30 minutes in Cloudflare R2.

The current user interface copy (`src/lib/i18n/id.ts`, `html lang="id"`) and initial changelog seed text (`src/lib/db/seed.ts`) are written in Indonesian. This README and the codebase are written in English.

## Supported Platforms and Formats

| Platform | Accepted formats | Accepted qualities | Notes |
| --- | --- | --- | --- |
| YouTube | `mp3`, `mp4` | MP3: `128k`, `192k`, `320k`; MP4: `360p`, `720p`, `1080p` | Individual videos, Shorts, embeds, and live-archive URLs (`youtu.be`, `youtube.com`, `www.youtube.com`, `m.youtube.com`, `music.youtube.com`). |
| TikTok | `mp3`, `mp4` | MP3: `128k`, `192k`; MP4: `sd`, `hd` | Prefers non-watermarked streams when available from TikTok (`tiktok.com`, `www.tiktok.com`, `m.tiktok.com`, `vt.tiktok.com`, `vm.tiktok.com`). |
| Instagram Story (Beta) | `mp4`, `image` | API accepts `mp4`: `original`, `hd`, `sd`; `image`: `original`, `orig`. Worker emits `original`. | Public active stories only (`/stories/<username>/` or `/stories/<username>/<id>` on `instagram.com`, `www.instagram.com`, `m.instagram.com`). Highlights and private or login-gated stories are rejected. If an image is requested from a video story, `ffmpeg` extracts the first frame as JPEG. |

## Key Features and Limits

- Guest conversion runs on `/` with no login requirement.
- Hybrid authentication strictly accepts `@gmail.com` and `@googlemail.com` addresses for both Google OAuth 2.0 (PKCE with `state` cookie) and email/password accounts (`node:crypto` `scrypt` with 16-byte random salt and `timingSafeEqual` verification).
- Session tokens use dual HS256 JWT HttpOnly cookies: `cc_access_token` (15-minute expiry, path `/`) and `cc_refresh_token` (7-day expiry, path `/api/auth`). Refresh tokens are SHA-256 hashed in PostgreSQL, rotated on each refresh, and all active sessions for a user are revoked if reuse of a revoked token is detected.
- `src/proxy.ts` guards `/history` and `/history/:path*`, redirecting unauthenticated requests to `/login?next=<path>&refresh=1`. `AuthContext` runs a single-flight refresh promise so concurrent refresh calls do not trigger reuse revocation.
- Metadata rate limits are tracked in memory per server process (capped at 5,000 tracked keys): 15 requests per minute for guests, 30 requests per minute for signed-in users.
- Job creation limits are enforced against PostgreSQL: 5 jobs per 10 minutes and 2 concurrent active jobs for guests; 10 jobs per 10 minutes and 3 concurrent active jobs for signed-in users.
- Default worker processing limits are 7,200 seconds (`MAX_DURATION_SEC`, 2 hours) and 524,288,000 bytes (`MAX_FILE_BYTES`, 500 MiB).
- Converted files receive a 30-minute TTL (`expiresAt`). Download JWT tokens expire after 15 minutes, and presigned Cloudflare R2 redirect URLs expire after 300 seconds.
- Light and dark themes use `next-themes` with CSS custom properties defined in `src/design-system/theme.css`. Backdrop blur (`backdrop-filter: blur(16px)`) is restricted to `.glass-layer-1` and `.glass-layer-2`.

## Architecture

CaffConvert splits into a Next.js App Router web application and a standalone Bun media worker backed by PostgreSQL and Cloudflare R2.

```text
Browser
  -> Next.js 16 App Router (Vercel, Bun 1.x)
       -> PostgreSQL via Drizzle ORM (users, refresh_tokens, conversion_jobs, platform_health, changelog_entries)
       -> Cloudflare R2 (presigned 300s GET redirect for downloads)
       -> Standalone Bun Worker (HS256 JWT, iss: caffconvert-web, aud: internal, 60s TTL)
            -> yt-dlp / ffmpeg (spawned with argv arrays, no shell interpolation)
            -> Cloudflare R2 (PUT to jobs/<jobId>/<filename>)
            -> Webhook POST /api/internal/worker-webhook (HS256 JWT, iss: caffconvert-worker, aud: internal, 60s TTL)
```

### Security Controls

- URL validation in `src/lib/security/url-validator.ts` requires HTTPS, rejects credentials and non-443 ports, blocks IP literals and `localhost`, and restricts URLs to explicit YouTube, TikTok, and Instagram Story hostnames and path shapes.
- Worker SSRF checks in `worker/src/security.ts` re-validate the URL, resolve DNS records via `node:dns/promises`, and block private, loopback, link-local, CGNAT, multicast, reserved, and IPv4-mapped IPv6 addresses.
- `worker/src/extractors/process-runner.ts` executes `yt-dlp` and `ffmpeg` via `Bun.spawn` argument arrays with a `--` delimiter before the target URL.
- Download ownership checks in `GET /api/jobs/[id]/download` require a matching signed-in session for user-owned jobs (no IP-hash fallback) and require a matching salted SHA-256 requester IP hash for guest jobs.
- Completed webhook callbacks in `POST /api/internal/worker-webhook` require a valid job-scoped `storageKey` starting with `jobs/<jobId>/`, reject path traversal segments, and never overwrite terminal statuses (`completed`, `cancelled`, `failed`, `expired`).
- Redirect sanitization (`sanitizeNextPath`) rejects protocol-relative paths, backslashes, control characters, `/api`, and `/api/*`.

## Tech Stack

Web application (`package.json`, `vercel.json`):

| Category | Packages / versions |
| --- | --- |
| Runtime & framework | Bun (`1.x` on Vercel), Next.js `^16.5.3` (App Router), React `^19.3.1`, TypeScript `^5.8.0` |
| Styling & UI | Tailwind CSS `^4.3.5`, `@tailwindcss/postcss` `^4.3.5`, Radix UI (`accordion` `^1.3.8`, `dialog` `^1.3.8`, `dropdown-menu` `^2.3.3`, `select` `^2.5.3`, `switch` `^1.4.8`, `tabs` `^1.2.8`), `@phosphor-icons/react` `^2.1.10`, `motion` `^15.1.0`, `next-themes` `^0.4.6`, `sonner` `^2.0.8`, `clsx` `^2.1.1`, `tailwind-merge` `^3.7.3` |
| Fonts | `Plus Jakarta Sans` and `JetBrains Mono` via `next/font/google` |
| Database & storage | PostgreSQL, `drizzle-orm` `^0.45.4`, `postgres` `^3.4.5`, `drizzle-kit` `^0.31.11`, `@aws-sdk/client-s3` `^3.1200.0`, `@aws-sdk/s3-request-presigner` `^3.1200.0` |
| Auth & validation | `jose` `^6.3.1`, `zod` `^4.6.7`, `node:crypto` (`scrypt`, `timingSafeEqual`, SHA-256) |
| Linting | `eslint` `^10.17.0`, `eslint-config-next` `^16.5.3` |

Standalone worker (`worker/package.json`, `worker/Dockerfile`):

| Category | Packages / versions |
| --- | --- |
| Runtime & language | Bun (`oven/bun:1-slim` Docker image), TypeScript `^5.8.0`, `@types/bun` `latest` |
| Dependencies | `@aws-sdk/client-s3` `^3.758.0`, `jose` `^6.3.1`, `zod` `^3.24.2` |
| System binaries | `ffmpeg`, `python3`, `ca-certificates`, `curl`, latest `yt-dlp` release binary |

## Repository Structure

```text
.
├── .env.example
├── .gitignore
├── README.md
├── bun.lock
├── drizzle.config.ts
├── eslint.config.mjs
├── next.config.ts
├── package.json
├── postcss.config.mjs
├── tsconfig.json
├── vercel.json
├── src/
│   ├── proxy.ts                              # Route guard for /history and /history/:path*
│   ├── app/
│   │   ├── layout.tsx                        # Root layout (lang="id", fonts, Providers, Navbar, Footer)
│   │   ├── page.tsx                          # Public converter landing page, StepLine, OperationalFaq
│   │   ├── loading.tsx
│   │   ├── error.tsx
│   │   ├── not-found.tsx
│   │   ├── login/page.tsx                    # Gmail OAuth + password login
│   │   ├── register/page.tsx                 # Gmail account registration
│   │   ├── history/page.tsx                  # Authenticated conversion history
│   │   ├── changelog/page.tsx                # Dynamic DB-backed changelog timeline
│   │   └── api/                              # 16 route files (17 HTTP endpoints)
│   │       ├── _lib/                         # auth-helpers.ts, job-helpers.ts
│   │       ├── auth/                         # google, google/callback, login, logout, me, refresh, register
│   │       ├── health/route.ts
│   │       ├── history/                      # list, [id] soft delete, [id]/redownload
│   │       ├── internal/worker-webhook/route.ts
│   │       ├── jobs/                         # create, [id] status/cancel, [id]/download
│   │       └── metadata/route.ts
│   ├── design-system/
│   │   ├── index.ts
│   │   ├── theme.css                         # Light/dark CSS variables, glass layers, Tailwind v4 theme
│   │   ├── tokens.ts                         # Color, radius, spacing, z-index, motion, blur, breakpoint tokens
│   │   ├── typography.ts                     # Plus Jakarta Sans & JetBrains Mono config
│   │   └── components/                       # BrandMark, Button, GlassCard, PlatformTabs, StatusBadge, StepLine, TextInput, ThemeSwitch
│   ├── features/
│   │   ├── auth/                             # AuthContext, AuthFormCard, UserMenu, redirect helpers
│   │   ├── converter/                        # ConverterCard, useConverter state/polling hook
│   │   ├── faq/OperationalFaq.tsx
│   │   ├── history/HistoryView.tsx
│   │   └── layout/                           # Footer, Navbar, PlatformHealthWidget, Providers
│   └── lib/
│       ├── errors.ts                         # AppError, ErrorCode union, JSON error responses
│       ├── logger.ts                         # Structured JSON logger
│       ├── utils.ts                          # cn, formatBytes, formatDuration, formatRelativeMinutes
│       ├── worker-client.ts                  # Signed HTTP client for the Bun worker
│       ├── db/                               # index.ts (postgres client), schema.ts, seed.ts
│       ├── i18n/id.ts                        # Indonesian UI copy
│       ├── security/                         # cookies.ts, jwt.ts, password.ts, rate-limit.ts, url-validator.ts
│       ├── storage/r2.ts                     # Presigned download URLs and object delete helper
│       └── types/domain.ts                   # Shared TypeScript DTOs and constants
└── worker/
    ├── .env.example
    ├── Dockerfile
    ├── bun.lock
    ├── package.json
    ├── tsconfig.json
    └── src/
        ├── index.ts                          # Bun.serve HTTP server, job queue map, graceful shutdown
        ├── logger.ts                         # Structured JSON logger
        ├── r2-upload.ts                      # R2 PUT upload, webhook retry sender, temp cleanup
        ├── security.ts                       # Worker JWT sign/verify and SSRF DNS/IP validator
        └── extractors/                       # index.ts, types.ts, process-runner.ts, youtube.ts, tiktok.ts, instagram-story.ts
```

## Web Routes

| Route | Auth | Purpose |
| --- | --- | --- |
| `/` | Public | Converter workspace (guest or signed-in), 4-step workflow guide, and operational FAQ. Supports `?url=` and `?v=` prefill params. |
| `/login` | Public | Google OAuth and email/password login for `@gmail.com` / `@googlemail.com` accounts. Handles `?refresh=1` silent refresh redirect from `/history`. |
| `/register` | Public | Email/password registration restricted to `@gmail.com` / `@googlemail.com`, plus Google OAuth option. |
| `/history` | Required (`src/proxy.ts`) | Paginated conversion history with search, platform/format filters, instant re-download, expired re-conversion, and soft delete. |
| `/changelog` | Public | Server-rendered changelog entries read from PostgreSQL (`force-dynamic`). |

## API Endpoints

### Web Application (`src/app/api/**`)

| Method | Path | Auth | Summary |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Checks database connectivity (`connected`, `unavailable`, `unconfigured`), worker config (`configured`, `unconfigured`), and `platform_health` rows. Returns `503` when DB is unavailable, otherwise `200`. |
| `POST` | `/api/metadata` | Public (rate-limited) | Validates media URL and platform status, then fetches preview metadata and format options from the worker. |
| `POST` | `/api/jobs` | Public or Session | Validates URL, platform/format/quality matrix, platform status, and DB quotas, inserts a `queued` job, dispatches to the worker, and returns `202` with `{ jobId, status }`. |
| `GET` | `/api/jobs/[id]` | Owner (session or guest IP hash) | Returns job status, progress percentage, stage, and a signed download URL while active. Lazily marks expired completed jobs as `expired`. |
| `DELETE` | `/api/jobs/[id]` | Owner (session or guest IP hash) | Marks `queued` or `processing` jobs as `cancelled` and sends a best-effort cancel request to the worker. |
| `GET` | `/api/jobs/[id]/download` | Download JWT + Owner | Verifies download JWT, expiration (`410` if expired), storage key match, and ownership, then responds with a `302` redirect to a 300-second presigned R2 GET URL. |
| `GET` | `/api/history` | Session | Returns paginated non-hidden jobs for the signed-in user (`page` default `1` max `10000`, `limit` default `20` max `50`, plus `platform`, `format`, `q` filters). The UI requests `limit=15`. |
| `DELETE` | `/api/history/[id]` | Session | Soft-deletes a user's history item by setting `isHidden = true`. |
| `POST` | `/api/history/[id]/redownload` | Session | Returns `200` with `{ mode: "instant", downloadUrl, expiresAt }` if the R2 file is still active, or `202` with `{ mode: "reconvert", jobId }` after queuing a new job. |
| `GET` | `/api/auth/google` | Public | Starts Google OAuth 2.0 PKCE flow and sets `cc_oauth_state` cookie (10-minute expiry, path `/api/auth/google`). |
| `GET` | `/api/auth/google/callback` | OAuth `state` cookie | Exchanges code, verifies Google ID token via JWKS, enforces verified `@gmail.com` / `@googlemail.com`, upserts/links user, and issues session cookies. |
| `POST` | `/api/auth/register` | Public | Creates a password-based `@gmail.com` / `@googlemail.com` account (password 8 to 128 chars; optional name 2 to 100 chars), stores `scrypt` hash, and returns `201` with session cookies. |
| `POST` | `/api/auth/login` | Public | Authenticates an email/password Gmail account and issues session cookies. Returns `409` (`GOOGLE_ACCOUNT_ONLY`) if the account has no password set. |
| `POST` | `/api/auth/logout` | Cookie | Revokes the active refresh token row in PostgreSQL and clears auth cookies. |
| `POST` | `/api/auth/refresh` | Refresh cookie | Validates and rotates `cc_refresh_token`. Detects reuse of revoked tokens and revokes all active refresh tokens for that user. |
| `GET` | `/api/auth/me` | Session | Returns the authenticated user profile (`hasGoogle`, `hasPassword`, email, name, avatar URL, timestamps). |
| `POST` | `/api/internal/worker-webhook` | Worker JWT | Receives progress, completion, failure, and cancellation callbacks from the worker. Rejects invalid `storageKey` values and ignores stale updates to terminal jobs. |

### Standalone Worker (`worker/src/index.ts`)

| Method | Path | Auth | Summary |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Returns `{ ok: true, service: "caffconvert-worker", activeJobs }`. |
| `POST` | `/extract-metadata` | Service JWT | Validates URL with SSRF checks and runs `yt-dlp --dump-single-json` (45s timeout). |
| `POST` | `/jobs` | Service JWT matching `jobId` | Validates URL, starts background conversion, and returns `202` with `{ accepted: true, jobId }`. |
| `POST` | `/jobs/:jobId/cancel` | Service JWT matching `jobId` | Aborts the active job's `AbortController`, terminating spawned processes (`SIGTERM`, then `SIGKILL` after 3s). |

## Database Schema

Defined in `src/lib/db/schema.ts` for PostgreSQL via Drizzle ORM (`drizzle.config.ts` outputs migrations to gitignored `./drizzle`):

- Enums: `platform_enum` (`youtube`, `tiktok`, `instagram_story`), `output_format_enum` (`mp3`, `mp4`, `image`), `job_status_enum` (`queued`, `processing`, `completed`, `failed`, `cancelled`, `expired`).
- `users`: UUID PK, nullable unique `google_id`, unique `email`, nullable `password_hash`, `name`, `avatar_url`, `created_at`, `last_login_at`.
- `refresh_tokens`: UUID PK, `user_id` FK (`ON DELETE CASCADE`), unique SHA-256 `token_hash`, `expires_at`, `revoked_at`, `created_at`, indexed on `(user_id, revoked_at)`.
- `conversion_jobs`: UUID PK, nullable `user_id` FK (`ON DELETE SET NULL`), `platform`, `source_url`, `source_id`, `title`, `thumbnail_url`, `duration_sec`, `output_format`, `quality`, `status`, `progress_pct` (CHECK 0 to 100), `file_size_bytes`, `storage_key`, `error_code`, `error_message`, `requester_hash`, `is_hidden`, `created_at`, `updated_at`, `expires_at`.
- `platform_health`: `platform` PK, `is_enabled`, `status`, `status_note`, `updated_at`.
- `changelog_entries`: serial PK, `version`, `title`, `summary`, `published_at`.

`src/lib/db/seed.ts` inserts initial `platform_health` rows (all three platforms enabled and operational, with a Beta note on `instagram_story`) and an initial `v1.2.0` row in `changelog_entries` idempotently.

## Environment Variables

### Web Application (`.env.example`)

| Variable | Example in `.env.example` | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | `https://caffconvert.vercel.app` | Public origin used to build the Google OAuth `redirect_uri` (`/api/auth/google/callback`). |
| `DATABASE_URL` | `postgresql://user:pass@host/caffconvert?sslmode=require` | PostgreSQL connection string (serverless poolers supported; prepared statements are disabled in `src/lib/db/index.ts`). |
| `GOOGLE_CLIENT_ID` | `""` | Google OAuth 2.0 client ID. |
| `GOOGLE_CLIENT_SECRET` | `""` | Google OAuth 2.0 client secret. |
| `JWT_ACCESS_SECRET` | `""` | HS256 secret for access token cookies (minimum 32-byte random hex). |
| `JWT_REFRESH_SECRET` | `""` | HS256 secret for refresh token cookies (minimum 32-byte random hex). |
| `WORKER_JWT_SECRET` | `""` | Shared HS256 secret for web-to-worker and worker-to-webhook JWTs (must match worker). |
| `DOWNLOAD_JWT_SECRET` | `""` | HS256 secret for signed `/api/jobs/[id]/download` tokens (minimum 32-byte random hex). |
| `IP_HASH_SALT` | `""` | Salt for SHA-256 hashing client IPs in guest job ownership and rate limiting (minimum 32-byte random hex). |
| `WORKER_BASE_URL` | `https://worker.caffconvert.example.com` | Base HTTP(S) URL of the standalone media worker. |
| `R2_ACCOUNT_ID` | `""` | Cloudflare account ID for the R2 S3-compatible endpoint. |
| `R2_ACCESS_KEY_ID` | `""` | Cloudflare R2 access key ID. |
| `R2_SECRET_ACCESS_KEY` | `""` | Cloudflare R2 secret access key. |
| `R2_BUCKET_NAME` | `caffconvert-temp` | Cloudflare R2 bucket name (must match worker). |

Use distinct random hex values for `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `WORKER_JWT_SECRET`, `DOWNLOAD_JWT_SECRET`, and `IP_HASH_SALT`.

### Standalone Worker (`worker/.env.example`)

| Variable | Example in `worker/.env.example` | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | HTTP server listen port. |
| `WORKER_JWT_SECRET` | *(empty)* | Shared HS256 secret matching the web application. |
| `WEBHOOK_URL` | `http://localhost:3000/api/internal/worker-webhook` | Full URL for job status callbacks to the web application. |
| `R2_ACCOUNT_ID` | *(empty)* | Cloudflare account ID for R2 uploads. |
| `R2_ACCESS_KEY_ID` | *(empty)* | Cloudflare R2 access key ID. |
| `R2_SECRET_ACCESS_KEY` | *(empty)* | Cloudflare R2 secret access key. |
| `R2_BUCKET_NAME` | *(empty)* | Cloudflare R2 bucket name (must match web application). |
| `MAX_DURATION_SEC` | `7200` | Maximum allowed media duration in seconds. |
| `MAX_FILE_BYTES` | `524288000` | Maximum allowed output file size in bytes. |
| `WORK_DIR` | `/tmp/caffconvert` | Scratch directory for per-job temporary files (cleaned up after each job). |

### Optional Runtime Variable

Both `src/lib/logger.ts` and `worker/src/logger.ts` also read an optional `LOG_LEVEL` variable (`debug`, `info`, `warn`, or `error`). It is not listed in `.env.example` or `worker/.env.example`.

## Local Development

### 1. Install and configure the web app

```bash
bun install
cp .env.example .env
```

Fill in the variables in `.env` (for local development set `NEXT_PUBLIC_APP_URL="http://localhost:3000"` and `WORKER_BASE_URL="http://localhost:8080"`). Bun automatically loads `.env`. On Windows CMD, use `copy .env.example .env` instead of `cp`.

### 2. Push schema and seed PostgreSQL

```bash
bun run db:push
bun run db:seed
```

Migration scripts `bun run db:generate` and `bun run db:migrate` are also defined in `package.json` using `drizzle.config.ts`.

### 3. Run the web app and checks

```bash
bun run dev
bun run lint
bun run typecheck
```

Production commands defined in `package.json`:

```bash
bun run build
bun run start
```

### 4. Run the standalone worker

Ensure `yt-dlp` and `ffmpeg` are installed and available on `PATH`, then configure and start the worker from `worker/`:

```bash
cd worker
bun install
cp .env.example .env
bun run typecheck
bun run dev
```

For production execution without watch mode, run `bun run start` inside `worker/`.

## Deployment

### Web Application on Vercel

`vercel.json` configures the project with `"framework": "nextjs"` and `"bunVersion": "1.x"`.

1. Configure all 14 environment variables from `.env.example` in Vercel project settings for Preview and Production.
2. Set `NEXT_PUBLIC_APP_URL` to the deployed origin and register `<NEXT_PUBLIC_APP_URL>/api/auth/google/callback` as an authorized redirect URI in Google Cloud Console.
3. Point `WORKER_BASE_URL` at the deployed worker container URL.
4. `src/lib/db/index.ts` configures `postgres` with `prepare: false` and `max: 5` for compatibility with serverless PostgreSQL transaction poolers.

### Media Worker with Docker

`worker/Dockerfile` builds on `oven/bun:1-slim`, installs `ffmpeg`, `python3`, `ca-certificates`, and `curl`, downloads the latest `yt-dlp` release to `/usr/local/bin/yt-dlp`, creates `/tmp/caffconvert`, runs as the non-root `bun` user on port `8080`, and defines a `/health` check (30s interval, 5s timeout, 10s start period, 3 retries).

```bash
docker build -t caffconvert-worker ./worker
docker run --env-file worker/.env -p 8080:8080 caffconvert-worker
```

In production, set `WEBHOOK_URL` to `https://<web-domain>/api/internal/worker-webhook` and keep `WORKER_JWT_SECRET` and the four R2 variables synchronized with Vercel.

## Known Setup Items and Placeholders

- Placeholder brand logo: `src/design-system/components/BrandMark.tsx` renders a geometric SVG mark (`data-placeholder="logo"`) with a TODO comment to replace it when `public/logo-caffconvert.png` is ready. No `public/` directory exists yet.
- Cloudflare R2 30-minute lifecycle rule: the application sets `expiresAt` to 30 minutes after job completion and stops serving downloads after expiry (`410` on `/api/jobs/[id]/download`), and `DELETE /api/history/[id]` only soft-deletes the database record. Actual object cleanup must be configured on the R2 bucket via a lifecycle rule expiring objects under `jobs/` after 30 minutes (or the shortest prefix expiration interval supported by the bucket).
- Production build verification pending: `bun run build` has not yet been executed against live environment variables or deployed to Vercel.
- Rate limit scope: job creation quotas persist in PostgreSQL across instances, while metadata rate limiting (`src/lib/security/rate-limit.ts`) uses an in-memory per-process map capped at 5,000 keys and resets on cold starts.
- Localization scope: user-facing copy in `src/lib/i18n/id.ts` and the seeded changelog entry in `src/lib/db/seed.ts` are currently Indonesian (`html lang="id"`).
- Thumbnail allowlist: `next.config.ts` allowlists `i.ytimg.com`, `img.youtube.com`, `*.tiktokcdn.com`, `*.tiktokcdn-us.com`, `*.muscdn.com`, `*.cdninstagram.com`, `*.fbcdn.net`, and `lh3.googleusercontent.com`; media thumbnails currently render with `unoptimized`.
- Instagram Story Beta: extraction only succeeds on public, active stories that do not require login or cookies.
