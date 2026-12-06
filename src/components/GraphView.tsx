import React, { useEffect, useMemo, useState } from 'react';
import { Graph, Lightning, Path, UsersThree } from '@phosphor-icons/react';
import type {
  EngineSettings,
  GraphAnalyticsResult,
  GraphSnapshot,
  GraphVertex,
  MemoryEngine,
  VertexKind,
} from '../types/memory';

interface GraphViewProps {
  engine: MemoryEngine;
  settings: EngineSettings;
  onOpenDocument: (docId: string) => void;
}

const KIND_STYLES: Record<VertexKind, { fill: string; stroke: string; label: string }> = {
  policy: { fill: '#0D9488', stroke: '#0F766E', label: 'Policy' },
  document: { fill: '#0F172A', stroke: '#334155', label: 'Document' },
  person: { fill: '#475569', stroke: '#64748B', label: 'Person' },
  project: { fill: '#0284C7', stroke: '#0369A1', label: 'Project / Tag' },
  system: { fill: '#D97706', stroke: '#B45309', label: 'System' },
};

const COMMUNITY_RING = ['#0D9488', '#0284C7', '#D97706', '#6366F1', '#DC2626', '#059669'];

export const GraphView: React.FC<GraphViewProps> = ({ engine, settings, onOpenDocument }) => {
  const [snapshot, setSnapshot] = useState<GraphSnapshot>({ vertices: [], edges: [] });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<GraphAnalyticsResult | null>(null);
  const [pathStart, setPathStart] = useState<string>('');
  const [pathTarget, setPathTarget] = useState<string>('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void engine.getGraph(settings.tenant).then((g) => {
      if (!active) return;
      setSnapshot(g);
      setAnalytics(null);
      if (g.vertices.length >= 2) {
        setPathStart(g.vertices[0].id);
        setPathTarget(g.vertices[Math.min(5, g.vertices.length - 1)].id);
      }
    });
    return () => {
      active = false;
    };
  }, [engine, settings.tenant]);

  // Cap SVG rendered nodes at 48 highest-degree vertices so large benchmark datasets stay smooth
  const { visibleVertices, visibleEdges, positions } = useMemo(() => {
    const degree = new Map<string, number>();
    for (const v of snapshot.vertices) degree.set(v.id, 0);
    for (const e of snapshot.edges) {
      degree.set(e.from, (degree.get(e.from) ?? 0) + 1);
      degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
    }

    const sorted = [...snapshot.vertices].sort(
      (a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0),
    );
    const verts = sorted.slice(0, 48);
    const idSet = new Set(verts.map((v) => v.id));
    const edgs = snapshot.edges.filter((e) => idSet.has(e.from) && idSet.has(e.to));

    // Deterministic layered radial layout grouped by kind for clean readability
    const groups: Record<VertexKind, GraphVertex[]> = {
      policy: [],
      document: [],
      system: [],
      project: [],
      person: [],
    };
    verts.forEach((v) => groups[v.kind]?.push(v));

    const pos = new Map<string, { x: number; y: number }>();
    const cx = 440;
    const cy = 270;

    const placeRing = (items: GraphVertex[], rx: number, ry: number, phase: number) => {
      const n = Math.max(1, items.length);
      items.forEach((v, idx) => {
        const angle = phase + (idx / n) * Math.PI * 2;
        pos.set(v.id, {
          x: cx + Math.cos(angle) * rx,
          y: cy + Math.sin(angle) * ry,
        });
      });
    };

    placeRing([...groups.policy, ...groups.document], 145, 110, -Math.PI / 2);
    placeRing(groups.system, 68, 52, 0.3);
    placeRing(groups.project, 265, 185, 0.15);
    placeRing(groups.person, 370, 232, -0.2);

    return { visibleVertices: verts, visibleEdges: edgs, positions: pos };
  }, [snapshot]);

  const runAlgo = async (algorithm: 'pagerank' | 'louvain' | 'shortest_path' | 'components') => {
    setBusy(true);
    try {
      const res = await engine.runGraphAnalytics({
        algorithm,
        start: pathStart,
        target: pathTarget,
        tenant: settings.tenant,
      });
      setAnalytics(res);
    } finally {
      setBusy(false);
    }
  };

  const pathSet = useMemo(() => new Set(analytics?.path ?? []), [analytics]);
  const pagerankMap = useMemo(() => {
    const m = new Map<string, number>();
    analytics?.pagerank?.forEach((p) => m.set(p.id, p.score));
    return m;
  }, [analytics]);
  const communityMap = useMemo(() => {
    const m = new Map<string, number>();
    analytics?.communities?.forEach((c) => m.set(c.id, c.community));
    return m;
  }, [analytics]);

  const selectedVertex = visibleVertices.find((v) => v.id === selectedId) ?? null;
  const connectedEdges = selectedVertex
    ? visibleEdges.filter((e) => e.from === selectedVertex.id || e.to === selectedVertex.id)
    : [];

  return (
    <div className="space-y-5">
      {/* Analytics Toolbar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 tracking-tight">
            Knowledge Graph & CSR Analytics
          </h1>
          <p className="text-xs text-slate-500">
            Showing {visibleVertices.length} of {snapshot.vertices.length} vertices and{' '}
            {visibleEdges.length} typed edges.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void runAlgo('pagerank')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-teal-500 hover:bg-teal-50 hover:text-teal-900 cursor-pointer"
          >
            <Lightning size={14} className="text-teal-600" />
            PageRank
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void runAlgo('louvain')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-teal-500 hover:bg-teal-50 hover:text-teal-900 cursor-pointer"
          >
            <UsersThree size={14} className="text-teal-600" />
            Louvain Communities
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void runAlgo('components')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-teal-500 hover:bg-teal-50 hover:text-teal-900 cursor-pointer"
          >
            <Graph size={14} className="text-teal-600" />
            Components
          </button>
        </div>
      </div>

      {/* Shortest Path Bar */}
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs flex flex-wrap items-center gap-2.5 text-xs">
        <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
          <Path size={15} className="text-teal-600" />
          Shortest Path:
        </span>
        <select
          value={pathStart}
          onChange={(e) => setPathStart(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs max-w-[220px]"
        >
          {visibleVertices.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label} ({v.kind})
            </option>
          ))}
        </select>
        <span className="text-slate-400">→</span>
        <select
          value={pathTarget}
          onChange={(e) => setPathTarget(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs max-w-[220px]"
        >
          {visibleVertices.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label} ({v.kind})
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={busy}
          onClick={() => void runAlgo('shortest_path')}
          className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
        >
          Trace Path
        </button>
        {analytics && (
          <span className="ml-auto font-mono text-[11px] text-teal-700 font-semibold tabular-nums">
            {analytics.algorithm} completed in {analytics.elapsedMs} ms
          </span>
        )}
      </div>

      {/* Interactive SVG Canvas + Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
          <div className="flex flex-wrap items-center gap-3 px-2 pb-2 border-b border-slate-100 text-[11px] text-slate-600">
            {(Object.keys(KIND_STYLES) as VertexKind[]).map((k) => (
              <span key={k} className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: KIND_STYLES[k].fill }}
                />
                {KIND_STYLES[k].label}
              </span>
            ))}
          </div>

          <svg viewBox="0 0 880 540" className="w-full h-[460px] select-none">
            {/* Edges */}
            {visibleEdges.map((edge, idx) => {
              const p1 = positions.get(edge.from);
              const p2 = positions.get(edge.to);
              if (!p1 || !p2) return null;
              const isHighlighted =
                selectedId === edge.from ||
                selectedId === edge.to ||
                (pathSet.has(edge.from) && pathSet.has(edge.to));
              return (
                <line
                  key={`${edge.from}-${edge.to}-${idx}`}
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke={isHighlighted ? '#0D9488' : '#CBD5E1'}
                  strokeWidth={isHighlighted ? 2.2 : 1}
                  strokeOpacity={isHighlighted ? 0.95 : 0.45}
                />
              );
            })}

            {/* Vertices */}
            {visibleVertices.map((v) => {
              const p = positions.get(v.id);
              if (!p) return null;
              const style = KIND_STYLES[v.kind];
              const pr = pagerankMap.get(v.id);
              const comm = communityMap.get(v.id);
              const inPath = pathSet.has(v.id);
              const isSelected = selectedId === v.id;
              const radius = pr ? Math.min(18, Math.max(7, 6 + pr * 130)) : v.kind === 'policy' || v.kind === 'document' ? 10 : 7;

              return (
                <g
                  key={v.id}
                  onClick={() => setSelectedId(v.id)}
                  className="cursor-pointer"
                >
                  {(isSelected || inPath) && (
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={radius + 5}
                      fill="none"
                      stroke="#0D9488"
                      strokeWidth={2.5}
                    />
                  )}
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={radius}
                    fill={
                      comm !== undefined
                        ? COMMUNITY_RING[comm % COMMUNITY_RING.length]
                        : style.fill
                    }
                    stroke="#FFFFFF"
                    strokeWidth={1.8}
                  />
                  <text
                    x={p.x}
                    y={p.y + radius + 12}
                    textAnchor="middle"
                    className="fill-slate-700 text-[9.5px] font-medium"
                  >
                    {v.label.length > 20 ? `${v.label.slice(0, 19)}…` : v.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Right 4 cols: Node / Analytics Output */}
        <div className="lg:col-span-4 space-y-4">
          {selectedVertex ? (
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="font-mono text-[10px] uppercase text-teal-700 font-semibold">
                    {selectedVertex.kind} · {selectedVertex.department}
                  </span>
                  <h3 className="text-sm font-bold text-slate-900 mt-0.5">
                    {selectedVertex.label}
                  </h3>
                  <div className="font-mono text-[11px] text-slate-500">{selectedVertex.id}</div>
                </div>
                {selectedVertex.id.startsWith('doc:') && (
                  <button
                    type="button"
                    onClick={() => onOpenDocument(selectedVertex.id.slice(4))}
                    className="rounded-md bg-teal-50 border border-teal-200 px-2.5 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer"
                  >
                    Open Doc
                  </button>
                )}
              </div>

              <div className="border-t border-slate-100 pt-2.5">
                <div className="text-[11px] font-semibold text-slate-500 uppercase mb-1.5">
                  Direct Edges ({connectedEdges.length})
                </div>
                <div className="space-y-1 max-h-56 overflow-y-auto">
                  {connectedEdges.slice(0, 16).map((e, i) => (
                    <div
                      key={i}
                      className="rounded bg-slate-50 px-2 py-1 font-mono text-[10.5px] text-slate-700"
                    >
                      <span className="text-teal-700 font-semibold">{e.relation}</span> →{' '}
                      <span>{e.from === selectedVertex.id ? e.to : e.from}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-500">
              Click any vertex on the Knowledge Graph to inspect its entity connections or open its
              source document.
            </div>
          )}

          {analytics && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900 uppercase">
                  {analytics.algorithm} Output
                </span>
                <span className="font-mono text-[11px] text-teal-700 tabular-nums">
                  {analytics.elapsedMs} ms
                </span>
              </div>

              {analytics.pagerank && (
                <div className="space-y-1 max-h-60 overflow-y-auto">
                  {analytics.pagerank.slice(0, 10).map((item, idx) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between rounded bg-slate-50 px-2.5 py-1 font-mono text-[11px]"
                    >
                      <span className="truncate max-w-[190px] text-slate-700">
                        {idx + 1}. {item.id}
                      </span>
                      <span className="font-semibold text-teal-700 tabular-nums">
                        {item.score.toFixed(4)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {analytics.communities && (
                <div className="text-xs text-slate-600">
                  Detected{' '}
                  <strong className="text-slate-900">
                    {new Set(analytics.communities.map((c) => c.community)).size}
                  </strong>{' '}
                  semantic clusters across {analytics.nodeCount} vertices. Node colors updated on
                  canvas.
                </div>
              )}

              {analytics.components && (
                <div className="text-xs text-slate-600">
                  Found <strong className="text-slate-900">{analytics.components.length}</strong>{' '}
                  connected components (largest has{' '}
                  <strong>{Math.max(...analytics.components.map((c) => c.length), 0)}</strong>{' '}
                  vertices).
                </div>
              )}

              {analytics.algorithm === 'shortest_path' && (
                <div className="text-xs">
                  {analytics.path && analytics.path.length > 0 ? (
                    <div className="space-y-1">
                      <div className="text-slate-600">
                        Found <strong>{analytics.path.length - 1}-hop</strong> path:
                      </div>
                      <div className="rounded bg-teal-50 border border-teal-200 p-2 font-mono text-[11px] text-teal-900 break-all">
                        {analytics.path.join(' → ')}
                      </div>
                    </div>
                  ) : (
                    <div className="text-amber-700">No directed path connects those two nodes.</div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
