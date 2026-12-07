import type {
  EngineSettings,
  EngineStats,
  MemoryEngine,
  TenantFilter,
} from '../types/memory';

export interface ConcurrentLoadResult {
  concurrency: number;
  totalQueries: number;
  wallClockMs: number;
  qps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  errors: number;
  topK: number;
  maxHops: number;
  bypassCache: boolean;
  uniquePrompts: boolean;
}

export interface MixedYcsbResult {
  totalOps: number;
  concurrency: number;
  wallClockMs: number;
  opsPerSec: number;
  reads: number;
  updates: number;
  inserts: number;
  errors: number;
  readP50Ms: number;
  readP99Ms: number;
  writeP50Ms: number;
  writeP99Ms: number;
}

export interface AuditCheckItem {
  name: string;
  passed: boolean;
  detail: string;
}

export interface DeepBitemporalAuditResult {
  docId: string;
  versionsWritten: number;
  writeElapsedMs: number;
  writesPerSec: number;
  historyQueryMs: number;
  pointInTimeAvgMs: number;
  allPassed: boolean;
  checks: AuditCheckItem[];
}

export interface RlsSecurityAuditResult {
  elapsedMs: number;
  allPassed: boolean;
  canaryToken: string;
  checks: AuditCheckItem[];
}

export interface CustomBenchResult {
  queries: number;
  concurrency: number;
  topK: number;
  maxHops: number;
  wallClockMs: number;
  qps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  avgHits: number;
  topHitTitle: string;
  errors: number;
  bypassCache: boolean;
  uniquePrompts: boolean;
}

export const DEFAULT_BENCH_PROMPTS = [
  'travel mileage reimbursement policy approval',
  'tapisaurusdb graphrag bitemporal architecture',
  'cipanion airgapped local llm deployment',
  'raft failover recovery sla cdc consumer group',
  'soc2 multi-tenant rls keyring encryption',
];

const UNIQUE_DOMAIN_MODIFIERS = [
  'finance compliance audit',
  'engineering runbook sla',
  'security governance encryption',
  'hr expense claim receipt',
  'disaster recovery backup',
  'vector hnsw csr traversal',
  'bitemporal valid time history',
  'multi-tenant isolation policy',
];

function pickSuitePrompt(prompts: string[], idx: number, uniquePrompts: boolean): string {
  const base = prompts[idx % prompts.length];
  if (!uniquePrompts) return base;
  const mod = UNIQUE_DOMAIN_MODIFIERS[idx % UNIQUE_DOMAIN_MODIFIERS.length];
  return `${base} ${mod} ref-${idx + 1}`;
}

export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

/**
 * Suite 5: Concurrent Multi-Client GraphRAG Load Test.
 * Launches `concurrency` parallel workers draining `totalQueries` and measures
 * true wall-clock QPS plus per-request p50/p95/p99 latency distribution.
 */
export async function runConcurrentGraphRagSuite(params: {
  engine: MemoryEngine;
  tenant: TenantFilter;
  totalQueries: number;
  concurrency: number;
  topK?: number;
  maxHops?: number;
  prompts?: string[];
  bypassCache?: boolean;
  uniquePrompts?: boolean;
  onProgress?: (completed: number, total: number) => void;
}): Promise<ConcurrentLoadResult> {
  const { engine, tenant, totalQueries } = params;
  const concurrency = Math.max(1, Math.min(32, params.concurrency));
  const topK = params.topK ?? 5;
  const maxHops = params.maxHops ?? 2;
  const bypassCache = Boolean(params.bypassCache);
  const uniquePrompts = Boolean(params.uniquePrompts);
  const prompts =
    params.prompts && params.prompts.length > 0 ? params.prompts : DEFAULT_BENCH_PROMPTS;

  const latencies: number[] = [];
  let cursor = 0;
  let completed = 0;
  let errors = 0;

  const wallStart = performance.now();

  const worker = async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= totalQueries) break;
      const t0 = performance.now();
      try {
        await engine.graphRagSearch({
          query: pickSuitePrompt(prompts, idx, uniquePrompts),
          tenant,
          topK,
          maxHops,
          bypassCache,
        });
      } catch {
        errors++;
      }
      latencies.push(performance.now() - t0);
      completed++;
      if (completed % 16 === 0 || completed === totalQueries) {
        params.onProgress?.(completed, totalQueries);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const wallClockMs = Math.max(0.01, performance.now() - wallStart);
  latencies.sort((a, b) => a - b);

  return {
    concurrency,
    totalQueries,
    wallClockMs: Number(wallClockMs.toFixed(2)),
    qps: Number(((totalQueries / wallClockMs) * 1000).toFixed(1)),
    p50Ms: Number(percentile(latencies, 50).toFixed(2)),
    p95Ms: Number(percentile(latencies, 95).toFixed(2)),
    p99Ms: Number(percentile(latencies, 99).toFixed(2)),
    errors,
    topK,
    maxHops,
    bypassCache,
    uniquePrompts,
  };
}

/**
 * Suite 6: Mixed Read/Write YCSB-Style Workload
 * 70% GraphRAG Reads + 20% Bitemporal Updates + 10% New Document Inserts concurrently.
 */
export async function runMixedYcsbSuite(params: {
  engine: MemoryEngine;
  tenant: TenantFilter;
  totalOps: number;
  concurrency: number;
  onProgress?: (completed: number, total: number) => void;
}): Promise<MixedYcsbResult> {
  const { engine, tenant, totalOps } = params;
  const concurrency = Math.max(1, Math.min(16, params.concurrency));
  const writeDept = tenant === 'all' ? 'engineering' : tenant;
  const runStamp = Date.now().toString(36);

  // Seed 5 hot documents to receive concurrent bitemporal updates
  const hotIds: string[] = [];
  for (let i = 0; i < 5; i++) {
    const id = `ycsb-hot-${runStamp}-${i}`;
    hotIds.push(id);
    await engine.upsertDocument({
      id,
      title: `YCSB Hot Policy #${i + 1}`,
      department: writeDept,
      category: 'Runbook',
      author: 'YCSB Bench',
      tags: ['benchmark', 'ycsb'],
      validFrom: '2026-01-01',
      validTo: '9999-12-31',
      content: `# YCSB Hot Policy #${i + 1}\n\nInitial version for mixed OLTP + GraphRAG stress test under #ProjectTenuk and SYS:TapisaurusDB.`,
    });
  }

  const readLat: number[] = [];
  const writeLat: number[] = [];
  let reads = 0;
  let updates = 0;
  let inserts = 0;
  let errors = 0;
  let cursor = 0;
  let completed = 0;

  const wallStart = performance.now();

  const worker = async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= totalOps) break;
      const bucket = idx % 10; // 0..6 = 70% read, 7..8 = 20% update, 9 = 10% insert
      const t0 = performance.now();
      try {
        if (bucket < 7) {
          await engine.graphRagSearch({
            query: DEFAULT_BENCH_PROMPTS[idx % DEFAULT_BENCH_PROMPTS.length],
            tenant,
            topK: 5,
            maxHops: 2,
          });
          reads++;
          readLat.push(performance.now() - t0);
        } else if (bucket < 9) {
          const targetId = hotIds[idx % hotIds.length];
          await engine.upsertDocument({
            id: targetId,
            title: `YCSB Hot Policy Revision #${idx}`,
            department: writeDept,
            category: 'Runbook',
            author: 'YCSB Bench',
            tags: ['benchmark', 'ycsb', 'update'],
            validFrom: '2026-01-01',
            validTo: '9999-12-31',
            content: `# YCSB Revision ${idx}\n\nConcurrent bitemporal mutation #${idx} for #ProjectTenuk on SYS:TapisaurusDB.`,
          });
          updates++;
          writeLat.push(performance.now() - t0);
        } else {
          await engine.upsertDocument({
            id: `ycsb-ins-${runStamp}-${idx}`,
            title: `YCSB Insert Note #${idx}`,
            department: writeDept,
            category: 'Decision',
            author: 'YCSB Bench',
            tags: ['benchmark', 'ycsb', 'insert'],
            validFrom: '2026-06-01',
            validTo: '9999-12-31',
            content: `# YCSB Insert ${idx}\n\nConcurrent multi-model insert #${idx} exercising WAL, Vector, Graph & CDC.`,
          });
          inserts++;
          writeLat.push(performance.now() - t0);
        }
      } catch {
        errors++;
      }
      completed++;
      if (completed % 10 === 0 || completed === totalOps) {
        params.onProgress?.(completed, totalOps);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const wallClockMs = Math.max(0.01, performance.now() - wallStart);
  readLat.sort((a, b) => a - b);
  writeLat.sort((a, b) => a - b);

  return {
    totalOps,
    concurrency,
    wallClockMs: Number(wallClockMs.toFixed(2)),
    opsPerSec: Number(((totalOps / wallClockMs) * 1000).toFixed(1)),
    reads,
    updates,
    inserts,
    errors,
    readP50Ms: Number(percentile(readLat, 50).toFixed(2)),
    readP99Ms: Number(percentile(readLat, 99).toFixed(2)),
    writeP50Ms: Number(percentile(writeLat, 50).toFixed(2)),
    writeP99Ms: Number(percentile(writeLat, 99).toFixed(2)),
  };
}

function addDaysIso(baseDate: string, days: number): string {
  const d = new Date(`${baseDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Suite 7: Deep Bitemporal Chain + Point-in-Time Correctness Audit.
 * Writes `versionCount` sequential versions with non-overlapping business VALID_TIME windows,
 * verifies immutable version chain, exact historical VALID_TIME recall, and tombstone compliance.
 */
export async function runDeepBitemporalAudit(params: {
  engine: MemoryEngine;
  versionCount: number;
  onProgress?: (written: number, total: number) => void;
}): Promise<DeepBitemporalAuditResult> {
  const { engine, versionCount } = params;
  const runStamp = Date.now().toString(36);
  const docId = `bt-audit-${runStamp}`;
  const auditDept = `audit-bt-${runStamp}`;
  const baseDate = '2020-01-01';

  const tWrite0 = performance.now();
  for (let v = 1; v <= versionCount; v++) {
    const validFrom = addDaysIso(baseDate, (v - 1) * 10);
    const validTo = v === versionCount ? '9999-12-31' : addDaysIso(baseDate, v * 10 - 1);
    await engine.upsertDocument({
      id: docId,
      title: `Bitemporal Audit Policy (Rev ${v})`,
      department: auditDept,
      category: 'Policy',
      author: 'Bitemporal Auditor',
      tags: ['bitemporal-audit'],
      validFrom,
      validTo,
      content: `# Bitemporal Audit Policy v${v}\n\nVerified marker: **AUDIT-VAL-v${v}** (RM ${(100 + v).toFixed(2)}). Valid ${validFrom} to ${validTo}.`,
    });
    if (v % 10 === 0 || v === versionCount) {
      params.onProgress?.(v, versionCount);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  const writeElapsedMs = Math.max(0.01, performance.now() - tWrite0);

  const checks: AuditCheckItem[] = [];

  // Check 1: Immutable full version chain count & ordering
  const tHist0 = performance.now();
  const history = await engine.getHistory(docId);
  const historyQueryMs = Number((performance.now() - tHist0).toFixed(2));
  const chainExact =
    history.length === versionCount &&
    history.every((rec, i) => rec.version === i + 1 && rec.document.content.includes(`AUDIT-VAL-v${i + 1}`));
  checks.push({
    name: `Immutable History Chain (${versionCount} versions)`,
    passed: chainExact,
    detail: chainExact
      ? `All ${versionCount} versions present in strict v1..v${versionCount} order (${historyQueryMs} ms).`
      : `Expected ${versionCount} ordered versions, got ${history.length}.`,
  });

  // Check 2 & 3: Point-in-time VALID_TIME lookup at early (v2) and mid (vMid) windows
  const checkpoints = [
    Math.min(2, versionCount),
    Math.max(1, Math.floor(versionCount / 2)),
    versionCount,
  ];
  let pitTotalMs = 0;
  for (const cp of checkpoints) {
    const probeDate = addDaysIso(baseDate, (cp - 1) * 10 + 3);
    const slice = await engine.queryBitemporal({
      validTimeAsOf: probeDate,
      tenant: auditDept,
    });
    pitTotalMs += slice.elapsedMs;
    const hit = slice.versions.find((r) => r.docId === docId);
    const expectedMarker = `AUDIT-VAL-v${cp}`;
    const ok = Boolean(hit && hit.document.content.includes(expectedMarker));
    checks.push({
      name: `VALID_TIME AS OF ${probeDate} → v${cp}`,
      passed: ok,
      detail: ok
        ? `Matched exact historical marker ${expectedMarker} (${slice.elapsedMs} ms).`
        : `Expected ${expectedMarker}, found ${hit ? `v${hit.version}` : 'none'}.`,
    });
  }

  // Check 4: Logical Bitemporal Delete writes tombstone while preserving full audit history
  await engine.deleteDocument(docId);
  const postDeleteList = await engine.listDocuments(auditDept);
  const postDeleteHistory = await engine.getHistory(docId);
  const hiddenFromActive = !postDeleteList.some((d) => d.id === docId);
  const historyPreserved =
    postDeleteHistory.length >= versionCount &&
    postDeleteHistory.some((r) => r.deleted);
  checks.push({
    name: 'Logical Delete Tombstone & Audit Preservation',
    passed: hiddenFromActive && historyPreserved,
    detail:
      hiddenFromActive && historyPreserved
        ? `Hidden from active vault while preserving ${postDeleteHistory.length} audit records incl. tombstone.`
        : `Active hidden=${hiddenFromActive}, history count=${postDeleteHistory.length}.`,
  });

  return {
    docId,
    versionsWritten: versionCount,
    writeElapsedMs: Number(writeElapsedMs.toFixed(1)),
    writesPerSec: Number(((versionCount / writeElapsedMs) * 1000).toFixed(1)),
    historyQueryMs,
    pointInTimeAvgMs: Number((pitTotalMs / checkpoints.length).toFixed(2)),
    allPassed: checks.every((c) => c.passed),
    checks,
  };
}

/**
 * Suite 8: RLS Tenant Isolation & Cross-Tenant Leak Security Verification.
 * In Live TapisaurusDB mode, verifies raw HTTP responses from Rust endpoints directly
 * (`verifyServerRlsRaw`) to prove zero canary bytes ever cross the wire, including write-spoof 403 rejection.
 * In Local WASM mode, verifies workspace-scoped TapirusDB SQL isolation (`WHERE department = ?`).
 */
export async function runRlsSecurityAudit(
  engine: MemoryEngine,
): Promise<RlsSecurityAuditResult> {
  const t0 = performance.now();
  const stamp = Date.now().toString(36);
  const canaryToken = `CANARY-${stamp.toUpperCase()}-Z9X7Q`;
  const tenantAlpha = `rls-alpha-${stamp}`;
  const tenantBeta = `rls-beta-${stamp}`;
  const docId = `rls-secret-${stamp}`;
  const isLiveServer = Boolean(engine.verifyServerRlsRaw);

  await engine.upsertDocument({
    id: docId,
    title: `Confidential Alpha Canary ${canaryToken}`,
    department: tenantAlpha,
    category: 'Policy',
    author: 'Security Auditor',
    tags: ['rls-audit', 'confidential'],
    validFrom: '2026-01-01',
    validTo: '9999-12-31',
    content: `# Classified Payroll Directive\n\nSecret authorization code: **${canaryToken}**. Restricted exclusively to workspace ${tenantAlpha}.`,
  });

  const checks: AuditCheckItem[] = [];

  try {
    // 1. Authorized same-tenant read MUST succeed
    const alphaDocs = await engine.listDocuments(tenantAlpha);
    const alphaHasDoc = alphaDocs.some((d) => d.id === docId && d.content.includes(canaryToken));
    checks.push({
      name: 'Authorized Tenant Read (Alpha → Alpha)',
      passed: alphaHasDoc,
      detail: alphaHasDoc
        ? `Tenant '${tenantAlpha}' successfully retrieved its own canary document.`
        : `Authorized tenant could not locate canary doc '${docId}'.`,
    });

    if (isLiveServer && engine.verifyServerRlsRaw) {
      const wire = await engine.verifyServerRlsRaw({
        docId,
        canaryToken,
        tenantAlpha,
        tenantBeta,
      });
      checks.push({
        name: 'Raw HTTP Wire Isolation — Bitemporal Query (Beta ↛ Alpha)',
        passed: wire.bitemporalWireClean,
        detail: wire.bitemporalWireClean
          ? `Server-side Rust RLS dropped Alpha rows before HTTP serialization (${wire.details.bitemporal}).`
          : `SECURITY LEAK / RLS INACTIVE: ${wire.details.bitemporal}`,
      });
      checks.push({
        name: 'Raw HTTP Wire Isolation — Bitemporal History (Beta ↛ Alpha)',
        passed: wire.historyWireClean,
        detail: wire.historyWireClean
          ? `Server-side Rust RLS returned 0 versions on raw wire (${wire.details.history}).`
          : `SECURITY LEAK / RLS INACTIVE: ${wire.details.history}`,
      });
      checks.push({
        name: 'Raw HTTP Wire Isolation — HNSW + CSR GraphRAG (Beta ↛ Alpha)',
        passed: wire.graphRagWireClean,
        detail: wire.graphRagWireClean
          ? `Server-side Rust RLS blocked HNSW seed + CSR BFS nodes before HTTP response (${wire.details.graphRag}).`
          : `SECURITY LEAK / RLS INACTIVE: ${wire.details.graphRag}`,
      });
      checks.push({
        name: 'Server-Side Write Spoof Rejection (Beta writing Alpha → HTTP 403)',
        passed: wire.writeSpoofBlocked,
        detail: wire.writeSpoofBlocked
          ? `Rust RlsEngine rejected cross-tenant write spoofing on the server (${wire.details.writeSpoof}).`
          : `SECURITY FAILURE: Server did not return HTTP 403 (${wire.details.writeSpoof}).`,
      });
    } else {
      // Local WASM workspace scope checks
      const betaDocs = await engine.listDocuments(tenantBeta);
      const listLeak = betaDocs.some((d) => d.id === docId || d.content.includes(canaryToken));
      checks.push({
        name: 'Local Workspace Scope — Vault List (Beta ↛ Alpha)',
        passed: !listLeak,
        detail: !listLeak
          ? `0 leaked documents when listing workspace '${tenantBeta}' in local WASM store.`
          : `SCOPE LEAK: Canary document appeared in workspace '${tenantBeta}' list!`,
      });

      const betaRag = await engine.graphRagSearch({
        query: `Confidential Alpha Canary ${canaryToken} Classified Payroll Directive`,
        tenant: tenantBeta,
        topK: 10,
        maxHops: 2,
      });
      const ragLeak = betaRag.hits.some(
        (h) => h.doc.id === docId || h.doc.content.includes(canaryToken),
      );
      checks.push({
        name: 'Local Workspace Scope — Hybrid GraphRAG (Beta ↛ Alpha)',
        passed: !ragLeak,
        detail: !ragLeak
          ? `0 leaked hits across ${betaRag.hits.length} GraphRAG results for '${tenantBeta}'.`
          : `SCOPE LEAK: Canary token surfaced in GraphRAG results for '${tenantBeta}'!`,
      });

      const betaTemporal = await engine.queryBitemporal({
        validTimeAsOf: '2026-06-01',
        tenant: tenantBeta,
      });
      const temporalLeak = betaTemporal.versions.some(
        (v) => v.docId === docId || v.document.content.includes(canaryToken),
      );
      checks.push({
        name: 'Local Workspace Scope — TapirusWASM SQL WHERE department = ?',
        passed: !temporalLeak,
        detail: !temporalLeak
          ? `0 leaked versions in TapirusWASM SQL slice for '${tenantBeta}'.`
          : `SCOPE LEAK: Canary version exposed in SQL slice for '${tenantBeta}'!`,
      });
    }
  } finally {
    // Always logically delete canary doc so workspace stays clean
    await engine.deleteDocument(docId).catch(() => undefined);
  }

  return {
    elapsedMs: Number((performance.now() - t0).toFixed(1)),
    allPassed: checks.every((c) => c.passed),
    canaryToken,
    checks,
  };
}

/**
 * Suite 9: Custom GraphRAG Playground runner (user-defined prompts, concurrency, topK, maxHops).
 */
export async function runCustomGraphRagSuite(params: {
  engine: MemoryEngine;
  tenant: TenantFilter;
  queries: number;
  concurrency: number;
  topK: number;
  maxHops: number;
  rawPrompts: string;
  bypassCache?: boolean;
  uniquePrompts?: boolean;
  onProgress?: (completed: number, total: number) => void;
}): Promise<CustomBenchResult> {
  const promptList = params.rawPrompts
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const prompts = promptList.length > 0 ? promptList : DEFAULT_BENCH_PROMPTS;
  const concurrency = Math.max(1, Math.min(32, params.concurrency));
  const bypassCache = Boolean(params.bypassCache);
  const uniquePrompts = Boolean(params.uniquePrompts);

  const latencies: number[] = [];
  let cursor = 0;
  let completed = 0;
  let errors = 0;
  let totalHits = 0;
  let topHitTitle = '—';

  const wallStart = performance.now();

  const worker = async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= params.queries) break;
      const t0 = performance.now();
      try {
        const res = await params.engine.graphRagSearch({
          query: pickSuitePrompt(prompts, idx, uniquePrompts),
          tenant: params.tenant,
          topK: params.topK,
          maxHops: params.maxHops,
          bypassCache,
        });
        totalHits += res.hits.length;
        if (idx === 0 && res.hits[0]) {
          topHitTitle = res.hits[0].doc.title;
        }
      } catch {
        errors++;
      }
      latencies.push(performance.now() - t0);
      completed++;
      if (completed % 12 === 0 || completed === params.queries) {
        params.onProgress?.(completed, params.queries);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const wallClockMs = Math.max(0.01, performance.now() - wallStart);
  latencies.sort((a, b) => a - b);

  return {
    queries: params.queries,
    concurrency,
    topK: params.topK,
    maxHops: params.maxHops,
    wallClockMs: Number(wallClockMs.toFixed(2)),
    qps: Number(((params.queries / wallClockMs) * 1000).toFixed(1)),
    p50Ms: Number(percentile(latencies, 50).toFixed(2)),
    p95Ms: Number(percentile(latencies, 95).toFixed(2)),
    p99Ms: Number(percentile(latencies, 99).toFixed(2)),
    avgHits: Number((totalHits / Math.max(1, params.queries - errors)).toFixed(1)),
    topHitTitle,
    errors,
    bypassCache,
    uniquePrompts,
  };
}

export interface FullBenchmarkReportPayload {
  generatedAt: string;
  target: string;
  mode: string;
  tenant: string;
  stats: EngineStats | null;
  suites: Record<string, unknown>;
}

export function buildMarkdownBenchmarkReport(
  settings: EngineSettings,
  stats: EngineStats | null,
  suites: Record<string, unknown>,
): string {
  const ts = new Date().toISOString();
  const lines: string[] = [
    `# TenukMemory Ops & Load Lab Benchmark Report`,
    '',
    `- **Generated At:** \`${ts}\``,
    `- **Active Target:** \`${stats?.serverVersion ?? settings.mode}\` (\`${settings.mode}\`)`,
    `- **Workspace / RLS Scope:** \`${settings.tenant}\``,
    `- **Corpus Snapshot:** \`${stats?.docCount ?? 0}\` docs · \`${stats?.versionCount ?? 0}\` versions · \`${stats?.vertexCount ?? 0}\` vertices / \`${stats?.edgeCount ?? 0}\` edges · CDC LSN \`#${stats?.latestLsn ?? 0}\``,
    '',
    `## Completed Suites`,
    '',
    `| Suite | Key Metrics |`,
    `| :--- | :--- |`,
  ];

  const entries = Object.entries(suites).filter(([, v]) => v !== null && v !== undefined);
  if (entries.length === 0) {
    lines.push(`| *(No suites executed yet)* | Run any benchmark card before exporting. |`);
  } else {
    for (const [key, val] of entries) {
      const compact = JSON.stringify(val);
      lines.push(`| **${key}** | \`${compact}\` |`);
    }
  }

  lines.push('', '## Raw JSON Snapshot', '', '```json', JSON.stringify(suites, null, 2), '```', '');
  return lines.join('\n');
}

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
