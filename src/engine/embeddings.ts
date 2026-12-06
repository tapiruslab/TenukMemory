import type { GraphEdge, GraphVertex, KnowledgeDocument } from '../types/memory';

export const EMBEDDING_DIM = 128;

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were',
  'will', 'have', 'has', 'had', 'not', 'but', 'can', 'all', 'any', 'into',
  'yang', 'dan', 'untuk', 'dengan', 'ini', 'itu', 'pada', 'dari', 'atau',
  'adalah', 'akan', 'boleh', 'jika', 'bagi', 'kepada', 'dalam', 'oleh',
]);

// Light bilingual semantic expansion so English + Bahasa Melayu enterprise queries match reliably offline
const SEMANTIC_SYNONYMS: Record<string, string[]> = {
  travel: ['perjalanan', 'mileage', 'flight', 'hotel', 'claim', 'tuntutan', 'allowance', 'elaun'],
  perjalanan: ['travel', 'mileage', 'claim', 'tuntutan', 'elaun'],
  claim: ['tuntutan', 'reimbursement', 'expense', 'receipt', 'resit'],
  tuntutan: ['claim', 'reimbursement', 'expense', 'resit'],
  policy: ['polisi', 'dasar', 'guideline', 'compliance', 'sop'],
  polisi: ['policy', 'dasar', 'guideline', 'sop'],
  security: ['keselamatan', 'rls', 'encryption', 'soc2', 'audit', 'incident', 'breach'],
  keselamatan: ['security', 'rls', 'encryption', 'audit', 'incident'],
  database: ['pangkalan', 'tapisaurus', 'tapirus', 'storage', 'wal', 'bitemporal', 'cdc'],
  ai: ['llm', 'cipanion', 'model', 'inference', 'graphrag', 'vector', 'embedding'],
  budget: ['bajet', 'finance', 'kewangan', 'revenue', 'cost', 'kos', 'approval'],
  bajet: ['budget', 'finance', 'kewangan', 'kos', 'approval'],
  leave: ['cuti', 'annual', 'medical', 'hr', 'remote', 'hybrid'],
  cuti: ['leave', 'annual', 'medical', 'hr'],
  outage: ['incident', 'failover', 'raft', 'recovery', 'runbook', 'downtime'],
};

function fnv1a32(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_\-@#/]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

export function expandQueryTokens(query: string): Array<{ token: string; weight: number }> {
  const base = tokenize(query);
  const weights = new Map<string, number>();
  for (const t of base) {
    weights.set(t, Math.max(weights.get(t) ?? 0, 1.0));
    const syns = SEMANTIC_SYNONYMS[t];
    if (syns) {
      for (const s of syns) {
        weights.set(s, Math.max(weights.get(s) ?? 0, 0.7));
      }
    }
  }
  return Array.from(weights.entries()).map(([token, weight]) => ({ token, weight }));
}

export function computeLocalEmbeddingF32(text: string, dim = EMBEDDING_DIM): Float32Array {
  const vec = new Float32Array(dim);
  const tokens = tokenize(text);

  const addFeature = (feat: string, weight: number) => {
    const h1 = fnv1a32(feat);
    const h2 = fnv1a32(`${feat}#2`);
    const idx1 = h1 % dim;
    const idx2 = h2 % dim;
    const sign1 = (h1 & 1) === 0 ? 1 : -1;
    const sign2 = (h2 & 1) === 0 ? 1 : -1;
    vec[idx1] += sign1 * weight;
    vec[idx2] += sign2 * weight * 0.5;
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    addFeature(`w:${tok}`, 1.4);

    const syns = SEMANTIC_SYNONYMS[tok];
    if (syns) {
      for (const s of syns) {
        addFeature(`w:${s}`, 0.55);
      }
    }

    if (i + 1 < tokens.length) {
      addFeature(`b:${tok}_${tokens[i + 1]}`, 0.9);
    }

    if (tok.length >= 4) {
      for (let j = 0; j <= tok.length - 3; j++) {
        addFeature(`c:${tok.slice(j, j + 3)}`, 0.22);
      }
    }
  }

  let normSq = 0;
  for (let i = 0; i < dim; i++) {
    normSq += vec[i] * vec[i];
  }
  const invNorm = 1 / (Math.sqrt(normSq) || 1);
  for (let i = 0; i < dim; i++) {
    vec[i] *= invNorm;
  }
  return vec;
}

export function dotProductF32(a: Float32Array, b: Float32Array): number {
  const len = a.length;
  let dot = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
  }
  return dot;
}

/**
 * Deterministic 128-dim L2-normalized semantic projection vector.
 * Combines word unigrams, bilingual synonym expansion, word bigrams, and character trigrams
 * so vector similarity runs in <0.1ms locally AND matches TapisaurusDB HNSW 128-dim indexes.
 */
export function computeLocalEmbedding(text: string, dim = EMBEDDING_DIM): number[] {
  const f32 = computeLocalEmbeddingF32(text, dim);
  const out = new Array<number>(dim);
  for (let i = 0; i < dim; i++) {
    out[i] = Number(f32[i].toFixed(6));
  }
  return out;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export function lexicalOverlapScore(query: string, docText: string): number {
  const qTokens = new Set(tokenize(query));
  if (qTokens.size === 0) return 0;
  const dTokens = new Set(tokenize(docText));
  let hits = 0;
  for (const qt of qTokens) {
    if (dTokens.has(qt)) {
      hits += 1;
      continue;
    }
    const syns = SEMANTIC_SYNONYMS[qt];
    if (syns && syns.some((s) => dTokens.has(s))) {
      hits += 0.7;
    }
  }
  return Math.min(1, hits / qTokens.size);
}

/**
 * Extracts structured Knowledge Graph vertices and typed edges from a KnowledgeDocument.
 * Recognizes:
 * - Document node (`doc:<id>`)
 * - Author & `@Person` mentions (`person:<slug>`)
 * - `#Project` hashtags (`project:<slug>`)
 * - `SYS:Name` system identifiers (`system:<slug>`)
 * - `[[doc-id]]` wiki cross-links (`doc:<target>`)
 * - Tags (`policy:<tag>` or `project:<tag>`)
 */
export function extractEntitiesFromDocument(doc: KnowledgeDocument): {
  vertices: GraphVertex[];
  edges: GraphEdge[];
} {
  const verticesMap = new Map<string, GraphVertex>();
  const edges: GraphEdge[] = [];
  const docVertexId = `doc:${doc.id}`;

  verticesMap.set(docVertexId, {
    id: docVertexId,
    label: doc.title,
    kind: doc.category === 'Policy' ? 'policy' : 'document',
    department: doc.department,
    properties: {
      docId: doc.id,
      category: doc.category,
      version: doc.version,
      validFrom: doc.validFrom,
      validTo: doc.validTo,
    },
  });

  const slug = (raw: string) =>
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

  // Author vertex
  if (doc.author.trim()) {
    const authorId = `person:${slug(doc.author)}`;
    verticesMap.set(authorId, {
      id: authorId,
      label: doc.author.trim(),
      kind: 'person',
      department: doc.department,
    });
    edges.push({ from: authorId, to: docVertexId, relation: 'AUTHORED', weight: 1.0 });
    edges.push({ from: docVertexId, to: authorId, relation: 'OWNED_BY', weight: 0.9 });
  }

  // @Mentions (People)
  const mentionMatches = doc.content.matchAll(/@([A-Za-z][A-Za-z0-9._-]{1,32})/g);
  for (const m of mentionMatches) {
    const rawName = m[1].replace(/[._]/g, ' ');
    const pid = `person:${slug(m[1])}`;
    if (!verticesMap.has(pid)) {
      verticesMap.set(pid, {
        id: pid,
        label: rawName,
        kind: 'person',
        department: doc.department,
      });
    }
    edges.push({ from: docVertexId, to: pid, relation: 'MENTIONS', weight: 0.85 });
    edges.push({ from: pid, to: docVertexId, relation: 'INVOLVED_IN', weight: 0.85 });
  }

  // #Projects
  const projMatches = doc.content.matchAll(/#([A-Za-z][A-Za-z0-9_-]{1,36})/g);
  for (const m of projMatches) {
    const prjId = `project:${slug(m[1])}`;
    if (!verticesMap.has(prjId)) {
      verticesMap.set(prjId, {
        id: prjId,
        label: `#${m[1]}`,
        kind: 'project',
        department: doc.department,
      });
    }
    edges.push({ from: docVertexId, to: prjId, relation: 'BELONGS_TO', weight: 1.0 });
    edges.push({ from: prjId, to: docVertexId, relation: 'HAS_DOC', weight: 1.0 });
  }

  // SYS:Name systems
  const sysMatches = doc.content.matchAll(/SYS:([A-Za-z0-9_-]{2,36})/g);
  for (const m of sysMatches) {
    const sysId = `system:${slug(m[1])}`;
    if (!verticesMap.has(sysId)) {
      verticesMap.set(sysId, {
        id: sysId,
        label: m[1],
        kind: 'system',
        department: 'shared',
      });
    }
    edges.push({ from: docVertexId, to: sysId, relation: 'GOVERNS_SYSTEM', weight: 0.95 });
    edges.push({ from: sysId, to: docVertexId, relation: 'DOCUMENTED_BY', weight: 0.95 });
  }

  // [[doc-id]] links
  const linkMatches = doc.content.matchAll(/\[\[([a-zA-Z0-9_-]{2,64})\]\]/g);
  for (const m of linkMatches) {
    const targetId = `doc:${m[1]}`;
    edges.push({ from: docVertexId, to: targetId, relation: 'REFERENCES', weight: 1.0 });
    edges.push({ from: targetId, to: docVertexId, relation: 'REFERENCED_BY', weight: 0.8 });
  }

  // Tags -> shared topic/project nodes
  for (const tag of doc.tags) {
    const cleaned = tag.trim();
    if (!cleaned) continue;
    const tid = `project:${slug(cleaned)}`;
    if (!verticesMap.has(tid)) {
      verticesMap.set(tid, {
        id: tid,
        label: cleaned,
        kind: 'project',
        department: doc.department,
      });
    }
    edges.push({ from: docVertexId, to: tid, relation: 'TAGGED', weight: 0.75 });
    edges.push({ from: tid, to: docVertexId, relation: 'INCLUDES', weight: 0.75 });
  }

  return {
    vertices: Array.from(verticesMap.values()),
    edges,
  };
}

export function extractBestSnippet(content: string, query: string, maxLen = 220): string {
  const clean = content.replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const qTokens = tokenize(query);
  const lower = clean.toLowerCase();
  let bestPos = 0;
  for (const tok of qTokens) {
    const idx = lower.indexOf(tok);
    if (idx >= 0) {
      bestPos = Math.max(0, idx - 55);
      break;
    }
  }
  const slice = clean.slice(bestPos, bestPos + maxLen).trim();
  return `${bestPos > 0 ? '...' : ''}${slice}${bestPos + maxLen < clean.length ? '...' : ''}`;
}
