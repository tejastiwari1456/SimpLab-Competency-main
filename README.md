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
