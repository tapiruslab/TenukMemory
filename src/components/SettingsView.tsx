import React, { useState } from 'react';
import {
  CheckCircle,
  Cloud,
  Cpu,
  Database,
  DownloadSimple,
  PlugsConnected,
  Terminal,
  UploadSimple,
  WarningCircle,
} from '@phosphor-icons/react';
import { probeCipanion, type CipanionProbeResult } from '../ai/aiClient';
import { TapisaurusMemoryEngine } from '../engine/tapisaurusEngine';
import type { AiProviderId, EngineMode, EngineSettings, MemoryEngine } from '../types/memory';

interface SettingsViewProps {
  settings: EngineSettings;
  engine: MemoryEngine;
  onSaveSettings: (next: EngineSettings) => void;
  onDataChanged: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  engine,
  onSaveSettings,
  onDataChanged,
}) => {
  const [draft, setDraft] = useState<EngineSettings>(settings);
  const [dbUser, setDbUser] = useState('admin');
  const [dbPass, setDbPass] = useState('tenuk-local-dev');
  const [dbProbe, setDbProbe] = useState<{ ok: boolean; msg: string } | null>(null);
  const [cipProbe, setCipProbe] = useState<CipanionProbeResult | null>(null);
  const [testingDb, setTestingDb] = useState(false);
  const [testingCip, setTestingCip] = useState(false);
  const [snapMsg, setSnapMsg] = useState<string | null>(null);

  const apply = (next: EngineSettings) => {
    setDraft(next);
    onSaveSettings(next);
  };

  const signInTapisaurus = async () => {
    setTestingDb(true);
    setDbProbe(null);
    try {
      const res = await TapisaurusMemoryEngine.login(draft.tapisaurusUrl, dbUser, dbPass);
      if (res.ok && res.token) {
        const next: EngineSettings = {
          ...draft,
          tapisaurusToken: res.token,
          mode: 'tapisaurus',
        };
        apply(next);
        setDbProbe({
          ok: true,
          msg: `Authenticated as ${dbUser} (${res.role ?? 'Admin'}) & switched to Live TapisaurusDB v0.5.1+!`,
        });
      } else {
        setDbProbe({ ok: false, msg: res.error || 'Authentication failed' });
      }
    } finally {
      setTestingDb(false);
    }
  };

  const testTapisaurus = async () => {
    setTestingDb(true);
    setDbProbe(null);
    try {
      const client = new TapisaurusMemoryEngine(
        draft.tapisaurusUrl,
        draft.tapisaurusToken,
        draft.tenant,
      );
      const res = await client.checkHealth();
      setDbProbe({
        ok: res.ok,
        msg: res.ok
          ? `Connected to ${res.version} in ${res.latencyMs} ms`
          : `Unreachable: ${res.error}`,
      });
    } finally {
      setTestingDb(false);
    }
  };

  const testCipanion = async () => {
    setTestingCip(true);
    setCipProbe(null);
    try {
      const res = await probeCipanion(draft.cipanionUrl);
      setCipProbe(res);
      if (res.ok && res.activeModel && !draft.cipanionModel) {
        apply({ ...draft, cipanionModel: res.activeModel });
      }
    } finally {
      setTestingCip(false);
    }
  };

  const handleExport = async () => {
    if (!engine.exportSnapshot) return;
    const json = await engine.exportSnapshot();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tenuk-memory-${new Date().toISOString().slice(0, 10)}.tenuk.json`;
    a.click();
    URL.revokeObjectURL(url);
    setSnapMsg('Exported portable .tenuk.json snapshot.');
  };

  const handleExportTapir = async () => {
    if (!engine.exportTapirBinary) return;
    try {
      const bytes = await engine.exportTapirBinary();
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy.buffer], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tenuk-memory-${new Date().toISOString().slice(0, 10)}.tapir`;
      a.click();
      URL.revokeObjectURL(url);
      setSnapMsg(
        `Exported native TapirusDB .tapir database (${Math.max(1, Math.round(bytes.byteLength / 1024))} KB) — opens directly in Tapirus Studio & CLI.`,
      );
    } catch (err) {
      setSnapMsg(err instanceof Error ? err.message : '.tapir export failed.');
    }
  };

  const handleImportTapir = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !engine.importTapirBinary) return;
    try {
      const buf = await file.arrayBuffer();
      const count = await engine.importTapirBinary(new Uint8Array(buf));
      onDataChanged();
      setSnapMsg(`Mounted native .tapir database (${count} active documents loaded into TapirusDB WASM).`);
    } catch (err) {
      setSnapMsg(err instanceof Error ? err.message : 'Invalid .tapir file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !engine.importSnapshot) return;
    try {
      const text = await file.text();
      const count = await engine.importSnapshot(text);
      onDataChanged();
      setSnapMsg(`Imported ${count} documents into TapirusDB WASM (.tapir).`);
    } catch (err) {
      setSnapMsg(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-xl font-bold text-slate-900 tracking-tight">
          Engine & AI Connections
        </h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Switch seamlessly between zero-cost Browser Local-First mode, Live TapisaurusDB v0.5.1+,
          Cloudflare Workers AI, and local/tunneled Cipanion inference.
        </p>
      </div>

      {/* 1. Storage Backend */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Database size={18} className="text-teal-600" />
          <span>1. Dual-Mode Knowledge Storage Engine</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {(
            [
              {
                id: 'local' as EngineMode,
                title: 'TapirusDB Rust WASM (Local-First · RM0 · 24/7)',
                desc: 'Real embedded Rust TapirusDB running inside your browser/phone, persisting a portable .tapir database with SQL:2011 Bitemporal, Vector, CSR Graph & CDC.',
              },
              {
                id: 'tapisaurus' as EngineMode,
                title: 'Live TapisaurusDB Server (PC / Tunnel / VPS)',
                desc: 'Connect directly to your Rust TapisaurusDB server (:27018), Cloudflare Tunnel URL (for phones), or 24/7 Oracle Always Free VPS.',
              },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => apply({ ...draft, mode: opt.id })}
              className={`text-left rounded-xl border p-4 transition-all cursor-pointer ${
                draft.mode === opt.id
                  ? 'border-teal-600 bg-teal-50/50 ring-2 ring-teal-600/15'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="text-sm font-bold text-slate-900">{opt.title}</div>
              <div className="mt-1 text-xs text-slate-600 leading-relaxed">{opt.desc}</div>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              TapisaurusDB Base URL
            </label>
            <input
              value={draft.tapisaurusUrl}
              onChange={(e) => apply({ ...draft, tapisaurusUrl: e.target.value })}
              placeholder="http://127.0.0.1:27018 or https://db.yourdomain.com"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Bearer JWT Token (optional if dev mode)
            </label>
            <input
              type="password"
              value={draft.tapisaurusToken}
              onChange={(e) => apply({ ...draft, tapisaurusToken: e.target.value })}
              placeholder="Optional JWT for production auth"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Username</label>
            <input
              value={dbUser}
              onChange={(e) => setDbUser(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Password</label>
            <input
              type="password"
              value={dbPass}
              onChange={(e) => setDbPass(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs"
            />
          </div>
          <div className="flex items-end">
            <button
              type="button"
              disabled={testingDb}
              onClick={() => void signInTapisaurus()}
              className="w-full rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50 cursor-pointer"
            >
              {testingDb ? 'Signing In...' : 'Sign In & Connect Live'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={testingDb}
            onClick={() => void testTapisaurus()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <PlugsConnected size={15} className="text-teal-600" />
            {testingDb ? 'Testing...' : 'Test TapisaurusDB Connection'}
          </button>
          {dbProbe && (
            <span
              className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                dbProbe.ok ? 'text-teal-700' : 'text-rose-700'
              }`}
            >
              {dbProbe.ok ? <CheckCircle size={15} weight="bold" /> : <WarningCircle size={15} weight="bold" />}
              {dbProbe.msg}
            </span>
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-600 space-y-1">
          <div className="font-semibold text-slate-800">
            Connect Phone or Remote Browser to Your PC&apos;s TapisaurusDB (RM0 Tunnel):
          </div>
          <code className="block font-mono text-[11px] text-teal-800 bg-white border border-slate-200 rounded px-2 py-1">
            cloudflared tunnel --url http://127.0.0.1:27018
          </code>
          <div>
            Paste the generated <code className="font-mono">https://*.trycloudflare.com</code> (or custom{' '}
            <code className="font-mono">https://db.tapirusdb.com</code>) URL into <strong>TapisaurusDB Base URL</strong> above and click <strong>Sign In &amp; Connect Live</strong>.
          </div>
        </div>
      </section>

      {/* 2. AI Synthesis Provider (Workers AI + Cipanion + Extractive + BYOK) */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Cpu size={18} className="text-teal-600" />
          <span>2. AI Synthesis Engine (Workers AI · Cipanion · Extractive · BYOK)</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {(
            [
              {
                id: 'workers-ai' as AiProviderId,
                title: 'Cloudflare Workers AI (RM0 Free Tier)',
                desc: '10,000 Neurons/day free on Cloudflare Workers (/api/ai/chat). Auto-falls back to Extractive offline.',
              },
              {
                id: 'cipanion' as AiProviderId,
                title: 'Cipanion Engine (Local PC or Tunnel)',
                desc: 'Zero-leak local Rust LLM runtime (port 11434). Run directly on your PC or share via Cloudflare Tunnel.',
              },
              {
                id: 'extractive' as AiProviderId,
                title: 'Instant Extractive GraphRAG (Zero-LLM)',
                desc: 'Sub-millisecond grounded citations straight from Vector + CSR Graph without external LLM calls.',
              },
              {
                id: 'byok' as AiProviderId,
                title: 'BYOK (OpenAI / Gemini / OpenRouter)',
                desc: 'Use any OpenAI-compatible API key stored locally in your browser.',
              },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => apply({ ...draft, aiProvider: opt.id })}
              className={`text-left rounded-xl border p-3.5 transition-all cursor-pointer ${
                draft.aiProvider === opt.id
                  ? 'border-teal-600 bg-teal-50/50 ring-2 ring-teal-600/15'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="text-sm font-bold text-slate-900">{opt.title}</div>
              <div className="mt-1 text-xs text-slate-600 leading-relaxed">{opt.desc}</div>
            </button>
          ))}
        </div>

        {/* Workers AI Model Picker */}
        {draft.aiProvider === 'workers-ai' && (
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Cloudflare Workers AI Model
            </label>
            <select
              value={draft.workersAiModel}
              onChange={(e) => apply({ ...draft, workersAiModel: e.target.value })}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs"
            >
              <option value="@cf/meta/llama-3.1-8b-instruct-fast">
                @cf/meta/llama-3.1-8b-instruct-fast (Fast · Low Neurons)
              </option>
              <option value="@cf/meta/llama-3.1-8b-instruct">
                @cf/meta/llama-3.1-8b-instruct
              </option>
              <option value="@cf/google/gemma-3-12b-it">
                @cf/google/gemma-3-12b-it
              </option>
              <option value="@cf/qwen/qwen2.5-coder-32b-instruct">
                @cf/qwen/qwen2.5-coder-32b-instruct
              </option>
            </select>
          </div>
        )}

        {/* Cipanion Configuration + Zero-Server Guide */}
        {draft.aiProvider === 'cipanion' && (
          <div className="rounded-lg border border-teal-200 bg-teal-50/40 p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Cipanion Endpoint URL
                </label>
                <input
                  value={draft.cipanionUrl}
                  onChange={(e) => apply({ ...draft, cipanionUrl: e.target.value })}
                  placeholder="http://127.0.0.1:11434 or https://xxx.trycloudflare.com"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Model ID (auto-detected if blank)
                </label>
                <input
                  value={draft.cipanionModel}
                  onChange={(e) => apply({ ...draft, cipanionModel: e.target.value })}
                  placeholder="Auto-detect from /v1/models"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={testingCip}
                onClick={() => void testCipanion()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
              >
                <PlugsConnected size={15} />
                {testingCip ? 'Probing Cipanion...' : 'Probe Cipanion Engine'}
              </button>
              {cipProbe && (
                <span
                  className={`text-xs font-medium ${
                    cipProbe.ok ? 'text-teal-800' : 'text-rose-700'
                  }`}
                >
                  {cipProbe.ok
                    ? `Online (${cipProbe.latencyMs} ms) — Active model: ${cipProbe.activeModel}`
                    : cipProbe.error}
                </span>
              )}
            </div>

            {/* Zero-server Cipanion testing commands */}
            <div className="rounded-lg border border-slate-800 bg-slate-900 p-3 text-slate-100 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-teal-400">
                <Terminal size={14} />
                <span>Test Cipanion Without Paying for a GPU Server (RM0)</span>
              </div>
              <pre className="font-mono text-[11px] text-slate-200 whitespace-pre-wrap leading-relaxed">
{`# 1. Start Cipanion on your own PC (browser connects directly to 127.0.0.1:11434)
cipanion serve path/to/model.gguf --port 11434

# 2. Optional: expose your PC's Cipanion securely to phones/remote testers via Cloudflare Tunnel (RM0)
cloudflared tunnel --url http://127.0.0.1:11434`}
              </pre>
            </div>
          </div>
        )}

        {/* BYOK Settings */}
        {draft.aiProvider === 'byok' && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Base URL</label>
              <input
                value={draft.byokBaseUrl}
                onChange={(e) => apply({ ...draft, byokBaseUrl: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Model</label>
              <input
                value={draft.byokModel}
                onChange={(e) => apply({ ...draft, byokModel: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">API Key</label>
              <input
                type="password"
                value={draft.byokApiKey}
                onChange={(e) => apply({ ...draft, byokApiKey: e.target.value })}
                placeholder="sk-..."
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
          </div>
        )}
      </section>

      {/* 3. Portable Snapshots & Cloudflare Deploy Info */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Cloud size={18} className="text-teal-600" />
          <span>3. Local Workspace Snapshots</span>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {engine.exportTapirBinary && (
            <button
              type="button"
              onClick={() => void handleExportTapir()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
            >
              <DownloadSimple size={15} weight="bold" />
              Export .tapir Binary
            </button>
          )}
          {engine.importTapirBinary && (
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3.5 py-2 text-xs font-semibold text-teal-900 hover:bg-teal-100 cursor-pointer">
              <UploadSimple size={15} weight="bold" />
              Import .tapir
              <input type="file" accept=".tapir" onChange={(e) => void handleImportTapir(e)} className="hidden" />
            </label>
          )}
          {engine.exportSnapshot && (
            <button
              type="button"
              onClick={() => void handleExport()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <DownloadSimple size={15} />
              Export .tenuk.json
            </button>
          )}
          {engine.importSnapshot && (
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
              <UploadSimple size={15} />
              Import JSON
              <input type="file" accept=".json" onChange={(e) => void handleImport(e)} className="hidden" />
            </label>
          )}
          {engine.resetDemoData && (
            <button
              type="button"
              onClick={async () => {
                await engine.resetDemoData!();
                onDataChanged();
                setSnapMsg('Reset workspace to clean initial enterprise knowledge base.');
              }}
              className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
            >
              Reset Seed Data
            </button>
          )}
        </div>
        {snapMsg && <p className="text-xs font-medium text-teal-700">{snapMsg}</p>}
      </section>
    </div>
  );
};
