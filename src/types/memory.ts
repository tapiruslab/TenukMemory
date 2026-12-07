export type DepartmentId = string;
export type TenantFilter = string; // 'all' or any workspace/department slug

export interface WorkspaceOption {
  id: string;
  label: string;
}

export type DocCategory = 'Policy' | 'Architecture' | 'Runbook' | 'Decision' | 'Meeting';

export interface KnowledgeDocument {
  id: string;
  title: string;
  department: DepartmentId;
  category: DocCategory;
  author: string;
  tags: string[];
  content: string;
  summary: string;
  validFrom: string; // ISO date YYYY-MM-DD or RFC3339
  validTo: string;   // ISO date or '9999-12-31'
  updatedAt: string;
  version: number;
  deleted?: boolean;
}

export interface BitemporalVersionRecord {
  docId: string;
  version: number;
  sysFrom: number; // epoch ms
  sysTo: number;   // epoch ms (MAX_SAFE_INTEGER / BITEMPORAL_INFINITY when current)
  validFrom: number;
  validTo: number;
  deleted: boolean;
  document: KnowledgeDocument;
}

export type VertexKind = 'document' | 'person' | 'project' | 'system' | 'policy';

export interface GraphVertex {
  id: string;
  label: string;
  kind: VertexKind;
  department: DepartmentId | 'shared';
  properties?: Record<string, unknown>;
}

export interface GraphEdge {
  from: string;
  to: string;
  relation: string;
  weight: number;
}

export interface GraphSnapshot {
  vertices: GraphVertex[];
  edges: GraphEdge[];
}

export interface GraphAnalyticsResult {
  algorithm: 'pagerank' | 'louvain' | 'shortest_path' | 'components';
  elapsedMs: number;
  nodeCount: number;
  edgeCount: number;
  pagerank?: Array<{ id: string; score: number }>;
  communities?: Array<{ id: string; community: number }>;
  path?: string[] | null;
  components?: string[][];
}

export interface GraphRagHit {
  doc: KnowledgeDocument;
  vectorScore: number;
  graphScore: number;
  hybridScore: number;
  hopDistance: number;
  matchedEntities: string[];
  snippet: string;
}

export interface GraphRagQueryResult {
  hits: GraphRagHit[];
  graphContextMarkdown: string;
  traversedNodes: GraphVertex[];
  traversedEdges: GraphEdge[];
  latencyMs: number;
  engineSource: 'local' | 'tapisaurus';
  asOfSystemTime?: string;
  asOfValidTime?: string;
}

export interface CdcRecord {
  lsn: number;
  timestamp: number;
  collection: string;
  op: 'INSERT' | 'UPDATE' | 'DELETE';
  docId: string;
  department: string;
  title: string;
}

export interface CdcConsumerGroup {
  group: string;
  collection: string;
  lastAckedLsn: number;
  latestLsn: number;
  lag: number;
  updatedAt: number;
}

export interface CdcOverview {
  latestLsn: number;
  bufferedRecords: number;
  groups: CdcConsumerGroup[];
  recentRecords: CdcRecord[];
}

export interface EngineStats {
  mode: EngineMode;
  connected: boolean;
  serverVersion: string;
  docCount: number;
  versionCount: number;
  vertexCount: number;
  edgeCount: number;
  vectorCount: number;
  latestLsn: number;
}

export type EngineMode = 'local' | 'tapisaurus';
export type AiProviderId = 'workers-ai' | 'cipanion' | 'extractive' | 'byok';

export interface EngineSettings {
  mode: EngineMode;
  tapisaurusUrl: string;
  tapisaurusToken: string;
  tenant: TenantFilter;
  customWorkspaces: WorkspaceOption[];
  aiProvider: AiProviderId;
  workersAiModel: string;
  cipanionUrl: string;
  cipanionModel: string;
  byokBaseUrl: string;
  byokModel: string;
  byokApiKey: string;
}

export interface UpsertDocInput {
  id?: string;
  title: string;
  department: DepartmentId;
  category: DocCategory;
  author: string;
  tags: string[];
  content: string;
  validFrom?: string;
  validTo?: string;
  sysTsOverride?: number;
}

export interface BitemporalSliceQuery {
  systemTimeAsOf?: string;
  validTimeAsOf?: string;
  includeDeleted?: boolean;
  tenant?: TenantFilter;
}

export interface MemoryEngine {
  readonly mode: EngineMode;
  init(): Promise<void>;
  getStats(tenant?: TenantFilter): Promise<EngineStats>;
  listDocuments(tenant?: TenantFilter): Promise<KnowledgeDocument[]>;
  getDocument(id: string): Promise<KnowledgeDocument | null>;
  upsertDocument(input: UpsertDocInput): Promise<BitemporalVersionRecord>;
  deleteDocument(id: string): Promise<void>;
  getHistory(docId: string, tenant?: TenantFilter): Promise<BitemporalVersionRecord[]>;
  queryBitemporal(query: BitemporalSliceQuery): Promise<{
    versions: BitemporalVersionRecord[];
    elapsedMs: number;
    sqlPreview: string;
  }>;
  graphRagSearch(params: {
    query: string;
    tenant?: TenantFilter;
    topK?: number;
    maxHops?: number;
    asOfSystemTime?: string;
    asOfValidTime?: string;
    bypassCache?: boolean;
  }): Promise<GraphRagQueryResult>;
  getGraph(tenant?: TenantFilter): Promise<GraphSnapshot>;
  runGraphAnalytics(params: {
    algorithm: 'pagerank' | 'louvain' | 'shortest_path' | 'components';
    start?: string;
    target?: string;
    tenant?: TenantFilter;
  }): Promise<GraphAnalyticsResult>;
  getCdcOverview(): Promise<CdcOverview>;
  pollAndAckCdc(group: string, limit?: number): Promise<{
    polled: number;
    ackedLsn: number;
    lag: number;
  }>;
  bulkBenchmarkIngest(
    count: number,
    tenant?: DepartmentId,
    onProgress?: (done: number, total: number) => void,
  ): Promise<{
    count: number;
    elapsedMs: number;
    docsPerSec: number;
    p50Ms: number;
    p95Ms: number;
    p99Ms: number;
    inMemoryMs?: number;
    flushMs?: number;
    tapirBytes?: number;
    executionPath?: string;
  }>;
  verifyServerRlsRaw?(params: {
    docId: string;
    canaryToken: string;
    tenantAlpha: string;
    tenantBeta: string;
  }): Promise<{
    bitemporalWireClean: boolean;
    historyWireClean: boolean;
    graphRagWireClean: boolean;
    writeSpoofBlocked: boolean;
    details: Record<string, string>;
  }>;
  exportSnapshot?(): Promise<string>;
  importSnapshot?(json: string): Promise<number>;
  exportTapirBinary?(): Promise<Uint8Array>;
  importTapirBinary?(bytes: Uint8Array): Promise<number>;
  resetDemoData?(): Promise<void>;
}

export const BITEMPORAL_INFINITY_MS = 253402300799000; // 9999-12-31T23:59:59Z
