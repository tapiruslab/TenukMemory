import React, { useEffect, useState } from 'react';
import {
  ArrowsClockwise,
  CheckCircle,
  ClockCounterClockwise,
  Cpu,
  DownloadSimple,
  Gauge,
  Lightning,
  Play,
  Pulse,
  ShieldCheck,
  SlidersHorizontal,
  Stack,
  UsersThree,
  WarningCircle,
} from '@phosphor-icons/react';
import { generateGraphRagAnswer } from '../ai/aiClient';
import {
  buildMarkdownBenchmarkReport,
  DEFAULT_BENCH_PROMPTS,
  percentile,
  runConcurrentGraphRagSuite,
  runCustomGraphRagSuite,
  runDeepBitemporalAudit,
  runMixedYcsbSuite,
  runRlsSecurityAudit,
  triggerFileDownload,
  type ConcurrentLoadResult,
  type CustomBenchResult,
  type DeepBitemporalAuditResult,
  type MixedYcsbResult,
  type RlsSecurityAuditResult,
} from '../engine/benchmarkSuites';
import type { CdcOverview, EngineSettings, EngineStats, MemoryEngine } from '../types/memory';

interface OpsLabViewProps {
  engine: MemoryEngine;
  settings: EngineSettings;
  stats: EngineStats | null;
  onDataChanged: () => void;
}

interface IngestBenchResult {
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
}

interface QueryBenchResult {
  queries: number;
  elapsedMs: number;
  qps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
}

interface MicroBenchResult {
  bitemporalMs: number;
  pagerankMs: number;
  louvainMs: number;
  nodes: number;
  edges: number;
}

interface CipanionBenchResult {
  ok: boolean;
  model: string;
  latencyMs: number;
  ttftMs?: number;
  tokSec?: number;
  tokens?: number;
  preview?: string;
  note?: string;
}

type LabTab = 'all' | 'baseline' | 'stress' | 'audits' | 'custom';

export const OpsLabView: React.FC<OpsLabViewProps> = ({
  engine,
  settings,
  stats,
  onDataChanged,
}) => {
  const [activeTab, setActiveTab] = useState<LabTab>('all');
  const [running, setRunning] = useState<string | null>(null);
  const [progressText, setProgressText] = useState<string>('');
  const [benchError, setBenchError] = useState<string | null>(null);

  // Baseline suite controls & results (1–4)
  const [ingestSize, setIngestSize] = useState(250);
  const [queryCount, setQueryCount] = useState(100);
  const [ingestRes, setIngestRes] = useState<IngestBenchResult | null>(null);
  const [queryRes, setQueryRes] = useState<QueryBenchResult | null>(null);
  const [microRes, setMicroRes] = useState<MicroBenchResult | null>(null);
  const [cipBench, setCipBench] = useState<CipanionBenchResult | null>(null);

  // Suite 5: Concurrent Multi-Client Load
  const [concWorkers, setConcWorkers] = useState(8);
  const [concQueries, setConcQueries] = useState(200);
  const [concBypassCache, setConcBypassCache] = useState(false);
  const [concUniquePrompts, setConcUniquePrompts] = useState(false);
  const [concRes, setConcRes] = useState<ConcurrentLoadResult | null>(null);

  // Suite 6: Mixed Read/Write YCSB (70/20/10)
  const [ycsbOps, setYcsbOps] = useState(150);
  const [ycsbWorkers, setYcsbWorkers] = useState(4);
  const [ycsbRes, setYcsbRes] = useState<MixedYcsbResult | null>(null);

  // Suite 7: Deep Bitemporal Chain + Correctness Audit
  const [btVersions, setBtVersions] = useState(50);
  const [btAuditRes, setBtAuditRes] = useState<DeepBitemporalAuditResult | null>(null);

  // Suite 8: RLS Security Audit
  const [rlsAuditRes, setRlsAuditRes] = useState<RlsSecurityAuditResult | null>(null);

  // Suite 9: Custom Benchmark Playground
  const [customPrompts, setCustomPrompts] = useState(DEFAULT_BENCH_PROMPTS.join('\n'));
  const [customQueries, setCustomQueries] = useState(100);
  const [customConc, setCustomConc] = useState(4);
  const [customTopK, setCustomTopK] = useState(5);
  const [customMaxHops, setCustomMaxHops] = useState(2);
  const [customBypassCache, setCustomBypassCache] = useState(false);
  const [customUniquePrompts, setCustomUniquePrompts] = useState(false);
  const [customRes, setCustomRes] = useState<CustomBenchResult | null>(null);
  const [customCipPrompt, setCustomCipPrompt] = useState(
    'Compare FY2025 vs FY2026 travel mileage policy and cite the exact RM rates.',
  );
  const [customCipTokens, setCustomCipTokens] = useState(160);
  const [customCipRes, setCustomCipRes] = useState<CipanionBenchResult | null>(null);

  // Durable CDC
  const [cdc, setCdc] = useState<CdcOverview | null>(null);
  const [cdcNotice, setCdcNotice] = useState<string | null>(null);

  const loadCdc = async () => {
    try {
      setCdc(await engine.getCdcOverview());
    } catch {
      setCdc(null);
    }
  };

  useEffect(() => {
    void loadCdc();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine]);

  const runIngestBench = async () => {
    setRunning('ingest');
    setProgressText(`0 / ${ingestSize}`);
    setBenchError(null);
    try {
      const res = await engine.bulkBenchmarkIngest(ingestSize, 'engineering', (done, total) =>
        setProgressText(`${done} / ${total}`),
      );
      setIngestRes(res);
      onDataChanged();
      await loadCdc();
    } catch (err) {
      setBenchError(err instanceof Error ? err.message : 'Bulk ingest failed.');
    } finally {
      setRunning(null);
      setProgressText('');
    }
  };

  const runQueryBench = async () => {
    setRunning('query');
    setProgressText(`0 / ${queryCount}`);
    setBenchError(null);
    try {
      const latencies: number[] = [];
      let computeMs = 0;
      for (let i = 0; i < queryCount; i++) {
        const t0 = performance.now();
        await engine.graphRagSearch({
          query: DEFAULT_BENCH_PROMPTS[i % DEFAULT_BENCH_PROMPTS.length],
          tenant: settings.tenant,
          topK: 5,
          maxHops: 2,
        });
        const dt = performance.now() - t0;
        latencies.push(dt);
        computeMs += dt;
        if ((i + 1) % 20 === 0 || i + 1 === queryCount) {
          setProgressText(`${i + 1} / ${queryCount}`);
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      latencies.sort((a, b) => a - b);
      setQueryRes({
        queries: queryCount,
        elapsedMs: Number(computeMs.toFixed(2)),
        qps: Number(((queryCount / Math.max(computeMs, 0.01)) * 1000).toFixed(1)),
        p50Ms: Number(percentile(latencies, 50).toFixed(3)),
        p95Ms: Number(percentile(latencies, 95).toFixed(3)),
        p99Ms: Number(percentile(latencies, 99).toFixed(3)),
      });
    } catch (err) {
      setBenchError(err instanceof Error ? err.message : 'GraphRAG query benchmark failed.');
    } finally {
      setRunning(null);
      setProgressText('');
    }
  };

  const runMicroBench = async () => {
    setRunning('micro');
    setBenchError(null);
    try {
      const bt = await engine.queryBitemporal({
        systemTimeAsOf: '2025-06-01',
        validTimeAsOf: '2025-06-01',
        tenant: settings.tenant,
      });
      const pr = await engine.runGraphAnalytics({ algorithm: 'pagerank', tenant: settings.tenant });
      const lv = await engine.runGraphAnalytics({ algorithm: 'louvain', tenant: settings.tenant });
      setMicroRes({
        bitemporalMs: bt.elapsedMs,
        pagerankMs: pr.elapsedMs,
        louvainMs: lv.elapsedMs,
        nodes: pr.nodeCount,
        edges: pr.edgeCount,
      });
    } catch (err) {
      setBenchError(err instanceof Error ? err.message : 'Temporal + Graph micro-bench failed.');
    } finally {
      setRunning(null);
    }
  };

  const runCipanionTarget = async (
    key: 'cipanion' | 'custom-cipanion',
    prompt: string,
    maxTokens: number,
    setter: React.Dispatch<React.SetStateAction<CipanionBenchResult | null>>,
  ) => {
    setRunning(key);
    setBenchError(null);
    setter(null);
    try {
      const rag = await engine.graphRagSearch({
        query: prompt,
        tenant: key === 'custom-cipanion' ? settings.tenant : 'all',
        topK: 3,
      });
      const ans = await generateGraphRagAnswer(
        prompt,
        rag,
        { ...settings, aiProvider: 'cipanion' },
        {
          maxTokens,
          onProgress: (p) => {
            setter({
              ok: true,
              model: settings.cipanionModel || 'streaming...',
              latencyMs: p.ttftMs ?? 0,
              ttftMs: p.ttftMs,
              tokSec: p.decodeTokSec,
              tokens: p.tokens,
              preview: p.partialText,
            });
          },
        },
      );
      setter({
        ok: ans.providerUsed === 'cipanion',
        model: ans.modelUsed,
        latencyMs: ans.latencyMs,
        ttftMs: ans.ttftMs,
        tokSec: ans.tokensPerSec,
        tokens: ans.completionTokens,
        preview: ans.answer,
        note: ans.fallbackNotice,
      });
    } catch (err) {
      setBenchError(err instanceof Error ? err.message : 'Cipanion benchmark failed.');
    } finally {
      setRunning(null);
    }
  };

  const runConcurrentBench = async () => {
    setRunning('concurrent');
    setProgressText(`0 / ${concQueries}`);
    setBenchError(null);
    try {
      const res = await runConcurrentGraphRagSuite({
        engine,
        tenant: settings.tenant,
        totalQueries: concQueries,
        concurrency: concWorkers,
        bypassCache: concBypassCache,
        uniquePrompts: concUniquePrompts,
        onProgress: (done, total) => setProgressText(`${done} / ${total}`),
      });
      setConcRes(res);
    } catch (err) {
      setBenchError(err instanceof Error ? err.message : 'Concurrent load test failed.');
    } finally {
      setRunning(null);
      setProgressText('');
    }
  };

  const runYcsbBench = async () => {
    setRunning('ycsb');
    setProgressText(`0 / ${ycsbOps}`);
    setBenchError(null);
    try {
      const res = await runMixedYcsbSuite({
        engine,
        tenant: settings.tenant,
        totalOps: ycsbOps,
        concurrency: ycsbWorkers,
        onProgress: (done, total) => setProgressText(`${done} / ${total}`),
      });
      setYcsbRes(res);
      onDataChanged();
      await loadCdc();
    } catch (err) {
      setBenchError(err instanceof Error ? err.message : 'Mixed YCSB workload failed.');
    } finally {
      setRunning(null);
      setProgressText('');
    }
  };

  const runBitemporalAuditBench = async () => {
    setRunning('bitemporal-audit');
    setProgressText(`0 / ${btVersions}`);
    setBenchError(null);
    try {
      const res = await runDeepBitemporalAudit({
        engine,
        versionCount: btVersions,
        onProgress: (done, total) => setProgressText(`Writing v${done} / v${total}`),
      });
      setBtAuditRes(res);
      onDataChanged();
      await loadCdc();
    } catch (err) {
      setBenchError(err instanceof Error ? err.message : 'Deep Bitemporal audit failed.');
    } finally {
      setRunning(null);
      setProgressText('');
    }
  };

  const runRlsAuditBench = async () => {
    setRunning('rls-audit');
    setBenchError(null);
    try {
      const res = await runRlsSecurityAudit(engine);
      setRlsAuditRes(res);
      onDataChanged();
      await loadCdc();
    } catch (err) {
      setBenchError(err instanceof Error ? err.message : 'RLS security audit failed.');
    } finally {
      setRunning(null);
    }
  };

  const runCustomBench = async () => {
    setRunning('custom');
    setProgressText(`0 / ${customQueries}`);
    setBenchError(null);
    try {
      const res = await runCustomGraphRagSuite({
        engine,
        tenant: settings.tenant,
        queries: customQueries,
        concurrency: customConc,
        topK: customTopK,
        maxHops: customMaxHops,
        rawPrompts: customPrompts,
        bypassCache: customBypassCache,
        uniquePrompts: customUniquePrompts,
        onProgress: (done, total) => setProgressText(`${done} / ${total}`),
      });
      setCustomRes(res);
    } catch (err) {
      setBenchError(err instanceof Error ? err.message : 'Custom benchmark failed.');
    } finally {
      setRunning(null);
      setProgressText('');
    }
  };

  const handleAckGroup = async (group: string) => {
    const res = await engine.pollAndAckCdc(group, 10000);
    setCdcNotice(
      `Group '${group}' polled ${res.polled} record(s), checkpointed LSN #${res.ackedLsn} (lag=${res.lag}).`,
    );
    await loadCdc();
  };

  const collectAllSuites = () => ({
    '1_bulk_ingest': ingestRes,
    '2_sequential_graphrag_qps': queryRes,
    '3_temporal_and_graph_micro': microRes,
    '4_cipanion_inference': cipBench,
    '5_concurrent_graphrag_load': concRes,
    '6_mixed_ycsb_70_20_10': ycsbRes,
    '7_deep_bitemporal_audit': btAuditRes,
    '8_rls_security_audit': rlsAuditRes,
    '9_custom_graphrag_playground': customRes,
    '9b_custom_cipanion_playground': customCipRes,
  });

  const handleExportJson = () => {
    const payload = {
      generatedAt: new Date().toISOString(),
      target: stats?.serverVersion ?? settings.mode,
      mode: settings.mode,
      tenant: settings.tenant,
      stats,
      suites: collectAllSuites(),
    };
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    triggerFileDownload(
      `tenuk-ops-report-${settings.mode}-${stamp}.json`,
      JSON.stringify(payload, null, 2),
      'application/json',
    );
  };

  const handleExportMarkdown = () => {
    const md = buildMarkdownBenchmarkReport(settings, stats, collectAllSuites());
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    triggerFileDownload(
      `tenuk-ops-report-${settings.mode}-${stamp}.md`,
      md,
      'text/markdown',
    );
  };

  const showBaseline = activeTab === 'all' || activeTab === 'baseline';
  const showStress = activeTab === 'all' || activeTab === 'stress';
  const showAudits = activeTab === 'all' || activeTab === 'audits';
  const showCustom = activeTab === 'all' || activeTab === 'custom';

  const TABS: Array<{ id: LabTab; label: string }> = [
    { id: 'all', label: 'All Suites (9)' },
    { id: 'baseline', label: 'Baseline (1–4)' },
    { id: 'stress', label: 'Concurrency & YCSB (5–6)' },
    { id: 'audits', label: 'Correctness & RLS (7–8)' },
    { id: 'custom', label: 'Custom Lab (9)' },
  ];

  return (
    <div className="space-y-6">
      {/* Banner */}
      <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 text-slate-100 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-teal-400">
              <Gauge size={15} weight="bold" />
              Isolated Engine Benchmark & Load Lab
            </div>
            <h1 className="mt-1 text-xl font-bold tracking-tight">
              Live Telemetry & Reproducible Stress Suite
            </h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Active target:{' '}
              <strong className="text-white font-mono">
                {stats?.serverVersion ?? settings.mode}
              </strong>{' '}
              · Separated from daily Knowledge Hub workflows.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-3 text-center font-mono tabular-nums">
            <div className="rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-2">
              <div className="text-[10px] text-slate-400">DOCS / VECTORS</div>
              <div className="text-sm font-bold text-white">
                {stats?.docCount ?? 0} / {stats?.vectorCount ?? 0}
              </div>
            </div>
            <div className="rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-2">
              <div className="text-[10px] text-slate-400">GRAPH V / E</div>
              <div className="text-sm font-bold text-teal-400">
                {stats?.vertexCount ?? 0} / {stats?.edgeCount ?? 0}
              </div>
            </div>
            <div className="rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-2">
              <div className="text-[10px] text-slate-400">CDC LATEST LSN</div>
              <div className="text-sm font-bold text-white">#{stats?.latestLsn ?? 0}</div>
            </div>
          </div>
        </div>

        {/* Execution Architecture Disclosure (Zero-Placebo Transparency) */}
        <div className="rounded-lg border border-slate-700/80 bg-slate-800/60 px-3.5 py-2.5 text-[11px] text-slate-300 leading-relaxed">
          <span className="font-mono font-bold text-teal-400 mr-1.5">EXECUTION PATH:</span>
          {settings.mode === 'tapisaurus' ? (
            <>
              <strong>Live TapisaurusDB (Multi-Threaded Rust Tokio):</strong> Bulk Ingest executes
              atomic 4-model <code className="font-mono text-white">/v1/memory/upsert/batch</code>{' '}
              (Bitemporal + HNSW + Graph + CDC); GraphRAG, PageRank &amp; Louvain run natively in
              Rust HNSW + CSR; RLS Audit inspects raw HTTP wire responses for 0% cross-tenant leak.{' '}
              Vectors use deterministic 128-dim FNV-1a feature-hashing (zero neural dependency).
            </>
          ) : (
            <>
              <strong>Browser Local-First (Single-Threaded JS + TapirusDB Rust WASM):</strong> SQL
              transactions, <code>.tapir</code> binary persistence, and SQL:2011 Bitemporal slices
              execute in <strong>Rust WASM</strong>; GraphRAG BFS, PageRank, and Label Propagation
              run on single-threaded <strong>JS in-memory indexes</strong> using 128-dim FNV-1a
              feature-hash vectors. Suite 1 includes full <code>.tapir</code> IndexedDB flush latency.
            </>
          )}
        </div>
      </div>

      {/* Sub-navigation + Export Report Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xs">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === t.id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <DownloadSimple size={14} weight="bold" />
            Export .JSON
          </button>
          <button
            type="button"
            onClick={handleExportMarkdown}
            className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-900 hover:bg-teal-100 cursor-pointer"
          >
            <DownloadSimple size={14} weight="bold" />
            Export .MD Report
          </button>
        </div>
      </div>

      {benchError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-800">
          Benchmark error: {benchError}
        </div>
      )}

      {/* Suites 1–4: Fixed Reproducible Baseline */}
      {showBaseline && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* 1. Bulk Ingest Stress Test */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Stack size={16} className="text-teal-600" />
                  1. Multi-Model Bulk Ingest Stress Test
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Writes documents through Bitemporal WAL + 128-dim Vector + Entity Graph + CDC Log.
                </p>
              </div>
              <select
                value={ingestSize}
                onChange={(e) => setIngestSize(Number(e.target.value))}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
              >
                <option value={100}>100 docs</option>
                <option value={250}>250 docs</option>
                <option value={1000}>1,000 docs</option>
                <option value={2500}>2,500 docs</option>
              </select>
            </div>

            <button
              type="button"
              disabled={running !== null}
              onClick={() => void runIngestBench()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50 cursor-pointer"
            >
              <Play size={14} weight="fill" />
              {running === 'ingest'
                ? `Ingesting ${progressText || `${ingestSize} docs`}...`
                : `Run ${ingestSize}-Doc Ingest`}
            </button>

            {ingestRes && (
              <div className="space-y-2 font-mono tabular-nums pt-1">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="rounded-lg bg-teal-50 border border-teal-200 p-2.5">
                    <div className="text-[10px] text-teal-700">END-TO-END</div>
                    <div className="text-sm font-bold text-teal-900">{ingestRes.docsPerSec} /s</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                    <div className="text-[10px] text-slate-500">p50 LATENCY</div>
                    <div className="text-sm font-bold text-slate-900">{ingestRes.p50Ms} ms</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                    <div className="text-[10px] text-slate-500">p95 LATENCY</div>
                    <div className="text-sm font-bold text-slate-900">{ingestRes.p95Ms} ms</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                    <div className="text-[10px] text-slate-500">p99 LATENCY</div>
                    <div className="text-sm font-bold text-slate-900">{ingestRes.p99Ms} ms</div>
                  </div>
                </div>
                <div className="text-[11px] text-slate-500 space-y-0.5">
                  <div>
                    Total: <strong>{ingestRes.elapsedMs} ms</strong>
                    {ingestRes.inMemoryMs !== undefined && (
                      <>
                        {' '}
                        · WASM SQL+Index: <strong>{ingestRes.inMemoryMs} ms</strong>
                      </>
                    )}
                    {ingestRes.flushMs !== undefined && (
                      <>
                        {' '}
                        · Durable Flush: <strong>{ingestRes.flushMs} ms</strong>
                      </>
                    )}
                    {ingestRes.tapirBytes ? (
                      <> ({Math.round(ingestRes.tapirBytes / 1024)} KB .tapir)</>
                    ) : null}
                  </div>
                  {ingestRes.executionPath && (
                    <div className="text-[10px] text-slate-400">{ingestRes.executionPath}</div>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* 2. Hybrid GraphRAG QPS Stress Test */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Lightning size={16} className="text-teal-600" />
                  2. Hybrid Vector + 2-Hop GraphRAG QPS
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Sequential baseline (concurrency = 1): semantic seed lookup + 2-hop CSR BFS.
                </p>
              </div>
              <select
                value={queryCount}
                onChange={(e) => setQueryCount(Number(e.target.value))}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
              >
                <option value={50}>50 queries</option>
                <option value={100}>100 queries</option>
                <option value={300}>300 queries</option>
              </select>
            </div>

            <button
              type="button"
              disabled={running !== null}
              onClick={() => void runQueryBench()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <Play size={14} weight="fill" />
              {running === 'query'
                ? `Running ${progressText} queries...`
                : `Run ${queryCount} GraphRAG Queries`}
            </button>

            {queryRes && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums pt-1">
                <div className="rounded-lg bg-teal-50 border border-teal-200 p-2.5">
                  <div className="text-[10px] text-teal-700">THROUGHPUT</div>
                  <div className="text-sm font-bold text-teal-900">{queryRes.qps} QPS</div>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                  <div className="text-[10px] text-slate-500">p50 LATENCY</div>
                  <div className="text-sm font-bold text-slate-900">{queryRes.p50Ms} ms</div>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                  <div className="text-[10px] text-slate-500">p95 LATENCY</div>
                  <div className="text-sm font-bold text-slate-900">{queryRes.p95Ms} ms</div>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                  <div className="text-[10px] text-slate-500">p99 LATENCY</div>
                  <div className="text-sm font-bold text-slate-900">{queryRes.p99Ms} ms</div>
                </div>
              </div>
            )}
          </section>

          {/* 3. Bitemporal + CSR Graph Analytics Micro-Bench */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Pulse size={16} className="text-teal-600" />
                3. Bitemporal Slice + CSR Graph Analytics
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Times 2D SQL:2011 temporal slice, PageRank (20 iters), and Louvain clustering.
              </p>
            </div>
            <button
              type="button"
              disabled={running !== null}
              onClick={() => void runMicroBench()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <Play size={14} weight="fill" className="text-teal-600" />
              {running === 'micro' ? 'Running Suite...' : 'Run Temporal + Graph Micro-Bench'}
            </button>

            {microRes && (
              <div className="grid grid-cols-3 gap-2.5 font-mono tabular-nums">
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                  <div className="text-[10px] text-slate-500">2D BITEMPORAL</div>
                  <div className="text-sm font-bold text-slate-900">{microRes.bitemporalMs} ms</div>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                  <div className="text-[10px] text-slate-500">PAGERANK</div>
                  <div className="text-sm font-bold text-teal-700">{microRes.pagerankMs} ms</div>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                  <div className="text-[10px] text-slate-500">
                    {settings.mode === 'tapisaurus' ? 'LOUVAIN (RUST CSR)' : 'LABEL PROP (JS)'}
                  </div>
                  <div className="text-sm font-bold text-teal-700">{microRes.louvainMs} ms</div>
                </div>
              </div>
            )}
          </section>

          {/* 4. Live Cipanion Engine Inference Bench */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Cpu size={16} className="text-teal-600" />
                4. Cipanion Inference Throughput Bench
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Sends a live GraphRAG prompt to{' '}
                <code className="font-mono text-slate-700">{settings.cipanionUrl}</code> and measures
                SSE TTFT &amp; pure decode tok/s.
              </p>
            </div>
            <button
              type="button"
              disabled={running !== null}
              onClick={() =>
                void runCipanionTarget(
                  'cipanion',
                  'Summarize TapisaurusDB v0.5 and Cipanion architecture in 3 concise bullet points.',
                  160,
                  setCipBench,
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-600 bg-teal-50 px-4 py-2 text-xs font-semibold text-teal-900 hover:bg-teal-100 disabled:opacity-50 cursor-pointer"
            >
              <Play size={14} weight="fill" />
              {running === 'cipanion' ? 'Running Cipanion Inference...' : 'Benchmark Cipanion Endpoint'}
            </button>

            {cipBench && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-2">
                <div className="font-mono font-semibold text-slate-900">
                  Status: {cipBench.ok ? 'LIVE CIPANION (SSE)' : 'FALLBACK (CIPANION OFFLINE)'} · Model:{' '}
                  {cipBench.model}
                </div>
                <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
                  <div className="rounded bg-white border border-slate-200 px-2 py-1.5">
                    <div className="text-[10px] text-slate-500">TTFT</div>
                    <div className="font-bold text-slate-900">
                      {cipBench.ttftMs !== undefined ? `${cipBench.ttftMs} ms` : '—'}
                    </div>
                  </div>
                  <div className="rounded bg-teal-50 border border-teal-200 px-2 py-1.5">
                    <div className="text-[10px] text-teal-700">PURE DECODE</div>
                    <div className="font-bold text-teal-900">
                      {cipBench.tokSec !== undefined ? `${cipBench.tokSec} tok/s` : '—'}
                    </div>
                  </div>
                  <div className="rounded bg-white border border-slate-200 px-2 py-1.5">
                    <div className="text-[10px] text-slate-500">TOTAL ({cipBench.tokens ?? 0} tok)</div>
                    <div className="font-bold text-slate-900">{cipBench.latencyMs} ms</div>
                  </div>
                </div>
                {cipBench.preview && (
                  <div className="rounded bg-white border border-slate-200 p-2 font-mono text-[11px] text-slate-700 max-h-28 overflow-y-auto whitespace-pre-wrap">
                    {cipBench.preview}
                  </div>
                )}
                {cipBench.note && <div className="text-amber-800">{cipBench.note}</div>}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Suites 5–6: Concurrency & Mixed OLTP/GraphRAG YCSB */}
      {showStress && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* 5. Concurrent Multi-Client GraphRAG Load */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <UsersThree size={16} className="text-teal-600" />
                  5. Concurrent Multi-Client Load Test
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Spawns parallel async workers to measure true wall-clock QPS &amp; tail latency under load.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  value={concWorkers}
                  onChange={(e) => setConcWorkers(Number(e.target.value))}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                  title="Parallel worker concurrency"
                >
                  <option value={1}>1 worker</option>
                  <option value={4}>4 workers</option>
                  <option value={8}>8 workers</option>
                  <option value={16}>16 workers</option>
                </select>
                <select
                  value={concQueries}
                  onChange={(e) => setConcQueries(Number(e.target.value))}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                >
                  <option value={100}>100 Q</option>
                  <option value={200}>200 Q</option>
                  <option value={400}>400 Q</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={concBypassCache}
                  onChange={(e) => setConcBypassCache(e.target.checked)}
                  className="rounded border-slate-300 text-teal-600"
                />
                Bypass Client Cache (Cold Server Fetch)
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={concUniquePrompts}
                  onChange={(e) => setConcUniquePrompts(e.target.checked)}
                  className="rounded border-slate-300 text-teal-600"
                />
                Unique Query Variants
              </label>
            </div>

            <button
              type="button"
              disabled={running !== null}
              onClick={() => void runConcurrentBench()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <Play size={14} weight="fill" />
              {running === 'concurrent'
                ? `Running ${progressText} (${concWorkers} workers)...`
                : `Run ${concQueries} Queries @ ${concWorkers}× Parallel`}
            </button>

            {concRes && (
              <div className="space-y-2 font-mono tabular-nums pt-1">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="rounded-lg bg-teal-50 border border-teal-200 p-2.5">
                    <div className="text-[10px] text-teal-700">WALL QPS ({concRes.concurrency}×)</div>
                    <div className="text-sm font-bold text-teal-900">{concRes.qps} QPS</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                    <div className="text-[10px] text-slate-500">p50 LATENCY</div>
                    <div className="text-sm font-bold text-slate-900">{concRes.p50Ms} ms</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                    <div className="text-[10px] text-slate-500">p95 LATENCY</div>
                    <div className="text-sm font-bold text-slate-900">{concRes.p95Ms} ms</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                    <div className="text-[10px] text-slate-500">p99 LATENCY</div>
                    <div className="text-sm font-bold text-slate-900">{concRes.p99Ms} ms</div>
                  </div>
                </div>
                <div className="text-[11px] text-slate-500">
                  Wall-clock: <strong>{concRes.wallClockMs} ms</strong> · Errors:{' '}
                  <strong className={concRes.errors === 0 ? 'text-teal-700' : 'text-rose-700'}>
                    {concRes.errors}
                  </strong>{' '}
                  · {concRes.bypassCache ? 'Cold Fetch' : 'Warm Hydration'} ·{' '}
                  {concRes.uniquePrompts ? 'Unique Prompts' : '5 Rotating Prompts'}
                </div>
              </div>
            )}
          </section>

          {/* 6. Mixed Read/Write YCSB-Style Workload */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <ArrowsClockwise size={16} className="text-teal-600" />
                  6. Mixed Read/Write YCSB (70 / 20 / 10)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Interleaves 70% GraphRAG Reads + 20% Bitemporal Updates + 10% Inserts concurrently.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  value={ycsbWorkers}
                  onChange={(e) => setYcsbWorkers(Number(e.target.value))}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                >
                  <option value={1}>1× conc</option>
                  <option value={4}>4× conc</option>
                  <option value={8}>8× conc</option>
                </select>
                <select
                  value={ycsbOps}
                  onChange={(e) => setYcsbOps(Number(e.target.value))}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                >
                  <option value={50}>50 ops</option>
                  <option value={150}>150 ops</option>
                  <option value={300}>300 ops</option>
                </select>
              </div>
            </div>

            <button
              type="button"
              disabled={running !== null}
              onClick={() => void runYcsbBench()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50 cursor-pointer"
            >
              <Play size={14} weight="fill" />
              {running === 'ycsb'
                ? `Executing ${progressText} mixed ops...`
                : `Run ${ycsbOps}-Op Mixed YCSB`}
            </button>

            {ycsbRes && (
              <div className="space-y-2 font-mono tabular-nums pt-1">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="rounded-lg bg-teal-50 border border-teal-200 p-2.5">
                    <div className="text-[10px] text-teal-700">MIXED OPS/S</div>
                    <div className="text-sm font-bold text-teal-900">{ycsbRes.opsPerSec} /s</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                    <div className="text-[10px] text-slate-500">READ p50 / p99</div>
                    <div className="text-xs font-bold text-slate-900">
                      {ycsbRes.readP50Ms} / {ycsbRes.readP99Ms} ms
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                    <div className="text-[10px] text-slate-500">WRITE p50 / p99</div>
                    <div className="text-xs font-bold text-slate-900">
                      {ycsbRes.writeP50Ms} / {ycsbRes.writeP99Ms} ms
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                    <div className="text-[10px] text-slate-500">R / U / I</div>
                    <div className="text-xs font-bold text-slate-900">
                      {ycsbRes.reads}/{ycsbRes.updates}/{ycsbRes.inserts}
                    </div>
                  </div>
                </div>
                <div className="text-[11px] text-slate-500">
                  Wall-clock: <strong>{ycsbRes.wallClockMs} ms</strong> · Errors:{' '}
                  <strong className={ycsbRes.errors === 0 ? 'text-teal-700' : 'text-rose-700'}>
                    {ycsbRes.errors}
                  </strong>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Suites 7–8: Correctness & Security Verification Audits */}
      {showAudits && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* 7. Deep Bitemporal Chain + Correctness Audit */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <ClockCounterClockwise size={16} className="text-teal-600" />
                  7. Deep Bitemporal Chain &amp; Correctness Audit
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Writes sequential SQL:2011 revisions and verifies exact historical VALID_TIME recall &amp; tombstones.
                </p>
              </div>
              <select
                value={btVersions}
                onChange={(e) => setBtVersions(Number(e.target.value))}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
              >
                <option value={25}>25 versions</option>
                <option value={50}>50 versions</option>
                <option value={100}>100 versions</option>
              </select>
            </div>

            <button
              type="button"
              disabled={running !== null}
              onClick={() => void runBitemporalAuditBench()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <Play size={14} weight="fill" className="text-teal-600" />
              {running === 'bitemporal-audit'
                ? `${progressText}...`
                : `Run ${btVersions}-Version Correctness Audit`}
            </button>

            {btAuditRes && (
              <div className="space-y-3 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-bold ${
                      btAuditRes.allPassed
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-rose-50 text-rose-800 border border-rose-200'
                    }`}
                  >
                    {btAuditRes.allPassed ? (
                      <CheckCircle size={15} weight="fill" />
                    ) : (
                      <WarningCircle size={15} weight="fill" />
                    )}
                    {btAuditRes.allPassed ? 'ALL CHECKS PASSED' : 'AUDIT FAILURE DETECTED'}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {btAuditRes.writesPerSec} ver/s · History {btAuditRes.historyQueryMs} ms · Avg PIT{' '}
                    {btAuditRes.pointInTimeAvgMs} ms
                  </span>
                </div>
                <div className="space-y-1.5">
                  {btAuditRes.checks.map((c) => (
                    <div
                      key={c.name}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs flex items-start gap-2"
                    >
                      {c.passed ? (
                        <CheckCircle size={15} weight="fill" className="text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <WarningCircle size={15} weight="fill" className="text-rose-600 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="font-semibold text-slate-900">{c.name}</div>
                        <div className="text-[11px] text-slate-600">{c.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* 8. RLS Tenant Isolation Security Audit */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck size={16} className="text-teal-600" />
                {settings.mode === 'tapisaurus'
                  ? '8. Server-Side RLS Wire Isolation Audit'
                  : '8. Local Workspace Scope Isolation Audit'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {settings.mode === 'tapisaurus'
                  ? 'Injects a canary into Tenant Alpha and verifies raw HTTP wire responses from Rust (Bitemporal, GraphRAG, and 403 Write-Spoof rejection) leak 0 bytes to Tenant Beta.'
                  : 'Injects a canary into Workspace Alpha and verifies SQL WHERE department = ? & local index scoping isolate Workspace Beta in TapirusDB WASM.'}
              </p>
            </div>

            <button
              type="button"
              disabled={running !== null}
              onClick={() => void runRlsAuditBench()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-600 bg-teal-50 px-4 py-2 text-xs font-semibold text-teal-900 hover:bg-teal-100 disabled:opacity-50 cursor-pointer"
            >
              <ShieldCheck size={15} weight="bold" />
              {running === 'rls-audit'
                ? 'Probing Isolation...'
                : settings.mode === 'tapisaurus'
                  ? 'Run Server Wire RLS Security Suite'
                  : 'Run Local Workspace Scope Audit'}
            </button>

            {rlsAuditRes && (
              <div className="space-y-3 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-bold ${
                      rlsAuditRes.allPassed
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-rose-50 text-rose-800 border border-rose-200'
                    }`}
                  >
                    {rlsAuditRes.allPassed ? (
                      <CheckCircle size={15} weight="fill" />
                    ) : (
                      <WarningCircle size={15} weight="fill" />
                    )}
                    {rlsAuditRes.allPassed ? '0% CROSS-TENANT LEAK (PASS)' : 'ISOLATION BREACH (FAIL)'}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Canary: {rlsAuditRes.canaryToken} · {rlsAuditRes.elapsedMs} ms
                  </span>
                </div>
                <div className="space-y-1.5">
                  {rlsAuditRes.checks.map((c) => (
                    <div
                      key={c.name}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs flex items-start gap-2"
                    >
                      {c.passed ? (
                        <CheckCircle size={15} weight="fill" className="text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <WarningCircle size={15} weight="fill" className="text-rose-600 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="font-semibold text-slate-900">{c.name}</div>
                        <div className="text-[11px] text-slate-600">{c.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Suite 9: Custom Benchmark Playground (Non-Fixed!) */}
      {showCustom && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-5">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <SlidersHorizontal size={16} className="text-teal-600" />
              9. Custom Benchmark Playground (Dynamic Parameters)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Define your own prompts, concurrency, retrieval depth (<code className="font-mono">topK</code>,{' '}
              <code className="font-mono">maxHops</code>), and Cipanion token budget.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Custom GraphRAG Config */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <div className="text-xs font-bold text-slate-800">Custom GraphRAG Query Suite</div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Queries (one prompt per line — rotated across runs)
                </label>
                <textarea
                  rows={4}
                  value={customPrompts}
                  onChange={(e) => setCustomPrompts(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white p-2.5 font-mono text-xs text-slate-800 focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 mb-1">QUERIES</label>
                  <input
                    type="number"
                    min={10}
                    max={1000}
                    value={customQueries}
                    onChange={(e) => setCustomQueries(Math.max(10, Math.min(1000, Number(e.target.value) || 10)))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 mb-1">CONCURRENCY</label>
                  <select
                    value={customConc}
                    onChange={(e) => setCustomConc(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs"
                  >
                    <option value={1}>1×</option>
                    <option value={2}>2×</option>
                    <option value={4}>4×</option>
                    <option value={8}>8×</option>
                    <option value={16}>16×</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 mb-1">TOP-K</label>
                  <select
                    value={customTopK}
                    onChange={(e) => setCustomTopK(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs"
                  >
                    <option value={3}>3</option>
                    <option value={5}>5</option>
                    <option value={10}>10</option>
                    <option value={20}>20</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 mb-1">MAX HOPS</label>
                  <select
                    value={customMaxHops}
                    onChange={(e) => setCustomMaxHops(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs"
                  >
                    <option value={1}>1 hop</option>
                    <option value={2}>2 hops</option>
                    <option value={3}>3 hops</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={customBypassCache}
                    onChange={(e) => setCustomBypassCache(e.target.checked)}
                    className="rounded border-slate-300 text-teal-600"
                  />
                  Bypass Client Cache (Cold Server Fetch)
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={customUniquePrompts}
                    onChange={(e) => setCustomUniquePrompts(e.target.checked)}
                    className="rounded border-slate-300 text-teal-600"
                  />
                  Unique Query Variants
                </label>
              </div>

              <button
                type="button"
                disabled={running !== null}
                onClick={() => void runCustomBench()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <Play size={14} weight="fill" />
                {running === 'custom'
                  ? `Running ${progressText}...`
                  : `Run Custom GraphRAG (${customQueries} Q · ${customConc}×)`}
              </button>

              {customRes && (
                <div className="space-y-2 font-mono tabular-nums pt-1">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="rounded bg-teal-50 border border-teal-200 p-2">
                      <div className="text-[10px] text-teal-700">QPS</div>
                      <div className="text-sm font-bold text-teal-900">{customRes.qps}</div>
                    </div>
                    <div className="rounded bg-white border border-slate-200 p-2">
                      <div className="text-[10px] text-slate-500">p50</div>
                      <div className="text-sm font-bold text-slate-900">{customRes.p50Ms} ms</div>
                    </div>
                    <div className="rounded bg-white border border-slate-200 p-2">
                      <div className="text-[10px] text-slate-500">p99</div>
                      <div className="text-sm font-bold text-slate-900">{customRes.p99Ms} ms</div>
                    </div>
                    <div className="rounded bg-white border border-slate-200 p-2">
                      <div className="text-[10px] text-slate-500">AVG HITS</div>
                      <div className="text-sm font-bold text-slate-900">{customRes.avgHits}</div>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-600 truncate">
                    Top Hit #1: <strong>{customRes.topHitTitle}</strong> ·{' '}
                    {customRes.bypassCache ? 'Cold Fetch' : 'Warm Hydration'} ·{' '}
                    {customRes.uniquePrompts ? 'Unique Prompts' : 'Rotated Prompts'}
                  </div>
                </div>
              )}
            </div>

            {/* Custom Cipanion Prompt & Token Budget */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <div className="text-xs font-bold text-slate-800">Custom Cipanion Inference Probe</div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Custom Prompt (runs live GraphRAG in current workspace → Cipanion SSE)
                </label>
                <textarea
                  rows={4}
                  value={customCipPrompt}
                  onChange={(e) => setCustomCipPrompt(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white p-2.5 font-mono text-xs text-slate-800 focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 mb-1">MAX TOKENS</label>
                  <select
                    value={customCipTokens}
                    onChange={(e) => setCustomCipTokens(Number(e.target.value))}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                  >
                    <option value={64}>64 tokens</option>
                    <option value={160}>160 tokens</option>
                    <option value={320}>320 tokens</option>
                    <option value={512}>512 tokens</option>
                  </select>
                </div>
                <div className="pt-4">
                  <button
                    type="button"
                    disabled={running !== null || !customCipPrompt.trim()}
                    onClick={() =>
                      void runCipanionTarget(
                        'custom-cipanion',
                        customCipPrompt.trim(),
                        customCipTokens,
                        setCustomCipRes,
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-teal-600 bg-teal-50 px-4 py-2 text-xs font-semibold text-teal-900 hover:bg-teal-100 disabled:opacity-50 cursor-pointer"
                  >
                    <Play size={14} weight="fill" />
                    {running === 'custom-cipanion'
                      ? 'Streaming Cipanion...'
                      : `Run Custom Cipanion (${customCipTokens} tok)`}
                  </button>
                </div>
              </div>

              {customCipRes && (
                <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs space-y-2">
                  <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
                    <div className="rounded bg-slate-50 border border-slate-200 px-2 py-1.5">
                      <div className="text-[10px] text-slate-500">TTFT</div>
                      <div className="font-bold text-slate-900">
                        {customCipRes.ttftMs !== undefined ? `${customCipRes.ttftMs} ms` : '—'}
                      </div>
                    </div>
                    <div className="rounded bg-teal-50 border border-teal-200 px-2 py-1.5">
                      <div className="text-[10px] text-teal-700">PURE DECODE</div>
                      <div className="font-bold text-teal-900">
                        {customCipRes.tokSec !== undefined ? `${customCipRes.tokSec} tok/s` : '—'}
                      </div>
                    </div>
                    <div className="rounded bg-slate-50 border border-slate-200 px-2 py-1.5">
                      <div className="text-[10px] text-slate-500">TOTAL ({customCipRes.tokens ?? 0} tok)</div>
                      <div className="font-bold text-slate-900">{customCipRes.latencyMs} ms</div>
                    </div>
                  </div>
                  {customCipRes.preview && (
                    <div className="rounded bg-slate-50 border border-slate-200 p-2 font-mono text-[11px] text-slate-700 max-h-28 overflow-y-auto whitespace-pre-wrap">
                      {customCipRes.preview}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Live Durable CDC Consumer Groups Monitor */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Durable CDC Consumer Groups &amp; WAL Stream (v0.5.1+)
            </h2>
            <p className="text-xs text-slate-500">
              Inspect strictly ordered mutation LSNs, per-group lag, and commit checkpoints.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadCdc()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <ArrowsClockwise size={14} />
            Refresh CDC
          </button>
        </div>

        {cdcNotice && (
          <div className="flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-medium text-teal-900">
            <CheckCircle size={15} weight="bold" />
            {cdcNotice}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 font-mono text-[11px] text-slate-500 uppercase">
                <th className="py-2 pr-4">Consumer Group</th>
                <th className="py-2 pr-4">Collection</th>
                <th className="py-2 pr-4">Acked LSN</th>
                <th className="py-2 pr-4">Latest LSN</th>
                <th className="py-2 pr-4">Lag</th>
                <th className="py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
              {(cdc?.groups ?? []).map((g) => (
                <tr key={g.group}>
                  <td className="py-2.5 pr-4 font-semibold text-slate-900">{g.group}</td>
                  <td className="py-2.5 pr-4 text-slate-600">{g.collection}</td>
                  <td className="py-2.5 pr-4 text-slate-700">#{g.lastAckedLsn}</td>
                  <td className="py-2.5 pr-4 text-slate-700">#{g.latestLsn}</td>
                  <td className="py-2.5 pr-4">
                    <span
                      className={`rounded px-2 py-0.5 text-[11px] font-bold ${
                        g.lag === 0
                          ? 'bg-teal-50 text-teal-800 border border-teal-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {g.lag} pending
                    </span>
                  </td>
                  <td className="py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => void handleAckGroup(g.group)}
                      className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
                    >
                      Poll &amp; ACK
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Recent WAL Tail */}
        {cdc && cdc.recentRecords.length > 0 && (
          <div className="pt-2 border-t border-slate-100">
            <div className="text-[11px] font-semibold uppercase text-slate-500 mb-2">
              Recent Ordered CDC WAL Tail ({cdc.bufferedRecords} buffered)
            </div>
            <div className="max-h-44 overflow-y-auto space-y-1 font-mono text-[11px]">
              {cdc.recentRecords.slice(0, 15).map((r) => (
                <div
                  key={`${r.lsn}-${r.docId}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-50 px-2.5 py-1.5"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-bold text-teal-700">LSN #{r.lsn}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        r.op === 'DELETE'
                          ? 'bg-rose-100 text-rose-800'
                          : r.op === 'UPDATE'
                            ? 'bg-sky-100 text-sky-800'
                            : 'bg-teal-100 text-teal-800'
                      }`}
                    >
                      {r.op}
                    </span>
                    <span className="truncate text-slate-700">{r.docId}</span>
                  </div>
                  <span className="text-slate-400">
                    {r.department} · {new Date(r.timestamp).toISOString().slice(11, 19)}Z
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
