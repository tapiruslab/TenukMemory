# TenukMemory

**Enterprise GraphRAG Knowledge Hub & SQL:2011 Bitemporal AI Memory**  
Built by **Ahmad Faiz** (`faiz@tapirusdb.com`) — showcasing the full **TapisaurusDB v0.5.0 + Cipanion + Cloudflare Workers** stack.

## Core Capabilities

- **Dual-Mode Multi-Model Storage:**
  - **Local-First Browser Mode (RM0 · 24/7):** Persistent IndexedDB engine with full SQL:2011 Bitemporal versioning, 128-dim semantic vectors, Knowledge Graph extraction, CSR-style analytics, and Durable CDC consumer groups.
  - **Live TapisaurusDB v0.5.0 Mode:** Connects natively to `TapisaurusDB` REST APIs (`/v1/bitemporal/*`, `/v1/vector/*`, `/v1/graph/rag`, `/v1/graph/analytics`, `/v1/cdc/*`, and `X-Tenant-Id` RLS).
- **4 Zero-Cost & Enterprise AI Backends:**
  - **Cloudflare Workers AI** (`/api/ai/chat`, 10,000 Neurons/day free tier)
  - **Cipanion Local / Cloudflare Tunnel** (`http://127.0.0.1:11434/v1/chat/completions` — zero cloud leak, zero GPU server rent)
  - **Instant Extractive GraphRAG** (sub-millisecond zero-LLM citations)
  - **BYOK** (any OpenAI-compatible provider)
- **Isolated Ops & Load Lab (`#/ops`):** Separate benchmark workbench for Bulk Multi-Model Ingest, Hybrid GraphRAG QPS, 2D Bitemporal + CSR Graph micro-benchmarks, Live Cipanion tok/s bench, and Durable CDC Consumer Group monitoring.

## Quick Start

```bash
npm install
npm run dev
```

## Deploy Free (RM0) to Cloudflare Workers

```bash
npm run build
npx wrangler deploy
```

## Testing Cipanion & TapisaurusDB Without Renting a Server (RM0)

```bash
# Run TapisaurusDB v0.5.0 locally (port 27018)
tapisaurus --data-dir ./tenuk-data

# Run Cipanion locally (port 11434)
cipanion serve /path/to/model.gguf --port 11434

# Optional: expose either service securely to remote devices with Cloudflare Tunnel
cloudflared tunnel --url http://127.0.0.1:11434
cloudflared tunnel --url http://127.0.0.1:27018
```
