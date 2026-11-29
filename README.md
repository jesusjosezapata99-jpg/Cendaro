<a name="top"></a>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/cendaro-logo-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/cendaro-logo-light.png" />
    <img src="docs/assets/cendaro-logo-dark.png" alt="Cendaro ERP" width="480" />
  </picture>
</p>

<p align="center">
  <strong>Enterprise Omnichannel ERP, Universal Document AI &amp; Commercial Intelligence Platform</strong><br/>
  Multi-warehouse inventory · Bi-currency treasury (USD / VES · BCV / CNY) · Universal IDP &amp; Hybrid RAG · Post-sale Customer 360° &amp; Dual-RFM Marketing · Multi-tenant Restrictive RLS
</p>

<p align="center">
  <a href="https://github.com/jesusjosezapata99-jpg/Cendaro/actions/workflows/ci.yml"><img src="https://github.com/jesusjosezapata99-jpg/Cendaro/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI Pipeline" /></a>
  <a href="https://github.com/jesusjosezapata99-jpg/Cendaro/actions/workflows/codeql.yml"><img src="https://github.com/jesusjosezapata99-jpg/Cendaro/actions/workflows/codeql.yml/badge.svg?branch=main" alt="CodeQL Security" /></a>
  <img src="https://img.shields.io/badge/Next.js-16.4.6-18181b?style=flat-square&logo=next.js&logoColor=white" alt="Next.js 16.4.6" />
  <img src="https://img.shields.io/badge/React-19.2-087ea4?style=flat-square&logo=react&logoColor=white" alt="React 19.2" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5.9" />
  <img src="https://img.shields.io/badge/tRPC-11.18-398CCB?style=flat-square&logo=trpc&logoColor=white" alt="tRPC 11.18" />
  <img src="https://img.shields.io/badge/Drizzle_ORM-0.45-C5F74F?style=flat-square&logo=drizzle&logoColor=black" alt="Drizzle ORM 0.45" />
  <img src="https://img.shields.io/badge/PostgreSQL_17-pgvector_halfvec-3FCF8E?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL 17 + pgvector" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-4.3-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS 4.3" />
  <img src="https://img.shields.io/badge/Turborepo-2.10-EF4444?style=flat-square&logo=turborepo&logoColor=white" alt="Turborepo 2.10" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL_v3-2563eb?style=flat-square" alt="License: AGPL v3" /></a>
</p>

<p align="center">
  <a href="#-product-tour">Product Tour</a> ·
  <a href="#-architecture">Architecture</a> ·
  <a href="#-tech-stack">Tech Stack</a> ·
  <a href="#-monorepo-packages">Packages</a> ·
  <a href="#-erp-modules">ERP Modules</a> ·
  <a href="#-database-schema">Database</a> ·
  <a href="#-universal-idp--hybrid-rag-engine">IDP &amp; Hybrid RAG</a> ·
  <a href="#-customer-360--marketing-intelligence">Customer 360° &amp; Growth</a> ·
  <a href="#-security">Security</a> ·
  <a href="#-design-system">Design System</a> ·
  <a href="#-getting-started">Quickstart</a> ·
  <a href="SECURITY.md">Security Policy</a>
</p>

<br/>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/dashboard-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/showcase/dashboard-light.png" />
    <img src="docs/assets/showcase/dashboard-dark.png" alt="Cendaro ERP — Executive Dashboard (automatically adapts to GitHub Light and Dark themes)" width="100%" />
  </picture>
</p>

<p align="center">
  <sub><strong>Executive Control Plane</strong> — Real-time sales velocity, gross margin analytics, accounts receivable aging, low-stock telemetry, and global hybrid command search (<kbd>⌘K</kbd> / <kbd>Ctrl+K</kbd>). Automatically renders in Light or Dark mode to match your GitHub appearance settings.</sub>
</p>

<br/>

---

## ⚡ Executive Summary

**Cendaro** is a production-grade, multi-tenant omnichannel ERP engineered for high-volume importers, wholesale distributors, and multi-branch retailers operating in bi-currency economies (**USD**, **VES / Bs** with daily **BCV** central bank synchronization, and **CNY / EUR** import costing).

Built as a strictly typed **pnpm + Turborepo** monorepo on **Next.js 16.4 (App Router)**, **React 19**, **tRPC v11**, **Drizzle ORM**, and **Supabase PostgreSQL 17 + `pgvector`**, Cendaro unifies warehouse operations, fiscal billing, multimodal document intelligence, and post-sale customer growth under a single cryptographically audited platform.

| Pillar                            | Architectural Capability                                                                                                                                                                                                    | Verification & Enforcement                                                                                                                                                                                            |
| :-------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Omnichannel Core**              | **20 canonical permission modules** across **28 authenticated route groups** unifying catalog, multi-warehouse stock, containers, AI document hub, POS, B2B orders, quotes, AR aging, vendor portals, and growth campaigns. | Enforced via [`ERP_MODULES`](packages/validators/src/authz.ts) (`352` DB-mirrored role permissions) and [`role-matrix-audit.mjs`](scripts/checks/role-matrix-audit.mjs).                                              |
| **Bi-Currency & Import Treasury** | USD base ledger with real-time VES (Bolívares) settlement, automated daily **BCV** & **RMB/USD (CNY)** rate sync, spread telemetry, deterministic import cost conversion, and **≥ 5% deviation preventive holds**.          | Validated in [`pricing.ts`](packages/api/src/modules/pricing.ts), [`rate-sync.ts`](packages/api/src/modules/rate-sync.ts), and [`import-currency.ts`](packages/api/src/services/ai/import-currency.ts).               |
| **Universal IDP & SOTA RAG**      | Multimodal ingestion of **13 commercial document types** (`.pdf`, `.xlsx`, `.xls`, `.csv`, images up to `50 MB`), Excel `!merges` unrolling, `halfvec(1536)` HNSW + FTS `RRF k=60`, confidence-gated reranking & SQL Q&A.   | Verified by [`rag-eval-benchmark.test.ts`](packages/api/test/rag/rag-eval-benchmark.test.ts) (`Recall@5 ≥ 0.92`, `MRR@10 ≥ 0.85` across `ES`/`EN`/`ZH`).                                                              |
| **Customer 360° & Growth Hub**    | Automatic POS/B2B invoice issuance, WORM consent ledger, **Dual-RFM** (`B2B` vs `B2C`), Net LTV, stock-aware replenishment radar, container-arrival buyer matching, closed-loop USD ROI, and `SHA-256` Ads exports.         | Validated in [`customer-intelligence.ts`](packages/api/src/services/crm/customer-intelligence.ts) and [`customer-360-and-campaigns.test.ts`](packages/api/src/__tests__/customer-360-and-campaigns.test.ts).          |
| **8-Layer Defense-in-Depth**      | Supabase SSR Auth, **TOTP MFA (`aal2`)**, Turnstile CAPTCHA, `meta.authz` tRPC builders, PostgreSQL **FORCE RLS**, **SHA-256 WORM audit chain**, and **Zero-Cleartext-PII AI Vault** (`AES-256-GCM` + Spotlighting).        | Enforced in CI by [`procedure-authz-coverage.test.ts`](packages/api/src/__tests__/procedure-authz-coverage.test.ts), [`rag-redteam.test.ts`](packages/api/test/rag/rag-redteam.test.ts), `CodeQL`, and `AgentShield`. |
| **0-Radius Monochrome UI**        | Precision editorial interface (`--radius: 0rem`), **Hedvig Letters Sans/Serif** + **Geist Mono** tabular numerals (`tnum`), and mathematically calibrated WCAG AA semantic status tokens.                                   | Validated on every commit by [`design-guard.mjs`](scripts/checks/design-guard.mjs) and [`contrast.mjs`](scripts/checks/contrast.mjs).                                                                                 |

---

## 📋 Table of Contents

- [⚡ Executive Summary](#-executive-summary)
- [🖥 Product Tour (Light & Dark Adaptive Showcase)](#-product-tour)
- [🏗 Architecture](#-architecture)
  - [System Overview](#system-overview)
  - [Request Lifecycle & Deferred-RLS AI Isolation](#request-lifecycle)
  - [Monorepo File Tree](#monorepo-file-tree)
- [⚡ Tech Stack](#-tech-stack)
- [📦 Monorepo Packages](#-monorepo-packages)
  - [`@cendaro/api` — Business Logic & 26 tRPC Routers](#cendaroapi--business-logic-layer)
  - [`@cendaro/db` — Drizzle ORM, 94 Tables & Supavisor Pool](#cendarodb--database--schema)
  - [`@cendaro/auth` — Multi-Runtime Supabase SSR Auth](#cendaroauth--authentication)
  - [`@cendaro/ui` — 0-Radius Component System & Vector Icons](#cendaroui--component-library)
  - [`@cendaro/validators` — Domain Schemas & 20×6 RBAC Matrix](#cendarovalidators--domain-validation)
- [🧭 ERP Modules & AI Search (GEO) Surface](#-erp-modules)
- [🗄 Database Schema (94 Tables · 42 Enums · 43 Migrations)](#-database-schema)
- [🧠 Universal IDP & Hybrid RAG Engine](#-universal-idp--hybrid-rag-engine)
- [📈 Customer 360° & Marketing Intelligence](#-customer-360--marketing-intelligence)
- [🔐 8-Layer Enterprise & AI Security Model](#-security)
- [🎨 Design System (Monochrome 0-Radius Architecture)](#-design-system)
- [🚀 Getting Started](#-getting-started)
  - [Prerequisites & Quickstart](#prerequisites--installation)
  - [Environment Variables Reference](#environment-variables)
  - [Workspace Scripts & CI Quality Gates](#-scripts)
- [🗺 Roadmap & Maturity](#-roadmap)
- [⚖️ License](#-license)

---

## 🖥 Product Tour

> [!TIP]
> **Adaptive Theme Previews:** Every product capture below uses standard HTML5 `<picture>` media queries (`prefers-color-scheme: dark` and `prefers-color-scheme: light`). Switch your GitHub appearance between **Light** and **Dark** mode on desktop or mobile to inspect both themes natively.

### 1. Universal Document Ingestion, Containers & Packing Lists (`/containers` & `/documents`)

Upload raw supplier packing lists, inventory sheets, product catalogs, bills of lading (B/L), customs declarations (DUA/DVA), or commercial invoices in Excel (`.xlsx`, `.xls`, `.csv`), PDF (digital, scanned, or hybrid), or photos. Cendaro unrolls merged Excel headers, anchors embedded product images to their exact rows, converts `CNY` / `VES` / `EUR` costs into `USD`, matches SKUs via hybrid `pgvector` + lexical RRF, and indexes every line item for instant grounded Q&A.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/container-ai-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/showcase/container-ai-light.png" />
    <img src="docs/assets/showcase/container-ai-dark.png" alt="AI Packing List Ingestion and Catalog Matching" width="100%" />
  </picture>
</p>

### 2. Bi-Currency Treasury, BCV Sync & Spread Intelligence (`/rates`)

Centralized foreign-exchange desk tracking official **BCV (USD/VES)**, parallel market reference, and **RMB/USD (CNY)** rates with automated daily synchronization, exchange-gap telemetry, a live multi-currency conversion calculator, and preventive repricing holds when rate volatility exceeds **5%**.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/rates-bcv-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/showcase/rates-bcv-light.png" />
    <img src="docs/assets/showcase/rates-bcv-dark.png" alt="Multi-Currency Exchange Rates and BCV Sync" width="100%" />
  </picture>
</p>

### 3. Multi-Warehouse & Omnichannel Inventory Control (`/inventory`)

Real-time stock ledger across physical warehouses, retail storefronts, in-transit maritime containers, and field sales force allocations—backed by double-entry Kardex movement trails, inter-warehouse transfers, and blind cycle counts.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/inventory-stock-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/showcase/inventory-stock-light.png" />
    <img src="docs/assets/showcase/inventory-stock-dark.png" alt="Multi-Warehouse and Multi-Channel Inventory Control" width="100%" />
  </picture>
</p>

<details>
<summary><strong>🔎 View Commercial Order Lifecycle, Auto-Invoicing &amp; Accounts Receivable Captures (<code>/orders</code> &amp; <code>/accounts-receivable</code>)</strong></summary>
<br/>

#### Omnichannel Sales Orders, Auto-Billing & Dual-Currency Settlement (`/orders`)

End-to-end order orchestration across POS counter sales, assisted WhatsApp commerce, and field vendors—automatically issuing sequential internal invoices (`FAC-XXXXXX`), feeding the Customer 360° dossier, and tracking simultaneous USD / Bs balances.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/orders-sale-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/showcase/orders-sale-light.png" />
    <img src="docs/assets/showcase/orders-sale-dark.png" alt="Omnichannel Order Detail in USD and Bs" width="100%" />
  </picture>
</p>

#### Accounts Receivable Aging & BCV-Indexed Installments (`/accounts-receivable`)

Granular credit portfolio management with aging buckets (current, 1–30, 31–60, 60+ days), SENIAT tax withholding registration, partial payment allocation across methods (Pago Móvil, Wire Transfer, Zelle, Cash USD/Bs), and instant BCV conversion at settlement time.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/receivables-close-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/showcase/receivables-close-light.png" />
    <img src="docs/assets/showcase/receivables-close-dark.png" alt="Accounts Receivable Payment Registration and BCV Conversion" width="100%" />
  </picture>
</p>

</details>

<p align="right"><a href="#top">↑ Back to top</a></p>

---

## 🏗 Architecture

### System Overview

```mermaid
flowchart TB
  subgraph CLIENT["CLIENT & EDGE SURFACE"]
    direction TB
    ERP["@cendaro/erp · Next.js 16.4.6 App Router<br/>28 Authenticated Route Groups · Public Site + GEO (/llms.txt)<br/>React 19.2 · Tailwind CSS 4.3 · PWA"]
  end

  subgraph PACKAGES["SHARED WORKSPACE PACKAGES"]
    direction TB
    API["@cendaro/api · tRPC v11.18<br/>26 Domain Routers · RBAC + Deferred-RLS Builders<br/>Hybrid RAG · Customer 360° · SHA-256 WORM Audit"]
    AUTH["@cendaro/auth · Supabase SSR 0.12<br/>Server · Browser · Edge Proxy Guard"]
    DB["@cendaro/db · Drizzle ORM 0.45<br/>94 Tables · 42 Enums · 43 Migrations (+ Rollbacks)<br/>pg.Pool via Supavisor (:6543)"]
    UI["@cendaro/ui · 0-Radius Design System<br/>Radix/shadcn Primitives · StatusPill<br/>154 Unified Vector Icons"]
    VAL["@cendaro/validators · Zod v4.6<br/>SENIAT RIF/Cédula · Money · Excel Merges · RFM<br/>20×6 ROLE_PERMISSIONS Matrix (352 Grants)"]
  end

  subgraph TOOLING["QUALITY & GOVERNANCE GATES"]
    direction TB
    QA["ESLint 10 Flat Config · Prettier 3.9 · TypeScript 5.9 Strict<br/>Design Guard (F9) · WCAG Contrast Guard · Role Matrix Audit · AgentShield"]
  end

  subgraph INFRA["CLOUD INFRASTRUCTURE & AI"]
    direction TB
    SUPA[("Supabase PostgreSQL 17<br/>pgvector halfvec HNSW + FTS GIN<br/>FORCE RLS + Auth + Private Storage")]
    VCL["Vercel Edge Network<br/>Turbopack + Scheduled Crons"]
    EXT["Google Gemini Multimodal VLM & Embeddings<br/>(gemini-embedding-001 · Flash / Flash-Lite)<br/>BCV / CNY FX · Sentry 10.75"]
  end

  ERP --> API
  ERP --> AUTH
  ERP --> UI
  ERP --> VAL
  API --> DB
  API --> VAL
  DB --> SUPA
  AUTH --> SUPA
  ERP -.-> VCL
  API -.-> EXT
  QA -.-> ERP
  QA -.-> PACKAGES
```

### Request Lifecycle

Every request traverses a deterministic multi-layer security and data-isolation pipeline. Read procedures execute inside `SET TRANSACTION READ ONLY` with tenant-scoped PostgreSQL configuration parameters (`app.workspace_id`). AI-assisted procedures activate `deferRlsTransaction: true` so external inference calls run with **zero held database connections**, opening short-lived RLS transactions strictly for SQL reads/writes.

```mermaid
sequenceDiagram
  autonumber
  actor U as Browser / PWA
  participant P as Edge Proxy Guard
  participant N as Next.js 16 RSC
  participant T as tRPC v11 Authz
  participant A as Zero-PII AI Gateway
  participant D as Drizzle + pg.Pool
  participant S as PostgreSQL 17 (RLS)

  U->>+P: HTTPS Request (Cookie + x-workspace-id)
  P->>P: Verify Supabase SSR Session and Idle Timeout (30m)
  alt Unauthenticated or Session Expired
    P-->>U: HTTP 302 Redirect to /login
  else Owner or Admin without Enforced AAL2 MFA
    P-->>U: HTTP 302 Redirect to /settings/security
  end

  P->>+N: Authenticated Request Context
  N->>+T: Invoke Procedure (Server Caller or HTTP Batch)
  T->>T: Validate RFC 4122 workspaceId and workspace_member Role
  T->>T: Verify meta.authz (ROLE_PERMISSIONS and WorkspaceModule)
  alt Unauthorized Role or Disabled Plan Module
    T-->>N: HTTP 403 FORBIDDEN
  end

  opt AI / Semantic RAG Operation (deferRlsTransaction = true)
    T->>+A: Scrub PII (HKDF AES-256-GCM) + Check Tenant L1 LRU / Single-Flight
    A-->>-T: L2-Normalized Vector or Validated Structured JSON (0 DB Conns Held)
  end

  T->>+D: Open Scoped Transaction (Read-Only or Read-Write)
  D->>+S: SET LOCAL ROLE app_user + SET LOCAL app.workspace_id
  D->>S: Execute Parameterized SQL (FORCE ROW LEVEL SECURITY Active)
  S-->>-D: Return Tenant-Isolated Rows
  opt Auditable Mutation
    D->>S: Append WORM audit_log (prev_hash + SHA-256 chain_hash)
  end
  D-->>-T: Strictly Typed Result
  T-->>-N: SuperJSON Serialized Payload
  N-->>-P: Streamed RSC / HTML Response
  P-->>-U: Hydrated UI
```

### Monorepo File Tree

```text
cendaro/
├── apps/
│   └── erp/                                  # @cendaro/erp — Next.js 16.4.6 App Router application
│       ├── public/                           # PWA manifest, icons & HiDPI AV1/WebM/AVIF landing media
│       └── src/
│           ├── app/(app)/                    # 28 authenticated ERP route groups (0-radius monochrome shell)
│           ├── app/(marketing)/              # Public marketing site, legal pages & feature deep-dives
│           ├── app/api/                      # tRPC handler, Auth routes/webhooks, AI parser & Cron endpoints
│           ├── app/llms.txt & llms-full.txt/ # Dynamic Markdown knowledge bases for AI search engines (GEO)
│           ├── components/                   # App shell, Copilot, modals, sheets & onboarding components
│           ├── hooks/                        # useWorkspace, useCurrentUser, useBcvRate, useCnyRate, useDebounce
│           ├── lib/                          # Status tokens, browser Excel/merges parser, workbook builder, SEO
│           ├── modules/                      # Domain UI modules (catalog-import, inventory-import, dashboard, etc.)
│           ├── trpc/                         # TanStack Query v5 + tRPC v11 client/server hydration
│           ├── env.ts                        # @t3-oss/env-nextjs + Zod v4 runtime environment contract
│           └── proxy.ts                      # Edge session, idle-timeout & AAL2 MFA enforcement guard
│
├── packages/
│   ├── api/                                  # @cendaro/api — tRPC v11 business logic & AI/CRM engines
│   │   └── src/
│   │       ├── modules/                      # Domain routers (sales, containers, campaigns, fiscal, aiImport, etc.)
│   │       ├── routers/                      # Universal IDP & Hybrid RAG router (rag.ts)
│   │       ├── services/                     # ai/, rag/, crm/, search/, email/, order-lifecycle, WORM audit
│   │       ├── logger.ts                     # Structured PII-redacting server logger
│   │       ├── root.ts                       # Unified appRouter (26 routers) & AppRouter type export
│   │       └── trpc.ts                       # Authz procedure builders & deferred/read/write RLS runners
│   ├── auth/                                 # @cendaro/auth — Supabase SSR (server, client, middleware)
│   ├── db/                                   # @cendaro/db — Drizzle ORM schema (94 tables, 42 enums)
│   │   ├── migrations/                       # 43 sequential SQL migrations + paired .rollback.sql scripts
│   │   └── src/                              # schema.ts, relations.ts, client.ts (Supavisor pg.Pool)
│   ├── ui/                                   # @cendaro/ui — Radix/shadcn primitives, StatusPill, 154 icons
│   └── validators/                           # @cendaro/validators — Zod v4 schemas, RFM, merges & 20×6 RBAC matrix
│
├── tooling/
│   ├── eslint/                               # ESLint 10 flat configs (base, react, nextjs)
│   ├── prettier/                             # Prettier 3.9 + import sorting + Tailwind class sorting
│   ├── tailwind/                             # Tailwind CSS v4 theme.css (monochrome + WCAG AA status tokens)
│   └── typescript/                           # Strict ES2024 TSConfigs (noUncheckedIndexedAccess)
│
├── scripts/
│   ├── checks/                               # CI & runtime guards: design-guard, contrast, role-matrix, invariants
│   ├── db/                                   # Migration runner & CI PostgreSQL bootstrap
│   ├── load/                                 # k6 concurrent HTTP load & Supavisor benchmark suite
│   └── seo/                                  # IndexNow, WebSub & Google Search Console deployment ping
│
├── docs/assets/                              # Dual-theme brand logos & adaptive product showcase captures
├── turbo.json                                # Turborepo v2.10 pipeline orchestration
└── pnpm-workspace.yaml                       # Workspace topology, dependency catalogs & 24h release quarantine
```

<p align="right"><a href="#top">↑ Back to top</a></p>

---

## ⚡ Tech Stack

> [!NOTE]
> **Centralized Catalog & Supply-Chain Quarantine:** All dependency versions are pinned via `catalog:` and `catalogs.react19` in [`pnpm-workspace.yaml`](pnpm-workspace.yaml). To mitigate supply-chain compromises, `minimumReleaseAge: 1440` enforces a mandatory 24-hour quarantine on newly published npm packages before lockfile resolution.

| Layer                    | Technology                                                | Version                                     | Role in Cendaro ERP                                                                                |
| :----------------------- | :-------------------------------------------------------- | :------------------------------------------ | :------------------------------------------------------------------------------------------------- |
| **Framework**            | **Next.js** (App Router)                                  | `^16.4.6`                                   | React Server Components (RSC), Partial Prerendering, Turbopack, dynamic OG generation, edge proxy. |
| **UI Runtime**           | **React** & **React DOM**                                 | `19.2.8`                                    | Concurrent UI rendering, Server Actions, strict DOM attribute validation.                          |
| **Language**             | **TypeScript**                                            | `^5.9.3`                                    | Strict mode (`noUncheckedIndexedAccess`, zero `any`), ES2024 target, bundler resolution.           |
| **Styling**              | **Tailwind CSS**                                          | `^4.3.3`                                    | CSS-first `@theme inline` token system via `@tailwindcss/postcss`.                                 |
| **Component Primitives** | **Radix UI** + **shadcn/ui**                              | `^1.6.7`                                    | Accessible, unstyled-first primitives tailored to Cendaro's 0-radius design language.              |
| **Motion**               | **Framer Motion**                                         | `^13.1.0`                                   | Tree-shaken `<LazyMotion strict>` animations (`m.*` proxy components).                             |
| **API Transport**        | **tRPC** (`server` / `client` / `rq`)                     | `^11.18.0`                                  | End-to-end type-safe RPC with `superjson` (`2.2.6`) serialization and enforced `meta.authz`.       |
| **Server State**         | **TanStack Query**                                        | `^5.102.8`                                  | Declarative caching, optimistic mutations, and SSR hydration.                                      |
| **Data Grids**           | **TanStack Table** & **Virtual**                          | `^8.21.3` / `^3.14.10`                      | High-density sortable tables and 60fps virtualized scrolling for large catalogs and manifests.     |
| **URL State**            | **nuqs**                                                  | `2.10.1`                                    | Type-safe URL search parameter state synchronization.                                              |
| **ORM & Migrations**     | **Drizzle ORM** & **Drizzle Kit**                         | `^0.45.2` / `^0.31.10`                      | Type-safe SQL builder, relational queries, and 43 versioned SQL migrations with rollbacks.         |
| **Database & Vector**    | **PostgreSQL 17** + **`pgvector`** + **`pg`**             | `17.x` / `^8.23.0`                          | `halfvec(1536)` HNSW + `tsvector` GIN hybrid search via Supavisor transaction pooler (`:6543`).    |
| **AI & Multimodal RAG**  | **Google Gemini VLM** & **`gemini-embedding-001`**        | `v1beta` REST (Header Auth)                 | Zero-PII structured VLM extraction, 1536-dim L2 embeddings, and confidence-gated reranking.        |
| **Auth & Storage**       | **Supabase JS** & **SSR**                                 | `^2.114.0` / `^0.12.5`                      | Cookie-based SSR sessions, TOTP MFA (`aal2`), and private signed document storage (`<= 50 MB`).    |
| **Validation**           | **Zod v4** (`zod/v4`)                                     | `^4.6.7`                                    | Runtime validation for tRPC inputs, AI JSON outputs, environment contracts, and SENIAT formats.    |
| **File Processing**      | **SheetJS (`xlsx`)**, **JSZip**, **pdf-parse**, **sharp** | `0.20.3` / `^3.10.1` / `^2.4.5` / `^0.35.5` | Merged-cell unrolling, cell-anchored Excel image extraction, PDF text probe, and image pipeline.   |
| **Testing**              | **Vitest**                                                | `^4.1.12`                                   | 1,700+ unit, RAG benchmark, red-team DLP, concurrency, RBAC, and content truth-guard tests.        |
| **Monorepo & Tooling**   | **Turborepo**, **pnpm**, **ESLint 10**, **Prettier**      | `^2.10.12` / `10.30.3` / `^10.9.1`          | Task caching, `sherif` (`1.13.0`) workspace checks, strict `@typescript-eslint`, Tailwind sort.    |
| **Observability & Sec**  | **Sentry** & **AgentShield**                              | `10.75.2` / `1.6.0`                         | Full-stack error monitoring and SOC2/ISO agent & supply-chain scanning.                            |

<p align="right"><a href="#top">↑ Back to top</a></p>

---

## 📦 Monorepo Packages

<a id="cendaroapi--business-logic-layer"></a>

### `@cendaro/api` — Business Logic Layer

> End-to-end type-safe API powered by tRPC v11 (`packages/api`), featuring **26 top-level domain routers**, declarative RBAC procedure builders, deferred-RLS AI execution, read/write PostgreSQL RLS transaction runners, and cryptographic SHA-256 WORM audit logging.

```mermaid
flowchart TB
  ROOT["appRouter (@cendaro/api · 26 Domain Routers)"]

  subgraph CORE_OPS["Catalog, Inventory, Imports & AI Docs"]
    R_CAT["catalog"]
    R_CIMP["catalogImport"]
    R_AIMP["aiImport"]
    R_INV["inventory"]
    R_IIMP["inventoryImport"]
    R_CON["container"]
    R_RAG["rag"]
  end

  subgraph COMMERCIAL["Sales, POS, Fiscal & Customer Growth"]
    R_SAL["sales"]
    R_QUO["quotes"]
    R_CRN["creditNotes"]
    R_FIS["fiscal"]
    R_CMP["campaigns"]
    R_VEN["vendor"]
  end

  subgraph FINANCE["Treasury, Pricing & Receivables"]
    R_PRI["pricing"]
    R_PAY["payments"]
    R_REC["receivables"]
    R_REP["reporting"]
    R_DSH["dashboard"]
  end

  subgraph PLATFORM["Identity, Governance, Search & Platform"]
    R_WSP["workspace"]
    R_USR["users"]
    R_APR["approvals"]
    R_AUD["audit"]
    R_SRC["search"]
    R_INT["integrations"]
    R_PAD["platformAdmin"]
    R_HLT["health"]
  end

  ROOT --> CORE_OPS
  ROOT --> COMMERCIAL
  ROOT --> FINANCE
  ROOT --> PLATFORM
```

#### Authorization Procedure Builders (`packages/api/src/trpc.ts`)

Every procedure in `@cendaro/api` must be constructed from one of five explicit authorization builders that record `meta.authz`. An automated CI test ([`procedure-authz-coverage.test.ts`](packages/api/src/__tests__/procedure-authz-coverage.test.ts)) fails the build if any procedure omits authorization metadata:

| Builder                                            | Transaction Mode                                             | Authorization Contract                                                                                                     |
| :------------------------------------------------- | :----------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------- |
| `wsPermissionProcedure(module, action, opts?)`     | Read / Write RLS (`runInWorkspaceRls` or deferred for AI IO) | Verifies active `workspace_member` role against `ROLE_PERMISSIONS[role][module]` and checks `WorkspaceModule` enablement.  |
| `wsReadPermissionProcedure(module, action, opts?)` | **Read-Only RLS** (`SET TRANSACTION READ ONLY`)              | Enforces read permission while guaranteeing zero accidental writes at the PostgreSQL transaction level (`SQLSTATE 25006`). |
| `memberReadProcedure`                              | **Read-Only RLS** (`SET TRANSACTION READ ONLY`)              | Allows any active member of the current workspace to read shared workspace metadata.                                       |
| `selfProcedure`                                    | Authenticated User Context                                   | Scoped strictly to the authenticated user's own profile, sessions, workspace onboarding, and memberships.                  |
| `publicHealthProcedure`                            | Public / Unauthenticated                                     | Restricted exclusively to `/api/trpc/health` readiness probes.                                                             |

<details>
<summary><strong>📋 Full Router Reference Table (All 26 Routers)</strong></summary>

|  #  | Router            | Source File                                                                   | Domain Responsibility                                                                                                                                       | Primary Access                              |
| :-: | :---------------- | :---------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------ |
|  1  | `users`           | [`modules/users.ts`](packages/api/src/modules/users.ts)                       | User profiles, role assignment, MFA status, GDPR data export & self-anonymization.                                                                          | `owner`, `admin`                            |
|  2  | `audit`           | [`modules/audit-router.ts`](packages/api/src/modules/audit-router.ts)         | Immutable event queries, SHA-256 chain verification, signed external audit exports.                                                                         | `owner`, `admin`                            |
|  3  | `approvals`       | [`modules/approvals.ts`](packages/api/src/modules/approvals.ts)               | Multi-step workflow approvals (price overrides, adjustments, credit notes, closures) & digital signatures.                                                  | `owner`, `admin`, `supervisor`              |
|  4  | `campaigns`       | [`modules/campaigns.ts`](packages/api/src/modules/campaigns.ts)               | Dual-RFM segmentation, stock-aware replenishment radar, container buyer matching, WORM consent, internal campaigns & `SHA-256` Ads audience export.         | `owner`, `admin`, `supervisor`, `marketing` |
|  5  | `catalog`         | [`modules/catalog.ts`](packages/api/src/modules/catalog.ts)                   | Products, brands, hierarchical categories, suppliers, multi-tier prices, UoM equivalences.                                                                  | Role-based (`catalog`)                      |
|  6  | `catalogImport`   | [`modules/catalog-import.ts`](packages/api/src/modules/catalog-import.ts)     | Multi-sheet import wizard: merged-header unrolling, currency conversion (`CNY`/`VES`/`EUR` → `USD`), alias resolution, batch commit.                        | Role-based (`catalog`)                      |
|  7  | `aiImport`        | [`modules/ai-import.ts`](packages/api/src/modules/ai-import.ts)               | Zero-template tabular schema inference, multimodal document extraction, reusable supplier template profiles & hybrid SKU matching.                          | Role-based (`catalog` / `containers`)       |
|  8  | `inventory`       | [`modules/inventory.ts`](packages/api/src/modules/inventory.ts)               | Multi-warehouse stock ledger, channel allocations, inter-warehouse transfers, blind cycle counts, Kardex movements.                                         | Role-based (`inventory`)                    |
|  9  | `inventoryImport` | [`modules/inventory-import.ts`](packages/api/src/modules/inventory-import.ts) | Bulk stock initialization, replacement, delta adjustments, and automatic post-commit RAG indexing.                                                          | Role-based (`inventory`)                    |
| 10  | `container`       | [`modules/containers.ts`](packages/api/src/modules/containers.ts)             | Maritime import lifecycle, multi-currency packing list confirmation, landed cost averaging (`costAvg`), SQL-first + semantic search.                        | `owner`, `admin`, `supervisor`              |
| 11  | `creditNotes`     | [`modules/credit-notes.ts`](packages/api/src/modules/credit-notes.ts)         | Commercial credit notes, admin approval workflow, automatic stock return & AR balance reversal.                                                             | Role-based (`orders` / `admin`)             |
| 12  | `fiscal`          | [`modules/fiscal.ts`](packages/api/src/modules/fiscal.ts)                     | Venezuelan **SENIAT** compliance engine: `fiscal_document`, multi-rate IVA, IGTF (3%), IVA/ISLR withholdings, _Libro de Ventas_, multi-branch.              | `owner`, `admin`, `supervisor`              |
| 13  | `pricing`         | [`modules/pricing.ts`](packages/api/src/modules/pricing.ts)                   | Exchange rates (BCV, Parallel, CNY), 5% deviation holds, pricing rules, controlled repricing approvals.                                                     | Role-based (`pricing` / `rates`)            |
| 14  | `quotes`          | [`modules/quotes.ts`](packages/api/src/modules/quotes.ts)                     | Commercial quotations, replenishment quotes, campaign attribution (`campaignId`), and idempotent conversion to orders.                                      | Role-based (`orders`)                       |
| 15  | `sales`           | [`modules/sales.ts`](packages/api/src/modules/sales.ts)                       | Customers, Customer 360° dossier (`customer360ById`), POS checkout with auto-invoicing, omnichannel orders, delivery notes, blind cash closures.            | Role-based (`pos` / `orders` / `customers`) |
| 16  | `payments`        | [`modules/payments.ts`](packages/api/src/modules/payments.ts)                 | Multi-method payment recording (Pago Móvil, Wire, Zelle, Cash), evidence uploads, payment verification.                                                     | Role-based (`payments`)                     |
| 17  | `receivables`     | [`modules/receivables.ts`](packages/api/src/modules/receivables.ts)           | Accounts receivable ledger, installment schedules, aging analytics, BCV-indexed debt settlement.                                                            | Role-based (`receivables`)                  |
| 18  | `reporting`       | [`modules/reporting.ts`](packages/api/src/modules/reporting.ts)               | Financial ledger reconciliation, inventory valuation, margin, and commercial performance reports (`/reports`).                                              | `owner`, `admin`, `supervisor`              |
| 19  | `vendor`          | [`modules/vendors.ts`](packages/api/src/modules/vendors.ts)                   | Field sales portal (strictly row-scoped via [`vendor-scope.ts`](packages/api/src/modules/vendor-scope.ts)), commission calculation, assigned client AR.     | `vendor` (self-scoped), `admin`             |
| 20  | `integrations`    | [`modules/integrations.ts`](packages/api/src/modules/integrations.ts)         | Mercado Libre encrypted account vault (`AES-256-GCM`), webhook event queue & DLQ retry structure.                                                           | `owner`, `admin`                            |
| 21  | `dashboard`       | [`modules/dashboard.ts`](packages/api/src/modules/dashboard.ts)               | Executive KPIs, revenue/margin time series, onboarding progress checklist, active alert counters.                                                           | Role-based (`dashboard`)                    |
| 22  | `search`          | [`modules/search.ts`](packages/api/src/modules/search.ts)                     | 3-tier global command search (`pg_trgm` SQL, hybrid `pgvector` RRF, and Zero-PII operational AI Copilot).                                                   | Authenticated member                        |
| 23  | `rag`             | [`routers/rag.ts`](packages/api/src/routers/rag.ts)                           | Private signed uploads (`<= 50 MB`), durable `document_ingestion_job` queue, hybrid chunk search, grounded Q&A (`askDocuments`), and GDPR crypto-shredding. | Role-based (`documents` / `orders`)         |
| 24  | `platformAdmin`   | [`modules/platform-admin.ts`](packages/api/src/modules/platform-admin.ts)     | Fail-closed operator console (`SUPER_ADMIN_EMAILS`) for commercial leads, email outbox telemetry, and workspace plan activation.                            | Operator allowlist                          |
| 25  | `workspace`       | [`modules/workspace.ts`](packages/api/src/modules/workspace.ts)               | Multi-tenant workspace provisioning, signed employee invite links, seat quotas, module toggles, and full company JSON portability export.                   | Authenticated / `owner`                     |
| 26  | `health`          | [`modules/health/router.ts`](packages/api/src/modules/health/router.ts)       | Database connectivity & system readiness probe.                                                                                                             | Public                                      |

</details>

---

<a id="cendarodb--database--schema"></a>

### `@cendaro/db` — Database & Schema

> **94 PostgreSQL tables**, **42 enums**, and **43 sequential SQL migrations** (each paired with a deterministic `.rollback.sql` script) modeled in Drizzle ORM (`packages/db`). Connects via `pg.Pool` (max 5 connections per serverless instance) through Supabase **Supavisor transaction mode (`:6543`)** to guarantee horizontal scalability under serverless bursts.

| Domain Phase                                  | Tables Count | PostgreSQL Tables ([`packages/db/src/schema.ts`](packages/db/src/schema.ts))                                                                                                                                                                                                                  |
| :-------------------------------------------- | :----------: | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1 · Identity & WORM Audit**                 |      5       | `organization` · `user_profile` · `permission` · `role_permission` · `audit_log`                                                                                                                                                                                                              |
| **2 · Multi-Tenancy & Quotas**                |      6       | `workspace` · `workspace_member` · `workspace_module` · `workspace_profile` · `workspace_quota` · `document_sequence`                                                                                                                                                                         |
| **3 · Catalog & Spreadsheet Imports**         |      11      | `brand` · `category` · `category_alias` · `supplier` · `product` · `product_attribute` · `product_uom_equivalence` · `product_supplier` · `product_price` · `import_session` · `import_session_row`                                                                                           |
| **4 · Inventory & Maritime Containers**       |      12      | `warehouse` · `warehouse_location` · `stock_ledger` · `channel_allocation` · `stock_movement` · `inventory_count` · `inventory_count_item` · `inventory_discrepancy` · `container` · `container_item` · `container_document` · `ai_prompt_config`                                             |
| **5 · Pricing & FX Engine**                   |      4       | `exchange_rate` · `price_history` · `pricing_rule` · `repricing_event`                                                                                                                                                                                                                        |
| **6 · Commercial, Billing & POS**             |      16      | `customer` · `customer_address` · `sales_order` · `order_item` · `payment` · `payment_evidence` · `payment_allocation` · `cash_closure` · `quote` · `quote_item` · `delivery_note` · `delivery_note_item` · `internal_invoice` · `internal_invoice_item` · `credit_note` · `credit_note_item` |
| **7 · SENIAT Fiscal & Multi-Branch**          |      3       | `legal_entity` · `branch` · `fiscal_document`                                                                                                                                                                                                                                                 |
| **8 · Vendors & Receivables**                 |      3       | `vendor_commission` · `account_receivable` · `ar_installment`                                                                                                                                                                                                                                 |
| **9 · Omnichannel Integrations**              |      6       | `ml_listing` · `ml_order` · `integration_log` · `mercadolibre_account` · `mercadolibre_order_event` · `integration_failure`                                                                                                                                                                   |
| **10 · Governance & Notifications**           |      6       | `system_alert` · `approval` · `signature` · `notification_bucket` · `notification_bucket_assignee` · `notification_routing_rule`                                                                                                                                                              |
| **11 · Rate Limiting & Sessions**             |      3       | `rate_limit_bucket` · `rate_limit_lockout` · `user_session_activity`                                                                                                                                                                                                                          |
| **12 · Universal IDP, RAG & PII Vault**       |      8       | `rag_documents` · `rag_document_chunks` · `rag_document_items` · `rag_pii_vault` · `rag_audit_log` · `document_ingestion_job` · `import_template_profile` · `product_embedding`                                                                                                               |
| **13 · Customer 360°, WORM Consent & Growth** |      11      | `customer_marketing_profile` · `customer_consent_event` · `marketing_suppression` · `customer_tag` · `customer_tag_assignment` · `customer_intelligence_snapshot` · `marketing_segment` · `marketing_campaign` · `marketing_campaign_member` · `commercial_lead` · `email_outbox`             |

---

<a id="cendaroauth--authentication"></a>

### `@cendaro/auth` — Authentication

> Clean runtime separation for Supabase SSR (`@supabase/ssr ^0.12.5`) across Next.js 16 execution contexts.

```mermaid
flowchart LR
  S["server.ts<br/>React Server Components<br/>Cookie Store Reader"]
  C["client.ts<br/>Client Components<br/>Browser Auth Client"]
  M["middleware.ts<br/>Edge Proxy Runtime<br/>Session Refresh & AAL2"]
  SB[("Supabase Auth<br/>JWT + TOTP MFA")]

  S --> SB
  C --> SB
  M --> SB
```

---

<a id="cendaroui--component-library"></a>

### `@cendaro/ui` — Component Library

> Shared 0-radius design system built on **Radix UI** + **shadcn/ui** (`packages/ui`). Zero hex literals—every component consumes semantic CSS custom properties from `@cendaro/tailwind-config/theme`.

| Category                    | Exported Primitives (`packages/ui/src/`)                                                                                                                                                |
| :-------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Data Display & Status**   | `Table` · `Card` · `Badge` · `StatusPill` · `Avatar` · `Chart` (Recharts React 19 prop-sanitized) · `AnimatedNumber` · `Skeleton`                                                       |
| **Overlays & Navigation**   | `Dialog` · `Sheet` · `Popover` · `DropdownMenu` · `Tooltip` · `Tabs` · `Separator` · `AnimatedSizeContainer`                                                                            |
| **Form Controls & Actions** | `Button` · `SubmitButton` · `Input` · `Textarea` · `Select` · `Checkbox` · `Switch` · `ToggleGroup` · `Label` · `Spinner`                                                               |
| **Icon System (`./icons`)** | `Icons` & `<Icon name={...} />` — **154 unified vector icons** (33 standard UI glyphs + 121 Material Symbols Outlined `wght300/opsz24` auto-generated via `pnpm -F @cendaro/ui icons`). |

---

<a id="cendarovalidators--domain-validation"></a>

### `@cendaro/validators` — Domain Validation

> Single source of truth for **Zod v4** (`zod/v4`) schemas, Venezuelan fiscal identifiers, exact-cent money arithmetic, Excel merged-cell normalization, Dual-RFM marketing intelligence, and the **20-module × 6-role RBAC permission matrix (`352` grants)**.

| Module                    | File                                                                                                        | Key Exports & Invariants                                                                                                                                                                                 |
| :------------------------ | :---------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **RBAC & Modules**        | [`src/authz.ts`](packages/validators/src/authz.ts)                                                          | `ERP_MODULES` (20 modules), `USER_ROLES` (`owner`, `admin`, `supervisor`, `employee`, `vendor`, `marketing`), `PERMISSION_ACTIONS` (`create`, `read`, `update`, `delete`, `approve`, `export`), `can()`. |
| **Universal IDP & RAG**   | [`src/rag.ts`](packages/validators/src/rag.ts) · [`src/ai-import.ts`](packages/validators/src/ai-import.ts) | 13 `RAG_DOCUMENT_TYPES`, SSRF-proof `isOwnedStorageUrl()`, `ragDocumentItemSchema`, `ImportCurrency` (`USD`/`CNY`/`VES`/`EUR`), and multimodal extraction contracts.                                     |
| **Excel Merge Unrolling** | [`src/xlsx-merges.ts`](packages/validators/src/xlsx-merges.ts)                                              | `unrollMergedSheetRows()` (2-row composite header propagation & vertical fill), `detectHeaderRowIndex()`, `isHelperWorksheetName()` (`ES`/`EN`/`ZH`).                                                    |
| **Customer 360° & RFM**   | [`src/campaigns.ts`](packages/validators/src/campaigns.ts)                                                  | `scoreDualRfmCohorts()` (`b2b_wholesale` vs `b2c_retail`), `evaluateCreditGate()`, `computeUnitWeightedInterpurchaseDays()`, `normalizeAndHashPiiSha256()`.                                              |
| **Venezuelan Fiscal**     | [`src/fiscal.ts`](packages/validators/src/fiscal.ts)                                                        | `seniatRifSchema` (`^[JVGEP]-\d{8}-\d$` with Modulo-11 check digit verification), `cedulaSchema`, fiscal document & retention validators.                                                                |
| **Monetary Precision**    | [`src/money.ts`](packages/validators/src/money.ts)                                                          | `orderTotals()`, `addMoney()`, `subtractMoney()`, `multiplyMoney()`, `roundMoney2()` — exact integer-cent helpers preventing IEEE 754 float drift.                                                       |
| **FX & Workspace Plans**  | [`src/rates.ts`](packages/validators/src/rates.ts) · [`src/plans.ts`](packages/validators/src/plans.ts)     | `MAX_AUTOMATIC_RATE_DEVIATION` (`5%` hold threshold), `WORKSPACE_PLANS` (`starter`, `pro`, `enterprise`), seat & storage quotas.                                                                         |

<p align="right"><a href="#top">↑ Back to top</a></p>

---

## 🧭 ERP Modules

Cendaro organizes its operational surface into **20 canonical permission modules** rendered across **28 authenticated Next.js App Router route groups** (`apps/erp/src/app/(app)/`), complemented by a public **AI Search & Generative Engine Optimization (GEO)** surface (`apps/erp/src/app/(marketing)/`).

```mermaid
flowchart TB
  subgraph OP["1 · SUPPLY CHAIN, CONTAINERS & UNIVERSAL IDP"]
    M1["/catalog · /catalog/import<br/>Products, UoM, Multi-Currency Import Wizard"]
    M2["/inventory<br/>Multi-Warehouse Ledger, Cycle Counts & Kardex"]
    M3["/containers<br/>Maritime Imports, Landed Costing & Packing Lists"]
    M4["/documents<br/>AI Document Hub (13 Types · 50MB · Cited Q&A)"]
  end

  subgraph COM["2 · COMMERCIAL, POS & BILLING"]
    M5["/pos<br/>Counter POS, Split USD/Bs & Auto-Invoicing"]
    M6["/orders · /quotes<br/>B2B Order Lifecycle & Replenishment Quotes"]
    M7["/delivery-notes · /invoices · /print<br/>Dispatch Vouchers, Internal & Fiscal Billing"]
    M8["/vendors · /marketplace · /whatsapp<br/>Row-Scoped Field Portal & Assisted Channels"]
  end

  subgraph CRM["3 · CUSTOMER 360° & COMMERCIAL GROWTH"]
    M9["/customers · /customers/[id]<br/>5-Tab Post-Sale 360° Dossier & WORM Consent"]
    M10["/marketing<br/>Dual-RFM, Replenishment Radar, Container Match & ROI"]
  end

  subgraph FIN["4 · TREASURY, PRICING & RECEIVABLES"]
    M11["/rates · /pricing<br/>BCV/CNY Sync, 5% Holds & Price Rules"]
    M12["/payments · /cash-closure<br/>Multi-Method Verification & Blind Cash Close"]
    M13["/accounts-receivable<br/>AR Aging, Retentions & Installments"]
  end

  subgraph GOV["5 · EXECUTIVE CONTROL & GOVERNANCE"]
    M14["/dashboard · /reports · /onboarding<br/>KPIs, Financial Reconciliation & Setup"]
    M15["/users · /audit · /alerts · /settings<br/>6-Role RBAC, SHA-256 WORM Audit & Config"]
  end

  OP --> COM --> CRM --> FIN --> GOV
```

<details>
<summary><strong>📋 Full Authenticated Route Reference (All 28 Route Groups in <code>apps/erp/src/app/(app)/</code>)</strong></summary>

|  #  | Route                  | Domain Group | Operational Capabilities                                                                                                                                              |
| :-: | :--------------------- | :----------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
|  1  | `/dashboard`           | Control      | Executive KPI cards, USD/Bs revenue & gross margin charts, onboarding progress checklist, low-stock telemetry.                                                        |
|  2  | `/catalog`             | Operations   | Product master, brands, categories, suppliers, multi-tier USD prices, UoM equivalences, and multi-currency Excel/PDF import wizard (`/catalog/import`).               |
|  3  | `/inventory`           | Operations   | Multi-warehouse stock ledger, channel allocations, inter-warehouse transfers, blind cycle counts, warehouse stock import (`/inventory/warehouse/[id]/import`).        |
|  4  | `/containers`          | Operations   | Maritime container tracking, multi-currency AI packing list confirmation, landed cost averaging (`costAvg`), document vault & reception workflow.                     |
|  5  | `/documents`           | AI / IDP     | Universal AI Document Hub: private signed uploads (`<= 50 MB`, 13 doc types), durable ingestion queue, relational line-item inspector, and cited Q&A.                 |
|  6  | `/pos`                 | Sales        | Counter Point of Sale with barcode scanner, SENIAT RIF/Cédula check, split USD/Bs settlement, express consent opt-in, and automatic `FAC-XXXXXX` slip.                |
|  7  | `/orders`              | Sales        | Omnichannel sales order lifecycle (`draft` → `confirmed` → `dispatched` → `delivered` → `invoiced`), campaign attribution, and reversal safeguards.                   |
|  8  | `/quotes`              | Sales        | Commercial & 1-click replenishment quotations with validity windows and idempotent conversion into sales orders.                                                      |
|  9  | `/delivery-notes`      | Sales        | Sequential warehouse dispatch notes (`GDE-XXXXXX`) with line-item verification and recipient confirmation.                                                            |
| 10  | `/invoices`            | Sales        | Sequential internal invoices (`FAC-XXXXXX`) auto-issued on POS/B2B close plus SENIAT fiscal document emission & withholding linkage.                                  |
| 11  | `/customers`           | CRM 360°     | Customer registry & 5-tab **360° Post-Sale Dossier** (`/customers/[id]`): Net LTV, Dual-RFM badge, WORM consent history, invoices, top SKUs & SENIAT data.            |
| 12  | `/marketing`           | Growth       | Native Marketing Intelligence Hub: Dual-RFM segments & tags, stock-aware replenishment radar, container buyer activation, closed-loop USD ROI & `SHA-256` Ads export. |
| 13  | `/vendors`             | Sales        | Row-scoped field sales portal: assigned customer portfolio, self-service order placement, commission ledger.                                                          |
| 14  | `/rates`               | Finance      | Live BCV, Parallel, and RMB/USD exchange rate desk, spread telemetry, multi-currency calculator, historical rate log.                                                 |
| 15  | `/pricing`             | Finance      | Margin rules, BCV deviation holds (≥ 5%), controlled repricing events, and immutable price history.                                                                   |
| 16  | `/payments`            | Finance      | Payment verification hub supporting Pago Móvil, Bank Wire, Zelle, Cash USD/Bs, Biopago, and receipt evidence uploads.                                                 |
| 17  | `/cash-closure`        | Finance      | Daily blind cash reconciliation (_Cierre de Caja_) verifying cashier declarations against server-computed ledger totals.                                              |
| 18  | `/accounts-receivable` | Finance      | Customer debt aging, installment schedules, SENIAT IVA/ISLR withholdings, and BCV-indexed partial abonos.                                                             |
| 19  | `/reports`             | Control      | Executive analytics: double-entry financial reconciliation, inventory valuation, gross margin breakdowns, and SENIAT _Libro de Ventas_.                               |
| 20  | `/marketplace`         | Channels     | Mercado Libre encrypted account structure and order event DLQ model.                                                                                                  |
| 21  | `/whatsapp`            | Channels     | Assisted WhatsApp sales workflow with pre-formatted order summaries and payment instructions.                                                                         |
| 22  | `/users`               | Control      | Workspace member administration, signed employee invitation links, 6-role RBAC assignment, seat quotas, and MFA visibility.                                           |
| 23  | `/audit`               | Control      | Tamper-evident SHA-256 hash-chained audit trail with cryptographic integrity verification and signed export.                                                          |
| 24  | `/alerts`              | Control      | Operational alert center for rate deviations, overdue receivables, and integration sync failures.                                                                     |
| 25  | `/settings`            | Control      | Workspace profile, fiscal legal entities/branches, module toggles, notification buckets, full data portability export, and TOTP MFA (`/settings/security`).           |
| 26  | `/onboarding`          | Control      | Guided workspace provisioning flow for new organizations.                                                                                                             |
| 27  | `/print`               | Operations   | Clean print-ready vouchers (`/print/[docType]/[id]`) for orders, quotes, delivery notes, and invoices.                                                                |
| 28  | `/platform-admin`      | Governance   | Fail-closed operator console (`SUPER_ADMIN_EMAILS`) for inbound commercial leads and plan activation.                                                                 |

</details>

### Public Marketing & AI Search (GEO) Surface

In addition to the authenticated ERP, `@cendaro/erp` serves a zero-hallucination public marketing and AI ingestion surface verified by [`content.guard.test.ts`](apps/erp/src/app/_components/landing/content.guard.test.ts):

- **Machine-Readable LLM Knowledge Bases**: Dynamic [`/llms.txt`](apps/erp/src/app/llms.txt/route.ts) and [`/llms-full.txt`](apps/erp/src/app/llms-full.txt/route.ts) endpoints following the `llmstxt.org` v2 specification for zero-noise ingestion by ChatGPT Search, Perplexity, Claude, and Google Gemini.
- **Connected Schema.org `@graph` JSON-LD**: Linked `Organization`, `WebSite`, `SoftwareApplication`, `ItemList`, `FAQPage`, and `VideoObject` structured data in [`seo.tsx`](apps/erp/src/app/_components/landing/seo.tsx).
- **Instant Search Indexing**: Post-deploy **IndexNow** + Google WebSub + Search Console notification pipeline via [`scripts/seo/ping-indexnow.mjs`](scripts/seo/ping-indexnow.mjs).

<p align="right"><a href="#top">↑ Back to top</a></p>

---

## 🗄 Database Schema

The core domain model in [`packages/db/src/schema.ts`](packages/db/src/schema.ts) enforces strict referential integrity, compound multi-tenant foreign keys `(entity_id, workspace_id)`, `ENABLE + FORCE ROW LEVEL SECURITY`, and single-writer database triggers across **94 tables**.

```mermaid
erDiagram
  Workspace ||--o{ WorkspaceMember : "authorizes"
  Workspace ||--o{ WorkspaceModule : "enables"
  Workspace ||--o{ LegalEntity : "operates"

  Product ||--o{ ProductEmbedding : "indexed_in"
  Product ||--o{ StockLedger : "stocked_in"
  Warehouse ||--o{ StockLedger : "stores"
  Container ||--o{ ContainerItem : "manifests"
  Product ||--o{ ContainerItem : "matched_to"

  Workspace ||--o{ RagDocument : "vaults"
  RagDocument ||--o{ RagDocumentChunk : "hybrid_chunks"
  RagDocument ||--o{ RagDocumentItem : "sql_line_items"
  RagDocument ||--o{ RagPiiVault : "encrypts_pii"

  Customer ||--o| CustomerMarketingProfile : "preferences"
  Customer ||--o{ CustomerConsentEvent : "worm_consent"
  Customer ||--o| CustomerIntelligenceSnapshot : "dual_rfm_ltv"
  Customer ||--o{ SalesOrder : "places"
  SalesOrder ||--|| InternalInvoice : "auto_issues"
  InternalInvoice ||--o{ InternalInvoiceItem : "bills_lines"
  MarketingCampaign ||--o{ MarketingCampaignMember : "targets"
  MarketingCampaign ||--o{ SalesOrder : "attributes_roi"
  SalesOrder ||--o{ AccountReceivable : "generates"
```

<p align="right"><a href="#top">↑ Back to top</a></p>

---

## 🧠 Universal IDP & Hybrid RAG Engine

Cendaro's document intelligence engine turns raw commercial paperwork (**13 canonical document types** up to **50 MB**) into exact relational line items and grounded trilingual answers (`ES` / `EN` / `ZH`)—holding **zero PostgreSQL connections** during external AI HTTP inference and cutting routine API calls by **60–100%**.

### Multimodal Ingestion & Dual-Store Topology

```mermaid
%%{init: {'flowchart': {'wrappingWidth': 380, 'nodeSpacing': 36, 'rankSpacing': 42}}}%%
flowchart TB
  DOC(["Commercial Upload · 13 Schemas (<= 50 MB)<br/>.pdf · .xlsx · .xls · .csv · Images"])
  QUEUE[["Durable Async Queue (document_ingestion_job)<br/>SSRF + SHA-256 Dedupe · FOR UPDATE SKIP LOCKED<br/>deferRlsTransaction = true (0 Held DB Conns)"]]

  VLM["Gemini 3.8 VLM Multimodal Vision<br/>Scanned PDFs, B/Ls, DUAs & Photos<br/>(Automatic flash-lite Failover)"]
  XLSX["Merged-Sheet & Photo Compiler<br/>Unrolls 2-Row !merges + xl/drawings<br/>CNY/VES/EUR -> USD · 0ms Profile Cache"]

  SCRUB{{"Pre-Wire Zero-PII & Cost Airlock<br/>Tokenizes SENIAT RIF · IBAN · Cards · FOB Costs"}}

  VAULT[("rag_pii_vault<br/>Per-Tenant HKDF-SHA256<br/>AES-256-GCM (12B IV · 16B Tag)")]
  CHUNKS[("rag_document_chunks<br/>100:1 Batch gemini-embedding-001<br/>halfvec(1536) HNSW + search_tsv GIN")]
  ITEMS[("rag_document_items<br/>Exact SQL Numeric Rows<br/>qty · cartons · kg · cbm · total_usd")]

  DOC --> QUEUE
  QUEUE -->|"PDF / Scanned Image"| VLM
  QUEUE -->|"XLSX / XLS / CSV"| XLSX
  VLM --> SCRUB
  XLSX --> SCRUB
  SCRUB -.->|"Ciphertext"| VAULT
  SCRUB -->|"Surrogate Chunks (ES/EN/ZH)"| CHUNKS
  SCRUB -->|"Exact Line Items"| ITEMS
```

### Adaptive Dual-Path Retrieval & Zero-PII Synthesis

```mermaid
sequenceDiagram
  autonumber
  actor U as User / Copilot
  participant G as Guardrails & L1 LRU
  participant R as Adaptive Router
  participant DB as PostgreSQL 17 (RLS)
  participant RK as Confidence Reranker
  participant AI as Spotlighted Synthesis

  U->>+G: Ask Document Question (/documents or ⌘K)
  G->>G: UTF-8 NFKC + Plane-14 Strip & Prompt-Injection Check
  alt Tenant L1 LRU or Single-Flight Cache Hit (MED-01)
    G-->>U: Instant Cached Cited Answer (0 API Calls)
  else Cache Miss
    G->>+R: Sanitized Query + Workspace Role Context
    par Quantitative Totals / Counts
      R->>+DB: Exact SUM / COUNT / AVG + roundMoney2 (rag_document_items)
      DB-->>-R: Deterministic Numeric Summary (0 LLM Math Drift)
    and Semantic / SKU / Clause Retrieval
      R->>+DB: Hybrid RRF k=60 (halfvec HNSW + search_tsv GIN)
      DB-->>-R: Top-35 Tenant-Isolated Chunks (READ ONLY Tx)
      R->>+RK: Evaluate Top-1 Margin & Exact Code Overlap
      alt Clear Winner (< 0.2ms)
        RK-->>R: Deterministic Rank (0 LLM Calls)
      else Ambiguous Tie
        RK-->>-R: gemini-3.5-flash-lite Listwise Top-K
      end
    end
    R->>+AI: 128-Bit Nonced <DATA_BOUNDARY> + Evidence
    AI->>AI: zod/v4 Citations + Barcode-Safe Output DLP
    AI->>DB: Role-Gated Vault Rehydration + WORM rag_audit_log
    AI-->>-R: Verified Grounded Payload (0% FOB Leak to Floor)
    R-->>-G: Cited Answer + Exact Totals
    G-->>-U: Render Answer with Clickable Citations
  end
```

| Stage & Subsystem                        | Engineering Mechanism                                                                                                                                                                                                                                               | Operational & Cost Guarantee                                                                               | Source & CI Proof                                                                                                                                                                                      |
| :--------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **01 · Multimodal VLM & Excel Engine**   | Routes scanned/hybrid PDFs & photos to `gemini-3.8-flash` (`flash-lite` failover) while spreadsheets run deterministic `!merges` header propagation, `xl/drawings` cell-photo anchoring, `0 ms` cached supplier profiles, and `CNY`/`VES`/`EUR` → `USD` conversion. | Eliminates lost tables on scanned manifests and avoids redundant token spend on repeat supplier layouts.   | [`document-extractor.ts`](packages/api/src/services/ai/document-extractor.ts) · [`xlsx-merges.ts`](packages/validators/src/xlsx-merges.ts)                                                             |
| **01b · Zero-Hold Durable Queue**        | Private signed uploads (`workspace-documents`) enqueue into `document_ingestion_job` (`FOR UPDATE SKIP LOCKED`) with `SHA-256` content deduplication and `deferRlsTransaction: true`.                                                                               | **0 Supavisor pool connections held** during slow VLM or embedding HTTP round-trips.                       | [`storage-and-queue.ts`](packages/api/src/services/rag/storage-and-queue.ts) · [`trpc.ts`](packages/api/src/trpc.ts)                                                                                   |
| **02 · Pre-Wire PII & FOB Cost Vault**   | Scrubs SENIAT RIFs, tax IDs, IBANs, payment cards, and confidential FOB unit costs _before_ any external API call, encrypting values in `rag_pii_vault` via per-workspace **HKDF-SHA256 + `AES-256-GCM`** (`12B` IV, `16B` auth tag).                               | **0% cleartext PII or import cost exposure** to LLM providers; supports instant GDPR crypto-shredding.     | [`pii-vault.ts`](packages/api/src/services/rag/pii-vault.ts) · [`pii-detector.ts`](packages/api/src/services/rag/pii-detector.ts)                                                                      |
| **02b · Dual-Store PostgreSQL Indexing** | Persists `100:1` batched `gemini-embedding-001` (`1536d` L2) chunks into `rag_document_chunks` (`extensions.halfvec(1536)` HNSW + Spanish/`simple` `search_tsv` GIN) alongside exact SQL `numeric` rows in `rag_document_items`.                                    | **50% HNSW index RAM reduction** via `halfvec` while preserving exact cent and unit math in SQL.           | [`ingest.ts`](packages/api/src/services/rag/ingest.ts) · [`embeddings.ts`](packages/api/src/services/rag/embeddings.ts)                                                                                |
| **03 · Dual-Path SQL + `RRF (k=60)`**    | Quantitative queries execute deterministic `SUM`/`COUNT`/`AVG` + `roundMoney2` over `rag_document_items`; qualitative/code queries fuse dense trilingual semantics (`ES`/`EN`/`ZH`) with exact SKU/BL FTS, gated by a **`< 0.2 ms` deterministic reranker**.        | **`Recall@5 ≥ 0.92`**, **`MRR@10 ≥ 0.85`**, zero LLM arithmetic drift, and **60–100% fewer** API calls.    | [`search.ts`](packages/api/src/services/rag/search.ts) · [`reranker.ts`](packages/api/src/services/rag/reranker.ts) · [`rag-eval-benchmark.test.ts`](packages/api/test/rag/rag-eval-benchmark.test.ts) |
| **03b · Spotlighted Grounded Synthesis** | Wraps retrieved evidence in random **128-bit nonced `<DATA_BOUNDARY>`** tags, validates `zod/v4` citations, rehydrates vault tokens strictly for `owner`/`admin`/`supervisor`, and scans outputs through barcode-safe DLP into WORM `rag_audit_log`.                | Clickable citations to `/documents` & `/containers` with **0% FOB margin leakage** to non-executive roles. | [`qa.ts`](packages/api/src/services/rag/qa.ts) · [`guardrails.ts`](packages/api/src/services/rag/guardrails.ts) · [`rag.ts`](packages/api/src/routers/rag.ts)                                          |

<details>
<summary><strong>🔬 View Canonical Document Schemas (13 Types) &amp; Structure-Aware Chunking Matrix</strong></summary>
<br/>

- **13 Supported Commercial Document Types ([`packages/validators/src/rag.ts`](packages/validators/src/rag.ts))**: `packing_list` · `commercial_invoice` · `fiscal_invoice` · `delivery_note` · `inventory_sheet` · `catalog_sheet` · `bill_of_lading` · `customs_declaration` · `purchase_invoice` · `payment_proof` · `contract` · `price_list` · `general_document`.
- **6 Structure-Aware Chunk Topologies**: `document_summary` · `row_group` · `customs_logistics` · `payment_terms` · `clause_section` · `table_segment`—preserving parent invoice/container headers across paginated manifests so row chunks never lose shipper, incoterm, or currency context.
- **API & Token Minimalism ([`gemini-structured.ts`](packages/api/src/services/ai/gemini-structured.ts))**: Combines static-prefix prompt caching, intra-batch SHA text deduplication, tenant-keyed `Single-Flight` LRU request coalescing (`MED-01`), SQL-first container short-circuiting, and confidence-gated Stage-2 reranking (`flash-lite` listwise invoked strictly on narrow score ties).

</details>

<p align="right"><a href="#top">↑ Back to top</a></p>

---

## 📈 Customer 360° & Marketing Intelligence

Every completed sale automatically enriches a live post-sale customer profile and powers native commercial growth workflows inside `/customers/[id]` and `/marketing`—**consuming zero external AI API tokens (`$0` inference cost)**.

```mermaid
flowchart LR
  S1["POS Checkout or<br/>B2B Order Invoiced"] --> S2["Idempotent Auto-Invoice<br/>(FAC-XXXXXX + Line Items)<br/>& WORM Consent Event"]
  S2 --> S3["Customer 360° Dossier<br/>Net LTV (Orders - Credit Notes)<br/>Dual-RFM (B2B vs B2C) + Credit Gate"]
  S3 --> S4["4 Native Growth Engines<br/>1. Dual-RFM Segments & Tags<br/>2. Stock-Aware Replenishment Radar<br/>3. Container-Arrival Buyer Match<br/>4. Internal Vendor Call-Lists"]
  S4 --> S5["1-Click Replenishment Quote<br/>Closed-Loop campaign_id USD ROI<br/>XLSX Sheet & SHA-256 Ads CSV"]
  S5 -. "campaign_id Attribution" .-> S1
```

| Growth Engine                           | Business & Security Design                                                                                                                                                                                                                                                                              |
| :-------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Auto-Invoicing Integrity**            | [`ensureInternalInvoiceForOrder`](packages/api/src/services/order-lifecycle.ts) atomically issues `InternalInvoice` + `InternalInvoiceItem` rows on `sales.checkoutPos` and `invoiced` transitions (and cancels symmetrically on order reversal).                                                       |
| **Zero-Contention WORM Consent**        | Marketing preferences live in satellite tables (`customer_marketing_profile` + immutable `customer_consent_event` guarded by trigger `42501`), avoiding row-lock contention on `public.customer` during credit checkouts.                                                                               |
| **Dual-Distribution RFM & Credit Gate** | Evaluates `B2B Wholesale` and `B2C Retail` cohorts on separate quintile distributions so high-ticket distributors never distort retail rankings; exposes a safe `creditGate` (`eligible_credit_vip`, `cash_prepaid_only`, `blocked_overdue`) without leaking raw AR debt or FOB margins to `marketing`. |
| **Stock-Aware Replenishment Radar**     | Computes unit-weighted interpurchase velocity per customer-SKU pair and cross-checks live sellable warehouse stock so sales reps only pitch items currently in inventory, generating pre-filled quotes in **1 click**.                                                                                  |
| **Container-Arrival Buyer Activation**  | Cross-references incoming/received `ContainerItem` SKUs and categories against historical buyer affinity to produce immediate pre-sale and arrival call lists (with `0%` FOB cost visibility).                                                                                                          |
| **Privacy-Safe Ads Audience Export**    | Exports clean `.xlsx` vendor call sheets or normalized **SHA-256 hashed `.csv`** files (`email`, `phone`, `fn`, `ln`, `country`) ready for Google Ads Customer Match and Meta Custom Audiences with zero cleartext PII exposure.                                                                        |

<p align="right"><a href="#top">↑ Back to top</a></p>

---

## 🔐 Security

Cendaro enforces an **8-Layer Zero-Trust & Defense-in-Depth Security Architecture** organized across four hardened perimeters—combining mandatory admin MFA, AST-verified RBAC, PostgreSQL `FORCE ROW LEVEL SECURITY`, append-only cryptographic ledgers, and pre-wire AI data loss prevention.

### 8-Layer Defense-in-Depth Topology

```mermaid
%%{init: {'flowchart': {'wrappingWidth': 360, 'nodeSpacing': 28, 'rankSpacing': 44}}}%%
flowchart TB
  ING(["HTTPS Request · Auth · Upload · AI Prompt"])

  L7["L7 · Transport & Upload Guards<br/>HSTS Preload · Per-Request CSP Nonce<br/>CSRF Origin · SSRF & 10MB Zip Caps"]
  L1["L1 · Auth, Turnstile & MFA<br/>HttpOnly SSR Cookies · Local JWKS<br/>Mandatory Owner/Admin TOTP AAL2"]
  L6["L6 · Persistent Rate Limiting<br/>PostgreSQL 5/60s IP · 10/15m Account<br/>15m Hard Lockout · 4-Rule AI Quotas"]

  L2[["L2 · Declarative RBAC & Scoping<br/>5 AST meta.authz Builders · 352 Grants<br/>Vendor Scope · 0% FOB/Debt Leak"]]
  L8[["L8 · Session & Supply-Chain Gate<br/>Dual-Layer 30m Idle Auto-Logout<br/>SHA-Pinned CI · 24h Quarantine · CodeQL"]]

  L3[("L3 · PostgreSQL 17 FORCE RLS<br/>SET LOCAL ROLE app_user + app.workspace_id<br/>SET TRANSACTION READ ONLY (25006)<br/>Single-Writer Balance Triggers")]
  L4[("L4 · WORM & GCM-256 Vaults<br/>Advisory-Locked SHA-256 Audit Chain<br/>RFC 6962 Merkle · WORM Consent (42501)<br/>Per-Tenant HKDF Secret Vaults")]
  L5{{"L5 · Zero-PII AI Guardrails & DLP<br/>Pre-Wire PII/FOB Scrub · Plane-14 Strip<br/>128-Bit Nonced Spotlighting · MED-01 LRU"}}

  ING --> L7 & L1 & L6
  L7 & L1 & L6 --> L2
  L8 -.->|"30m Idle & CI Gate"| L2
  L2 -->|"Scoped SQL Tx"| L3
  L2 -->|"Audit & Vault Keys"| L4
  L2 -->|"Deferred-RLS AI IO"| L5
  L5 -.->|"Tokenize / Rehydrate"| L4
```

|  Layer   | Security Controls & Cryptographic Primitives                                                                                                                                                                                               | Threat Vector Neutralized                                                                   | Enforcement & CI Verification                                                                                                                                        |
| :------: | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`L1`** | **SSR Cookie Auth, Bot Defense & Enforced MFA** — `HttpOnly` `SameSite=Lax` sessions, local JWKS verification, constant-time login responses, Cloudflare Turnstile CAPTCHA, and mandatory **TOTP MFA (`aal2`)** for `owner` & `admin`.     | Credential stuffing, username timing oracles, and privileged account takeover.              | [`proxy.ts`](apps/erp/src/proxy.ts) · [`mfa-enforcement.ts`](packages/api/src/services/mfa-enforcement.ts)                                                           |
| **`L2`** | **Declarative RBAC & Horizontal Scoping** — 5 typed `meta.authz` builders across **6 roles × 20 modules (`352` grants)**; roles read strictly from `workspace_member` (never mutable `user_metadata`), plus vendor & cost scoping.         | Vertical privilege escalation, client `user_metadata` forgery, and horizontal BOLA leaks.   | [`procedure-authz-coverage.test.ts`](packages/api/src/__tests__/procedure-authz-coverage.test.ts) · [`role-matrix-audit.mjs`](scripts/checks/role-matrix-audit.mjs)  |
| **`L3`** | **PostgreSQL `FORCE RLS` & Read-Only Isolation** — `ENABLE + FORCE ROW LEVEL SECURITY` bound via InitPlan `app.workspace_id`, `SET LOCAL ROLE app_user`, `SET TRANSACTION READ ONLY` (`SQLSTATE 25006`), and single-writer DB triggers.    | Cross-tenant SQL leakage, accidental writes in read routes, and IEEE-754 float drift.       | [`trpc.ts`](packages/api/src/trpc.ts) · [`schema.ts`](packages/db/src/schema.ts)                                                                                     |
| **`L4`** | **Cryptographic WORM Ledgers & Key Vaults** — Append-only `audit_log` & `rag_audit_log` serialized via `pg_advisory_xact_lock` (`prev_hash` + `SHA-256`), daily **RFC 6962** Merkle notarization, WORM consent (`42501`), & `AES-256-GCM`. | Silent database record tampering, audit history deletion, and cross-tenant key reuse.       | [`audit-router.ts`](packages/api/src/modules/audit-router.ts) · [`pii-vault.ts`](packages/api/src/services/rag/pii-vault.ts)                                         |
| **`L5`** | **AI Guardrails, Spotlighting & Output DLP** — Pre-wire PII/FOB tokenization, UTF-8 `NFKC` + **Plane-14 steganography stripping**, random **128-bit nonced `<DATA_BOUNDARY>`** tags, `ES`/`EN` injection classifier, DLP, and `MED-01`.    | Indirect prompt injection (`OWASP LLM01`), PII/FOB exfiltration (`LLM02`), and cache leaks. | [`guardrails.ts`](packages/api/src/services/rag/guardrails.ts) · [`rag-redteam.test.ts`](packages/api/test/rag/rag-redteam.test.ts)                                  |
| **`L6`** | **Persistent Dual-Vector Rate Limiting** — PostgreSQL-backed sliding windows (`rate_limit_bucket` & `rate_limit_lockout`): `5/60s` per IP + `10/15m` per account, **15-minute hard lockout** after 8 failures, and 4-rule AI quotas.       | Distributed brute-force attacks, serverless cold-start limiter bypass, and quota abuse.     | [`SECURITY.md`](SECURITY.md) · [`schema.ts`](packages/db/src/schema.ts)                                                                                              |
| **`L7`** | **Transport, Nonced CSP & Upload Hardening** — `HSTS preload`, per-request **CSP `'nonce-…' 'strict-dynamic'`**, `X-Frame-Options: DENY`, CSRF `Origin` checks, strict redirect allowlist, SSRF-proof URLs, and `10 MB` / zip-bomb caps.   | Reflected/stored XSS, CSRF, SSRF storage probing, open redirects, and archive DoS.          | [`csp.mjs`](apps/erp/csp.mjs) · [`proxy.ts`](apps/erp/src/proxy.ts)                                                                                                  |
| **`L8`** | **Session Lifecycle & Supply-Chain Gate** — Dual-layer **30-minute idle auto-logout** (Edge cookie + DB `user_session_activity`), SHA-pinned GitHub Actions, **24-hour npm release quarantine** (`minimumReleaseAge: 1440`), & `CodeQL`.   | Unattended POS/office session hijacking and compromised upstream npm/CI dependencies.       | [`session-activity.ts`](packages/api/src/services/session-activity.ts) · [`pnpm-workspace.yaml`](pnpm-workspace.yaml) · [`codeql.yml`](.github/workflows/codeql.yml) |

<details>
<summary><strong>🛡️ View Role Data-Redaction Boundaries, CI Governance &amp; Vulnerability Disclosure SLA</strong></summary>
<br/>

- **Strict Role Data-Redaction Boundaries**:
  - `owner` / `admin`: Full workspace governance, WORM audit chain verification, and mandatory TOTP MFA (`aal2`).
  - `supervisor`: Operational approvals and authorized vault rehydration without tenant-destructive settings access.
  - `employee` / `vendor` / `marketing`: **0% visibility into confidential import/FOB costs or gross margins** across tRPC responses, RAG chunks, and Copilot answers; `vendor` queries are row-scoped strictly to assigned portfolios via [`vendor-scope.ts`](packages/api/src/modules/vendor-scope.ts), and `marketing` receives sanitized `creditGate` states without raw AR debt balances.
- **Continuous CI Governance & Responsible Disclosure**: Enforced on every push via SHA-pinned workflows ([`ci.yml`](.github/workflows/ci.yml) & [`codeql.yml`](.github/workflows/codeql.yml)), `ecc-agentshield` SOC2/ISO scanning, and our Safe-Harbor vulnerability disclosure program in [`SECURITY.md`](SECURITY.md) (`< 48h` acknowledgment SLA · `< 72h` triage).

</details>

<p align="right"><a href="#top">↑ Back to top</a></p>

---

## 🎨 Design System

Cendaro implements a bespoke **0-Radius Monochrome Design System** ([`tooling/tailwind/theme.css`](tooling/tailwind/theme.css)). Architectural clarity is achieved through sharp `1px` hairlines, high-contrast typographic hierarchy, and strict restraint: **color is never decorative—it only communicates semantic status or focus**.

### Core Design Rules (Enforced in CI by `design-guard.mjs --phase F9`)

1. **Zero Border Radius (`--radius: 0rem`)**: No `rounded-*` classes are permitted in application layouts, cards, inputs, dialogs, or buttons. `rounded-full` is reserved exclusively for semantic `StatusPill` / `Badge` chips and user avatars.
2. **Editorial & Tabular Typography (`apps/erp/src/app/layout.tsx`)**:
   - **UI Sans (`--font-hedvig-sans`)**: `Hedvig Letters Sans` (Weight `400`).
   - **Editorial Display (`--font-hedvig-serif`)**: `Hedvig Letters Serif` (Weight `400`).
   - **Tabular Numerals (`--font-geist-mono`)**: `Geist Mono` (`tabular-nums` / `tnum`) for all monetary columns, exchange rates, SKUs, and KPI counters.
   - **Weight Ceiling**: Maximum font weight is `font-medium` (`500`). `font-semibold` and `font-bold` are banned to prevent browser-synthesized faux bold rendering.
3. **Token-Only Color Architecture & WCAG AA Calibration**:
   - Raw hex (`#...`), `rgb(...)`, or Tailwind palette literals (`bg-blue-500`, `text-emerald-600`) are forbidden in `apps/erp/src`.
   - Every status chip resolves through `getStatus(domain, value)` in [`apps/erp/src/lib/status.ts`](apps/erp/src/lib/status.ts) paired with `<StatusPill />`.
   - All foreground/background pairs are mathematically verified for **WCAG AA contrast** in both Light and Dark themes by [`scripts/checks/contrast.mjs`](scripts/checks/contrast.mjs).

### Semantic Surface & Status Tokens (`tooling/tailwind/theme.css`)

| Token Category            | CSS Custom Property               | Light Mode Value                     | Dark Mode Value (`#0C0C0C` Canvas)       | Contrast & Purpose                             |
| :------------------------ | :-------------------------------- | :----------------------------------- | :--------------------------------------- | :--------------------------------------------- |
| **Canvas Surface**        | `--background` / `--surface`      | `hsl(0 0% 100%)` (`#ffffff`)         | `hsl(0 0% 5%)` (`#0c0c0c`)               | Primary application background.                |
| **Elevated Card / Sheet** | `--card` / `--sheet`              | `hsl(45 18% 96%)` / `#fafaf9`        | `hsl(0 0% 7%)` / `#0c0c0c`               | Containers, modals, and side drawers.          |
| **Muted Text**            | `--muted-foreground`              | `hsl(0 0% 38%)` (`6.20:1` AA)        | `hsl(0 0% 53%)` (`#878787`, `5.44:1` AA) | Secondary labels, captions, table headers.     |
| **Hairline Border**       | `--line` / `--border`             | `#e6e6e6`                            | `#1d1d1d`                                | Crisp `1px` structural grid dividers.          |
| **Status: Success**       | `--status-success-fg` / `-bg`     | `#007a3d` on `#ddf1e4`               | `#00c969` on `rgb(0 201 105 / 0.1)`      | Paid, delivered, active, high confidence.      |
| **Status: Warning**       | `--status-warning-fg` / `-bg`     | `#8a6500` on `rgb(255 208 43 / 0.1)` | `#ffd02b` on `rgb(255 208 43 / 0.1)`     | Pending review, partial payment, rate hold.    |
| **Status: Info**          | `--status-info-fg` / `-bg`        | `#1a56c4` on `#ddebff`               | `#4c8dff` on `rgb(31 111 235 / 0.1)`     | In transit, confirmed, informational state.    |
| **Status: Orange**        | `--status-orange-fg` / `-bg`      | `#b4470a` on `#ffedd5`               | `#f97316` on `rgb(249 115 22 / 0.1)`     | Low stock, customs clearance, replenishment.   |
| **Status: Destructive**   | `--status-destructive-fg` / `-bg` | `#c21f21` on `rgb(255 54 56 / 0.1)`  | `#ff3638` on `rgb(255 54 56 / 0.1)`      | Overdue AR, cancelled, rejected, out of stock. |

<p align="right"><a href="#top">↑ Back to top</a></p>

---

## 🚀 Getting Started

<a id="prerequisites--installation"></a>

### Prerequisites

| Requirement               | Version                              | Notes                                                                                         |
| :------------------------ | :----------------------------------- | :-------------------------------------------------------------------------------------------- |
| **Node.js**               | `>= 22.0.0` (`24.x` LTS recommended) | Matches `engines.node` in [`package.json`](package.json) and CI runtime (`NODE_VERSION: 24`). |
| **pnpm**                  | `10.30.3`                            | Enforced via `packageManager` field (Corepack compatible). Never use `npm`, `yarn`, or `bun`. |
| **PostgreSQL / Supabase** | PostgreSQL `17+` + `pgvector`        | Supabase project with Auth, private Storage, and Supavisor connection pooling enabled.        |

### Installation & Local Boot

```bash
# 1. Clone the repository and install workspace dependencies
git clone https://github.com/jesusjosezapata99-jpg/Cendaro.git
cd Cendaro
pnpm install

# 2. Configure local environment variables
cp .env.example .env
# -> Populate DATABASE_URL, NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY,
#    SUPABASE_SERVICE_ROLE_KEY, GEMINI_API_KEY, and PII_VAULT_MASTER_KEY

# 3. Start the ERP development server (Turbopack)
pnpm dev:erp
```

> [!CAUTION]
> **Database Safety Rule:** Never run `pnpm db:push` against a live production database. Schema changes must always be reviewed and applied sequentially through versioned SQL migrations in [`packages/db/migrations/`](packages/db/migrations).

<a id="environment-variables"></a>

### Environment Variables

All environment variables are strictly validated at build and startup time via [`apps/erp/src/env.ts`](apps/erp/src/env.ts) (`@t3-oss/env-nextjs` + `zod/v4`). See [`.env.example`](.env.example) for the complete local template:

| Variable                               |      Scope      | Required | Description                                                                                            |
| :------------------------------------- | :-------------: | :------: | :----------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                         |     Server      |    ✅    | PostgreSQL connection URL (routed via Supavisor `:6543` transaction pooler in serverless deployments). |
| `NEXT_PUBLIC_SUPABASE_URL`             | Client / Server |    ✅    | Supabase project base URL.                                                                             |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY`        | Client / Server |    ✅    | Supabase public anonymous API key.                                                                     |
| `SUPABASE_SERVICE_ROLE_KEY`            |   Server Only   |    ✅    | Supabase service-role secret key (strictly isolated to server-only modules).                           |
| `GEMINI_API_KEY`                       |   Server Only   | Optional | Google Gemini API key for multimodal VLM extraction, `gemini-embedding-001`, and grounded RAG Q&A.     |
| `PII_VAULT_MASTER_KEY`                 |   Server Only   | Optional | 32+ char master secret for per-workspace HKDF + `AES-256-GCM` encryption in `rag_pii_vault`.           |
| `RAG_EMBEDDING_PROVIDER`               |   Server Only   | Optional | Embedding backend selector (`gemini` \| `openai` \| `local`; auto-detected when unset).                |
| `ENABLE_RAG_GUARDRAILS`                |   Server Only   | Optional | Enables prompt-injection & output DLP guardrails across AI endpoints (`true` by default).              |
| `GROQ_API_KEY`                         |   Server Only   | Optional | Optional text-only fallback provider for structured JSON inference under burst load.                   |
| `INTEGRATION_VAULT_KEY`                |   Server Only   | Optional | 32+ char secret for `AES-256-GCM` encryption of external OAuth tokens at rest.                         |
| `CRON_SECRET`                          |   Server Only   | Optional | Bearer secret (≥ 32 chars) authenticating scheduled `/api/cron/*` jobs.                                |
| `MFA_ENFORCEMENT_DATE`                 |   Server Only   | Optional | ISO UTC cutover date (`YYYY-MM-DD`) enforcing mandatory TOTP MFA (`aal2`) for `owner`/`admin`.         |
| `FISCAL_EMISSION_ENABLED`              |   Server Only   | Optional | Enables SENIAT fiscal numbering emission once authorized (`false` by default).                         |
| `RESEND_API_KEY` / `EMAIL_FROM`        |   Server Only   | Optional | Optional transactional auth/onboarding email delivery via Resend REST API.                             |
| `SUPABASE_AUTH_HOOK_SECRET`            |   Server Only   | Optional | Standard Webhooks secret verifying `/api/auth/hook/send-email` signatures.                             |
| `SUPER_ADMIN_EMAILS`                   |   Server Only   | Optional | Comma-separated operator emails allowed into `/platform-admin` (fails closed when unset).              |
| `EXCHANGE_RATE_API_KEY`                |   Server Only   | Optional | Fallback API key for USD/CNY exchange rate synchronization.                                            |
| `TURNSTILE_SECRET_KEY`                 |   Server Only   | Optional | Cloudflare Turnstile server secret key for `/api/auth/login` bot verification.                         |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`       |     Client      | Optional | Cloudflare Turnstile public widget site key.                                                           |
| `NEXT_PUBLIC_SENTRY_DSN`               | Client / Server | Optional | Sentry DSN for client, server, and edge error reporting.                                               |
| `NEXT_PUBLIC_SITE_URL`                 | Client / Server | Optional | Canonical public origin for SEO metadata, sitemaps, JSON-LD, and `/llms.txt`.                          |
| `NEXT_PUBLIC_CONTACT_WHATSAPP`         |     Client      | Optional | International WhatsApp digits for commercial access requests on the public site.                       |
| `NEXT_PUBLIC_CONTACT_EMAIL`            |     Client      | Optional | Public contact email address for commercial onboarding inquiries.                                      |
| `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` |     Client      | Optional | Google Search Console verification meta token.                                                         |

---

## 📜 Scripts

Run all commands from the repository root using `pnpm`:

| Category                     | Command                                           | Description                                                                                 |
| :--------------------------- | :------------------------------------------------ | :------------------------------------------------------------------------------------------ |
| **Development**              | `pnpm dev:erp`                                    | Start the `@cendaro/erp` Next.js 16 Turbopack server and its workspace dependencies.        |
| **Build**                    | `pnpm build`                                      | Execute a full production build across all packages via Turborepo (`turbo run build`).      |
| **Quality Gate**             | `pnpm typecheck`                                  | Run strict TypeScript verification (`tsc --noEmit`) across all workspaces.                  |
| **Quality Gate**             | `pnpm lint` / `pnpm lint:fix`                     | Run ESLint 10 flat-config linting with cache across all packages.                           |
| **Quality Gate**             | `pnpm format` / `pnpm format:fix`                 | Check or auto-format all files with Prettier 3.9.                                           |
| **Quality Gate**             | `pnpm lint:ws`                                    | Validate monorepo `package.json` consistency and dependency catalog alignment via `sherif`. |
| **Testing**                  | `pnpm test`                                       | Execute all Vitest unit, RAG benchmark, red-team, RBAC coverage, and content guard suites.  |
| **Testing (Real Postgres)**  | `pnpm -F @cendaro/api test:integration`           | Run RLS, concurrency lock, exact-money, and trigger integration suites on PostgreSQL 17.    |
| **Design & Security Guards** | `node scripts/checks/design-guard.mjs --phase F9` | Verify 0-radius rules, font-weight ceiling, token-only colors, and icon imports.            |
| **Design & Security Guards** | `node scripts/checks/contrast.mjs`                | Mathematically validate WCAG AA contrast ratios for all theme tokens in Light & Dark modes. |
| **Design & Security Guards** | `node scripts/checks/role-matrix-audit.mjs`       | Audit the 6-role × route access matrix against backend `ROLE_PERMISSIONS`.                  |
| **Design & Security Guards** | `pnpm security:agents:gate`                       | Run `ecc-agentshield` SOC2/ISO compliance & supply-chain security gate against baseline.    |
| **Database**                 | `pnpm db:generate`                                | Generate SQL migration files from Drizzle schema changes (`@cendaro/db`).                   |
| **Database**                 | `pnpm db:studio`                                  | Launch Drizzle Studio GUI to inspect the local database schema and records.                 |
| **UI & SEO**                 | `pnpm ui-add`                                     | Add a new component primitive to `@cendaro/ui`.                                             |
| **UI & SEO**                 | `pnpm seo:ping`                                   | Ping IndexNow, Google WebSub, and Search Console after production deployments.              |

<p align="right"><a href="#top">↑ Back to top</a></p>

---

## 🗺 Roadmap

| Phase  | Architectural Milestone                                                                                                                                                                                                   |    Status    |
| :----: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :----------: |
| **0**  | Monorepo foundation (`pnpm` + Turborepo), strict TypeScript 5.9, ESLint 10, Tailwind CSS v4.                                                                                                                              | ✅ Completed |
| **1**  | Core identity schema, 6-role RBAC permission matrix, and immutable `audit_log` foundation.                                                                                                                                | ✅ Completed |
| **2**  | Product catalog, multi-warehouse inventory ledger, and maritime container lifecycle.                                                                                                                                      | ✅ Completed |
| **3**  | Multi-currency pricing engine, automated BCV / CNY exchange rate sync, and ≥ 5% deviation holds.                                                                                                                          | ✅ Completed |
| **4**  | Omnichannel sales orders, POS checkout, quotes, delivery notes, internal invoices, and blind cash closures.                                                                                                               | ✅ Completed |
| **5**  | Assisted WhatsApp commerce workflows and encrypted Mercado Libre integration data model.                                                                                                                                  | ✅ Completed |
| **6**  | Executive KPI dashboard, row-scoped field vendor portal, commissions, and accounts receivable aging.                                                                                                                      | ✅ Completed |
| **7**  | Multi-layer security hardening: TOTP MFA (`aal2`), Cloudflare Turnstile, PostgreSQL rate limiting, and CSRF/HSTS guards.                                                                                                  | ✅ Completed |
| **8**  | 0-Radius Monochrome Design System (`Hedvig Letters` + `Geist Mono`) & WCAG AA contrast certification.                                                                                                                     | ✅ Completed |
| **9**  | Multi-tenancy (`workspace` isolation), `FORCE ROW LEVEL SECURITY`, and read-only transaction wrappers.                                                                                                                    | ✅ Completed |
| **10** | Credit notes (`credit_note`), Venezuelan SENIAT fiscal engine (`fiscal_document`, multi-rate IVA, IGTF 3%, withholdings), multi-branch, and SHA-256 WORM audit chain + RFC 6962 Merkle notarization.                      | ✅ Completed |
| **11** | Generative Engine Optimization (GEO): `/llms.txt`, `/llms-full.txt`, connected `@graph` JSON-LD, HiDPI dual-theme media, and IndexNow automation.                                                                         | ✅ Completed |
| **12** | Public self-onboarding, signed employee invite links, full company data portability export, and operator plan activation console.                                                                                         | ✅ Completed |
| **13** | **Universal IDP & SOTA Hybrid RAG (`/documents`)**: 13 doc types (`<= 50 MB`), Gemini VLM, Excel `!merges` + FX conversion, `halfvec(1536)` HNSW + FTS `RRF k=60`, confidence-gated reranker, PII Vault & SQL Q&A.        | ✅ Completed |
| **14** | **Customer 360° & Native Marketing Intelligence (`/marketing`)**: Auto-invoicing, WORM consent ledger, Dual-RFM (`B2B`/`B2C`), stock-aware replenishment radar, container buyer matching, USD ROI & `SHA-256` Ads export. | ✅ Completed |
| **15** | External outbound messaging connectors (WhatsApp Business Cloud API templates & bulk marketing email broadcasts).                                                                                                         |  🗓 Planned   |

<p align="right"><a href="#top">↑ Back to top</a></p>

---

## ⚖️ License

Cendaro ERP is open-source software licensed under the **[GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE)**.

Any party that modifies and distributes this software—or operates it as a network-accessible service—must make the complete corresponding source code available under the same license terms. For commercial licensing inquiries or enterprise deployment agreements, please contact the repository maintainers.

<br/>

<p align="right"><a href="#top">↑ Back to top</a></p>

---

<p align="center">
  <sub><strong>Cendaro ERP</strong> © 2026 — Engineered with precision for wholesale, import &amp; retail commerce.</sub>
</p>
