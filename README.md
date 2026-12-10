# Supabase Health Monitor

A secure, production-ready web application for centrally managing multiple Supabase free-tier projects across multiple Supabase accounts, executing lightweight read-only connectivity queries, tracking response times and execution history, and automating scheduled monitoring via GitHub Actions.

---

## Architecture Overview

- **Framework**: Next.js (App Router) + TypeScript + Tailwind CSS
- **Charts & UI**: Recharts, Lucide Icons, custom accessible shadcn/ui primitives
- **Application Database**: Dedicated Supabase PostgreSQL project accessed strictly server-side via `SUPABASE_SERVICE_ROLE_KEY` (Row Level Security enabled; anonymous and authenticated PostgREST roles have zero privileges)
- **Authentication**: Custom passwordless administrator authentication combining:
  - 6-digit single-use Email OTP via Resend (`5-minute` expiry, `5` attempts max, `60s` cooldown, persistent rate limiting)
  - Mandatory TOTP authenticator enrollment & verification (`otpauth`) with replay prevention and single-use hashed recovery codes
  - Server-side opaque HTTP-only sessions (`SameSite`, `Secure`, `Partitioned` on HTTPS) and session-bound CSRF validation
- **Credential Encryption**: AES-256-GCM with unique random 12-byte IVs, auth-tag verification, and HKDF domain-separated keys derived from `ENCRYPTION_KEY`
- **Monitoring Engine**: Executes non-destructive zero-row read-only queries (`select('*', { count: 'exact' }).limit(0)`) across connection tests, manual runs ("Run All Checks"), and scheduled GitHub Actions runs against an existing table in each project (including automatic **Application Database** self-monitoring) and stores each observed table record count in PostgreSQL for dashboard, history, and daily email summaries
- **Automated Scheduling & Daily Summary**: Built-in 60-second in-process ticker (on persistent Node.js servers) plus GitHub Actions polling every 15 minutes at off-peak slots (`3,18,33,48 * * * *` UTC) and `GET`/`POST /api/monitor/run` support so project checks and daily overall summary email reports (`RESEND_FROM_ReportEMAIL`) dispatch cleanly at the exact times configured by the administrator in **Settings**

---

## 1. Local Installation

```bash
git clone <your-private-repo-url>
cd supabase-health-monitor
npm install
```

Copy `.env.example` to `.env.local`:

```bash
cp .env.example .env.local
```

Run tests, typechecks, and local development server:

```bash
npm run test
npm run typecheck
npm run lint
npm run dev
```

Open `http://localhost:3000`.

---

## 2. Application Supabase Database Creation

1. Sign in to [Supabase](https://supabase.com) and create a dedicated project for this application (for example, `supabase-health-monitor-db`).
2. Wait for provisioning to complete.
3. Navigate to **Project Settings -> Data API** to copy the **Project URL** (`SUPABASE_URL`).
4. Navigate to **Project Settings -> API Keys** to copy the **service_role** secret (`SUPABASE_SERVICE_ROLE_KEY`). Never expose this key to the browser.

---

## 3. SQL Schema Execution

Execute `supabase/schema.sql` **only against your application's own Supabase database**:

1. Open your Application Supabase project -> **SQL Editor**.
2. Copy the entire contents of `supabase/schema.sql`.
3. Paste and click **Run**.

This creates:
- `supabase_accounts`
- `supabase_projects`
- `scheduler_runs`
- `monitoring_logs`
- `admin_security`
- `otp_challenges`
- `admin_sessions`
- `app_settings`

All tables have Row Level Security enabled with privileges revoked from `anon` and `authenticated`. **Never execute `supabase/schema.sql` on external monitored projects.**

---

## 4. Resend Sender Verification

1. Create an account at [Resend.com](https://resend.com).
2. Add and verify your sending domain (recommended) or configure a verified sender email address.
3. Generate an API key with sending permissions (`RESEND_API_KEY`).
4. Set `RESEND_FROM_EMAIL` to your verified sender (e.g. `Supabase Monitor <noreply@yourdomain.com>`).

---

## 5. Encryption Key & Secret Generation

Generate cryptographically secure values for `ENCRYPTION_KEY` (base64-encoded 32 bytes) and `CRON_SECRET`:

```bash
# Generate ENCRYPTION_KEY (Base64 32 bytes)
openssl rand -base64 32

# Or using Node.js:
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"

# Generate CRON_SECRET (Hex 32 bytes)
openssl rand -hex 32
```

---

## 6. Environment Variable Configuration

Only these environment variables are used:

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL` | Application Supabase project HTTPS URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-side service role key for the application database |
| `RESEND_API_KEY` | Resend API key for administrator email OTP and daily report delivery |
| `RESEND_FROM_EMAIL` | Verified Resend sender email address for OTP emails |
| `RESEND_FROM_ReportEMAIL` | Verified Resend sender email address for daily overall summary reports (defaults to `RESEND_FROM_EMAIL` if omitted) |
| `ADMIN_EMAIL` | Single authorized administrator email address |
| `ENCRYPTION_KEY` | Base64-encoded 32-byte master key for AES-256-GCM and HKDF |
| `CRON_SECRET` | Bearer secret authenticating `POST /api/monitor/run` |

Never commit `.env`, `.env.local`, or real secrets to GitHub.

---

## 7. GitHub Repository Setup

1. Create a **private** GitHub repository (recommended because GitHub automatically disables scheduled workflows in inactive public repositories after 60 days).
2. Push your code to the repository:

```bash
git init
git add .
git commit -m "Initial commit: Supabase Health Monitor"
git branch -M main
git remote add origin <your-private-repo-url>
git push -u origin main
```

---

## 8. Vercel Deployment

1. Import your private GitHub repository in [Vercel](https://vercel.com/new).
2. Keep the default Next.js framework preset.
3. Under **Environment Variables**, configure all 7 variables listed in Section 6 for Production (and Preview if desired).
4. Click **Deploy**.
5. Note your deployed production URL (for example, `https://supabase-health-monitor.vercel.app`).

---

## 9. GitHub Actions Secrets and Variables Configuration

In your private GitHub repository, go to **Settings -> Secrets and variables -> Actions**:

1. **Variables** -> **New repository variable**:
   - Name: `MONITOR_ENDPOINT`
   - Value: `https://<your-vercel-domain>/api/monitor/run`
2. **Secrets** -> **New repository secret**:
   - Name: `CRON_SECRET`
   - Value: Exact same `CRON_SECRET` configured in Vercel

The workflow `.github/workflows/supabase-monitor.yml` runs every 15 minutes at off-peak minutes (`3,18,33,48 * * * *` UTC) in `auto` mode (with automatic retries) so the backend executes tasks at the exact timings configured in **Settings**:
- **Monitoring Check Time** (default `02:00` in configured timezone): Executes health checks for projects due on their selected frequency.
- **Daily Summary Report Time** (default `08:00` in configured timezone): Sends the daily overall summary report email to `ADMIN_EMAIL` via `RESEND_FROM_ReportEMAIL`.

For zero-delay exact-to-the-minute firing on serverless hosts like Vercel (bypassing GitHub free-runner queue delays), you can optionally trigger `GET` or `POST https://<your-domain>/api/monitor/run` from an external cron scheduler with `Authorization: Bearer <CRON_SECRET>`. It also supports manual execution via **Actions -> Supabase Health Monitor -> Run workflow**.

---

## 10. First Administrator Login & TOTP Enrollment

1. Visit `/login` on your deployed app.
2. Enter your configured `ADMIN_EMAIL` and click **Send Verification Code**.
3. Copy the 6-digit code sent by Resend and verify it within 5 minutes.
4. On first login, scan the generated QR code using Google Authenticator, Microsoft Authenticator, or Authy (or copy the manual setup key).
5. Enter the 6-digit authenticator code to activate TOTP.
6. Save the 8 single-use recovery codes displayed immediately after enrollment.

Every future login requires both Email OTP and TOTP verification.

---

## 11. Registering Supabase Accounts & Projects

1. Open **Supabase Accounts** and add each Supabase account email you own (organizational metadata only).
2. Open **Projects** and note that **Application Database** is automatically registered as a system-managed self-monitoring entry.
3. Click **Add Project** to register an external Supabase project:
   - Select the linked account.
   - Enter the HTTPS Supabase URL (`https://<project-ref>.supabase.co`).
   - Enter the **public anon key** (preferred).
   - Enter an **existing table name** readable under the project's RLS policies.
   - Click **Test Connection** to verify read-only access before saving.

---

## 12. Selecting an Existing Monitoring Table

- Choose a lightweight existing table (e.g., `profiles`, `settings`, `posts`, or a public reference table) that allows `SELECT` queries for the `anon` role.
- This monitor never creates tables, functions, triggers, or extensions in external monitored databases and never inserts, updates, or deletes rows.
- If all tables in a project enforce strict RLS blocking `anon`, you can optionally supply the project's service role key and check **Enable service role fallback only when anon query is blocked by RLS**.

---

## 13. Testing Automated Monitoring

1. In GitHub, open **Actions -> Supabase Health Monitor -> Run workflow**.
2. Verify the job completes with HTTP `200`.
3. Open the **Scheduler** and **Execution History** pages in the application to inspect observed run results.

> **Important Note:** Periodic queries reduce database inactivity windows, but do not guarantee protection against Supabase free-tier inactivity pausing. Use **Daily** monitoring frequency for projects requiring frequent activity.

---

## 14. Troubleshooting Common Failures

- **`Authentication Failed` (`401` / `PGRST301`)**: Verify the project URL and public anon key match the target project's **Project Settings -> API Keys**.
- **`Permission Denied` (`403` / `42501`)**: The table's Row Level Security policy blocks `anon` reads. Either select a table with a `SELECT` policy for `anon` or explicitly enable the optional service role fallback.
- **`Configuration Error` (`404` / `PGRST205`)**: The configured `monitoring_table` does not exist in the `public` schema or PostgREST schema cache. Update the table name in **Projects -> Edit**.
- **`Unreachable`**: Network timeout, rate limiting, or upstream Supabase API downtime. Check timeout settings under **Settings**.
- **`Possibly Paused`**: Response specifically indicates project pausing (`HTTP 540` or paused message). See Section 15 below.
- **`HTTP 503` on GitHub Actions**: Check whether your **Application Database** itself became unavailable or paused.

---

## 15. Restoring a Paused Supabase Project

If a monitored project or the **Application Database** itself pauses on the Supabase Free tier:

1. Log into the [Supabase Dashboard](https://supabase.com/dashboard).
2. Open the paused project.
3. Click **Restore project** and wait a few minutes for PostgreSQL and PostgREST services to restart.
4. Once restored, click **Run Health Check** on the project (or **Run All Now** on the **Scheduler** page) to confirm recovery.

---

## 16. Credential Rotation and Encryption Key Backup

- **Back up `ENCRYPTION_KEY`** in a secure password manager or secrets vault. If `ENCRYPTION_KEY` is lost, previously encrypted project API keys and TOTP secrets cannot be decrypted and must be re-entered.
- **Rotating monitored project keys**: Open **Projects -> Edit**, paste the new anon or service role key, test the connection, and save.
- **Rotating `CRON_SECRET`**: Update `CRON_SECRET` in both Vercel Environment Variables and GitHub Actions Secrets simultaneously.
- **Rotating Recovery Codes**: Use **Settings -> Regenerate Recovery Codes** (requires a fresh 6-digit TOTP code).
