# EUROTECH — Visa, Consular & Global Mobility Platform

EUROTECH is an enterprise multi-portal platform for managing multi-country visa applications, dynamic consular questionnaires and document requirements, biometric appointment scheduling, multi-currency financial settlement, and compliance auditing.

The system is architected as a modular full-stack monorepo serving four distinct operational portals over a unified MySQL database: Individual Applicants (B2C), Tour Operators (B2B), Corporate Mobility HR Teams (B2B), and Internal Consular Administrators.

## Contents

- [Platform Portals and Capabilities](#platform-portals-and-capabilities)
- [Architecture and Repository Layout](#architecture-and-repository-layout)
- [Technology Stack](#technology-stack)
- [API Reference Overview](#api-reference-overview)
- [Background Cron Workers](#background-cron-workers)
- [Security, Access Control and Compliance](#security-access-control-and-compliance)
- [Local Development Setup](#local-development-setup)
- [Docker Deployment](#docker-deployment)
- [Testing and CI/CD](#testing-and-cicd)

---

## Platform Portals and Capabilities

### 1. Individual Client Portal (`/client`)

Designed for individual citizens and family groups applying for short-stay Schengen or long-stay national visas.

- **Unified 5-Step Application Wizard (`/individual/wizard`):** Country, visa type, and visa purpose selection driven by live VCMS configurations; dynamic service packages and add-on selection; primary applicant and co-applicant roster management; real-time open biometric appointment booking; and transparent fee breakdown with promo code support and instant settlement (Wallet, Online Card, or Bank Wire).
- **Dynamic VCMS Application Workspace:** Renders country- and purpose-specific questionnaires with conditional field visibility rules and mandatory/optional document checklists per applicant.
- **Immutable Package Snapshots:** Once a dossier is paid, its pricing package snapshot is locked; post-payment modifications are restricted to upward package upgrades and incremental add-on services.
- **Additional Document Requests:** Applicants receive and fulfill exceptional ad-hoc document requests issued by consular officers directly from their document workspace.
- **Document Center, Tracking and Official Exports:** Secure file upload with SHA-256 verification, real-time status timeline, official PDF generation (Harmonized 37-Point Schengen Form, Dossier Summary Certificate, Appointment Confirmation), and a GDPR Privacy Center supporting data export and erasure requests.

### 2. Tour Operator Portal (`/agent`)

Designed for B2B travel agencies managing multi-traveler tour groups and agency commissions.

- **Group Batch Management (`/agent/groups`):** Create and manage multi-traveler groups (`GroupBatch`) via the 5-step wizard (`/agent/create-group`), add or remove travelers dynamically, and track per-traveler VCMS form completion and mandatory document coverage.
- **Traveler Self-Fill Flow (`/agent/applicant-fill`):** Shareable traveler-scoped links enabling tourists to complete their own VCMS questionnaires and upload supporting documents directly into the group dossier.
- **Group Biometric Scheduling (`/agent/appointments`):** Capacity-aware group appointment booking and live reschedule notifications.
- **Agency Wallet and Tiered Commissions (`/agent/finance`):** Automated commission calculation across agency tiers (`BRONZE`, `SILVER`, `GOLD`) based on trailing 30-day passenger volume, proforma invoices, wallet settlement, and bank payout requests.

### 3. Corporate Mobility Portal (`/corporate`)

Designed for enterprise HR and global mobility teams coordinating employee business travel and relocation.

- **Employee Delegation Batches (`/corporate/batches`):** Batch creation (`/corporate/create-batch`), per-employee VCMS form and document tracking, and unified group appointment management (`/corporate/appointments`).
- **Employee Directory and Passport Radar (`/corporate/employees`):** Central registry of corporate employees with department/cost-center metadata, visa history records, and automated passport expiry monitoring.
- **Secure Delegation Links (`/corporate/delegation`):** Single-use cryptographic links allowing employees to self-complete visa forms and upload documents without full portal credentials.
- **Corporate Treasury and Analytics (`/corporate/finance`, `/corporate`):** Proforma invoice PDF generation, pre-funded corporate wallet and bank transfer slip workflows, guarantee letter export, and company-scoped expenditure analytics.

### 4. Admin and Consular Desk (`/admin`)

Designed for internal executive administrators, consular managers, and visa processing officers.

- **Executive Analytics Dashboard (`/admin`):** Timeframe (`7D`, `30D`, `90D`, `12M`, `ALL`) and portal channel filtering, net settled EUR/AZN revenue, approval turnaround, status pipeline, destination performance, 14-day slot occupancy, treasury float, promo ROI, user growth metrics, resilient per-query degradation handling, and CSV export.
- **Unified Global Search:** Permission-aware live search in the top bar covering dossiers and group applications (matching any group member by passport number or full name), appointment bookings, users and staff, promo codes, and destinations.
- **Dossier Registry and Consular Review (`/admin/dossiers`):** Full group roster visibility across Corporate and Tour Operator applications, search-match auto-expansion and member highlighting, per-applicant grouped documents and VCMS application forms, ad-hoc **Request Additional Documents**, document review workflows, consular decisions, Harmonized Schengen PDF, Summary PDF, Checklist PDF, and Archive ZIP generation.
- **Visa Configuration Management System (`/admin/destinations`):** End-to-end management of destination countries, visa types, visa purposes, central question and document pools, conditional display rules, visa centres and embassies, JSON import/export, and versioned Publish/Rollback.
- **Appointment Engine (`/admin/appointments`):** Provider-to-visa mapping, automated monthly slot generation rules, holiday/excluded date calendars, manual slot overrides, live calendar view, and booking management with automated customer notifications on reschedule.
- **Financial Oversight and Background Workers (`/admin/financials`):** Bank transfer slip verification, user/partner wallet balance adjustments with audit trails, agent payout processing, and cron worker execution logs.
- **Promo Codes and Custom Reporting (`/admin/promo-codes`):** Campaign lifecycle management, transactional reserve/confirm/rollback enforcement, redemption audit history, and configurable report export (CSV, PDF, JSON) with granular column selection and live preview.
- **Users and Admin Roles (`/admin/users`):** Strict separation between internal Staff accounts (`ADMIN`, `MANAGER`, `OPERATOR`) with a live-enforced 9-module `view`/`manage` permission matrix and read-only Portal Users (`INDIVIDUAL`, `AGENT_TUR_OPERATOR`, `CORPORATE_HR`) limited strictly to Ban/Unban moderation with immediate session revocation.
- **Audit Logs and System Settings (`/admin/audit-logs`, `/admin/settings`):** Chronological security/compliance audit logs, dynamic pricing packages and service catalog management, FX rate configuration (`EUR`/`AZN`), and integration health diagnostics.

---

## Architecture and Repository Layout

The repository is structured as a modular monolith backend paired with a domain-organized React SPA frontend:

```text
EUROTECH/
├── .github/
│   └── workflows/
│       └── ci-cd.yml                 # Automated TypeCheck, Build, 21 Backend E2E Suites, Docker Build
├── back/                             # Express REST API & Prisma ORM Service (Node.js)
│   ├── config/                       # Environment loader, Prisma client, financial constants
│   ├── core/                         # Standard API response helpers and system bootstrap
│   ├── cron/                         # 7 scheduled background workers (node-cron)
│   ├── fonts/                        # Embedded fonts for multilingual PDF rendering
│   ├── i18n/                         # Localized backend messages (az, en, ru)
│   ├── middlewares/                  # JWT auth, granular RBAC permissions, rate limits, upload, errors
│   ├── modules/                      # 14 isolated business domains
│   │   ├── admin/                    # Executive analytics, global search, dossiers, financials, settings
│   │   ├── agent/                    # Tour groups, travelers, commissions, payouts, analytics
│   │   ├── appointment/              # Customer booking, rescheduling, confirmation PDF, manifest PDF
│   │   ├── auth/                     # Registration, login, rotating refresh tokens, OTP, password reset
│   │   ├── corporate/                # Employee batches, directory, delegation links, invoices, analytics
│   │   ├── document/                 # Secure upload, verification, additional doc requests, checklist PDF
│   │   ├── dossier/                  # Dossier lifecycle, applicants, tracking, Schengen & summary PDFs
│   │   ├── notification/             # Transactional email engine and HTML templates
│   │   ├── payment/                  # Stripe intents, local bank slips, wallet ledger, settlements
│   │   ├── promo/                    # Promo code validation, transactional redemptions, custom exports
│   │   ├── service/                  # Pricing catalog, package snapshots, upgrade-only services
│   │   ├── shared/                   # GDPR privacy export/erasure and health checks
│   │   ├── template/                 # Public lookup endpoints for countries and categories
│   │   └── vcms/                     # VCMS builder, conditional evaluator, appointment schedule engine
│   ├── monitoring/                   # Request telemetry and Prometheus OpenMetrics instrumentation
│   ├── prisma/                       # MySQL Prisma schema (58 models) and core production seed
│   ├── routes/v1/                    # Versioned API router (/api/v1/*)
│   ├── scripts/                      # 17 domain E2E test suites and VCMS baseline migration utilities
│   ├── services/                     # Outbound SMS and WhatsApp messaging integrations
│   ├── templates/                    # Base Harmonized Schengen PDF template
│   ├── utils/                        # Search, applicant ordering, PDF/ZIP, tokens, finance utilities
│   ├── webhooks/                     # Verified payment gateway webhook handlers
│   ├── app.js                        # Express application configuration
│   ├── server.js                     # HTTP server bootstrap and cron initialization
│   └── Dockerfile                    # Production backend container image
├── front/                            # React 19 + TypeScript SPA (Vite)
│   ├── src/
│   │   ├── layouts/                  # ClientLayout, AgentLayout, CorporateLayout, AdminLayout + Global Search
│   │   ├── modules/                  # 7 feature modules
│   │   │   ├── admin/                # Dashboard, Dossiers, VCMS Hub, Appointments, Financials, Promos, Users
│   │   │   ├── agent/                # Dashboard, Groups, Appointments, Finance, Self-Fill
│   │   │   ├── applicant/            # Universal VCMS form renderer, Document Desk, Appointment Desk
│   │   │   ├── auth/                 # Portal selector, Login/Register, Set/Reset Password
│   │   │   ├── client/               # Dashboard, Applications, Documents, Appointments, Services, Wallet, Privacy
│   │   │   ├── corporate/            # Dashboard, Batches, Employees, Appointments, Finance, Delegation
│   │   │   └── wizard/               # Shared 5-step wizard across Individual, Agent, and Corporate portals
│   │   ├── shared/                   # Fetch API client, domain services, auth/toast contexts, RBAC utils, types
│   │   ├── App.tsx                   # Central router with role and granular admin permission guards
│   │   └── main.tsx                  # React application entry point
│   ├── nginx.conf                    # Production SPA routing and API reverse proxy configuration
│   ├── vite.config.ts                # Vite build chunking and local /api dev proxy
│   └── Dockerfile                    # Multi-stage frontend build and Nginx container image
├── scripts/                          # Database backup and restore scripts (PowerShell and Bash)
├── docker-compose.yml                # Full stack orchestration (Backend, Frontend, MySQL, Redis, MinIO)
├── LOCAL_SETUP_AND_ENV_GUIDE.md      # Detailed onboarding guide for local environment files
└── README.md
```

---

## Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19.2, TypeScript 5.7, Vite 6.0, React Router DOM 7, Lucide React, CSS Design Tokens |
| **Backend** | Node.js 22+, Express 4, Modular Monolith REST API |
| **Database & ORM** | MySQL 8.0 (`utf8mb4`), Prisma ORM 5 (58 domain models) |
| **Authentication & RBAC** | JWT Access Tokens, Rotating `RefreshTokenSession` Tokens, bcryptjs, Live Granular Admin Permission Matrix |
| **Documents & Exports** | `multer`, `pdf-lib`, `fontkit`, `archiver` (ZIP), CSV/JSON/PDF report generators |
| **Payments & Storage** | Stripe SDK, Local Bank Transfer Slips, Internal Multi-Portal Wallet Ledger, Local / S3-Compatible (MinIO) Storage |
| **Scheduling & Messaging** | `node-cron` (7 background workers), `nodemailer` (HTML templates), SMS & WhatsApp webhook integrations |
| **Security & Observability** | `helmet` (CSP/HSTS), strict CORS, Hybrid Rate Limiting, Brute-Force Lockout, Prometheus `/api/metrics`, Audit Logs |
| **Infrastructure & CI/CD** | Docker, Docker Compose, Nginx, Redis 7, MinIO, GitHub Actions |

---

## API Reference Overview

All application endpoints are served under `/api/v1` (with `/api/health` and `/api/metrics` exposed for infrastructure monitoring).

| Namespace | Responsibility |
| :--- | :--- |
| `/api/v1/auth` | Registration, login, profile verification, refresh-token rotation, logout, OTP, password setup/reset |
| `/api/v1/vcms` | Public country visa structures, dynamic VCMS purpose form schemas, published open slots, applicant answers, appointment notifications |
| `/api/v1/dossiers` | Dossier creation, step updates, grouped dossier detail, applicant forms, tracking timeline, Harmonized Schengen PDF, Summary PDF, Archive ZIP |
| `/api/v1/documents` | Secure file upload, signed URLs, file download, checklist PDF export, officer review, additional document requests |
| `/api/v1/appointments` | Available slot discovery, atomic booking, customer rescheduling, cancellation, confirmation & manifest PDFs |
| `/api/v1/payments` | Wallet balance/history/top-up, Stripe payment intents, bank transfer receipt uploads, dossier/group settlement |
| `/api/v1/services` | Dynamic pricing catalog, package upgrade calculations, post-payment service additions |
| `/api/v1/promocodes` | Customer-side promo code validation and checkout discount previews |
| `/api/v1/agent` | Tour group CRUD, traveler management, self-fill submission, agency wallet, commission ledger, payout requests, analytics |
| `/api/v1/corporate` | Corporate batch CRUD, employee registry, delegation links, proforma invoices, guarantee letter PDF, wallet settlement, analytics |
| `/api/v1/admin` | Unified global search (`/search`), executive analytics (`/analytics`), metrics, dossiers, consular decisions, financials, wallets, audit logs, settings, pricing catalog, cron monitor |
| `/api/v1/admin/vcms` | Destinations, visa types/purposes, question & document pools, visa offices, publish/rollback, appointment providers/schedules/slots/bookings, separated staff & portal user management |
| `/api/v1/admin/promocodes` | Promo code administration, campaign analytics, redemption logs, customizable CSV/PDF/JSON report export |
| `/api/v1/privacy` | GDPR personal data export and account erasure requests |

---

## Background Cron Workers

Registered automatically in `back/cron/scheduler.js` on server startup and persisted to `CronTaskLog`:

| Worker | Schedule | Responsibility |
| :--- | :--- | :--- |
| `DOSSIER_ARCHIVAL` | Daily at 02:00 | Compresses settled dossiers older than 180 days into ZIP archives |
| `APPOINTMENT_REMINDER` | Hourly (`0 * * * *`) | Dispatches deduplicated T-24h and T-2h biometric appointment reminders |
| `UNPAID_DOSSIER_CLEANUP` | Every 30 minutes | Releases appointment slots and expired promo reservations for dossiers unpaid after 24h |
| `AGENT_TIER_RECALCULATION` | Weekly (Sunday 03:00) | Recalculates 30-day settled passenger volume and updates agency tiers (`BRONZE`/`SILVER`/`GOLD`) |
| `PASSPORT_RADAR` | Daily at 06:00 | Scans corporate employee passport expiry dates (<180d / <90d) and sends HR digests and SMS alerts |
| `WEBHOOK_RETRY` | Every 15 minutes | Retries failed outbound SMS/WhatsApp deliveries up to 5 attempts |
| `DAILY_RECONCILIATION` | Daily at 23:59 | Aggregates daily settled transaction volume across Stripe and bank/wallet channels |

---

## Security, Access Control and Compliance

- **Live Permission Enforcement:** Every admin request resolves effective permissions across 9 admin modules (`dashboard`, `dossiers`, `destinations`, `appointments`, `financials`, `promo_codes`, `users`, `audit_logs`, `settings`) directly from the database. Permission changes or account bans take effect immediately on existing tokens.
- **Strict Staff vs. Portal User Separation:** Admin/Staff accounts are managed independently from Portal Users. Portal user profiles, passwords, and roles are immutable from the admin API (`403 Forbidden`); only Ban/Unban moderation is permitted, which atomically revokes all active `RefreshTokenSession` records.
- **Token Security & Rate Limiting:** Short-lived JWT access tokens paired with hashed refresh-token families, hybrid IP/account/endpoint rate limiting on authentication and OTP flows, and brute-force account lockout protection.
- **Transport & File Protection:** Helmet CSP and HSTS headers, explicit origin allow-list CORS policy, SHA-256 document hashing, and signed temporary file access tokens.
- **Compliance & Auditability:** Immutable `AuditLog` entries for administrative, financial, and moderation actions, alongside GDPR Article 15/17 data export and erasure workflows.

---

## Local Development Setup

For a comprehensive walkthrough of ignored files and environment secrets, see [LOCAL_SETUP_AND_ENV_GUIDE.md](LOCAL_SETUP_AND_ENV_GUIDE.md).

### Prerequisites

- Node.js `v22+` and npm `v10+`
- MySQL `8.0+`

### 1. Backend Setup

```bash
cd back
npm install
```

Create `back/.env` from `back/.env.example` and configure at minimum `DATABASE_URL` and `JWT_SECRET`:

```env
PORT=5000
NODE_ENV=development
DATABASE_URL="mysql://root:your_password@localhost:3306/eurotech_db"
JWT_SECRET="replace_with_a_strong_random_secret"
JWT_EXPIRES_IN="7d"
```

Initialize the Prisma client, sync the MySQL schema, seed baseline master data, and start the server:

```bash
npx prisma generate
npx prisma db push
node prisma/seed.js
npm run dev
```

Verify the API is online at `http://localhost:5000/api/health`.

### 2. Frontend Setup

In a separate terminal:

```bash
cd front
npm install
```

Create `front/.env` from `front/.env.example` and use the Vite dev proxy base path (recommended for local development to avoid CORS or IPv6/IPv4 localhost mismatches):

```env
VITE_API_URL=/api/v1
```

Start the development server:

```bash
npm run dev
```

The application is served at `http://localhost:5173`, with `/api`, `/uploads`, and `/archives` proxied automatically to `http://127.0.0.1:5000`.

### Initial Seed Account

Running `node prisma/seed.js` creates only clean baseline configuration (countries, visa categories, system settings, unbooked slots) and a single master administrator account:

- **Admin Portal Login (`/login/admin`):** `admin@eurotech.services` (default local seed password in `back/prisma/seed.js` — change immediately before deploying to any shared or production environment).
- **Portal Users:** Register directly through `/login/individual`, `/login/agent`, or `/login/corporate`.

---

## Docker Deployment

The repository includes a full production container stack (`docker-compose.yml`) comprising:

- `frontend`: Multi-stage Vite build served by Nginx on port `80`
- `backend`: Node.js Express API and cron worker on port `5000`
- `mysql`: MySQL `8.0` with `utf8mb4` collation on port `3306`
- `redis`: Redis `7` on port `6379`
- `minio`: S3-compatible private object storage on ports `9000` / `9001`

Build and start all services:

```bash
docker compose up -d --build
```

Database backup and restore scripts are provided in `scripts/` (`backup-db.sh`, `restore-db.sh`, `backup-db.ps1`, `restore-db.ps1`).

---

## Testing and CI/CD

The GitHub Actions workflow (`.github/workflows/ci-cd.yml`) executes three automated pipelines on every push and pull request to `main`/`master`:

1. **Frontend TypeCheck & Production Build:**
   ```bash
   cd front
   npx tsc -b --noEmit
   npm run build
   ```
2. **Backend Validation & 21 Automated E2E/Integration Suites:** Runs against a clean MySQL 8.0 service container (`test-all.js`, `test-faza2.js`, `test-faza3.js`, `test-faza4.js`, plus 17 domain E2E suites in `back/scripts/` covering VCMS propagation, promo codes and custom report exports, executive analytics, biometric appointment calendars and single-provider routing, paid dossier service upgrades and snapshots, Tour Operator and Corporate VCMS flows, Admin dossier grouping, additional document requests, granular Admin RBAC and portal user moderation, group applicant visibility, and unified global search).
3. **Docker Image Validation:** Builds both `eurotech/backend:latest` and `eurotech/frontend:latest` via Docker Buildx.

To run individual backend E2E suites locally (with the backend server running on port `5000`):

```bash
cd back
node test-all.js
node scripts/test_admin_analytics_e2e.js
node scripts/test_admin_users_roles_permissions_e2e.js
node scripts/test_admin_dashboard_and_group_applicants_e2e.js
node scripts/test_admin_unified_search_e2e.js
```

---

**EuroTech Services Kft.**  
Internal Technical Documentation — Confidential.
