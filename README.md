# TenukMemory

**Enterprise GraphRAG Knowledge Hub & SQL:2011 Bitemporal AI Memory**  
Built by **Ahmad Faiz** (`faiz@tapirusdb.com`) — unifying **TapirusDB (Rust WASM)**, **TapisaurusDB (Rust Server)**, and **Cipanion (Local Rust LLM)** in one production application.

**Live App:** https://memory.tapirusdb.com  
**Interactive Stress & Audit Lab:** https://memory.tapirusdb.com/#/ops  
**Product Overview:** https://tapirusdb.com/tapisaurus

---

## Why TenukMemory?

Most teams stitch together five separate systems (a relational DB, a vector store, a graph database, a CDC broker, and a hosted LLM) to build auditable enterprise AI memory. **TenukMemory** proves the entire stack runs on two pure-Rust engines:

- **Local-First Mode (Browser & Mobile · Zero Server Cost):** Powered by real **TapirusDB v1.3.0 Rust WASM** persisting a portable `.tapir` binary database directly on-device, with full SQL:2011 Bitemporal versioning, 128-dim semantic vectors, CSR Knowledge Graph, and Durable CDC. Export your `.tapir` file anytime to open in Tapirus Studio or CLI.
- **Live Server Mode (On-Premise / VPS / Cloudflare Tunnel):** Connects directly to **TapisaurusDB v0.5.1** via the atomic single-roundtrip `/v1/memory/upsert` API, HNSW + CSR `/v1/graph/rag`, `/v1/graph/analytics`, Durable CDC Consumer Groups, and `X-Tenant-Id` Row-Level Security.
- **Privacy-First Document & Scan Ingestion:** Drag-and-drop `.md`, `.txt`, `.pdf`, `.png`, `.jpg`, `.webp`. Digital PDFs parse via Mozilla PDF.js; scanned PDFs and photos run **100% on-device Local OCR** by default, with optional **explicit user-consented Cloud Vision AI** table/handwriting enhancement.
- **Flexible AI Synthesis:** Cloudflare Workers AI (edge free tier), **Cipanion** (100% local SSE streaming), Instant Extractive GraphRAG (zero-LLM citations), or BYOK.

---

## Verified Live Benchmarks (Reproducible in `#/ops`)

All benchmarks below are reproducible directly inside `https://memory.tapirusdb.com/#/ops` (9 suites + `.JSON` / `.MD` report export):

| Workload | Live `TapisaurusDB v0.5.1` (PC, 21k+ docs) | On-Device `TapirusDB v1.3.0 WASM` (Android Phone, 12 MB `.tapir`) |
| :--- | :--- | :--- |
| **Multi-Model Bulk Ingest (2,500 docs)** | `283–312 docs/s` (`p50: 3.4 ms`, ACID WAL) | **`4,540.5 docs/s`** (`p50: 0.1 ms`, `p99: 1.4 ms`) |
| **Concurrent GraphRAG (400 Q @ 16×)** | **`715.7 QPS`** (`p50: 20 ms`, `0 errors`) | **`460.8 QPS`** (`p50: 8.5 ms`, `0 errors`) |
| **Extreme 3-Hop GraphRAG (1,000 Q @ 16×, Top-20)** | **`509.2 QPS`** (`p50: 29.8 ms`, `p99: 57.6 ms`) | **`469.4 QPS`** (`p50: 2.8 ms`, `p99: 74.2 ms`) |
| **CSR PageRank & Louvain** | **`1.55 ms` / `1.31 ms`** | **`11.6 ms` / `10.4 ms`** |
| **100-Version Bitemporal Correctness Audit** | **5/5 PASS** (`26 ver/s`, Avg PIT **`6.27 ms`**, 101 tombstone audit records) | **5/5 PASS** |
| **RLS Cross-Tenant Security Audit** | **4/4 PASS — `0%` cross-tenant leak** (`X-Tenant-Id`) | **4/4 PASS — `0%` cross-tenant leak** |
| **Live Local LLM (`Cipanion` Llama 3.1 8B SSE)** | **`19.2 tok/s`** pure decode (`TTFT: 354–926 ms`) | Edge fallback: Cloudflare Workers AI (`~465 ms`) |

---

## Enterprise Use Cases

1. **Compliance & Policy Audit Memory (Legal, Finance, HR):** Track every policy revision across `SYSTEM_TIME × VALID_TIME` (e.g. comparing FY2025 vs FY2026 reimbursement rules) with immutable delete tombstones.
2. **Air-Gapped Institutional Document Vault (Universities, Government, Healthcare):** Upload scanned PDFs and attendance/form images with 100% on-device OCR, tenant-isolated workspaces, and local `Cipanion` inference so sensitive records never leave the premises.
3. **Engineering Architecture & Incident Memory:** Auto-link `@Owner`, `#Project`, `SYS:Service`, and `[[doc-id]]` mentions into a live Knowledge Graph with PageRank/Louvain hotspot analysis and Durable CDC audit streams.

---

## On-Premise Self-Host Kit (5-Minute Docker Compose)

Deploy **TapisaurusDB v0.5.1** + **TenukMemory** on your own Linux/Windows/macOS server or VPC in one command:

```bash
cp .env.example .env
# Edit TAPISAURUS_ADMIN_PASS and TAPISAURUS_ALLOWED_ORIGINS in .env
docker compose up -d --build
```

- **TenukMemory Web App:** `http://localhost:8080`
- **TapisaurusDB REST / WS API:** `http://localhost:27018`
- **TapisaurusDB PostgreSQL Wire:** `localhost:5433` · **gRPC:** `localhost:50051`

Open `http://localhost:8080/#/settings`, select **Live TapisaurusDB Server**, sign in with your `.env` credentials, and start ingesting documents.

---

## Local Development & Edge Deployment

```bash
# Run locally in dev mode
npm install
npm run dev

# Build and deploy to Cloudflare Workers Static Assets + Workers AI
npm run build
npx wrangler deploy
```

### Connect Phones or Remote Devices to a Local PC (Zero Server Cost)

```bash
# Run TapisaurusDB v0.5.1 locally (port 27018)
tapisaurus serve --pg-port 5433

# Optional: run Cipanion locally (port 11434)
cipanion serve /path/to/model.gguf --port 11434

# Expose either service securely over HTTPS with Cloudflare Tunnel
cloudflared tunnel --url http://127.0.0.1:27018
cloudflared tunnel --url http://127.0.0.1:11434
```

## License

Apache-2.0 — Copyright © Ahmad Faiz (`faiz@tapirusdb.com`).
