import type { UpsertDocInput } from '../types/memory';

/**
 * Curated enterprise knowledge base seed with multi-version bitemporal history
 * and rich cross-department entity links (@Person, #Project, SYS:System, [[doc-id]]).
 *
 * Notice how key policies intentionally include historical revisions (v1 -> v2)
 * so SQL:2011 Bitemporal Time-Travel immediately reveals real policy changes across time.
 */
export const INITIAL_ENTERPRISE_REVISIONS: UpsertDocInput[] = [
  // ── 1. Finance: Travel & Mileage Policy v1 (Historical — Jan 2025) ──
  {
    id: 'pol-travel-my',
    title: 'Corporate Travel & Mileage Reimbursement Policy',
    department: 'finance',
    category: 'Policy',
    author: 'Nurul Aina',
    tags: ['travel', 'reimbursement', 'finance-policy'],
    validFrom: '2025-01-01',
    validTo: '2026-03-31',
    sysTsOverride: Date.parse('2025-01-02T09:00:00Z'),
    content: `# Corporate Travel & Mileage Policy (FY2025 Revision)

Effective from **2025-01-01** to **2026-03-31**, owned by @Nurul.Aina and approved under #FinOps2025.

## Allowance Caps (FY2025)
- **Domestic Mileage Claim:** RM 0.70 per km for personal vehicles.
- **Hotel Cap (Kuala Lumpur / Penang / JB):** RM 280 per night.
- **Daily Meal Subsistence:** RM 65 per day (receipts mandatory above RM 30).
- **Approval Workflow:** Claims under RM 1,500 require line manager approval; claims above RM 1,500 require Finance Controller (@Hafiz.Rahman) sign-off via SYS:TenukERP.

Related: [[pol-remote-hybrid]], [[dec-q2-budget-2026]].`,
  },

  // ── 1b. Finance: Travel & Mileage Policy v2 (Current — Apr 2026 revision!) ──
  {
    id: 'pol-travel-my',
    title: 'Corporate Travel & Mileage Reimbursement Policy',
    department: 'finance',
    category: 'Policy',
    author: 'Nurul Aina',
    tags: ['travel', 'reimbursement', 'finance-policy'],
    validFrom: '2026-04-01',
    validTo: '9999-12-31',
    sysTsOverride: Date.parse('2026-04-01T08:30:00Z'),
    content: `# Corporate Travel & Mileage Policy (FY2026 Updated Revision)

Effective **2026-04-01**, revised by @Nurul.Aina with @Hafiz.Rahman under #FinOps2026 to reflect fuel & hospitality inflation.

## Updated Allowance Caps (FY2026)
- **Domestic Mileage Claim:** Increased to **RM 0.95 per km** (EV fleet reimbursement at RM 0.80 per km).
- **Hotel Cap (Kuala Lumpur / Singapore):** Increased to **RM 420 per night** (domestic) and **SGD 260 per night** (regional).
- **Daily Meal Subsistence:** **RM 95 per day** (automated OCR receipt audit in SYS:TenukERP).
- **Approval Threshold:** Claims up to **RM 3,000** auto-approved by Department Lead; claims above RM 3,000 require CFO (@Hafiz.Rahman) co-sign and are logged to SYS:TapisaurusDB bitemporal audit ledger.

Related: [[dec-q2-budget-2026]], [[pol-remote-hybrid]].`,
  },

  // ── 2. Engineering: TapisaurusDB GraphRAG Architecture ADR v1 ──
  {
    id: 'adr-014-graphrag',
    title: 'ADR-014: Unified Multi-Model Storage with TapisaurusDB v0.5',
    department: 'engineering',
    category: 'Architecture',
    author: 'Ahmad Faiz',
    tags: ['tapisaurusdb', 'graphrag', 'architecture'],
    validFrom: '2025-11-01',
    validTo: '2026-05-31',
    sysTsOverride: Date.parse('2025-11-05T10:00:00Z'),
    content: `# ADR-014: Consolidating Vector, Graph & Relational Memory (v1)

Proposed by @Ahmad.Faiz and reviewed by @Daniel.Lim for #ProjectTenuk.

## Context
Previously our knowledge pipeline stitched together PostgreSQL + Neo4j + Qdrant + Kafka, creating 4 failure domains and 380ms cross-network p99 latency.

## Decision (Phase 1)
Adopt SYS:TapisaurusDB as the single binary multi-model store combining Document storage, HNSW Vector indexing, and Binary CSR Graph (\`TPCSR001\`) for single-pass GraphRAG (\`POST /v1/graph/rag\`).

References: [[run-failover-raft]], [[spec-cipanion-airgap]].`,
  },

  // ── 2b. Engineering: TapisaurusDB GraphRAG Architecture ADR v2 (v0.5.0 Bitemporal + CDC) ──
  {
    id: 'adr-014-graphrag',
    title: 'ADR-014: Unified Multi-Model Storage with TapisaurusDB v0.5',
    department: 'engineering',
    category: 'Architecture',
    author: 'Ahmad Faiz',
    tags: ['tapisaurusdb', 'graphrag', 'architecture', 'bitemporal', 'cdc'],
    validFrom: '2026-06-01',
    validTo: '9999-12-31',
    sysTsOverride: Date.parse('2026-06-02T14:00:00Z'),
    content: `# ADR-014: Unified Multi-Model Storage with TapisaurusDB v0.5 (Amended)

Amended by @Ahmad.Faiz and @Daniel.Lim for #ProjectTenuk and #Compliance2026.

## Amended Decision (v0.5.0 Production Standard)
All enterprise knowledge collections MUST enable:
1. **SQL:2011 Bitemporal Versioning** (\`WITH SYSTEM VERSIONING\`) to answer 2D compliance queries (\`SYSTEM_TIME\` x \`VALID_TIME\`) with immutable delete tombstones.
2. **Durable CDC Consumer Groups** (\`tenuk-vector-indexer\`, \`tenuk-graph-builder\`, \`tenuk-audit-sink\`) so re-indexing survives abrupt crashes with zero lost mutations.
3. **Single-Pass CSR GraphRAG** (\`POST /v1/graph/rag\`) backed by SYS:TapisaurusDB + optional local LLM inference on SYS:Cipanion.
4. **Row-Level Security (RLS)** enforced via \`X-Tenant-Id\` headers across Engineering, Finance, HR, and Executive workspaces.

Measured production impact: p99 retrieval dropped from 380ms to **< 4.2ms** while cutting cloud database spend by 82%.

References: [[run-failover-raft]], [[spec-cipanion-airgap]], [[pol-soc2-rls]].`,
  },

  // ── 3. Engineering: Cipanion Air-Gapped Inference Spec ──
  {
    id: 'spec-cipanion-airgap',
    title: 'Cipanion Air-Gapped Local LLM Deployment Specification',
    department: 'engineering',
    category: 'Architecture',
    author: 'Daniel Lim',
    tags: ['cipanion', 'llm', 'airgap', 'privacy'],
    validFrom: '2026-03-15',
    validTo: '9999-12-31',
    sysTsOverride: Date.parse('2026-03-15T11:20:00Z'),
    content: `# Cipanion Air-Gapped Local LLM Deployment

Authored by @Daniel.Lim with @Ahmad.Faiz under #ProjectTenuk and #ZeroLeakAI.

## Deployment Topology
- Sensitive Finance & Legal queries MUST NOT leave corporate laptops or private VPCs.
- Run **SYS:Cipanion** (\`cipanion serve --port 11434\`) on employee workstations or on-prem GPU nodes.
- TenukMemory connects directly to \`http://127.0.0.1:11434/v1/chat/completions\` (or securely via Cloudflare Tunnel for remote mobile demos).
- Verified throughput on RTX 3050 6GB: **239 tok/s** on Qwen3-0.6B and **23.9 tok/s** on Llama-3.1-8B-Instruct with zero Python or PyTorch runtime dependencies.
- Public/non-sensitive demos fall back cleanly to **Cloudflare Workers AI** (\`@cf/meta/llama-3.1-8b-instruct-fast\`) or zero-LLM Extractive GraphRAG.

Related: [[adr-014-graphrag]], [[pol-soc2-rls]].`,
  },

  // ── 4. Engineering: Raft Quorum Failover & Cold Recovery Runbook ──
  {
    id: 'run-failover-raft',
    title: 'Incident Runbook: TapisaurusDB Raft Quorum & Cold Recovery',
    department: 'engineering',
    category: 'Runbook',
    author: 'Siti Farhana',
    tags: ['sre', 'raft', 'disaster-recovery', 'runbook'],
    validFrom: '2026-02-10',
    validTo: '9999-12-31',
    sysTsOverride: Date.parse('2026-02-10T16:00:00Z'),
    content: `# SRE Runbook: Raft Failover & WAL Cold-Restart Verification

Maintained by @Siti.Farhana for #ProjectTenuk and SYS:TapisaurusDB.

## Recovery SLA
- **RPO:** 0 bytes (atomic WAL \`WriteBatch\` commits across Document, Bitemporal, Graph, Vector, and CDC).
- **RTO:** < 15 seconds for 5-node Raft leader re-election.

## Step-by-Step Verification After Unplanned Outage
1. Check cluster quorum via \`GET /v1/cluster/status\` and verify leader term stability.
2. Inspect durable CDC lag via \`GET /v1/cdc/groups\` — ensure \`tenuk-vector-indexer\` resumes from \`last_acked_lsn + 1\`.
3. Run bitemporal integrity spot-check on \`tenuk_docs\` using \`POST /v1/bitemporal/tenuk_docs/query\`.
4. Escalate any split-brain anomalies immediately to @Ahmad.Faiz and @Siti.Farhana.

Related: [[adr-014-graphrag]], [[pol-soc2-rls]].`,
  },

  // ── 5. Engineering / Security: SOC2 Multi-Tenant RLS & KeyRing Policy ──
  {
    id: 'pol-soc2-rls',
    title: 'SOC2 Data Isolation, RLS & KeyRing Rotation Policy',
    department: 'engineering',
    category: 'Policy',
    author: 'Siti Farhana',
    tags: ['soc2', 'security', 'rls', 'encryption'],
    validFrom: '2026-01-15',
    validTo: '9999-12-31',
    sysTsOverride: Date.parse('2026-01-15T09:30:00Z'),
    content: `# SOC2 Multi-Tenant Isolation & Encryption Standard

Owned by @Siti.Farhana and audited with @Hafiz.Rahman under #Compliance2026.

## Mandatory Controls
- Every API request to SYS:TapisaurusDB must carry an authenticated JWT and scoped \`X-Tenant-Id\` department header.
- Master encryption keys in the Envelope KeyRing (\`/v1/admin/keys/rotate\`) rotate every **90 days** without downtime.
- Production binaries must compile with \`#![forbid(unsafe_code)]\` across core crates to eliminate memory-safety CVEs.
- All logical document deletions write immutable Bitemporal tombstones so external auditors can reconstruct pre-deletion state.

Related: [[run-failover-raft]], [[spec-cipanion-airgap]], [[dec-q2-budget-2026]].`,
  },

  // ── 6. HR: Hybrid Work & Annual Leave Policy (v1 -> v2) ──
  {
    id: 'pol-remote-hybrid',
    title: 'Hybrid Work, Flex Hours & Annual Leave Handbook',
    department: 'hr',
    category: 'Policy',
    author: 'Aisyah Zainal',
    tags: ['hr', 'remote-work', 'leave', 'benefits'],
    validFrom: '2025-01-01',
    validTo: '2025-12-31',
    sysTsOverride: Date.parse('2025-01-03T08:00:00Z'),
    content: `# Hybrid Work & Leave Policy (2025 Edition)

Maintained by @Aisyah.Zainal under #PeopleOps.
- Employees must work from KL HQ **3 days per week** (Tuesday, Wednesday, Thursday).
- Annual leave entitlement: **16 days** base + 1 day per year of service (cap 22 days).
- Home-office stipend: RM 1,000 one-time grant after probation.`,
  },
  {
    id: 'pol-remote-hybrid',
    title: 'Hybrid Work, Flex Hours & Annual Leave Handbook',
    department: 'hr',
    category: 'Policy',
    author: 'Aisyah Zainal',
    tags: ['hr', 'remote-work', 'leave', 'benefits'],
    validFrom: '2026-01-01',
    validTo: '9999-12-31',
    sysTsOverride: Date.parse('2026-01-02T08:00:00Z'),
    content: `# Hybrid Work & Leave Policy (2026 Edition)

Updated by @Aisyah.Zainal and approved by @Ahmad.Faiz under #PeopleOps.

## Key 2026 Updates
- **Remote-First Flexibility:** Core engineering and product teams require only **1 anchor day per week** (Wednesday) at KL HQ; fully remote weeks allowed up to 6 weeks/year.
- **Annual Leave:** Increased to **20 days** base for all full-time staff, plus 5 days paid learning leave.
- **Workstation Stipend:** RM 2,500 biennially (eligible for local AI hardware running SYS:Cipanion).

Related: [[pol-travel-my]], [[mtg-q3-allhands]].`,
  },

  // ── 7. Finance: Q2 2026 Infrastructure Budget & Cloud Savings Decision ──
  {
    id: 'dec-q2-budget-2026',
    title: 'DEC-2026-04: Zero-Cost Edge Architecture & Q2 Cloud Budget',
    department: 'finance',
    category: 'Decision',
    author: 'Hafiz Rahman',
    tags: ['budget', 'cloudflare', 'finops', 'decision'],
    validFrom: '2026-04-10',
    validTo: '9999-12-31',
    sysTsOverride: Date.parse('2026-04-10T15:00:00Z'),
    content: `# DEC-2026-04: Q2 Infrastructure & AI Budget Allocation

Approved by @Hafiz.Rahman and @Ahmad.Faiz under #FinOps2026 and #ProjectTenuk.

## Financial Decision
- Migrate public Knowledge Hub frontends and edge AI proxies onto **SYS:CloudflareWorkers** (Static Assets + Workers AI free daily tier) to achieve **RM 0 baseline edge hosting**.
- Consolidate 4 legacy database clusters into a single **SYS:TapisaurusDB** node, saving **RM 18,400/month** in managed cloud database fees.
- Reallocate RM 45,000 from cloud savings toward enterprise security certification (#Compliance2026) and on-prem SYS:Cipanion workstations.

Related: [[adr-014-graphrag]], [[pol-travel-my]], [[pol-soc2-rls]].`,
  },

  // ── 8. Executive: Q3 Strategy & Enterprise Go-To-Market Notes ──
  {
    id: 'mtg-q3-allhands',
    title: 'Executive Strategy: SEA Enterprise Launch & Product Roadmap',
    department: 'executive',
    category: 'Meeting',
    author: 'Ahmad Faiz',
    tags: ['strategy', 'roadmap', 'enterprise', 'sea'],
    validFrom: '2026-07-01',
    validTo: '9999-12-31',
    sysTsOverride: Date.parse('2026-07-01T09:00:00Z'),
    content: `# Executive All-Hands: SEA Enterprise Strategy (H2 2026)

Led by @Ahmad.Faiz with @Hafiz.Rahman, @Nurul.Aina, @Daniel.Lim, @Siti.Farhana, and @Aisyah.Zainal under #ProjectTenuk.

## Strategic Pillars
1. **Regulated Enterprises (Banking, Healthcare, GovTech):** Pitch SQL:2011 Bitemporal Audit + Air-Gapped SYS:Cipanion + SYS:TapisaurusDB as a single sovereign AI memory stack.
2. **Local-First Browser Adoption:** Ship TenukMemory on SYS:CloudflareWorkers with zero-signup local mode so evaluators experience sub-millisecond GraphRAG and Bitemporal Time-Travel in 10 seconds.
3. **Target Benchmarks:** Publish reproducible Ops Lab telemetry proving >10,000 docs/sec bulk ingest, <5ms filtered GraphRAG, and 0-loss CDC cold recovery.

Related: [[adr-014-graphrag]], [[dec-q2-budget-2026]], [[spec-cipanion-airgap]].`,
  },
];
