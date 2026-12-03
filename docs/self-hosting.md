# Self-Hosting HelpDesk on Cloudflare

This guide walks you through deploying, configuring, and maintaining your own **HelpDesk (Cloudflare Self-Hosted Edition)** using Cloudflare's 1-click deployment workflow.

No terminal, no Docker, no external PostgreSQL server, and no external object storage account are required.

> **Cloudflare Plan Requirement:** Because the full Next.js 15 + OpenNext bundle is ~3.2 MiB gzipped (slightly above Cloudflare Workers Free's 3 MiB compressed limit), deploy on the **Cloudflare Workers Paid plan (\$5/month, 10 MiB Worker limit)**, which also includes generous D1, R2, and Cron allowances.

---

## 1. One-Click Deploy

1. Click the **Deploy to Cloudflare** button in [README.md](../README.md).
2. Connect your GitHub account when prompted — Cloudflare creates a copy of the repository under your account and links Cloudflare Workers Builds to it.
3. On Cloudflare's configuration screen:
   - **Bindings (`DB` & `FILES`)**: Provisioned automatically by Cloudflare from `wrangler.jsonc`. You do not need to create a D1 database or R2 bucket manually.
   - **`HELPDESK_SETUP_PASSWORD`**: Choose a temporary password (at least 12 characters). This locks the `/first-run` browser wizard so nobody else can claim your instance before you do.
   - **`RESEND_API_KEY`** *(optional — leave blank if using Gmail/Outlook/Zoho OAuth)*: Once you connect a support mailbox, invites and password resets send through it automatically; only set this if you want a separate Resend sender.
4. Click **Create and Deploy**.
5. Cloudflare runs `npm run deploy` (`scripts/deploy.ts`), which automatically:
   - Runs `wrangler d1 migrations apply DB --remote` to create all 76 tables in your D1 database.
   - Compiles the Next.js 15 app with `@opennextjs/cloudflare`.
   - Deploys the Worker, static assets, and `*/2 * * * *` Cron Trigger.
   - Generates cryptographically random `AUTH_SECRET` and `ENCRYPTION_MASTER_KEY` secrets on the first deploy and preserves them on all future redeploys.

---

## 2. First-Run Setup Wizard (`/first-run`)

1. Once the deploy finishes, click your new `*.workers.dev` URL.
2. Because your database has zero users yet, HelpDesk redirects you straight to **`/first-run`**.
3. Enter:
   - Your **`HELPDESK_SETUP_PASSWORD`**
   - Your **Workspace Name** (e.g., `Acme Support`)
   - Your **Administrator Name**, **Email**, and **Password**
4. Click **Launch Self-Hosted HelpDesk**.
5. HelpDesk seeds built-in RBAC roles, creates your workspace, default `General Support` team, and signs you straight into **`/inbox`**.

> **Security Note:** As soon as the first administrator account is created, `/first-run` and `/api/setup/first-run` permanently lock (`409 Conflict`). You may optionally remove `HELPDESK_SETUP_PASSWORD` from Cloudflare Worker Secrets afterward.

---

## 3. Custom Domain Setup

1. In the **Cloudflare Dashboard**, open **Workers & Pages → `helpdesk` → Settings → Domains & Routes**.
2. Click **Add → Custom Domain** and enter your domain (e.g., `support.yourdomain.com`).
3. *(Optional)* Set `NEXT_PUBLIC_APP_URL="https://support.yourdomain.com"` under **Settings → Variables and Secrets** so links inside outbound emails always use your custom domain.

---

## 4. Transactional Email (Invites, Password Resets & Alerts)

**No extra email service is required** once you connect a support mailbox (Section 5):
- **Automatic Default (Connected Mailbox):** As soon as you connect a **Gmail**, **Microsoft 365 / Outlook**, or **Zoho Mail** OAuth mailbox in **Settings → Mailboxes**, HelpDesk automatically sends team invitations, password reset links, and agent notifications through that mailbox over HTTPS REST APIs.
- **Optional Override (Resend):** Because Cloudflare Workers block raw TCP SMTP (ports 25/465/587), if you want system emails to come from a separate dedicated `noreply@` address (or work before any mailbox is connected), you can optionally add `RESEND_API_KEY` and `RESEND_FROM` under **Workers & Pages → `helpdesk` → Settings → Variables and Secrets**.

---

## 5. Connecting Shared Mailboxes (OAuth)

HelpDesk connects to customer email providers over HTTPS REST APIs (no raw IMAP/SMTP required). Configure any provider(s) you use in **Cloudflare Worker Variables & Secrets**:

### Gmail / Google Workspace
- Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`
- Authorized Redirect URIs in Google Cloud Console:
  - `https://<your-domain>/api/mailboxes/callback/google`
  - `https://<your-domain>/api/auth/google/callback` *(for Google Sign-In)*
- *(Optional real-time push)* Set `GOOGLE_PUBSUB_TOPIC` and `GOOGLE_PUBSUB_VERIFICATION_TOKEN`

### Microsoft 365 / Outlook
- Set `MICROSOFT_MAILBOX_CLIENT_ID`, `MICROSOFT_MAILBOX_CLIENT_SECRET`, and `MICROSOFT_MAILBOX_TENANT_ID` (default: `common`)
- Authorized Redirect URI in Entra ID / Azure Portal:
  - `https://<your-domain>/api/mailboxes/callback/microsoft`

### Zoho Mail
- Set `ZOHO_MAILBOX_CLIENT_ID`, `ZOHO_MAILBOX_CLIENT_SECRET`, and `ZOHO_ACCOUNTS_BASE_URL` (e.g. `https://accounts.zoho.com`, `.eu`, `.in`, `.com.au`)
- Authorized Redirect URI in Zoho API Console:
  - `https://<your-domain>/api/mailboxes/callback/zoho`

After saving secrets, connect mailboxes directly from **Settings → Mailboxes** inside HelpDesk.

---

## 6. Updating Your Self-Hosted Instance

Because Cloudflare Workers Builds is connected to your GitHub fork:

1. Pull upstream updates into your GitHub fork (using GitHub's **Sync fork** button).
2. Cloudflare automatically triggers a new build and runs `npm run deploy`.
3. `scripts/deploy.ts` applies any new D1 migrations safely and preserves your existing `AUTH_SECRET` and `ENCRYPTION_MASTER_KEY` secrets.

---

## 7. Local Development & Testing

```bash
# 1. Install dependencies
npm install

# 2. Copy local secrets template
cp .env.example .dev.vars

# 3. Apply D1 SQLite migrations locally
npm run db:migrate:local

# 4. Build and run inside Cloudflare Workers local runtime (workerd)
npm run preview
```

### Useful Scripts
- `npm run db:generate` — Generate a new Drizzle SQLite migration in `src/db/d1-migrations/`
- `npm run db:migrate:local` — Apply migrations to local Wrangler D1 SQLite
- `npm run db:migrate:remote` — Apply migrations to remote production Cloudflare D1
- `npm run typecheck` — TypeScript check (`tsc --noEmit`)
- `npm run build:cf` — Compile OpenNext Cloudflare Worker bundle
- `npm run deploy` — Full migration + build + deploy + persistent secret check
