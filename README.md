<p align="center">
  <img src="./public/images/helpdesk-logo-light.png" alt="Chatflow Helpdesk" height="56">
</p>

<h1 align="center">Chatflow Helpdesk</h1>

<p align="center">
  <b>The open-source, self-hosted Help Scout alternative.</b><br>
  Shared inbox, knowledge base, SLAs, workflows and reports. No per-user pricing, no per-inbox pricing, no monthly subscription.
</p>

<p align="center">
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/ready-fire-aim/chatflow-helpdesk"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare"></a>
  <br>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License"></a>
</p>

<p align="center">
  <img src="./docs/images/conversation.png" alt="Chatflow Helpdesk conversation view: customer thread, agent reply, SLA status and customer sidebar" width="900">
</p>

---

## Why use this instead of Help Scout?

Help Scout is a good product. We used it for more than eight years. But its price grows with your team, and the money never buys you ownership. Chatflow Helpdesk gives you the same day-to-day workflow on infrastructure you control.

- **One flat cost, any team size.** Help Scout charges for every user, every month. Chatflow Helpdesk runs on your own Cloudflare account, on the Workers Paid plan ($5/month), whether you have 3 agents or 300.
- **Unlimited inboxes.** Help Scout includes 2 inboxes on Standard and charges $10/month for each extra one. Here, every brand, product or department can have its own mailbox at no extra cost.
- **No feature gates.** Advanced workflows, SLAs, all-time reporting and granular roles aren't held back for a higher tier. Every install gets everything.
- **Your data stays yours.** Conversations, customer records and attachments live in your own Cloudflare D1 database and R2 bucket. No vendor reads, trains on or prices your support history.
- **Access control on your terms.** Five built-in roles (Administrator, Team Lead, Support Agent, Knowledge Base Editor, Read-Only Analyst) and per-mailbox permissions. You decide who sees what, without upgrading to unlock it.
- **Easy to leave Help Scout.** A built-in importer moves your mailboxes, conversations, threads, notes, customers and tags over the Help Scout API.
- **Open source.** Read the code, change it, extend it. If we ever stop working on it, your helpdesk keeps running.

### What it costs as your team grows

Help Scout prices from [helpscout.com/pricing](https://www.helpscout.com/pricing) (December 2026, billed annually). The comparison uses the cheapest Help Scout plan that allows the team size.

| Team size | Help Scout (per year) | Chatflow Helpdesk (per year) | You save each year |
| :--- | :--- | :--- | :--- |
| 5 agents | $1,500 (Standard, $25/user/mo) | ~$60 | ~$1,440 |
| 10 agents | $3,000 (Standard) | ~$60 | ~$2,940 |
| 25 agents | $7,500 (Standard, max 25 users) | ~$60 | ~$7,440 |
| 50 agents | $27,000 (Plus, $45/user/mo) | ~$60 | ~$26,940 |

**Example:** a 10-person team with 4 support inboxes on Help Scout Standard pays $250/month for seats plus $20/month for the 2 extra inboxes. That's **$3,240 a year**, or **$25,920 over eight years**. The same team on Chatflow Helpdesk pays about $60 a year in Cloudflare fees.

> **The fine print.** The ~$60/year is Cloudflare's Workers Paid plan. It includes generous D1, R2 and request allowances, and very high-volume teams may pay a little more for usage beyond them. Email itself goes through your existing Google Workspace, Microsoft 365 or Zoho account, which you need with Help Scout too. Help Scout also has a Free plan (up to 5 users, 1 inbox, 100 contacts a month). Its AI agent is billed separately at $0.75 per resolution.

---

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="./docs/images/inbox.png" alt="Shared inbox"><br><sub><b>Shared inbox:</b> folders, mailboxes, tags, priorities and live SLA timers.</sub></td>
    <td width="50%"><img src="./docs/images/reports-overview.png" alt="Reports overview"><br><sub><b>Reports:</b> volume, first response, resolution time, SLA compliance and CSAT.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="./docs/images/reports-agents.png" alt="Agent performance report"><br><sub><b>Agent scorecards:</b> workload, response speed, CSAT and SLA per agent.</sub></td>
    <td width="50%"><img src="./docs/images/reports-csat.png" alt="Customer satisfaction report"><br><sub><b>Customer satisfaction:</b> rating breakdown and customer comments.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="./docs/images/workflows.png" alt="Workflow automation"><br><sub><b>Workflows:</b> unlimited rules with AND/OR conditions and a built-in simulator.</sub></td>
    <td width="50%"><img src="./docs/images/sla-policies.png" alt="SLA policies"><br><sub><b>SLA policies:</b> business-hours-aware targets with at-risk and breach escalations.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="./docs/images/knowledge-base.png" alt="Knowledge base admin"><br><sub><b>Knowledge base:</b> collections, article stats, helpful votes and search gaps.</sub></td>
    <td width="50%"><img src="./docs/images/help-center.png" alt="Public help center"><br><sub><b>Public help center:</b> a branded, searchable docs site for your customers.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="./docs/images/customers.png" alt="Customer directory"><br><sub><b>Customers and companies:</b> profiles, multiple email identities and ticket history.</sub></td>
    <td width="50%"><img src="./docs/images/helpscout-import.png" alt="Help Scout import in progress"><br><sub><b>Help Scout importer:</b> runs in the background on the server, with live progress.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="./docs/images/connect-mailbox.png" alt="Connect a mailbox dialog"><br><sub><b>Connect a mailbox:</b> Gmail/Google Workspace, Microsoft 365/Outlook or Zoho Mail.</sub></td>
    <td width="50%"><img src="./docs/images/team-invite.png" alt="Invite a team member"><br><sub><b>Team and roles:</b> invite agents, pick a role and choose exactly which mailboxes they can see.</sub></td>
  </tr>
</table>

<sub>Screenshots use a demo workspace with made-up customers. The importer, mailbox and team screenshots come from our own instance, with personal details blurred.</sub>

---

## Feature comparison with Help Scout

✅ included  ·  ⚠️ partial or different  ·  ❌ not available yet

| | Help Scout | Chatflow Helpdesk |
| :--- | :--- | :--- |
| **Pricing** | | |
| Pricing model | Per user, per month ($25 / $45 / $75 on annual billing) | Free and open source. You pay Cloudflare (~$5/mo) |
| Users | Capped by plan (25 on Standard, 50 on Plus) | Unlimited (you set your own seat limit) |
| Inboxes | 2 / 5 / 10 included, then $10/mo each | Unlimited (default cap of 10 per workspace, which you can raise) |
| Hosting | Managed by Help Scout | Self-hosted on your Cloudflare account |
| Data location and ownership | Help Scout's servers | Your D1 database and R2 bucket |
| Source code | Closed | Open, so you can modify it |
| **Inbox and conversations** | | |
| Shared inbox, assignment, statuses, tags | ✅ | ✅ |
| Internal notes with @mentions | ✅ | ✅ |
| Saved replies | ✅ | ✅ Unlimited |
| Collision detection (who's viewing or typing) | ✅ | ✅ |
| Merge conversations, CC/BCC, attachments | ✅ | ✅ |
| Scheduled send (send later) | ✅ | ✅ |
| Snooze | ✅ | ❌ Not yet |
| Saved views and search | ✅ | ✅ |
| Connect your existing mailboxes | ✅ | ✅ Gmail, Microsoft 365 and Zoho via OAuth, 2-way over HTTPS APIs |
| **Automation and SLAs** | | |
| Workflows (rules, conditions, actions) | ✅ 150 basic on Standard, advanced from Plus | ✅ Unlimited, with a built-in simulator to test rules |
| SLA policies and business hours | ⚠️ 1 basic SLA on Standard, more on Plus and Pro | ✅ Unlimited, with breach alerts |
| Round-robin and advanced routing | ✅ Plus and Pro | ⚠️ Auto-assignment on reply. No round-robin yet |
| **Customers** | | |
| Customer profiles and conversation history | ✅ | ✅ |
| Companies, custom properties, merging customers | ✅ | ✅ |
| **Knowledge base** | | |
| Public help center | ✅ Docs (1–5 sites by plan, then $20/mo each) | ✅ Branded help center with collections, revision history and search analytics |
| **Reporting** | | |
| Built-in reports | ✅ (2 years of history on Standard, all-time on Plus) | ✅ All-time: overview, volume heatmap, agents, mailboxes, SLA, CSAT, CSV export |
| CSAT surveys | ✅ | ✅ |
| **Team and security** | | |
| Roles and permissions | ✅ Advanced permissions | ✅ 5 built-in roles and per-mailbox access |
| Multiple workspaces/brands in one install | ⚠️ Separate inboxes, or separate accounts | ✅ |
| Audit logs | Not listed on the pricing page | ✅ |
| SSO / SAML | ✅ Add-on, or included on Pro | ⚠️ Google sign-in only. No SAML yet |
| HIPAA | ✅ Add-on, or included on Pro | ⚠️ Your responsibility as the host |
| **Channels and extras** | | |
| Live chat widget (Beacon) | ✅ | ❌ |
| SMS, WhatsApp, Instagram, Messenger | ✅ | ❌ |
| AI features (AI Answers, drafts, summaries) | ✅ ($0.75 per AI resolution) | ❌ |
| Native mobile apps | ✅ iOS and Android | ❌ In progress |
| Integrations marketplace (Salesforce, HubSpot, Jira…) | ✅ | ❌ Not yet. The code is yours to extend |
| Migration | — | ✅ One-click Help Scout importer |

### Where Help Scout is still the better choice

We'd rather be honest than win a checklist:

- **You need live chat, SMS or social channels today.** Chatflow Helpdesk is email-first for now.
- **You want AI to answer tickets for you.** Help Scout's AI features are mature. Ours don't exist yet.
- **You don't want to run anything yourself.** Self-hosting means you own updates, backups and uptime. Cloudflare does most of the heavy lifting, but it's still your deployment.
- **You need vendor certifications** (HIPAA BAA, SOC 2 reports from your helpdesk vendor) or SAML SSO.

If your support happens mostly over email and per-user pricing is starting to hurt, this is built for you.

---

## Why we built it

We run support for a portfolio of WordPress and WooCommerce products, and for more than eight years that support ran on Help Scout. It served us well. Over those years the bill grew steadily, and it was never because the product got better for us. It grew because the team did.

**The problem.** Each new agent meant another monthly seat. Each new product line needed its own inbox, which meant another add-on. Giving someone limited access, like a contractor who only handles one product or a teammate who only needs to read reports, meant working around plan rules instead of setting a permission. Eight years of our customer history sat in a system we rented and couldn't change.

**What changed.** We've been shipping software for over a decade, and AI has fundamentally changed how fast we can build it. Rebuilding a helpdesk used to be a multi-year project. Now it was something a small team could take on.

**How it evolved.**
1. **Parity first.** We rebuilt the parts we used every day: the shared inbox, assignment, internal notes, saved replies and collision detection. Our agents had to be able to switch without retraining.
2. **Bring the history with us.** We built the Help Scout importer so we could move all of our conversations, customers and tags rather than start from zero.
3. **Fix what always bothered us.** Unlimited inboxes, one install for several brands, per-mailbox permissions, and SLAs and workflows without tier limits.
4. **Make it cheap to run.** We moved the whole stack onto Cloudflare (Workers, D1, R2 and Cron), so there's no server, no Docker and no external database to babysit, and anyone can deploy it with one click.

**What it gave us.**
- **Cost:** our helpdesk went from a per-seat subscription to a flat infrastructure bill of a few dollars a month.
- **Control:** our support history lives in our own database, and we decide who can access each mailbox.
- **Flexibility:** when we need a feature, we build it the same week instead of filing a request and waiting.

We're releasing it as open source because we're clearly not the only team paying a growing per-seat bill for a tool they've outgrown. This is the first of several tools we're rebuilding this way.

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

- **Unified Shared Inbox**: Conversation threading, CC/BCC, rich attachments, internal notes with `@mentions`, scheduled send, merge, spam/trash, saved replies, and collision presence detection.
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

---

## License

[MIT](./LICENSE) © Ready Fire Aim. Use it, change it, self-host it, build on it.
