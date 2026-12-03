# HelpDesk — Self-Hosted Cloudflare Edition

A full-featured, Help Scout-inspired shared inbox, customer directory, knowledge base, SLA & automation engine, and analytics platform — built to run **100% natively on Cloudflare** with zero external databases, zero VPS servers, and zero CLI setup.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/ready-fire-aim/chatflow-helpdesk)

---

## Architecture (100% Cloudflare Native)

| Layer | Cloudflare Service | Purpose |
| :--- | :--- | :--- |
| **Web & API** | **Cloudflare Workers** (`@opennextjs/cloudflare`) | Runs the full Next.js 15 App Router UI & API routes at the edge |
| **Database** | **Cloudflare D1** (`DB` binding) | Single auto-provisioned SQLite database (76 tables, Drizzle ORM) |
| **Attachments & Avatars** | **Cloudflare R2** (`FILES` binding) | Private object storage served via HMAC-signed URLs |
| **Background Jobs** | **Cloudflare Cron Triggers** (`*/2 * * * *`) + D1 Queue | Inbound mailbox sync, SLA breach checks, CSAT surveys, workflows, notifications |
| **Transactional Email** | **Connected OAuth Mailbox** *(or optional Resend HTTPS)* | Team invites, password reset links, and agent notifications |
| **Shared Mailboxes** | **Gmail, Microsoft 365 / Outlook, Zoho Mail OAuth** | Full 2-way customer email over HTTPS REST APIs (AES-256-GCM encrypted tokens) |

---

## Features Included

- **Unified Shared Inbox**: Conversation threading, CC/BCC, rich attachments, internal notes with `@mentions`, snooze, scheduled send, merge, spam/trash, saved replies, and collision presence detection.
- **Multi-Provider OAuth Mailboxes**: Connect **Google / Gmail**, **Microsoft 365 / Outlook**, and **Zoho Mail** shared mailboxes.
- **Customer & Company Directory**: Profiles, multiple email addresses, conversation history, custom properties, and customer merging.
- **Automation Workflows & SLA Engine**: Rule-based triggers/conditions/actions, business-hours schedules, SLA compliance tracking, and breach alerts.
- **Public Knowledge Base**: Branded help center (`/help/[slug]`), collections, articles, revision history, search analytics, and helpfulness feedback.
- **Analytics & Reporting**: Overview KPIs, hourly volume heatmap, agent scorecards, mailbox comparison, SLA compliance, and CSAT reports.
- **Help Scout Importer**: Guided migration tool to import mailboxes, conversations, customers, tags, and teams from Help Scout.
- **Browser First-Run Wizard (`/first-run`)**: Guided admin & workspace initialization protected by `HELPDESK_SETUP_PASSWORD` and permanently locked once initialized.

---

## 1-Click Deployment

1. Click the **Deploy to Cloudflare** button above.
2. Sign in to Cloudflare and authorize GitHub (Cloudflare forks this repo into your GitHub account).
3. Enter a strong **`HELPDESK_SETUP_PASSWORD`** on the deploy form (Cloudflare automatically creates your D1 database and R2 bucket — no IDs or CLI commands needed).
4. Wait ~2 minutes for Cloudflare Workers Builds to run `npm run deploy`:
   - Applies all D1 SQLite migrations automatically.
   - Builds and deploys the Next.js Worker + Cron Triggers.
   - Auto-generates and persists `AUTH_SECRET` and `ENCRYPTION_MASTER_KEY`.
5. Open your new `*.workers.dev` URL — you will be redirected automatically to **`/first-run`** to create your workspace and Administrator account!

See **[docs/self-hosting.md](./docs/self-hosting.md)** for custom domains, Resend email setup, Gmail/Outlook/Zoho OAuth configuration, local development, and upgrading.

---

## Local Development

```bash
npm install
cp .env.example .dev.vars
npm run db:migrate:local
npm run preview
```

Then visit `http://localhost:8787` (or `npm run dev` on `http://localhost:3000`).
