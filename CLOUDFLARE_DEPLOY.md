# HelpDesk — Local Testing & Live 1-Click Cloudflare Deployment Guide

This guide covers everything needed to **test every flow locally** and **deploy live on Cloudflare via 1-Click Deploy** (`Support Platform — Self-Hosted Cloudflare Edition`).

---

## Part 1: Testing Locally (`http://localhost:8787` or `:3000`)

### 1. Create Local Secrets Files

Create your local environment file in the project root (`chatflow-helpdesk/`):
- `.dev.vars` — used by Cloudflare Workers runtime (`wrangler dev`)
- `.env.local` — optional, used by Next.js hot-reload (`npm run dev`)

```powershell
cp .env.example .dev.vars
```

Minimal `.dev.vars` for local testing:

```env
HELPDESK_SETUP_PASSWORD="change-me-before-deploy"
AUTH_SECRET="dev-auth-secret-change-in-production-32-bytes-minimum-key"
ENCRYPTION_MASTER_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

# Optional — Google Sign-In & Gmail Mailbox OAuth
GOOGLE_CLIENT_ID=""
GOOGLE_CLIENT_SECRET=""
GOOGLE_MAILBOX_CLIENT_ID=""
GOOGLE_MAILBOX_CLIENT_SECRET=""
# Leave GOOGLE_MAILBOX_REDIRECT_URI unset to auto-detect http://localhost:8787 (or :3000)

# Optional — System Emails (otherwise uses your connected Gmail/Outlook/Zoho mailbox)
RESEND_API_KEY=""
RESEND_FROM="HelpDesk <onboarding@resend.dev>"
```

---

### 2. Local Commands

Open a terminal inside the project directory (`chatflow-helpdesk`):

#### A. Full Cloudflare Workers Local Test (Recommended — Workers + D1 + R2 + Cron)
```powershell
cd chatflow-helpdesk
npm install

# 1. Apply D1 SQLite migrations locally (only needed first time or after resetting DB)
npm run db:migrate:local

# 2. Build the Cloudflare Worker bundle + start Wrangler with Cron test endpoint
npm run build:cf
npx wrangler dev --test-scheduled
```
- Open **`http://localhost:8787`**
- Trigger the `*/2 * * * *` Cron job manually from a second terminal:
  ```powershell
  Invoke-WebRequest http://localhost:8787/__scheduled
  ```

#### B. Fast Next.js Hot-Reload Mode (while editing UI/API code)
```powershell
cd chatflow-helpdesk
npm run dev
```
- Open **`http://localhost:3000`**

#### C. Reset Local Database & R2 Files (re-test `/first-run` from scratch)
```powershell
cd chatflow-helpdesk
Remove-Item -Recurse -Force .wrangler\state
npm run db:migrate:local
```

---

### 3. Google Cloud OAuth Redirect URIs (for Local Testing)

In **Google Cloud Console → APIs & Services → Credentials → OAuth 2.0 Client**:
Add these Authorized Redirect URIs:

| Feature | Local (`wrangler dev`) | Local (`next dev`) |
| :--- | :--- | :--- |
| **Google Sign-In / Sign-Up** | `http://localhost:8787/api/auth/google/callback` | `http://localhost:3000/api/auth/google/callback` |
| **Gmail Mailbox Connect** | `http://localhost:8787/api/mailboxes/callback/google` | `http://localhost:3000/api/mailboxes/callback/google` |

---

### 4. End-to-End Local Flow Test Checklist

1. **First-Run Setup (`/first-run`)**
   - Open `http://localhost:8787/` → redirects automatically to `/first-run`.
   - Enter `HELPDESK_SETUP_PASSWORD` (`change-me-before-deploy`), Workspace Name, Admin Name, Email, and Password → signs in to `/inbox`.
   - Revisit `/first-run` → permanently locked (`409` on POST, redirects to `/login`).
2. **Auth Flows**
   - Sign out → sign back in on `/login` with email + password or Google Sign-In.
   - With `RESEND_API_KEY` set, test `/forgot-password` → `/reset-password`.
3. **Gmail Sync & Shared Inbox (`/inbox`, `/settings?tab=mailboxes`)**
   - Connect Gmail in **Settings → Mailboxes** → approve OAuth → verify initial sync imports existing emails into `/inbox`.
   - Test reply, internal note (`@mention`), attachment upload (stored in local R2), tag, priority, snooze, merge, and folder counts.
   - Open `/inbox` in a second tab to verify live D1 outbox polling updates.
4. **Search, KB, Workflows, SLA, Reports & Health**
   - **Search (`/search`)**: Filter by keyword, `tag:`, and `email:`.
   - **Knowledge Base (`/knowledge-base`)**: Create collection + published article → test `/help/<workspace-slug>` + Helpful feedback.
   - **Workflows (`/workflows`) & SLA (`/sla`)**: Create a rule and policy, then inspect `/reports` KPIs and heatmap.
   - **Health & Cron**: Visit `http://localhost:8787/api/health` and trigger `Invoke-WebRequest http://localhost:8787/__scheduled`.

---

## Part 2: Live 1-Click Deployment on Cloudflare

### 1. Push Code to GitHub (One-Time)

Initialize Git inside your project folder and push to GitHub:

```powershell
cd chatflow-helpdesk
git init
git add .
git commit -m "Initial Cloudflare self-hosted HelpDesk"
git branch -M main
git remote add origin https://github.com/ready-fire-aim/chatflow-helpdesk.git
git push -u origin main
```

The Deploy button in `README.md` points to your repository URL:

```markdown
[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/ready-fire-aim/chatflow-helpdesk)
```

> Never commit `.dev.vars` or `.env.local` — both are already listed in `.gitignore`.

---

### 2. Cloudflare Account Requirements (Before Clicking Deploy)

On the Cloudflare account that clicks **Deploy to Cloudflare**:
1. **Cloudflare Workers Paid plan (\$5/month):** The compiled Worker bundle is ~`3.16 MiB` gzipped (over Workers Free's 3 MiB limit, well inside Paid's 10 MiB limit).
2. **R2 Object Storage enabled** in the Cloudflare Dashboard (R2 includes a free tier up to 10 GB/month, but requires activating R2 once in the dashboard).

---

### 3. Clicking the 1-Click Deploy Button

1. Click **Deploy to Cloudflare** in your GitHub `README.md`.
2. Authorize Cloudflare with GitHub and fill in the deploy form:
   - **`HELPDESK_SETUP_PASSWORD`**: Set a strong one-time setup password (12+ chars).
   - **`RESEND_API_KEY`** *(optional)*: Leave blank or paste your Resend key (`re_...`) for invites & password resets.
   - **`DB` (D1 Database)** and **`FILES` (R2 Bucket)**: Cloudflare creates both automatically.
3. Click **Create and Deploy**. Cloudflare automatically runs `npm run deploy` (`scripts/deploy.ts`), which:
   - Applies all 76 D1 SQLite migrations (`wrangler d1 migrations apply DB --remote`)
   - Builds the Next.js OpenNext bundle (`opennextjs-cloudflare build`)
   - Deploys the Worker, static assets, and `*/2 * * * *` Cron Trigger (`wrangler deploy`)
   - Auto-generates and persists `AUTH_SECRET` and `ENCRYPTION_MASTER_KEY` (preserving them across future updates)
4. Open your live `https://<worker>.workers.dev` URL → complete **`/first-run`** with your `HELPDESK_SETUP_PASSWORD`.

---

## Part 3: Live Environment Variables Reference

Add optional integrations anytime in **Cloudflare Dashboard → Workers & Pages → `helpdesk` → Settings → Variables and Secrets** (or `wrangler secret put <NAME>`):

### Auto-Handled / Built-In Variables
| Variable | Source | Purpose |
| :--- | :--- | :--- |
| `DB` | Auto-provisioned D1 Binding | SQLite database (76 tables) |
| `FILES` | Auto-provisioned R2 Binding | Attachments & avatars object storage |
| `HELPDESK_SETUP_PASSWORD` | Set on 1-click deploy form | Protects `/first-run` until first Admin is created |
| `AUTH_SECRET` | Auto-generated by `scripts/deploy.ts` | Signs HTTP-only session cookies (preserved across redeploys) |
| `ENCRYPTION_MASTER_KEY` | Auto-generated by `scripts/deploy.ts` | AES-256-GCM encryption for OAuth mailbox tokens (preserved across redeploys) |
| `NEXT_PUBLIC_APP_NAME` | `wrangler.jsonc` (`"HelpDesk"`) | Brand name shown in emails & UI |
| `STORAGE_PROVIDER` | `wrangler.jsonc` (`"r2"`) | Routes file uploads/downloads to Cloudflare R2 |
| `RESEND_FROM` | `wrangler.jsonc` | Default sender address for system emails |

### Optional Production Integrations
| Variable | When Needed | Example / Notes |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_APP_URL` | Custom domain / canonical email links | `https://support.yourdomain.com` |
| `RESEND_API_KEY` | Team invites, password resets, notifications | `re_...` from resend.com (also update `RESEND_FROM`) |
| `GOOGLE_CLIENT_ID` | Google Sign-In & Gmail Mailboxes | Google Cloud OAuth Client ID |
| `GOOGLE_CLIENT_SECRET` | Google Sign-In & Gmail Mailboxes | Google Cloud OAuth Client Secret |
| `GOOGLE_MAILBOX_CLIENT_ID` | Optional separate OAuth app for Gmail | Falls back to `GOOGLE_CLIENT_ID` if unset |
| `GOOGLE_MAILBOX_CLIENT_SECRET` | Optional separate OAuth app for Gmail | Falls back to `GOOGLE_CLIENT_SECRET` if unset |
| `GOOGLE_MAILBOX_REDIRECT_URI` | Optional fixed callback override | Auto-uses `<origin>/api/mailboxes/callback/google` when unset |
| `GOOGLE_PUBSUB_TOPIC` | Optional instant Gmail push webhooks | `projects/<gcp-project>/topics/<topic>` |
| `GOOGLE_PUBSUB_VERIFICATION_TOKEN` | Optional Gmail Pub/Sub webhook secret | Shared token checked on `/api/webhooks/google/pubsub` |
| `MICROSOFT_MAILBOX_CLIENT_ID` | Microsoft 365 / Outlook mailboxes | Azure Entra ID Application (Client) ID |
| `MICROSOFT_MAILBOX_CLIENT_SECRET` | Microsoft 365 / Outlook mailboxes | Azure Entra ID Client Secret |
| `MICROSOFT_MAILBOX_TENANT_ID` | Microsoft 365 / Outlook mailboxes | `common` (default) or your Tenant ID |
| `MICROSOFT_MAILBOX_REDIRECT_URI` | Optional fixed callback override | Auto-uses `<origin>/api/mailboxes/callback/microsoft` when unset |
| `MICROSOFT_WEBHOOK_CLIENT_STATE` | Optional MS Graph webhook verification | Shared secret checked on `/api/webhooks/microsoft/graph` |
| `ZOHO_MAILBOX_CLIENT_ID` | Zoho Mail mailboxes | Zoho API Console Client ID |
| `ZOHO_MAILBOX_CLIENT_SECRET` | Zoho Mail mailboxes | Zoho API Console Client Secret |
| `ZOHO_ACCOUNTS_BASE_URL` | Zoho data center region | `https://accounts.zoho.com` (or `.eu`, `.in`, `.com.au`) |
| `ZOHO_MAILBOX_REDIRECT_URI` | Optional fixed callback override | Auto-uses `<origin>/api/mailboxes/callback/zoho` when unset |

---

### Live OAuth Redirect URIs to Register (Replace `https://support.yourdomain.com` with your live `*.workers.dev` or custom domain)

- **Google Sign-In:** `https://support.yourdomain.com/api/auth/google/callback`
- **Google / Gmail Mailbox:** `https://support.yourdomain.com/api/mailboxes/callback/google`
- **Microsoft / Outlook Mailbox:** `https://support.yourdomain.com/api/mailboxes/callback/microsoft`
- **Zoho Mail Mailbox:** `https://support.yourdomain.com/api/mailboxes/callback/zoho`

---

### Important Architectural Note on Outbound Email
Cloudflare Workers do not allow outbound raw TCP SMTP connections (ports 25, 465, or 587).
- **Customer support & system emails** (replies, team invites, password resets, and notifications) send & receive natively over **HTTPS REST APIs** through your connected **Gmail, Microsoft 365 / Outlook, or Zoho Mail** OAuth mailbox — no extra third-party email account required.
- **`RESEND_API_KEY` + `RESEND_FROM`** are optional overrides if you prefer sending system emails from a separate dedicated address.
