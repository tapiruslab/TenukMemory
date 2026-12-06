import {
  BITEMPORAL_INFINITY_MS,
  type BitemporalSliceQuery,
  type BitemporalVersionRecord,
  type CdcConsumerGroup,
  type CdcOverview,
  type CdcRecord,
  type DepartmentId,
  type DocCategory,
  type EngineStats,
  type GraphAnalyticsResult,
  type GraphEdge,
  type GraphRagHit,
  type GraphRagQueryResult,
  type GraphSnapshot,
  type GraphVertex,
  type KnowledgeDocument,
  type MemoryEngine,
  type TenantFilter,
  type UpsertDocInput,
} from '../types/memory';
import {
  computeLocalEmbedding,
  EMBEDDING_DIM,
  extractBestSnippet,
  extractEntitiesFromDocument,
  lexicalOverlapScore,
} from './embeddings';
import { INITIAL_ENTERPRISE_REVISIONS } from './seedData';

const COLLECTION = 'tenuk_docs';
const VECTOR_INDEX = 'tenuk_vec_128';

interface ApiEnvelope<T> {
  success: boolean;
  data?: T;
  error?: string;
}

interface RawBitemporalVersion {
  collection?: string;
  doc_id: string;
  version: number;
  sys_from: number;
  sys_to: number;
  valid_from: number;
  valid_to: number;
  deleted: boolean;
  document?: Record<string, unknown> | null;
}

function normalizeDoc(raw: Record<string, unknown> | null | undefined, fallbackId: string, version = 1): KnowledgeDocument {
  const obj = raw ?? {};
  const fields = (obj.fields && typeof obj.fields === 'object' ? (obj.fields as Record<string, unknown>) : obj) as Record<
    string,
    unknown
  >;
  const str = (k: string, fb = '') => (typeof fields[k] === 'string' ? (fields[k] as string) : fb);
  const arr = (k: string): string[] =>
    Array.isArray(fields[k]) ? (fields[k] as unknown[]).map((x) => String(x)) : [];

  const content = str('content', '');
  return {
    id: str('_id', str('id', fallbackId)),
    title: str('title', fallbackId),
    department: (str('department', 'engineering') as DepartmentId),
    category: (str('category', 'Policy') as DocCategory),
    author: str('author', 'Workspace Member'),
    tags: arr('tags'),
    content,
    summary: str('summary', content.slice(0, 150)),
    validFrom: str('validFrom', '2026-01-01'),
    validTo: str('validTo', '9999-12-31'),
    updatedAt: str('updatedAt', new Date().toISOString()),
    version: typeof fields.version === 'number' ? fields.version : version,
    deleted: Boolean(fields.deleted),
  };
}

function mapVersion(raw: RawBitemporalVersion): BitemporalVersionRecord {
  const doc = normalizeDoc(raw.document, raw.doc_id, raw.version);
  return {
    docId: raw.doc_id,
    version: raw.version,
    sysFrom: raw.sys_from,
    sysTo: raw.sys_to > BITEMPORAL_INFINITY_MS ? BITEMPORAL_INFINITY_MS : raw.sys_to,
    validFrom: raw.valid_from,
    validTo: raw.valid_to > BITEMPORAL_INFINITY_MS ? BITEMPORAL_INFINITY_MS : raw.valid_to,
    deleted: raw.deleted,
    document: { ...doc, version: raw.version, deleted: raw.deleted },
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

export class TapisaurusMemoryEngine implements MemoryEngine {
  readonly mode = 'tapisaurus' as const;
  private baseUrl: string;
  private token: string;
  private booted = false;
  private serverVersion = 'TapisaurusDB v0.5.0';

  constructor(baseUrl: string, token = '', _defaultTenant: TenantFilter = 'all') {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.token = token.trim();
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.token) h['Authorization'] = `Bearer ${this.token}`;
    return h;
  }

  static async login(
    baseUrl: string,
    username: string,
    password: string,
  ): Promise<{ ok: boolean; token?: string; role?: string; error?: string }> {
    const clean = baseUrl.replace(/\/+$/, '');
    try {
      const res = await fetch(`${clean}/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = (await res.json()) as ApiEnvelope<{ token?: string; role?: string }>;
      if (!res.ok || !data.success || !data.data?.token) {
        return { ok: false, error: data.error || `Login failed (HTTP ${res.status})` };
      }
      return { ok: true, token: data.data.token, role: data.data.role };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Network error' };
    }
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    _tenant?: TenantFilter,
  ): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: this.headers(),
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let parsed: ApiEnvelope<T> | null = null;
    try {
      parsed = JSON.parse(text) as ApiEnvelope<T>;
    } catch {
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 180)}`);
      return {} as T;
    }
    if (!res.ok || parsed.success === false) {
      throw new Error(parsed.error || `TapisaurusDB HTTP ${res.status} on ${path}`);
    }
    return (parsed.data ?? (parsed as unknown as T)) as T;
  }

  async checkHealth(): Promise<{ ok: boolean; version: string; latencyMs: number; error?: string }> {
    const t0 = performance.now();
    try {
      const info = await this.request<Record<string, unknown>>('GET', '/v1/info');
      const ver = String(info.version ?? info.engine ?? 'v0.5.0');
      this.serverVersion = `TapisaurusDB ${ver}`;
      return {
        ok: true,
        version: this.serverVersion,
        latencyMs: Number((performance.now() - t0).toFixed(2)),
      };
    } catch (err) {
      return {
        ok: false,
        version: 'unreachable',
        latencyMs: Number((performance.now() - t0).toFixed(2)),
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async init(): Promise<void> {
    if (this.booted) return;
    const health = await this.checkHealth();
    if (!health.ok) {
      throw new Error(health.error || `Cannot reach TapisaurusDB at ${this.baseUrl}`);
    }

    // 1. Enable SQL:2011 Bitemporal versioning on tenuk_docs
    await this.request('POST', `/v1/bitemporal/${COLLECTION}/enable`);

    // 2. Ensure 128-dim HNSW vector index exists
    try {
      const list = await this.request<{ indexes?: Array<{ name?: string }> }>('GET', '/v1/vector/indexes');
      const exists = Array.isArray(list.indexes) && list.indexes.some((i) => i.name === VECTOR_INDEX);
      if (!exists) {
        await this.request('POST', '/v1/vector/index', {
          name: VECTOR_INDEX,
          dimensions: EMBEDDING_DIM,
          metric: 'cosine',
        });
      }
    } catch {
      await this.request('POST', '/v1/vector/index', {
        name: VECTOR_INDEX,
        dimensions: EMBEDDING_DIM,
        metric: 'cosine',
      }).catch(() => undefined);
    }

    // 3. If empty, seed initial enterprise corpus with bitemporal revisions
    const existing = await this.listDocuments('all');
    if (existing.length === 0) {
      for (const rev of INITIAL_ENTERPRISE_REVISIONS) {
        await this.upsertDocument(rev);
      }
    }

    this.booted = true;
  }

  async getStats(tenant: TenantFilter = 'all'): Promise<EngineStats> {
    const docs = await this.listDocuments(tenant);
    const [gStats, cdc] = await Promise.all([
      this.request<{ vertices?: number; edges?: number }>('GET', '/v1/graph/stats').catch(() => ({
        vertices: 0,
        edges: 0,
      })),
      this.request<{ latest_lsn?: number }>('GET', '/v1/cdc/groups').catch(() => ({
        latest_lsn: 0,
      })),
    ]);
    const allVersions = await this.request<{ count?: number }>('POST', `/v1/bitemporal/${COLLECTION}/query`, {
      system_time: { all: true },
    }).catch(() => ({ count: docs.length }));

    return {
      mode: 'tapisaurus',
      connected: true,
      serverVersion: this.serverVersion,
      docCount: docs.length,
      versionCount: allVersions.count ?? docs.length,
      vertexCount: gStats.vertices ?? 0,
      edgeCount: gStats.edges ?? 0,
      vectorCount: docs.length,
      latestLsn: cdc.latest_lsn ?? 0,
    };
  }

  async listDocuments(tenant: TenantFilter = 'all'): Promise<KnowledgeDocument[]> {
    const res = await this.request<{ versions?: RawBitemporalVersion[] }>(
      'POST',
      `/v1/bitemporal/${COLLECTION}/query`,
      {
        system_time: { as_of: Date.now() },
      },
      tenant,
    );
    const docs = (res.versions ?? [])
      .map(mapVersion)
      .filter((v) => !v.deleted)
      .map((v) => v.document);
    const filtered = tenant === 'all' ? docs : docs.filter((d) => d.department === tenant);
    return filtered.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getDocument(id: string): Promise<KnowledgeDocument | null> {
    const hist = await this.getHistory(id);
    const latest = hist[hist.length - 1];
    if (!latest || latest.deleted) return null;
    return latest.document;
  }

  async upsertDocument(input: UpsertDocInput): Promise<BitemporalVersionRecord> {
    const now = input.sysTsOverride ?? Date.now();
    const docId =
      input.id?.trim() ||
      `${input.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 28)}-${Math.random().toString(36).slice(2, 6)}`;
    const validFrom = input.validFrom?.trim() || new Date(now).toISOString().slice(0, 10);
    const validTo = input.validTo?.trim() || '9999-12-31';

    const docPayload = {
      title: input.title.trim(),
      department: input.department,
      category: input.category,
      author: input.author.trim() || 'Workspace Member',
      tags: input.tags.map((t) => t.trim()).filter(Boolean),
      content: input.content,
      summary: input.content.replace(/^#+\s*/gm, '').slice(0, 150),
      validFrom,
      validTo,
      updatedAt: new Date(now).toISOString(),
    };

    const res = await this.request<{ version: RawBitemporalVersion }>(
      'POST',
      `/v1/bitemporal/${COLLECTION}/upsert`,
      {
        id: docId,
        document: docPayload,
        sys_ts: now,
        valid_from: validFrom,
        valid_to: validTo,
      },
      input.department,
    );

    const mapped = mapVersion(res.version);

    // Sync HNSW Vector Index (delete old id if update, then insert fresh embedding)
    const vec = computeLocalEmbedding(
      `${mapped.document.title} ${mapped.document.department} ${mapped.document.tags.join(' ')} ${mapped.document.content}`,
    );
    await this.request('DELETE', `/v1/vector/${VECTOR_INDEX}/${encodeURIComponent(`doc:${docId}`)}`).catch(
      () => undefined,
    );
    await this.request('POST', '/v1/vector/insert', {
      index_name: VECTOR_INDEX,
      id: `doc:${docId}`,
      vector: vec,
    }).catch(() => undefined);

    // Sync Knowledge Graph vertices & typed edges
    const { vertices, edges } = extractEntitiesFromDocument(mapped.document);
    await Promise.all(
      vertices.map((v) =>
        this.request('POST', '/v1/graph/vertices', {
          id: v.id,
          label: v.label,
          properties: { kind: v.kind, department: v.department, ...(v.properties ?? {}) },
        }).catch(() => undefined),
      ),
    );
    await Promise.all(
      edges.map((e) =>
        this.request('POST', '/v1/graph/edges', {
          from: e.from,
          to: e.to,
          relation: e.relation,
          weight: e.weight,
        }).catch(() => undefined),
      ),
    );

    return mapped;
  }

  async deleteDocument(id: string): Promise<void> {
    await this.request('DELETE', `/v1/bitemporal/${COLLECTION}/${encodeURIComponent(id)}`);
    await this.request('DELETE', `/v1/vector/${VECTOR_INDEX}/${encodeURIComponent(`doc:${id}`)}`).catch(
      () => undefined,
    );
  }

  async getHistory(docId: string): Promise<BitemporalVersionRecord[]> {
    const res = await this.request<{ versions?: RawBitemporalVersion[] }>(
      'GET',
      `/v1/bitemporal/${COLLECTION}/history/${encodeURIComponent(docId)}`,
    );
    return (res.versions ?? []).map(mapVersion).sort((a, b) => a.version - b.version);
  }

  async queryBitemporal(query: BitemporalSliceQuery): Promise<{
    versions: BitemporalVersionRecord[];
    elapsedMs: number;
    sqlPreview: string;
  }> {
    const t0 = performance.now();
    const body: Record<string, unknown> = {};
    if (query.systemTimeAsOf) {
      body.system_time = { as_of: query.systemTimeAsOf };
    } else {
      body.system_time = { all: true };
    }
    if (query.validTimeAsOf) {
      body.valid_time = { as_of: query.validTimeAsOf };
    }

    const res = await this.request<{ versions?: RawBitemporalVersion[] }>(
      'POST',
      `/v1/bitemporal/${COLLECTION}/query`,
      body,
      query.tenant,
    );

    let versions = (res.versions ?? []).map(mapVersion);
    if (!query.includeDeleted) versions = versions.filter((v) => !v.deleted);
    if (query.tenant && query.tenant !== 'all') {
      versions = versions.filter((v) => v.document.department === query.tenant);
    }

    const sqlParts = [`SELECT * FROM ${COLLECTION}`];
    sqlParts.push(
      query.systemTimeAsOf
        ? `FOR SYSTEM_TIME AS OF '${query.systemTimeAsOf}'`
        : 'FOR SYSTEM_TIME ALL',
    );
    if (query.validTimeAsOf) {
      sqlParts.push(`FOR VALID_TIME AS OF '${query.validTimeAsOf}'`);
    }
    if (query.tenant && query.tenant !== 'all') {
      sqlParts.push(`WHERE department = '${query.tenant}'`);
    }

    return {
      versions,
      elapsedMs: Number((performance.now() - t0).toFixed(3)),
      sqlPreview: `${sqlParts.join('\n  ')};`,
    };
  }

  async graphRagSearch(params: {
    query: string;
    tenant?: TenantFilter;
    topK?: number;
    maxHops?: number;
    asOfSystemTime?: string;
    asOfValidTime?: string;
  }): Promise<GraphRagQueryResult> {
    const t0 = performance.now();
    const tenant = params.tenant ?? 'all';
    const topK = params.topK ?? 5;
    const maxHops = params.maxHops ?? 2;
    const qVec = computeLocalEmbedding(params.query);

    // Fetch candidate docs (current or bitemporal slice)
    const docs =
      params.asOfSystemTime || params.asOfValidTime
        ? (
            await this.queryBitemporal({
              systemTimeAsOf: params.asOfSystemTime,
              validTimeAsOf: params.asOfValidTime,
              tenant,
            })
          ).versions.map((v) => v.document)
        : await this.listDocuments(tenant);

    const docMap = new Map(docs.map((d) => [d.id, d]));

    // Execute TapisaurusDB Single-Pass CSR GraphRAG!
    let ragNodes: Array<{
      id: string;
      label: string;
      properties?: Record<string, unknown>;
      seed_similarity: number;
      hop_distance: number;
      hybrid_score: number;
    }> = [];
    let promptContext = '';

    try {
      const rag = await this.request<{
        nodes?: typeof ragNodes;
        prompt_context?: string;
      }>('POST', '/v1/graph/rag', {
        index_name: VECTOR_INDEX,
        query_vector: qVec,
        top_seeds: 3,
        max_hops: maxHops,
        alpha: 0.65,
      });
      ragNodes = rag.nodes ?? [];
      promptContext = rag.prompt_context ?? '';
    } catch {
      ragNodes = [];
    }

    const ragByDocId = new Map<string, (typeof ragNodes)[number]>();
    const traversedNodes: GraphVertex[] = [];

    for (const n of ragNodes) {
      const kind = (n.properties?.kind as GraphVertex['kind']) ?? (n.id.startsWith('doc:') ? 'document' : 'project');
      traversedNodes.push({
        id: n.id,
        label: n.label,
        kind,
        department: (n.properties?.department as DepartmentId) ?? 'engineering',
        properties: n.properties,
      });
      if (n.id.startsWith('doc:')) {
        ragByDocId.set(n.id.slice(4), n);
      }
    }

    const hits: GraphRagHit[] = docs.map((doc) => {
      const ragHit = ragByDocId.get(doc.id);
      const lex = lexicalOverlapScore(params.query, `${doc.title} ${doc.tags.join(' ')} ${doc.content}`);
      const vectorScore = ragHit ? Number(Math.max(ragHit.seed_similarity, lex * 0.8).toFixed(4)) : Number((lex * 0.85).toFixed(4));
      const graphScore = ragHit ? Number(ragHit.hybrid_score.toFixed(4)) : 0;
      const hybridScore = Number((0.55 * vectorScore + 0.45 * graphScore + 0.2 * lex).toFixed(4));
      return {
        doc,
        vectorScore,
        graphScore,
        hybridScore: Math.min(1, hybridScore),
        hopDistance: ragHit ? ragHit.hop_distance : maxHops + 1,
        matchedEntities: doc.tags.slice(0, 4),
        snippet: extractBestSnippet(doc.content, params.query),
      };
    });

    hits.sort((a, b) => b.hybridScore - a.hybridScore);
    const topHits = hits.slice(0, topK);

    // Reconstruct edges for traversed docs
    const traversedEdges: GraphEdge[] = [];
    for (const h of topHits) {
      const ext = extractEntitiesFromDocument(h.doc);
      traversedEdges.push(...ext.edges.slice(0, 8));
    }

    const md = [
      promptContext || '### Verified TapisaurusDB CSR GraphRAG Context',
      ...topHits.map(
        (h, i) =>
          `[${i + 1}] **${h.doc.title}** (id=\`${h.doc.id}\`, dept=\`${h.doc.department}\`, v${h.doc.version}, score=${h.hybridScore}, hop=${h.hopDistance})\n${h.doc.content}`,
      ),
    ].join('\n\n');

    // Keep unused docMap reference meaningful
    void docMap;

    return {
      hits: topHits,
      graphContextMarkdown: md,
      traversedNodes: traversedNodes.slice(0, 28),
      traversedEdges: traversedEdges.slice(0, 48),
      latencyMs: Number((performance.now() - t0).toFixed(3)),
      engineSource: 'tapisaurus',
      asOfSystemTime: params.asOfSystemTime,
      asOfValidTime: params.asOfValidTime,
    };
  }

  async getGraph(tenant: TenantFilter = 'all'): Promise<GraphSnapshot> {
    // Reconstruct full typed graph from live bitemporal documents so visualization always matches RLS scope
    const docs = await this.listDocuments(tenant);
    const vMap = new Map<string, GraphVertex>();
    const edgeSeen = new Set<string>();
    const edges: GraphEdge[] = [];
    for (const doc of docs) {
      const ext = extractEntitiesFromDocument(doc);
      for (const v of ext.vertices) vMap.set(v.id, v);
      for (const e of ext.edges) {
        const k = `${e.from}|${e.to}|${e.relation}`;
        if (!edgeSeen.has(k)) {
          edgeSeen.add(k);
          edges.push(e);
        }
      }
    }
    return { vertices: Array.from(vMap.values()), edges };
  }

  async runGraphAnalytics(params: {
    algorithm: 'pagerank' | 'louvain' | 'shortest_path' | 'components';
    start?: string;
    target?: string;
    tenant?: TenantFilter;
  }): Promise<GraphAnalyticsResult> {
    const res = await this.request<{
      csr_nodes: number;
      csr_edges: number;
      elapsed_ms: number;
      output: Record<string, unknown>;
    }>('POST', '/v1/graph/analytics', {
      algorithm: params.algorithm,
      start: params.start,
      target: params.target,
    });

    const out = res.output ?? {};
    const scoresObj = (out.scores ?? {}) as Record<string, number>;
    const commObj = (out.communities ?? {}) as Record<string, number>;

    return {
      algorithm: params.algorithm,
      elapsedMs: Number((res.elapsed_ms ?? 0).toFixed(3)),
      nodeCount: res.csr_nodes ?? 0,
      edgeCount: res.csr_edges ?? 0,
      pagerank:
        params.algorithm === 'pagerank'
          ? Object.entries(scoresObj)
              .map(([id, score]) => ({ id, score: Number(score.toFixed(5)) }))
              .sort((a, b) => b.score - a.score)
          : undefined,
      communities:
        params.algorithm === 'louvain'
          ? Object.entries(commObj).map(([id, community]) => ({ id, community }))
          : undefined,
      path: params.algorithm === 'shortest_path' ? ((out.path as string[] | null) ?? null) : undefined,
      components: params.algorithm === 'components' ? ((out.components as string[][]) ?? []) : undefined,
    };
  }

  async getCdcOverview(): Promise<CdcOverview> {
    const [groupsRes, streamRes] = await Promise.all([
      this.request<{
        latest_lsn: number;
        buffered_records: number;
        groups: Array<{
          group: string;
          collection: string;
          last_acked_lsn: number;
          latest_lsn: number;
          lag: number;
        }>;
      }>('GET', '/v1/cdc/groups'),
      this.request<{
        records: Array<{
          lsn: number;
          timestamp_ms?: number;
          collection: string;
          operation: string;
          doc_id: string;
          after?: Record<string, unknown> | null;
        }>;
      }>('GET', `/v1/cdc/stream?collection=${COLLECTION}&limit=40`),
    ]);

    const groups: CdcConsumerGroup[] = (groupsRes.groups ?? []).map((g) => ({
      group: g.group,
      collection: g.collection,
      lastAckedLsn: g.last_acked_lsn,
      latestLsn: g.latest_lsn,
      lag: g.lag,
      updatedAt: Date.now(),
    }));

    if (groups.length === 0) {
      groups.push({
        group: 'tenuk-audit-sink',
        collection: COLLECTION,
        lastAckedLsn: 0,
        latestLsn: groupsRes.latest_lsn ?? 0,
        lag: groupsRes.latest_lsn ?? 0,
        updatedAt: Date.now(),
      });
    }

    const recentRecords: CdcRecord[] = (streamRes.records ?? [])
      .map((r) => {
        const afterDoc = normalizeDoc(r.after, r.doc_id);
        return {
          lsn: r.lsn,
          timestamp: r.timestamp_ms ?? Date.now(),
          collection: r.collection,
          op: (r.operation?.toUpperCase() as CdcRecord['op']) || 'INSERT',
          docId: r.doc_id,
          department: afterDoc.department,
          title: afterDoc.title,
        };
      })
      .reverse();

    return {
      latestLsn: groupsRes.latest_lsn ?? 0,
      bufferedRecords: groupsRes.buffered_records ?? recentRecords.length,
      groups,
      recentRecords,
    };
  }

  async pollAndAckCdc(group: string, limit = 100): Promise<{
    polled: number;
    ackedLsn: number;
    lag: number;
  }> {
    const polled = await this.request<{ count: number; last_lsn: number; latest_lsn: number }>(
      'GET',
      `/v1/cdc/stream?group=${encodeURIComponent(group)}&collection=${COLLECTION}&limit=${limit}`,
    );
    if (polled.count > 0 && polled.last_lsn > 0) {
      const acked = await this.request<{ lag: { lag: number; last_acked_lsn: number } }>(
        'POST',
        '/v1/cdc/ack',
        { group, collection: COLLECTION, lsn: polled.last_lsn },
      );
      return {
        polled: polled.count,
        ackedLsn: acked.lag?.last_acked_lsn ?? polled.last_lsn,
        lag: acked.lag?.lag ?? 0,
      };
    }
    return { polled: 0, ackedLsn: polled.latest_lsn ?? 0, lag: 0 };
  }

  async bulkBenchmarkIngest(count: number, tenant: DepartmentId = 'engineering'): Promise<{
    count: number;
    elapsedMs: number;
    docsPerSec: number;
    p50Ms: number;
    p95Ms: number;
    p99Ms: number;
  }> {
    const latencies: number[] = [];
    const batchSize = 16;
    const tStart = performance.now();

    for (let i = 0; i < count; i += batchSize) {
      const chunk = Array.from({ length: Math.min(batchSize, count - i) }, (_, j) => i + j);
      await Promise.all(
        chunk.map(async (idx) => {
          const t0 = performance.now();
          await this.request(
            'POST',
            `/v1/bitemporal/${COLLECTION}/upsert`,
            {
              id: `live-bench-${Date.now().toString(36)}-${idx}`,
              document: {
                title: `Live Server Telemetry Note #${idx + 1}`,
                department: tenant,
                category: 'Runbook',
                author: 'Ahmad Faiz',
                tags: ['benchmark', tenant],
                content: `Live TapisaurusDB v0.5.0 ingest benchmark document #${idx + 1} for #ProjectTenuk and SYS:TapisaurusDB.`,
                validFrom: '2026-06-01',
                validTo: '9999-12-31',
                updatedAt: new Date().toISOString(),
              },
            },
            tenant,
          );
          latencies.push(performance.now() - t0);
        }),
      );
    }

    const elapsedMs = performance.now() - tStart;
    latencies.sort((a, b) => a - b);
    return {
      count,
      elapsedMs: Number(elapsedMs.toFixed(2)),
      docsPerSec: Number(((count / Math.max(elapsedMs, 0.01)) * 1000).toFixed(1)),
      p50Ms: Number(percentile(latencies, 50).toFixed(3)),
      p95Ms: Number(percentile(latencies, 95).toFixed(3)),
      p99Ms: Number(percentile(latencies, 99).toFixed(3)),
    };
  }
}
