# SimLab Competency Hub

What is SimLab Competency Hub?
SimLab Competency Hub is an interactive web platform where science and engineering students perform virtual laboratory experiments, answer auto-graded lab questions, defend their understanding in an AI-powered oral viva, and track their practical skills—while teachers assign labs, review work, and monitor class performance in real time.
Instead of just giving a single score like "75/100", SimLab measures how well a student actually understands laboratory work across five practical skills: apparatus setup, measurement precision, data interpretation, troubleshooting & safety, and experimental design.
The Problem Statement
In schools and universities today, practical STEM lab education faces four major challenges:
Limited Lab Access & Expensive Equipment: Physical labs have restricted hours, limited instruments, and safety risks, so students rarely get enough hands-on practice or room to make mistakes and retry.
Shallow Virtual Labs: Most existing online lab simulators only let students drag sliders or watch animations—they don't verify whether the student actually understood the science behind the experiment.
Memorization & Easy Cheating on Retakes: When lab quizzes use the same static questions every time, students can simply memorize or share answers instead of learning the concepts.
Slow, Unclear Grading for Teachers: Faculty spend hours manually checking lab sheets and oral vivas across large classes, making it hard to spot which specific skill a student or class is struggling with.
The Solution (How SimLab Solves It)
SimLab brings interactive experimentation, intelligent assessment, and faculty analytics into one unified platform:
Hands-On Interactive Virtual Labs: Students run realistic, curriculum-aligned simulations (such as Ohm's Law, Acid-Base Titration, Photoelectric Effect, Convex Lens Optics, and PCR Gel Electrophoresis), adjust real apparatus controls, log observations, and see live graphs—anytime, safely from their browser.
Fresh Questions Every Time (No Memorization): On a student's first attempt, they complete curated syllabus questions. Whenever they retake a lab or start another assignment for the same experiment, Google Gemini automatically generates a brand-new, non-repeating set of questions (backed by a smart temporary cache to keep it fast and efficient).
Adaptive AI Viva & Socratic Lab Mentor: Just like a real lab examiner, an AI Viva grades students' written explanations against official rubrics and asks an adaptive follow-up question tailored to their level. If students get stuck during an experiment, an AI Lab Mentor gives Socratic hints instead of spoiling the answer.
Fair, Tamper-Proof Competency Tracking: All grading happens securely on the server. Each submission automatically updates the student's 5-skill competency profile (blending practical tasks and AI Viva scores) so students can clearly see their strengths and weak areas.
Complete Workflow for Teachers & Admins: Students enroll directly into their class cohorts (like PHY101-A or SCI204-B). Faculty immediately see their enrolled students, assign virtual labs to entire classes, review submissions with full AI Viva transcripts, override grades with feedback, and view class-wide insights to help struggling students early.

In One Sentence
SimLab turns virtual science labs from passive simulations into a complete, cheat-resistant learning and skill-assessment system for both students and faculty.


A full-stack STEM virtual laboratory and competency assessment platform built with **React 19, TypeScript, Express.js, Drizzle ORM, PostgreSQL (Supabase), and Google Gemini**.

SimLab combines 60fps client-side interactive lab simulations with a **zero-trust, server-authoritative backend**—featuring a dual-runtime Express gateway (local Node + WebSockets / Vercel Serverless), database-backed revocable JWT sessions, ACID-transactional grading, and an adaptive AI Viva Voce examiner backed by a two-tier PostgreSQL TTL question cache.

---

## Live Demo
https://simplab.ai.studio

---

## Key Highlights

- **5 Interactive 60fps Virtual Labs:** Ohm's Law, Acid-Base Titration, Photoelectric Effect, Convex Lens Optics, and PCR Gel Electrophoresis streaming structured `SimulationSnapshot` telemetry.
- **Dual-Runtime Express Backend:** A single Express application (`src/server/app.ts`) runs as a stateful Node + `ws` server locally and as an `esbuild`-bundled ESM serverless function (`api/index.js`) on Vercel.
- **Zero-Trust Security & RBAC:** Stateful JWTs verified against SHA-256 `token_hash` rows in PostgreSQL `sessions`, layered role checks (`student`, `teacher`, `admin`), tenant ownership verification, and IP rate limiting.
- **Two-Tier Gemini Question Cache:** Dynamically generates schema-validated lab questions on repeat attempts while caching unseen variants for 24h in PostgreSQL (`generated_assessment_cache`) to eliminate redundant LLM calls.
- **Server-Authoritative ACID Grading:** Re-grades all submissions server-side inside a single PostgreSQL transaction, computing 5-dimension mastery (70% practical + 30% AI Viva) and updating class analytics atomically.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS, Framer Motion, Recharts, jsPDF |
| **Backend & Realtime** | Node.js, Express.js, `ws` (Pair Lab WebSockets), `esbuild` (Vercel ESM bundle) |
| **Database & ORM** | PostgreSQL (Supabase / Supavisor Pooler), Drizzle ORM, `node-postgres` (`pg.Pool`) |
| **AI Orchestration** | `@google/genai` (`gemini-4-hydrogen` with `gemini-3.1-flash-lite` fallback), Strict JSON Schemas |
| **Auth & Security** | JWT + SHA-256 DB Sessions, `bcryptjs`, Firebase / Google SSO, RBAC, Sliding-Window Rate Limiter |

---

## High-Level System Architecture

```mermaid
flowchart TB
    subgraph Client["Client (Browser SPA — React 19 + TypeScript + Vite)"]
        direction LR
        UI_Student["Student Workspace<br/>5 Interactive 60fps Sims<br/>AutoGradedPanel & AI Viva"]
        UI_Faculty["Faculty Portal<br/>Cohorts, Assignment CRUD<br/>Overrides & AI Insights"]
        UI_Admin["Admin Console<br/>User Directory, Orgs<br/>Security Audit Logs"]
    end

    subgraph Gateway["Dual-Runtime API Gateway (Express.js)"]
        direction LR
        GW_Node["Local / Node Server (server.ts)<br/>http.createServer + Vite Middleware<br/>ws WebSockets (Pair Lab)"]
        GW_Vercel["Vercel Production (api/index.js)<br/>esbuild Single ESM Bundle<br/>Serverless (No app.listen, 30s max)"]
    end

    subgraph Core["Backend Core Layers"]
        direction LR
        subgraph Auth["Auth & Security Layer"]
            A1["Stateful JWT + DB Sessions<br/>bcryptjs & Firebase SSO<br/>RBAC + Ownership Checks<br/>IP Auth Rate Limiter"]
        end

        subgraph Services["Domain Services Layer"]
            S1["submissionService<br/>assessmentQuestionService<br/>vivaService & competencyEngine<br/>faculty / enrollment / notification"]
        end

        subgraph AI["AI Orchestration Layer"]
            AI1["@google/genai (Server-Side)<br/>gemini-4-hydrogen<br/>Fallback: gemini-3.1-flash-lite<br/>Strict JSON Schemas & Score Clamping"]
        end
    end

    subgraph Data["Relational Data Layer (PostgreSQL / Supabase)"]
        DB[("Supavisor Pooler (Port 6543, SSL)<br/>Drizzle ORM + node-postgres Pool<br/>17 Normalized Tables + JSONB<br/>ACID Transactions & 24h TTL Cache")]
    end

    Client -- "HTTPS (REST + Bearer JWT) & WS" --> Gateway
    Gateway --> Auth
    Gateway --> Services
    Auth --> DB
    Services --> AI
    Services -- "Drizzle ORM / pg Pool" --> DB
```

---

## Core Functional Workflows

### 1. Auth, Sessions & RBAC Flow
```mermaid
flowchart TD
    A(["Login / SSO or Protected API Call"]) --> B{"Within IP Rate Limit?"}
    B -- No --> C(["429 Too Many Requests"])
    B -- Yes --> D["Verify bcryptjs / Firebase SSO or JWT Signature"]
    D -- Invalid --> E(["401 Unauthorized"])
    D -- Valid --> F[("Check/Write SHA-256 token_hash in sessions")]
    F -- "REVOKED / EXPIRED" --> E
    F -- ACTIVE --> G{"requireRole + Resource Ownership?"}
    G -- Fail --> H(["403 Forbidden"])
    G -- Pass --> I[("Log to auth_events & Grant Access")]
```

### 2. Virtual Lab & Dynamic Question Generation
```mermaid
flowchart TD
    A(["Student Opens Lab Assignment"]) --> B{"Prior Submissions = 0?"}
    B -- Yes --> C[("Serve Curated Baseline Tasks")]
    C --> J(["Run 60fps Sim + Stream Telemetry"])
    B -- No --> D{"Exists in generated_assessment_sets?"}
    D -- Yes --> E[("Return Persisted Attempt Set")]
    E --> J
    D -- No --> F{"Unseen Variant in 24h TTL Cache?"}
    F -- "Cache Hit" --> G["Clone Tasks + Increment usage_count"]
    F -- "Cache Miss" --> H["Call Gemini with Strict JSON Schema"]
    H --> I1[("Normalize Rubrics & Save to 24h TTL Cache")]
    G --> I2[("Insert generated_assessment_sets ON CONFLICT DO NOTHING")]
    I1 --> I2
    I2 --> J
```

### 3. Adaptive AI Viva Examiner
```mermaid
flowchart TD
    A(["Student Submits Viva Answer"]) --> B[("Resolve Authoritative Rubric Server-Side")]
    B --> C["Gemini Structured Eval + Prompt-Injection Defense"]
    C --> D["Server Clamps Score: 0 to 100"]
    D --> E{"Compute Next Difficulty Tier"}
    E -- "Score >= 80" --> F["Advanced Tier"]
    E -- "Score 55 - 79" --> G["Intermediate Tier"]
    E -- "Score < 55" --> H["Foundation Tier"]
    F & G & H --> I[("Persist viva_responses + DB-Controlled adaptiveFollowUp")]
    I --> J(["Deliver Feedback & Q2 to Student"])
```

### 4. Server-Authoritative Grading & ACID Competency Rollup
```mermaid
flowchart TD
    A(["POST /api/submissions - Begin ACID Txn"]) --> B{"Active Enrollment & Attempts Allowed?"}
    B -- No --> C(["Rollback & Reject Submission"])
    B -- Yes --> D[("Load Server Tasks & Link Verified viva_sessions")]
    D --> E["Server-Side Re-Grading: MCQ, Numeric Tolerance, Viva Avg"]
    E --> F["competencyEngine: 70% Practical + 30% Viva"]
    F --> G[("Atomic Commit: submissions, student_competencies, competency_history, classes")]
    G --> H(["Return Authoritative Score & Report"])
```

### 5. Faculty Portal & Admin Console Operations
```mermaid
flowchart TD
    A(["Authorized Faculty / Admin Action"]) --> B{"Portal Role?"}
    B -- "Faculty: Manage" --> C["Cohort & Assignment CRUD + Trigger notifications"]
    B -- "Faculty: Grade" --> D[("Grade Override -> evaluation_history + auth_events")]
    B -- "Faculty: Analytics" --> E["AI Class Misconception Insights & CSV/jsPDF Export"]
    B -- "Admin" --> F[("Manage users, Revoke sessions, Audit auth_events")]
```

---

## Data Architecture (17 PostgreSQL Tables)

SimLab uses a **hybrid Relational + JSONB** schema via Drizzle ORM—enforcing strict SQL foreign keys, uniqueness constraints, and numeric scores while storing heterogeneous per-experiment telemetry and task payloads in JSONB.

| Domain | Tables | Purpose |
|---|---|---|
| **Identity & Security** | `users`, `sessions`, `auth_events`, `password_resets` | Accounts, revocable SHA-256 token hashes, immutable audit trail, Firebase SSO mapping |
| **Academic & Roster** | `classes`, `class_enrollments`, `class_students`, `assignments` | Course cohorts, canonical enrollments, attempt policies, and evaluation criteria |
| **Dynamic Assessment** | `generated_assessment_sets`, `generated_assessment_cache` | Idempotent per-attempt question sets and 24h TTL cross-student variant cache |
| **AI Viva Voce** | `viva_sessions`, `viva_responses` | Multi-turn oral defense state, server rubrics, clamped scores, and adaptive follow-ups |
| **Submissions & Grading** | `submissions`, `evaluation_history` | Authoritative graded attempts, apparatus telemetry JSONB, and immutable grade overrides |
| **Competency Analytics** | `student_competencies`, `competency_history` | Materialized 5-dimension mastery snapshot and time-series progression deltas |
| **Notifications** | `notifications`, `notification_reads` | Persistent faculty enrollment alerts and student read-state tracking |

---

## Engineering Trade-offs & Scaling Path (100k+ Users)

| Area | Current Implementation | Scaling Evolution (100k+ Users) |
|---|---|---|
| **DB Pooling** | Adaptive `pg.Pool` (`max: 3` serverless, Supavisor port 6543 SSL) | Add read replicas for faculty analytics; keep writes on primary |
| **Question Cache** | PostgreSQL 24h TTL table (`generated_assessment_cache`) | Pre-warm variant pools asynchronously via background worker queue |
| **AI Latency** | Synchronous Gemini call with model fallback | Move cold generation to async job queue (BullMQ / Inngest) + SSE |
| **Rate Limiting** | In-memory sliding-window `Map` in `auth.middleware.ts` | Move counters to Upstash Redis for cross-lambda consistency |
| **Pair Lab WS** | `ws` attached to Node `http.Server` in `server.ts` | Deploy dedicated WS service on Cloud Run / Fly.io or Supabase Realtime |
| **Class Rollups** | Recomputed inside submission ACID transaction | Decouple class-average aggregation to an event-driven worker |

---
