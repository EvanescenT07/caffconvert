# CaffConvert

Single-screen web media converter and downloader for public **YouTube** (MP3/MP4), **TikTok** (MP3/MP4), and **Instagram Story Beta** (MP4/image) links. Built without pop-up ads, with light/dark theme switching, optional authentication restricted to `@gmail.com` / `@googlemail.com`, conversion history, and automatic 30-minute temporary file expiry.

## Architecture

CaffConvert is split into two Vercel-deployable services so media extraction and muxing stay isolated from the web app:

1. **Web App & API Gateway (Vercel, Bun Runtime):** Next.js 16 (App Router, strict TypeScript), Tailwind CSS v4, Radix UI, Motion (`motion/react`), Phosphor Icons, `jose` (JWT), and **Prisma ORM 7** (`@prisma/adapter-pg` + `pg`) backed by **Prisma Postgres**. Dispatches worker jobs inside Next.js `after()` (`maxDuration = 300`) so clients receive an immediate `202` response while the serverless worker runs to completion.
2. **Media Worker Service (`worker/`, Python 3.12 + FastAPI on Vercel Fluid Compute):** HTTP API powered by `yt-dlp[default]` (includes `yt-dlp-ejs`), `nodejs-wheel` (Node.js bundled inside `site-packages/nodejs_wheel/bin/node` for YouTube EJS challenges), `imageio-ffmpeg`, `boto3`, `PyJWT`, and `httpx`. Uploads finished files to **Cloudflare R2** and sends throttled progress and terminal status updates to `/api/internal/worker-webhook` signed with a Service JWT (`HS256`).

Access modes:

- **Guest (no login required):** Convert and download public YouTube, TikTok, and Instagram Story links directly.
- **Authenticated user (optional, `@gmail.com` / `@googlemail.com` only):** Sign in with Google OAuth 2.0 or email/password on `/login` and `/register` to access `/history` with instant re-download (while files are active) or automatic reconversion (after expiry).

## Directory Structure

```text
caffconvert/
├── prisma.config.ts               # Prisma ORM 7 CLI config (schema, migrations, seed)
├── prisma/
│   └── schema.prisma              # User, RefreshToken, ConversionJob, PlatformHealth, ChangelogEntry
├── vercel.json                    # Bun Runtime 1.x configuration for Vercel
├── next.config.ts                 # Next.js config and thumbnail remotePatterns
├── .env.example                   # Environment variable template (placeholders only)
├── src/
│   ├── generated/prisma/          # Generated Prisma Client output (gitignored)
│   ├── design-system/             # Tokens, theme.css, typography, UI primitives (includes MotionReveal.tsx)
│   ├── lib/
│   │   ├── db/                    # Lazy Prisma singleton (index.ts) and idempotent seed.ts
│   │   ├── security/              # JWT (jose), scrypt password hashing, cookies, URL validator, rate limits
│   │   ├── storage/r2.ts          # Cloudflare R2 presigned URLs and object cleanup
│   │   ├── worker-client.ts       # HTTP client to the Media Worker using Service JWT
│   │   ├── i18n/id.ts             # Indonesian UI copy dictionary
│   │   └── types/domain.ts        # Shared API, UI, and webhook types
│   ├── features/                  # Converter, history, auth, FAQ, and layout (includes PageTransition.tsx)
│   ├── proxy.ts                   # Next.js 16 proxy protecting /history
│   └── app/                       # App Router pages, icon.svg, apple-icon.tsx, and /api/** route handlers
└── worker/                        # Isolated Python 3.12 + FastAPI Media Worker (Vercel Fluid Compute)
    ├── .python-version            # Python 3.12 pin
    ├── pyproject.toml             # PEP 621 project config and Vercel entrypoint
    ├── requirements.txt           # pip-compatible dependency list
    ├── vercel.json                # Fluid Compute config (maxDuration: 300)
    ├── .env.example               # Worker environment variable template
    └── app/
        ├── main.py                # FastAPI app (/health, /extract-metadata, /jobs, /jobs/{id}/cancel)
        ├── security.py            # PyJWT Service JWT verification/signing and anti-SSRF checks
        ├── storage.py             # boto3 R2 uploads, webhook sender, /tmp stale cleanup
        ├── logger.py              # Structured JSON logger
        └── extractors/            # base.py, youtube.py, tiktok.py, instagram_story.py
```

## Local Setup

### Prerequisites

- **Bun** >= 1.2 (tested on Bun 1.4.4)
- **Python** 3.12 (for `worker/`)
- **Node.js** >= 20 (optional, for running CLI tools directly)
- **PostgreSQL** or **Prisma Postgres** database
- **Cloudflare R2** bucket (optional for local UI checks, required for real file uploads and downloads)

### 1. Install Dependencies & Create `.env`

```bash
bun install
cp .env.example .env
```

`bun install` runs the `postinstall` script (`prisma generate`) automatically and outputs the client to `src/generated/prisma/`.

### 2. Generate the 5 Required Secrets

Generate five separate random hex strings (at least 32 bytes each) for `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `WORKER_JWT_SECRET`, `DOWNLOAD_JWT_SECRET`, and `IP_HASH_SALT`:

```bash
# Using Bun
bun -e "console.log(crypto.getRandomValues(new Uint8Array(32)).toHex())"

# Using Node.js
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# Using OpenSSL
openssl rand -hex 32
```

Set the exact same `WORKER_JWT_SECRET` value in both the root `.env` and `worker/.env`.

### 3. Configure Google OAuth 2.0

1. In Google Cloud Console, create an OAuth 2.0 Client ID of type **Web application**.
2. Register the authorized redirect URIs:
   - Local: `http://localhost:3000/api/auth/google/callback`
   - Production: `https://<your-domain>/api/auth/google/callback`
3. Copy the client ID and secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env`.

### 4. Configure Cloudflare R2

1. Create an R2 bucket (for example, `caff-convert`).
2. Add an **Object Lifecycle Rule** deleting objects after **1 day** as a storage safety net. The application and JWT layer already enforce a **30-minute** active download TTL (`expiresAt`) and stop issuing download links after 30 minutes.
3. Create an R2 API token with read/write access to that bucket, then set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_BUCKET_NAME` in both root `.env` and `worker/.env`.

### 5. Sync the Database (Prisma ORM 7)

Make sure `PRISMA_DATABASE_URL` or `POSTGRES_URL` points to a direct PostgreSQL connection string for CLI commands:

```bash
bun run db:generate     # Generate Prisma Client into src/generated/prisma
bun run db:push         # Push schema to a development database
bun run db:seed         # Seed platform_health rows and the initial changelog entry
bun run db:studio       # Open Prisma Studio (optional)
```

For migration-based production workflows:

```bash
bun run db:migrate:dev  # Create and apply a migration during development
bun run db:migrate      # Apply committed migrations (prisma migrate deploy)
```

Note: add an SQL constraint `CHECK (progress_pct BETWEEN 0 AND 100)` on `conversion_jobs` in the initial migration if you want progress bounds enforced at the database level in addition to Zod validation.

### 6. Run the Web App

```bash
bun run dev
```

Open `http://localhost:3000`. Static verification commands:

```bash
bun run typecheck
bun run lint
```

### 7. Run the Python FastAPI Media Worker (`worker/`)

```bash
cd worker
cp .env.example .env
python -m venv .venv
# Windows CMD:
.venv\Scripts\activate.bat
# macOS / Linux:
# source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8080
```

`imageio-ffmpeg` bundles an `ffmpeg` binary and `nodejs-wheel` bundles Node.js inside `site-packages/nodejs_wheel/bin/node` for `yt-dlp[default]` (`yt-dlp-ejs`) YouTube challenge solving, so no separate system-level installs are needed.

### `WORKER_BASE_URL` and `WEBHOOK_URL`

- **`WORKER_BASE_URL` (root `.env` and web Vercel project):** Base URL of the FastAPI Media Worker service. `src/lib/worker-client.ts` appends `/extract-metadata`, `/jobs`, and `/jobs/:id/cancel` and signs every request with `Authorization: Bearer <service_jwt>` using `WORKER_JWT_SECRET`. Set it to `http://127.0.0.1:8080` locally, or to your deployed HTTPS worker URL on Vercel.
- **`WEBHOOK_URL` (`worker/.env` and worker Vercel project):** Callback URL where the worker posts progress and terminal status updates (`<NEXT_PUBLIC_APP_URL>/api/internal/worker-webhook`), signed with `WORKER_JWT_SECRET`.

## Deploying to Vercel (Two Projects from One Repository)

Deploy the repository as **two separate Vercel projects**:

1. **Web App project (Root Directory: `./`):**
   - `vercel.json` configures `"bunVersion": "1.x"` and `"framework": "nextjs"`.
   - Attach **Prisma Postgres** or set `PRISMA_DATABASE_URL`, `DATABASE_URL_POOLED`, and `POSTGRES_URL`.
   - Add the remaining root environment variables from `.env.example`, setting `NEXT_PUBLIC_APP_URL` to the web app URL and `WORKER_BASE_URL` to the deployed worker HTTPS URL.
2. **Media Worker project (Root Directory: `worker`):**
   - Select the **FastAPI** application preset. `worker/pyproject.toml` specifies `entrypoint = "app.main:app"` and `worker/vercel.json` enables Fluid Compute with `maxDuration: 300`.
   - Set `VERCEL_SUPPORT_LARGE_FUNCTIONS=1` in the worker project environment variables. It is recommended because `nodejs-wheel`, `imageio-ffmpeg`, `boto3`, and `yt-dlp[default]` together can approach or exceed the standard 500 MB Python bundle limit.
   - Configure `WORKER_JWT_SECRET` (must match the web app exactly), `WEBHOOK_URL` (`https://<web-domain>/api/internal/worker-webhook`), and `R2_*` variables (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`).
   - Optional: set `YTDLP_COOKIES_B64` (base64-encoded Netscape `cookies.txt`), `YTDLP_PROXY` (outbound proxy URL), and `YTDLP_PLAYER_CLIENTS` (comma-separated YouTube clients such as `tv,mweb,web`) to mitigate datacenter IP bot checks on YouTube or Instagram.
3. After running database migrations (`bun run db:migrate` or `bun run db:push`) and seeding (`bun run db:seed`), verify `/api/health` on the web app and `/health` on the worker.

## Serverless Limits & Trade-offs

- **Ephemeral `/tmp` storage:** Vercel serverless functions provide a fixed **500 MB** `/tmp` directory (cannot be expanded to 2 GB). The worker enforces smart size limits per format:
  - `MAX_FILE_BYTES=367001600` (**350 MB**) for single-stream direct downloads such as TikTok MP4 and Instagram Story.
  - `MAX_MUXED_FILE_BYTES=246415360` (**235 MB**) for muxed or transcoded outputs such as YouTube MP4/MP3 and TikTok MP3, keeping ~2x peak temporary disk usage safely under 500 MB.
  - Files exceeding the active limit, or hitting `ENOSPC` (`No space left on device`) during download/muxing, map cleanly to `FILE_TOO_LARGE` (`422`).
- **Duration limit:** `MAX_DURATION_SEC` defaults to **0** (no artificial duration cap in the worker). Real processing time is bounded only by the Vercel function execution limit (`300s` on Fluid Compute Hobby).
- **Datacenter IP restrictions:** Platforms such as YouTube and Instagram may challenge datacenter IPs. Providing `YTDLP_COOKIES_B64` can help reduce bot-check failures without storing plaintext cookies in the repository.
- **Cross-instance cancellation:** Because serverless invocations may land on different instances, the worker checks the `ignored: true` field returned by `/api/internal/worker-webhook` during progress updates and cleans up uploaded R2 objects if a job was cancelled before completion.

## Security & Rate Limits

- **Hybrid Gmail-only authentication:** Both Google OAuth 2.0 and manual registration/login enforce `@gmail.com` / `@googlemail.com`. Passwords are hashed with `node:crypto` `scrypt` plus a 16-byte random salt and verified with `timingSafeEqual`.
- **Dual JWT with rotation:** Access tokens (`15m`, `Path=/`) and refresh tokens (`7d`, `Path=/api/auth`) are stored in `HttpOnly; SameSite=Lax` cookies (`Secure` in production). Reusing a revoked refresh token revokes all active sessions for that user.
- **Anti-SSRF:** URL validation restricts requests to `https:` on allowlisted YouTube, TikTok, and Instagram hostnames. The worker resolves DNS via `socket.getaddrinfo` and blocks private, loopback, link-local, multicast, reserved, unspecified, CGNAT (`100.64.0.0/10`), and IPv4-mapped IPv6 addresses.
- **Rate limits:** Guests are limited to 15 metadata checks/min, 5 conversions/10 min, and 2 concurrent active jobs. Authenticated Gmail users are limited to 30 metadata checks/min, 10 conversions/10 min, and 3 concurrent active jobs.
- **File retention:** App and download JWT lifetimes enforce a 30-minute window (`expiresAt`), issuing download tokens (`15m`) that redirect to R2 presigned URLs (`300s`), backed by a 1-day R2 bucket lifecycle cleanup rule.

## License

Copyright CaffConvert. Use only for public media you have permission or the legal right to save.
