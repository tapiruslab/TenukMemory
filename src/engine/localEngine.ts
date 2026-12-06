import {
  BITEMPORAL_INFINITY_MS,
  type BitemporalSliceQuery,
  type BitemporalVersionRecord,
  type CdcConsumerGroup,
  type CdcOverview,
  type CdcRecord,
  type DepartmentId,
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
  cosineSimilarity,
  extractBestSnippet,
  extractEntitiesFromDocument,
  lexicalOverlapScore,
} from './embeddings';
import { INITIAL_ENTERPRISE_REVISIONS } from './seedData';

const IDB_NAME = 'tenuk_memory_local_v1';
const IDB_STORE = 'state';
const IDB_KEY = 'snapshot';

interface PersistedState {
  versions: BitemporalVersionRecord[];
  cdcRecords: CdcRecord[];
  cdcGroups: Record<string, CdcConsumerGroup>;
  latestLsn: number;
}

function parseDateMs(input: string | undefined, fallback: number): number {
  if (!input || !input.trim()) return fallback;
  const trimmed = input.trim().toUpperCase();
  if (trimmed === 'INFINITY' || trimmed === '9999-12-31') return BITEMPORAL_INFINITY_MS;
  if (trimmed === 'NOW') return Date.now();
  const parsed = Date.parse(input.length === 10 ? `${input}T00:00:00Z` : input);
  return Number.isNaN(parsed) ? fallback : parsed;
}

function summarizeContent(content: string): string {
  const line = content
    .split('\n')
    .map((l) => l.replace(/^#+\s*/, '').replace(/\*\*/g, '').trim())
    .find((l) => l.length > 24 && !l.startsWith('Related:') && !l.startsWith('References:'));
  return (line ?? content.slice(0, 140)).slice(0, 160);
}

function slugId(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${base || 'doc'}-${rand}`;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbLoad(): Promise<PersistedState | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve((req.result as PersistedState | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSave(state: PersistedState): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(state, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

export class LocalMemoryEngine implements MemoryEngine {
  readonly mode = 'local' as const;

  private initialized = false;
  private versions: BitemporalVersionRecord[] = [];
  private vectors = new Map<string, number[]>();
  private vertices = new Map<string, GraphVertex>();
  private edges: GraphEdge[] = [];
  private adjacency = new Map<string, Array<{ to: string; relation: string; weight: number }>>();
  private cdcRecords: CdcRecord[] = [];
  private cdcGroups = new Map<string, CdcConsumerGroup>();
  private latestLsn = 0;

  async init(): Promise<void> {
    if (this.initialized) return;
    const saved = await idbLoad();
    if (saved && Array.isArray(saved.versions) && saved.versions.length > 0) {
      this.versions = saved.versions;
      this.cdcRecords = saved.cdcRecords ?? [];
      this.latestLsn = saved.latestLsn ?? this.cdcRecords.length;
      this.cdcGroups.clear();
      for (const [k, v] of Object.entries(saved.cdcGroups ?? {})) {
        this.cdcGroups.set(k, v);
      }
      this.ensureDefaultConsumerGroups();
      this.rebuildIndexes();
      this.initialized = true;
      return;
    }

    await this.seedFreshWorkspace();
    this.initialized = true;
  }

  private ensureDefaultConsumerGroups(): void {
    const defaults = ['tenuk-vector-indexer', 'tenuk-graph-builder', 'tenuk-audit-sink'];
    for (const group of defaults) {
      if (!this.cdcGroups.has(group)) {
        this.cdcGroups.set(group, {
          group,
          collection: 'tenuk_docs',
          lastAckedLsn: group === 'tenuk-audit-sink' ? Math.max(0, this.latestLsn - 2) : this.latestLsn,
          latestLsn: this.latestLsn,
          lag: group === 'tenuk-audit-sink' ? Math.min(2, this.latestLsn) : 0,
          updatedAt: Date.now(),
        });
      }
    }
  }

  private async seedFreshWorkspace(): Promise<void> {
    this.versions = [];
    this.cdcRecords = [];
    this.cdcGroups.clear();
    this.latestLsn = 0;

    for (const rev of INITIAL_ENTERPRISE_REVISIONS) {
      this.applyUpsertInMemory(rev, false);
    }
    this.ensureDefaultConsumerGroups();
    // Mark vector & graph indexers caught up; leave audit sink 2 records behind so CDC lag UI is live
    const vecG = this.cdcGroups.get('tenuk-vector-indexer');
    if (vecG) vecG.lastAckedLsn = this.latestLsn;
    const grpG = this.cdcGroups.get('tenuk-graph-builder');
    if (grpG) grpG.lastAckedLsn = this.latestLsn;
    const audG = this.cdcGroups.get('tenuk-audit-sink');
    if (audG) audG.lastAckedLsn = Math.max(0, this.latestLsn - 2);

    this.rebuildIndexes();
    await this.persist();
  }

  async resetDemoData(): Promise<void> {
    await this.seedFreshWorkspace();
  }

  private async persist(): Promise<void> {
    const groupsObj: Record<string, CdcConsumerGroup> = {};
    for (const [k, v] of this.cdcGroups.entries()) {
      groupsObj[k] = v;
    }
    await idbSave({
      versions: this.versions,
      cdcRecords: this.cdcRecords.slice(-2500),
      cdcGroups: groupsObj,
      latestLsn: this.latestLsn,
    });
  }

  private getCurrentDocumentsInternal(tenant: TenantFilter = 'all'): KnowledgeDocument[] {
    const active = this.versions
      .filter((v) => v.sysTo >= BITEMPORAL_INFINITY_MS && !v.deleted)
      .map((v) => v.document);
    const filtered = tenant === 'all' ? active : active.filter((d) => d.department === tenant);
    return filtered.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  private rebuildIndexes(): void {
    this.vectors.clear();
    this.vertices.clear();
    this.edges = [];
    this.adjacency.clear();

    const currentDocs = this.getCurrentDocumentsInternal('all');
    const edgeSeen = new Set<string>();

    for (const doc of currentDocs) {
      const embedText = `${doc.title} ${doc.category} ${doc.department} ${doc.tags.join(' ')} ${doc.content}`;
      this.vectors.set(doc.id, computeLocalEmbedding(embedText));

      const extracted = extractEntitiesFromDocument(doc);
      for (const v of extracted.vertices) {
        this.vertices.set(v.id, v);
      }
      for (const e of extracted.edges) {
        const key = `${e.from}|${e.to}|${e.relation}`;
        if (!edgeSeen.has(key)) {
          edgeSeen.add(key);
          this.edges.push(e);
          const list = this.adjacency.get(e.from) ?? [];
          list.push({ to: e.to, relation: e.relation, weight: e.weight });
          this.adjacency.set(e.from, list);
        }
      }
    }
  }

  private indexSingleDoc(doc: KnowledgeDocument): void {
    const embedText = `${doc.title} ${doc.category} ${doc.department} ${doc.tags.join(' ')} ${doc.content}`;
    this.vectors.set(doc.id, computeLocalEmbedding(embedText));
    const extracted = extractEntitiesFromDocument(doc);
    for (const v of extracted.vertices) {
      this.vertices.set(v.id, v);
    }
    for (const e of extracted.edges) {
      this.edges.push(e);
      const list = this.adjacency.get(e.from) ?? [];
      list.push({ to: e.to, relation: e.relation, weight: e.weight });
      this.adjacency.set(e.from, list);
    }
  }

  private applyUpsertInMemory(input: UpsertDocInput, incrementalIndex = true): BitemporalVersionRecord {
    const now = input.sysTsOverride ?? Date.now();
    const id = input.id?.trim() || slugId(input.title);
    const existingChain = this.versions.filter((v) => v.docId === id);
    const prevCurrent = existingChain.find((v) => v.sysTo >= BITEMPORAL_INFINITY_MS);
    const nextVersion = existingChain.reduce((m, v) => Math.max(m, v.version), 0) + 1;

    if (prevCurrent) {
      prevCurrent.sysTo = now;
    }

    const validFromStr = input.validFrom?.trim() || new Date(now).toISOString().slice(0, 10);
    const validToStr = input.validTo?.trim() || '9999-12-31';

    const doc: KnowledgeDocument = {
      id,
      title: input.title.trim(),
      department: input.department,
      category: input.category,
      author: input.author.trim() || 'Workspace Member',
      tags: input.tags.map((t) => t.trim()).filter(Boolean),
      content: input.content,
      summary: summarizeContent(input.content),
      validFrom: validFromStr,
      validTo: validToStr,
      updatedAt: new Date(now).toISOString(),
      version: nextVersion,
      deleted: false,
    };

    const rec: BitemporalVersionRecord = {
      docId: id,
      version: nextVersion,
      sysFrom: now,
      sysTo: BITEMPORAL_INFINITY_MS,
      validFrom: parseDateMs(validFromStr, now),
      validTo: parseDateMs(validToStr, BITEMPORAL_INFINITY_MS),
      deleted: false,
      document: doc,
    };

    this.versions.push(rec);

    this.latestLsn += 1;
    this.cdcRecords.push({
      lsn: this.latestLsn,
      timestamp: now,
      collection: 'tenuk_docs',
      op: prevCurrent ? 'UPDATE' : 'INSERT',
      docId: id,
      department: doc.department,
      title: doc.title,
    });

    if (incrementalIndex) {
      if (prevCurrent) {
        this.rebuildIndexes();
      } else {
        this.indexSingleDoc(doc);
      }
    }

    return rec;
  }

  async getStats(tenant: TenantFilter = 'all'): Promise<EngineStats> {
    await this.init();
    const docs = this.getCurrentDocumentsInternal(tenant);
    const graph = await this.getGraph(tenant);
    return {
      mode: 'local',
      connected: true,
      serverVersion: 'Tenuk Local-First Engine (IndexedDB + Vector + CSR Graph)',
      docCount: docs.length,
      versionCount:
        tenant === 'all'
          ? this.versions.length
          : this.versions.filter((v) => v.document.department === tenant).length,
      vertexCount: graph.vertices.length,
      edgeCount: graph.edges.length,
      vectorCount: docs.length,
      latestLsn: this.latestLsn,
    };
  }

  async listDocuments(tenant: TenantFilter = 'all'): Promise<KnowledgeDocument[]> {
    await this.init();
    return this.getCurrentDocumentsInternal(tenant);
  }

  async getDocument(id: string): Promise<KnowledgeDocument | null> {
    await this.init();
    const hit = this.versions.find(
      (v) => v.docId === id && v.sysTo >= BITEMPORAL_INFINITY_MS && !v.deleted,
    );
    return hit ? hit.document : null;
  }

  async upsertDocument(input: UpsertDocInput): Promise<BitemporalVersionRecord> {
    await this.init();
    const rec = this.applyUpsertInMemory(input, true);
    this.ensureDefaultConsumerGroups();
    // Auto-ack vector & graph indexer groups to simulate active real-time indexing; audit sink stays durable
    const vGroup = this.cdcGroups.get('tenuk-vector-indexer');
    if (vGroup) {
      vGroup.lastAckedLsn = this.latestLsn;
      vGroup.updatedAt = Date.now();
    }
    const gGroup = this.cdcGroups.get('tenuk-graph-builder');
    if (gGroup) {
      gGroup.lastAckedLsn = this.latestLsn;
      gGroup.updatedAt = Date.now();
    }
    await this.persist();
    return rec;
  }

  async deleteDocument(id: string): Promise<void> {
    await this.init();
    const now = Date.now();
    const chain = this.versions.filter((v) => v.docId === id);
    const current = chain.find((v) => v.sysTo >= BITEMPORAL_INFINITY_MS);
    if (!current || current.deleted) return;

    current.sysTo = now;
    const nextVer = chain.reduce((m, v) => Math.max(m, v.version), 0) + 1;
    const tombstone: BitemporalVersionRecord = {
      docId: id,
      version: nextVer,
      sysFrom: now,
      sysTo: BITEMPORAL_INFINITY_MS,
      validFrom: current.validFrom,
      validTo: now,
      deleted: true,
      document: {
        ...current.document,
        version: nextVer,
        deleted: true,
        updatedAt: new Date(now).toISOString(),
      },
    };
    this.versions.push(tombstone);
    this.latestLsn += 1;
    this.cdcRecords.push({
      lsn: this.latestLsn,
      timestamp: now,
      collection: 'tenuk_docs',
      op: 'DELETE',
      docId: id,
      department: current.document.department,
      title: current.document.title,
    });
    this.rebuildIndexes();
    await this.persist();
  }

  async getHistory(docId: string): Promise<BitemporalVersionRecord[]> {
    await this.init();
    return this.versions
      .filter((v) => v.docId === docId)
      .sort((a, b) => a.version - b.version);
  }

  async queryBitemporal(query: BitemporalSliceQuery): Promise<{
    versions: BitemporalVersionRecord[];
    elapsedMs: number;
    sqlPreview: string;
  }> {
    await this.init();
    const t0 = performance.now();
    const sysTs = query.systemTimeAsOf ? parseDateMs(query.systemTimeAsOf, Date.now()) : null;
    const validTs = query.validTimeAsOf ? parseDateMs(query.validTimeAsOf, Date.now()) : null;
    const tenant = query.tenant ?? 'all';

    const matched = this.versions.filter((v) => {
      if (!query.includeDeleted && v.deleted) return false;
      if (tenant !== 'all' && v.document.department !== tenant) return false;

      if (sysTs !== null) {
        if (!(v.sysFrom <= sysTs && sysTs < v.sysTo)) return false;
      } else {
        // Default to current system-time if only valid_time was specified, unless both empty
        if (validTs === null && v.sysTo < BITEMPORAL_INFINITY_MS) return false;
      }

      if (validTs !== null) {
        if (!(v.validFrom <= validTs && validTs <= v.validTo)) return false;
      }

      return true;
    });

    // Deduplicate by docId preferring highest version when system_time was omitted
    const byDoc = new Map<string, BitemporalVersionRecord>();
    for (const v of matched) {
      const existing = byDoc.get(v.docId);
      if (!existing || v.version > existing.version) {
        byDoc.set(v.docId, v);
      }
    }

    const sqlParts = ['SELECT * FROM tenuk_docs'];
    if (query.systemTimeAsOf) {
      sqlParts.push(`FOR SYSTEM_TIME AS OF '${query.systemTimeAsOf}'`);
    } else {
      sqlParts.push('FOR SYSTEM_TIME ALL');
    }
    if (query.validTimeAsOf) {
      sqlParts.push(`FOR VALID_TIME AS OF '${query.validTimeAsOf}'`);
    }
    if (tenant !== 'all') {
      sqlParts.push(`WHERE department = '${tenant}'`);
    }

    return {
      versions: Array.from(byDoc.values()).sort((a, b) => b.sysFrom - a.sysFrom),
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
    await this.init();
    const t0 = performance.now();
    const tenant = params.tenant ?? 'all';
    const topK = params.topK ?? 5;
    const maxHops = params.maxHops ?? 2;

    // 1. Determine candidate document set (current OR SQL:2011 Bitemporal time-travel slice!)
    let docs: KnowledgeDocument[];
    if (params.asOfSystemTime || params.asOfValidTime) {
      const slice = await this.queryBitemporal({
        systemTimeAsOf: params.asOfSystemTime,
        validTimeAsOf: params.asOfValidTime,
        tenant,
      });
      docs = slice.versions.map((v) => v.document);
    } else {
      docs = this.getCurrentDocumentsInternal(tenant);
    }

    const qVec = computeLocalEmbedding(params.query);

    // 2. Score vector + lexical hybrid similarity for seed selection
    const scoredDocs = docs.map((doc) => {
      const vec =
        params.asOfSystemTime || params.asOfValidTime
          ? computeLocalEmbedding(`${doc.title} ${doc.tags.join(' ')} ${doc.content}`)
          : (this.vectors.get(doc.id) ?? computeLocalEmbedding(`${doc.title} ${doc.content}`));
      const cos = Math.max(0, cosineSimilarity(qVec, vec));
      const lex = lexicalOverlapScore(params.query, `${doc.title} ${doc.tags.join(' ')} ${doc.content}`);
      const vectorScore = Number(Math.min(1, cos * 0.62 + lex * 0.55).toFixed(4));
      return { doc, vectorScore };
    });

    scoredDocs.sort((a, b) => b.vectorScore - a.vectorScore);
    const seeds = scoredDocs.slice(0, Math.min(3, scoredDocs.length));

    // 3. Multi-hop CSR-style BFS expansion from vector seeds
    const nodeScores = new Map<string, { hop: number; seedSim: number; graphScore: number; entities: Set<string> }>();
    const traversedEdges: GraphEdge[] = [];
    const seenEdge = new Set<string>();

    for (const seed of seeds) {
      const startVid = `doc:${seed.doc.id}`;
      const queue: Array<{ vid: string; depth: number; via: string[] }> = [
        { vid: startVid, depth: 0, via: [] },
      ];
      const visited = new Set<string>([startVid]);

      while (queue.length > 0) {
        const cur = queue.shift()!;
        const topoScore = 1 / (1 + cur.depth);
        const existing = nodeScores.get(cur.vid);
        if (!existing || topoScore * seed.vectorScore > existing.graphScore) {
          nodeScores.set(cur.vid, {
            hop: cur.depth,
            seedSim: seed.vectorScore,
            graphScore: Number((topoScore * (0.4 + 0.6 * seed.vectorScore)).toFixed(4)),
            entities: new Set(cur.via),
          });
        } else {
          cur.via.forEach((e) => existing.entities.add(e));
        }

        if (cur.depth >= maxHops) continue;
        const neighbors = this.adjacency.get(cur.vid) ?? [];
        for (const edge of neighbors) {
          const eKey = `${cur.vid}|${edge.to}|${edge.relation}`;
          if (!seenEdge.has(eKey)) {
            seenEdge.add(eKey);
            traversedEdges.push({
              from: cur.vid,
              to: edge.to,
              relation: edge.relation,
              weight: edge.weight,
            });
          }
          if (!visited.has(edge.to)) {
            visited.add(edge.to);
            const vObj = this.vertices.get(edge.to);
            const nextVia =
              vObj && vObj.kind !== 'document' && vObj.kind !== 'policy'
                ? [...cur.via, vObj.label]
                : cur.via;
            queue.push({ vid: edge.to, depth: cur.depth + 1, via: nextVia });
          }
        }
      }
    }

    // 4. Fuse Vector + Graph Topology scores (alpha = 0.65 vector, 0.35 graph)
    const docById = new Map(docs.map((d) => [d.id, d]));
    const hits: GraphRagHit[] = [];

    for (const item of scoredDocs) {
      const gInfo = nodeScores.get(`doc:${item.doc.id}`);
      const graphScore = gInfo ? gInfo.graphScore : 0;
      const hybridScore = Number((0.65 * item.vectorScore + 0.35 * graphScore).toFixed(4));
      if (hybridScore <= 0.02 && hits.length >= topK) continue;
      hits.push({
        doc: item.doc,
        vectorScore: item.vectorScore,
        graphScore,
        hybridScore,
        hopDistance: gInfo ? gInfo.hop : maxHops + 1,
        matchedEntities: gInfo ? Array.from(gInfo.entities).slice(0, 5) : item.doc.tags.slice(0, 3),
        snippet: extractBestSnippet(item.doc.content, params.query),
      });
    }

    hits.sort((a, b) => b.hybridScore - a.hybridScore);
    const topHits = hits.slice(0, topK);

    const traversedNodes: GraphVertex[] = [];
    for (const vid of nodeScores.keys()) {
      const v = this.vertices.get(vid);
      if (v) {
        if (v.kind === 'document' || v.kind === 'policy') {
          const did = vid.replace(/^doc:/, '');
          if (docById.has(did)) traversedNodes.push(v);
        } else {
          traversedNodes.push(v);
        }
      }
    }

    const mdLines = ['### Verified GraphRAG Knowledge Context'];
    topHits.forEach((h, idx) => {
      mdLines.push(
        `[${idx + 1}] **${h.doc.title}** (id=\`${h.doc.id}\`, dept=\`${h.doc.department}\`, v${h.doc.version}, valid \`${h.doc.validFrom}..${h.doc.validTo}\`, score=${h.hybridScore}, hop=${h.hopDistance})\n${h.doc.content}\n`,
      );
    });

    return {
      hits: topHits,
      graphContextMarkdown: mdLines.join('\n'),
      traversedNodes: traversedNodes.slice(0, 28),
      traversedEdges: traversedEdges.slice(0, 48),
      latencyMs: Number((performance.now() - t0).toFixed(3)),
      engineSource: 'local',
      asOfSystemTime: params.asOfSystemTime,
      asOfValidTime: params.asOfValidTime,
    };
  }

  async getGraph(tenant: TenantFilter = 'all'): Promise<GraphSnapshot> {
    await this.init();
    if (tenant === 'all') {
      return {
        vertices: Array.from(this.vertices.values()),
        edges: this.edges,
      };
    }
    const allowedDocs = new Set(
      this.getCurrentDocumentsInternal(tenant).map((d) => `doc:${d.id}`),
    );
    const connected = new Set<string>(allowedDocs);
    const filteredEdges: GraphEdge[] = [];

    for (const e of this.edges) {
      if (allowedDocs.has(e.from) || allowedDocs.has(e.to)) {
        connected.add(e.from);
        connected.add(e.to);
        filteredEdges.push(e);
      }
    }

    const filteredVertices = Array.from(connected)
      .map((id) => this.vertices.get(id))
      .filter((v): v is GraphVertex => Boolean(v));

    return { vertices: filteredVertices, edges: filteredEdges };
  }

  async runGraphAnalytics(params: {
    algorithm: 'pagerank' | 'louvain' | 'shortest_path' | 'components';
    start?: string;
    target?: string;
    tenant?: TenantFilter;
  }): Promise<GraphAnalyticsResult> {
    await this.init();
    const t0 = performance.now();
    const snap = await this.getGraph(params.tenant ?? 'all');
    const ids = snap.vertices.map((v) => v.id);
    const adj = new Map<string, string[]>();
    ids.forEach((id) => adj.set(id, []));
    for (const e of snap.edges) {
      if (adj.has(e.from) && adj.has(e.to)) {
        adj.get(e.from)!.push(e.to);
      }
    }

    if (params.algorithm === 'pagerank') {
      const n = Math.max(1, ids.length);
      const d = 0.85;
      let scores = new Map<string, number>(ids.map((id) => [id, 1 / n]));
      for (let iter = 0; iter < 20; iter++) {
        const next = new Map<string, number>(ids.map((id) => [id, (1 - d) / n]));
        for (const u of ids) {
          const out = adj.get(u) ?? [];
          if (out.length === 0) continue;
          const share = (d * (scores.get(u) ?? 0)) / out.length;
          for (const v of out) {
            next.set(v, (next.get(v) ?? 0) + share);
          }
        }
        scores = next;
      }
      const pagerank = Array.from(scores.entries())
        .map(([id, score]) => ({ id, score: Number(score.toFixed(5)) }))
        .sort((a, b) => b.score - a.score);
      return {
        algorithm: 'pagerank',
        elapsedMs: Number((performance.now() - t0).toFixed(3)),
        nodeCount: ids.length,
        edgeCount: snap.edges.length,
        pagerank,
      };
    }

    if (params.algorithm === 'shortest_path') {
      const start = params.start ?? ids[0];
      const target = params.target ?? ids[ids.length - 1];
      let path: string[] | null = null;
      if (start && target && adj.has(start) && adj.has(target)) {
        const queue: string[] = [start];
        const prev = new Map<string, string | null>([[start, null]]);
        while (queue.length > 0) {
          const cur = queue.shift()!;
          if (cur === target) {
            path = [];
            let node: string | null = cur;
            while (node !== null) {
              path.push(node);
              node = prev.get(node) ?? null;
            }
            path.reverse();
            break;
          }
          for (const nxt of adj.get(cur) ?? []) {
            if (!prev.has(nxt)) {
              prev.set(nxt, cur);
              queue.push(nxt);
            }
          }
        }
      }
      return {
        algorithm: 'shortest_path',
        elapsedMs: Number((performance.now() - t0).toFixed(3)),
        nodeCount: ids.length,
        edgeCount: snap.edges.length,
        path,
      };
    }

    // Label propagation community detection / components
    const undirected = new Map<string, Set<string>>(ids.map((id) => [id, new Set()]));
    for (const e of snap.edges) {
      if (undirected.has(e.from) && undirected.has(e.to)) {
        undirected.get(e.from)!.add(e.to);
        undirected.get(e.to)!.add(e.from);
      }
    }

    if (params.algorithm === 'components') {
      const visited = new Set<string>();
      const components: string[][] = [];
      for (const id of ids) {
        if (visited.has(id)) continue;
        const comp: string[] = [];
        const q = [id];
        visited.add(id);
        while (q.length > 0) {
          const cur = q.shift()!;
          comp.push(cur);
          for (const nb of undirected.get(cur) ?? []) {
            if (!visited.has(nb)) {
              visited.add(nb);
              q.push(nb);
            }
          }
        }
        components.push(comp);
      }
      return {
        algorithm: 'components',
        elapsedMs: Number((performance.now() - t0).toFixed(3)),
        nodeCount: ids.length,
        edgeCount: snap.edges.length,
        components,
      };
    }

    // Louvain-style iterative modularity / label propagation
    const comm = new Map<string, number>(ids.map((id, i) => [id, i]));
    for (let iter = 0; iter < 8; iter++) {
      let changed = false;
      for (const u of ids) {
        const counts = new Map<number, number>();
        for (const nb of undirected.get(u) ?? []) {
          const c = comm.get(nb)!;
          counts.set(c, (counts.get(c) ?? 0) + 1);
        }
        let bestC = comm.get(u)!;
        let bestCount = -1;
        for (const [c, cnt] of counts.entries()) {
          if (cnt > bestCount) {
            bestCount = cnt;
            bestC = c;
          }
        }
        if (bestC !== comm.get(u)) {
          comm.set(u, bestC);
          changed = true;
        }
      }
      if (!changed) break;
    }

    // Remap community IDs to compact 0..K-1
    const remap = new Map<number, number>();
    const communities = ids.map((id) => {
      const raw = comm.get(id)!;
      if (!remap.has(raw)) remap.set(raw, remap.size);
      return { id, community: remap.get(raw)! };
    });

    return {
      algorithm: 'louvain',
      elapsedMs: Number((performance.now() - t0).toFixed(3)),
      nodeCount: ids.length,
      edgeCount: snap.edges.length,
      communities,
    };
  }

  async getCdcOverview(): Promise<CdcOverview> {
    await this.init();
    this.ensureDefaultConsumerGroups();
    const groups = Array.from(this.cdcGroups.values()).map((g) => ({
      ...g,
      latestLsn: this.latestLsn,
      lag: Math.max(0, this.latestLsn - g.lastAckedLsn),
    }));
    return {
      latestLsn: this.latestLsn,
      bufferedRecords: this.cdcRecords.length,
      groups,
      recentRecords: [...this.cdcRecords].reverse().slice(0, 40),
    };
  }

  async pollAndAckCdc(group: string, limit = 100): Promise<{
    polled: number;
    ackedLsn: number;
    lag: number;
  }> {
    await this.init();
    this.ensureDefaultConsumerGroups();
    const state = this.cdcGroups.get(group) ?? {
      group,
      collection: 'tenuk_docs',
      lastAckedLsn: 0,
      latestLsn: this.latestLsn,
      lag: this.latestLsn,
      updatedAt: Date.now(),
    };
    const pending = this.cdcRecords
      .filter((r) => r.lsn > state.lastAckedLsn)
      .slice(0, limit);
    const ackedLsn = pending.length > 0 ? pending[pending.length - 1].lsn : state.lastAckedLsn;
    state.lastAckedLsn = ackedLsn;
    state.latestLsn = this.latestLsn;
    state.lag = Math.max(0, this.latestLsn - ackedLsn);
    state.updatedAt = Date.now();
    this.cdcGroups.set(group, state);
    await this.persist();
    return { polled: pending.length, ackedLsn, lag: state.lag };
  }

  async bulkBenchmarkIngest(count: number, tenant: DepartmentId = 'engineering'): Promise<{
    count: number;
    elapsedMs: number;
    docsPerSec: number;
    p50Ms: number;
    p95Ms: number;
    p99Ms: number;
  }> {
    await this.init();
    const latencies: number[] = [];
    const authors = ['Ahmad Faiz', 'Daniel Lim', 'Siti Farhana', 'Nurul Aina', 'Hafiz Rahman'];
    const projects = ['#ProjectTenuk', '#FinOps2026', '#Compliance2026', '#ZeroLeakAI', '#PeopleOps'];
    const systems = ['SYS:TapisaurusDB', 'SYS:Cipanion', 'SYS:TenukERP', 'SYS:CloudflareWorkers'];
    const tStart = performance.now();

    for (let i = 0; i < count; i++) {
      const t0 = performance.now();
      const author = authors[i % authors.length];
      const project = projects[i % projects.length];
      const system = systems[i % systems.length];
      this.applyUpsertInMemory(
        {
          id: `bench-${Date.now().toString(36)}-${i}`,
          title: `Operational Telemetry & Architecture Memo #${i + 1}`,
          department: tenant,
          category: i % 3 === 0 ? 'Architecture' : i % 3 === 1 ? 'Runbook' : 'Decision',
          author,
          tags: ['benchmark', tenant, project.slice(1).toLowerCase()],
          validFrom: '2026-06-01',
          validTo: '9999-12-31',
          content: `Benchmark document #${i + 1} authored by @${author.replace(' ', '.')} under ${project} governing ${system}. Verifies bitemporal WAL versioning, 128-dim vector indexing, CSR graph link extraction, and durable CDC log append throughput.`,
        },
        true,
      );
      latencies.push(performance.now() - t0);
    }

    const elapsedMs = performance.now() - tStart;
    await this.persist();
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

  async exportSnapshot(): Promise<string> {
    await this.init();
    const groupsObj: Record<string, CdcConsumerGroup> = {};
    for (const [k, v] of this.cdcGroups.entries()) groupsObj[k] = v;
    return JSON.stringify(
      {
        format: 'tenuk-memory-snapshot-v1',
        exportedAt: new Date().toISOString(),
        versions: this.versions,
        cdcRecords: this.cdcRecords,
        cdcGroups: groupsObj,
        latestLsn: this.latestLsn,
      },
      null,
      2,
    );
  }

  async importSnapshot(json: string): Promise<number> {
    const parsed = JSON.parse(json) as PersistedState;
    if (!Array.isArray(parsed.versions)) {
      throw new Error('Invalid TenukMemory snapshot file: missing versions array.');
    }
    this.versions = parsed.versions;
    this.cdcRecords = Array.isArray(parsed.cdcRecords) ? parsed.cdcRecords : [];
    this.latestLsn = typeof parsed.latestLsn === 'number' ? parsed.latestLsn : this.cdcRecords.length;
    this.cdcGroups.clear();
    if (parsed.cdcGroups) {
      for (const [k, v] of Object.entries(parsed.cdcGroups)) {
        this.cdcGroups.set(k, v);
      }
    }
    this.ensureDefaultConsumerGroups();
    this.rebuildIndexes();
    await this.persist();
    return this.getCurrentDocumentsInternal('all').length;
  }
}
