import React, { useState } from 'react';
import {
  ArrowRight,
  ClockCounterClockwise,
  Cpu,
  Graph,
  MagnifyingGlass,
  ShieldCheck,
  Sparkle,
  WarningCircle,
} from '@phosphor-icons/react';
import type { AiAnswerResult } from '../ai/aiClient';
import { generateGraphRagAnswer } from '../ai/aiClient';
import type {
  EngineSettings,
  GraphRagHit,
  GraphRagQueryResult,
  MemoryEngine,
} from '../types/memory';
import { MarkdownView } from './MarkdownView';

interface AskViewProps {
  engine: MemoryEngine;
  settings: EngineSettings;
  onOpenDocument: (docId: string) => void;
}

const STARTER_PROMPTS = [
  {
    label: 'Travel claim cap (Current vs FY2025)',
    query: 'What is the current domestic mileage claim rate, hotel cap, and approval workflow?',
  },
  {
    label: 'Berapa elaun perjalanan & kelulusan CFO?',
    query: 'Berapa kadar tuntutan mileage perjalanan dan had kelulusan CFO sekarang?',
  },
  {
    label: 'TapisaurusDB + Cipanion air-gap architecture',
    query: 'How does ProjectTenuk combine TapisaurusDB v0.5, Cipanion air-gapped LLMs, and SOC2 RLS?',
  },
  {
    label: 'Raft failover & CDC recovery SLA',
    query: 'What is our recovery SLA and step-by-step CDC verification after a Raft node outage?',
  },
];

export const AskView: React.FC<AskViewProps> = ({ engine, settings, onOpenDocument }) => {
  const [query, setQuery] = useState('');
  const [timeTravelEnabled, setTimeTravelEnabled] = useState(false);
  const [asOfSystemTime, setAsOfSystemTime] = useState('2025-06-01');
  const [asOfValidTime, setAsOfValidTime] = useState('2025-06-01');
  const [loading, setLoading] = useState(false);
  const [ragResult, setRagResult] = useState<GraphRagQueryResult | null>(null);
  const [aiAnswer, setAiAnswer] = useState<AiAnswerResult | null>(null);
  const [selectedHitIdx, setSelectedHitIdx] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);

  const runSearch = async (overrideQuery?: string) => {
    const q = (overrideQuery ?? query).trim();
    if (!q) return;
    if (overrideQuery) setQuery(overrideQuery);
    setLoading(true);
    setError(null);
    setSelectedHitIdx(0);
    try {
      const rag = await engine.graphRagSearch({
        query: q,
        tenant: settings.tenant,
        topK: 5,
        maxHops: 2,
        asOfSystemTime: timeTravelEnabled ? asOfSystemTime : undefined,
        asOfValidTime: timeTravelEnabled ? asOfValidTime : undefined,
      });
      setRagResult(rag);
      setAiAnswer(null);
      const ans = await generateGraphRagAnswer(q, rag, settings, {
        onProgress: (p) => {
          setAiAnswer({
            answer: p.partialText,
            providerUsed: settings.aiProvider,
            modelUsed: settings.cipanionModel || 'streaming...',
            latencyMs: p.ttftMs ?? 0,
            ttftMs: p.ttftMs,
            tokensPerSec: p.decodeTokSec,
            completionTokens: p.tokens,
          });
        },
      });
      setAiAnswer(ans);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GraphRAG query failed.');
    } finally {
      setLoading(false);
    }
  };

  const activeHit: GraphRagHit | null =
    ragResult && ragResult.hits[selectedHitIdx] ? ragResult.hits[selectedHitIdx] : null;

  return (
    <div className="space-y-6">
      {/* Header & Query Composer */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              Enterprise GraphRAG Memory
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Single-pass Vector + Multi-Hop Knowledge Graph retrieval with SQL:2011 Bitemporal grounding.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setTimeTravelEnabled((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              timeTravelEnabled
                ? 'border-teal-600 bg-teal-50 text-teal-800'
                : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
            }`}
          >
            <ClockCounterClockwise size={15} weight="bold" />
            {timeTravelEnabled ? 'Bitemporal Slice Active' : 'Ask Across Time (SQL:2011)'}
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch();
          }}
          className="flex flex-col sm:flex-row gap-2.5"
        >
          <div className="relative flex-1">
            <MagnifyingGlass
              size={18}
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Ask about company policies, architectures, approvals, or past revisions..."
              className="w-full rounded-lg border border-slate-300 bg-slate-50/60 py-2.5 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            />
          </div>
          <button
            type="submit"
            disabled={loading || !query.trim()}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Sparkle size={16} weight="bold" />
            {loading ? 'Retrieving...' : 'Ask Memory'}
          </button>
        </form>

        {/* Optional Bitemporal Time-Travel Filter Bar */}
        {timeTravelEnabled && (
          <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-teal-200 bg-teal-50/50 px-3.5 py-2.5 text-xs">
            <span className="font-semibold text-teal-900">SQL:2011 Slice:</span>
            <label className="flex items-center gap-1.5 text-slate-700">
              <span className="font-mono text-[11px] text-slate-500">SYSTEM_TIME AS OF</span>
              <input
                type="date"
                value={asOfSystemTime}
                onChange={(e) => setAsOfSystemTime(e.target.value)}
                className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-800"
              />
            </label>
            <label className="flex items-center gap-1.5 text-slate-700">
              <span className="font-mono text-[11px] text-slate-500">VALID_TIME AS OF</span>
              <input
                type="date"
                value={asOfValidTime}
                onChange={(e) => setAsOfValidTime(e.target.value)}
                className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-800"
              />
            </label>
            <div className="flex items-center gap-1.5 ml-auto">
              <button
                type="button"
                onClick={() => {
                  setAsOfSystemTime('2025-06-01');
                  setAsOfValidTime('2025-06-01');
                }}
                className="rounded border border-teal-300 bg-white px-2 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-50 cursor-pointer"
              >
                Preset: FY2025
              </button>
              <button
                type="button"
                onClick={() => {
                  setAsOfSystemTime('2026-08-01');
                  setAsOfValidTime('2026-08-01');
                }}
                className="rounded border border-teal-300 bg-white px-2 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-50 cursor-pointer"
              >
                Preset: FY2026
              </button>
            </div>
          </div>
        )}

        {/* Quick Starter Prompts */}
        <div className="mt-3.5 flex flex-wrap gap-2">
          {STARTER_PROMPTS.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => void runSearch(item.query)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-600 hover:border-teal-300 hover:bg-teal-50/50 hover:text-teal-900 transition-colors cursor-pointer"
            >
              <span>{item.label}</span>
              <ArrowRight size={12} />
            </button>
          ))}
        </div>
      </section>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          <WarningCircle size={16} weight="bold" />
          <span>{error}</span>
        </div>
      )}

      {/* Results Split View */}
      {ragResult && aiAnswer ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left 7 cols: Synthesized Answer + Telemetry */}
          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-md bg-teal-50 border border-teal-200 px-2 py-0.5 font-mono text-[11px] font-semibold text-teal-800">
                    <Cpu size={13} />
                    {aiAnswer.providerUsed === 'workers-ai'
                      ? 'Cloudflare Workers AI'
                      : aiAnswer.providerUsed === 'cipanion'
                        ? 'Cipanion Local Engine'
                        : aiAnswer.providerUsed === 'byok'
                          ? 'BYOK LLM'
                          : 'Instant Extractive GraphRAG'}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">{aiAnswer.modelUsed}</span>
                </div>
                <div className="flex items-center gap-3 font-mono text-[11px] text-slate-500 tabular-nums">
                  <span>GraphRAG: {ragResult.latencyMs} ms</span>
                  {aiAnswer.ttftMs ? <span>TTFT: {aiAnswer.ttftMs} ms</span> : null}
                  <span>Total: {aiAnswer.latencyMs} ms</span>
                  {aiAnswer.tokensPerSec ? (
                    <span className="font-semibold text-teal-700">
                      {aiAnswer.tokensPerSec} tok/s
                    </span>
                  ) : null}
                </div>
              </div>

              {aiAnswer.fallbackNotice && (
                <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
                  {aiAnswer.fallbackNotice}
                </div>
              )}

              <MarkdownView
                content={aiAnswer.answer}
                onCitationClick={(idx) => {
                  if (idx >= 0 && idx < ragResult.hits.length) setSelectedHitIdx(idx);
                }}
              />
            </div>

            {/* Graph Traversal Trace */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between mb-2.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <Graph size={15} className="text-teal-600" />
                  <span>CSR Multi-Hop Subgraph Traversed</span>
                </div>
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                  {ragResult.traversedNodes.length} vertices · {ragResult.traversedEdges.length} edges
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ragResult.traversedNodes.slice(0, 18).map((node) => (
                  <span
                    key={node.id}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                      node.kind === 'policy' || node.kind === 'document'
                        ? 'border-teal-200 bg-teal-50/70 text-teal-900'
                        : node.kind === 'person'
                          ? 'border-slate-200 bg-slate-100 text-slate-700'
                          : node.kind === 'system'
                            ? 'border-sky-200 bg-sky-50 text-sky-900'
                            : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    <span className="font-mono text-[10px] uppercase opacity-65">{node.kind}</span>
                    <span className="truncate max-w-[160px]">{node.label}</span>
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Right 5 cols: Ranked Evidence Sources */}
          <div className="lg:col-span-5 space-y-3">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Verified Sources ({ragResult.hits.length})
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                <ShieldCheck size={13} className="text-teal-600" />
                Tenant: <strong className="font-mono text-slate-700">{settings.tenant}</strong>
              </span>
            </div>

            {ragResult.hits.map((hit, idx) => {
              const selected = idx === selectedHitIdx;
              return (
                <div
                  key={hit.doc.id}
                  onClick={() => setSelectedHitIdx(idx)}
                  className={`rounded-xl border p-3.5 transition-all cursor-pointer ${
                    selected
                      ? 'border-teal-500 bg-white ring-2 ring-teal-500/15 shadow-xs'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="shrink-0 rounded bg-teal-600 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                        [{idx + 1}]
                      </span>
                      <h3 className="text-sm font-semibold text-slate-900 truncate">
                        {hit.doc.title}
                      </h3>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] font-semibold text-teal-700 tabular-nums">
                      {(hit.hybridScore * 100).toFixed(0)}%
                    </span>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-500">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700 uppercase">
                      {hit.doc.department}
                    </span>
                    <span>v{hit.doc.version}</span>
                    <span>valid {hit.doc.validFrom}</span>
                    <span>vec {(hit.vectorScore * 100).toFixed(0)}%</span>
                    <span>hop {hit.hopDistance}</span>
                  </div>

                  <p className="mt-2 text-xs leading-relaxed text-slate-600 line-clamp-3">
                    {hit.snippet}
                  </p>

                  {selected && (
                    <div className="mt-2.5 pt-2.5 border-t border-slate-100 flex items-center justify-between">
                      <div className="flex flex-wrap gap-1">
                        {hit.matchedEntities.slice(0, 3).map((e) => (
                          <span
                            key={e}
                            className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600"
                          >
                            {e}
                          </span>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onOpenDocument(hit.doc.id);
                        }}
                        className="text-xs font-semibold text-teal-700 hover:text-teal-800 cursor-pointer"
                      >
                        Open in Vault →
                      </button>
                    </div>
                  )}
                </div>
              );
            })}

            {activeHit && (
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs text-slate-600">
                <div className="font-mono text-[11px] text-slate-500 mb-1">
                  Active Source ID: <span className="text-slate-800">{activeHit.doc.id}</span>
                </div>
                <div>
                  Author: <strong className="text-slate-800">{activeHit.doc.author}</strong> ·
                  Effective <span className="font-mono">{activeHit.doc.validFrom}</span> to{' '}
                  <span className="font-mono">{activeHit.doc.validTo}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-semibold text-teal-700 uppercase tracking-wider">
              1 · Hybrid GraphRAG
            </div>
            <h3 className="mt-1 text-sm font-semibold text-slate-900">
              Vector + Multi-Hop Context
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Combines semantic vector seeds with CSR graph traversal across people, projects,
              systems, and linked ADRs in a single pass.
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-semibold text-teal-700 uppercase tracking-wider">
              2 · SQL:2011 Bitemporal
            </div>
            <h3 className="mt-1 text-sm font-semibold text-slate-900">
              Ask Any Historical Policy Date
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Toggle <strong>Ask Across Time</strong> to compare what a policy stated in FY2025 vs
              FY2026 with immutable audit provenance.
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-semibold text-teal-700 uppercase tracking-wider">
              3 · Flexible AI Runtime
            </div>
            <h3 className="mt-1 text-sm font-semibold text-slate-900">
              Workers AI · Cipanion · Extractive
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Run zero-cost on Cloudflare Workers AI, keep private queries on local{' '}
              <strong>Cipanion</strong>, or answer in &lt;2 ms offline with Extractive GraphRAG.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
