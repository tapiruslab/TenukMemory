import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Books,
  ClockCounterClockwise,
  Cpu,
  Database,
  Gauge,
  GearSix,
  Graph,
  Plus,
  ShieldCheck,
  Sparkle,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { AskView } from './components/AskView';
import { GraphView } from './components/GraphView';
import { OpsLabView } from './components/OpsLabView';
import { SettingsView } from './components/SettingsView';
import { TimeTravelView } from './components/TimeTravelView';
import { VaultView } from './components/VaultView';
import {
  createMemoryEngine,
  formatWorkspaceLabel,
  loadSettings,
  saveSettings,
  slugifyWorkspace,
} from './engine';
import type { EngineSettings, EngineStats, TenantFilter, WorkspaceOption } from './types/memory';

type TabId = 'ask' | 'vault' | 'graph' | 'timetravel' | 'ops' | 'settings';

const FALLBACK_WORKSPACE_IDS = ['engineering', 'finance', 'hr', 'executive'];

export const App: React.FC = () => {
  const [settings, setSettings] = useState<EngineSettings>(() => loadSettings());
  const [tab, setTab] = useState<TabId>(() => {
    const hash = window.location.hash.replace('#/', '').replace('#', '') as TabId;
    if (['ask', 'vault', 'graph', 'timetravel', 'ops', 'settings'].includes(hash)) return hash;
    return 'ask';
  });
  const [vaultDocId, setVaultDocId] = useState<string | null>(null);
  const [stats, setStats] = useState<EngineStats | null>(null);
  const [discoveredDepts, setDiscoveredDepts] = useState<string[]>([]);
  const [addingWs, setAddingWs] = useState(false);
  const [newWsInput, setNewWsInput] = useState('');
  const [engineReady, setEngineReady] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);

  const engine = useMemo(() => createMemoryEngine(settings), [
    settings.mode,
    settings.tapisaurusUrl,
    settings.tapisaurusToken,
    settings.tenant,
  ]);

  const navigate = (next: TabId) => {
    setTab(next);
    window.history.replaceState(null, '', `#/${next}`);
  };

  const handleSaveSettings = (next: EngineSettings) => {
    setSettings(next);
    saveSettings(next);
  };

  const workspaces = useMemo<WorkspaceOption[]>(() => {
    const map = new Map<string, WorkspaceOption>();
    for (const w of settings.customWorkspaces) {
      map.set(w.id, w);
    }
    for (const id of discoveredDepts) {
      if (!map.has(id)) {
        map.set(id, { id, label: formatWorkspaceLabel(id, settings.customWorkspaces) });
      }
    }
    if (map.size === 0) {
      for (const id of FALLBACK_WORKSPACE_IDS) {
        map.set(id, { id, label: formatWorkspaceLabel(id, settings.customWorkspaces) });
      }
    }
    if (settings.tenant !== 'all' && !map.has(settings.tenant)) {
      map.set(settings.tenant, {
        id: settings.tenant,
        label: formatWorkspaceLabel(settings.tenant, settings.customWorkspaces),
      });
    }
    return Array.from(map.values());
  }, [settings.customWorkspaces, settings.tenant, discoveredDepts]);

  const handleCreateWorkspace = (rawLabel: string): string | null => {
    const label = rawLabel.trim();
    const id = slugifyWorkspace(label);
    if (!id) return null;
    const exists = settings.customWorkspaces.some((w) => w.id === id);
    const nextCustom = exists
      ? settings.customWorkspaces
      : [...settings.customWorkspaces, { id, label }];
    handleSaveSettings({ ...settings, customWorkspaces: nextCustom, tenant: id });
    return id;
  };

  const refreshStats = useCallback(async () => {
    try {
      const s = await engine.getStats(settings.tenant);
      setStats(s);
    } catch {
      // Handled by init error state
    }
  }, [engine, settings.tenant]);

  useEffect(() => {
    let cancelled = false;
    setEngineReady(false);
    setEngineError(null);
    void engine
      .init()
      .then(async () => {
        const s = await engine.getStats(settings.tenant);
        // Discover dynamic workspace/department IDs from docs (skip full scan if huge live collection)
        if (s.docCount <= 500 || engine.mode === 'local') {
          const allDocs = await engine.listDocuments('all');
          const uniq = Array.from(new Set(allDocs.map((d) => d.department).filter(Boolean)));
          if (!cancelled) setDiscoveredDepts(uniq);
        }
        return s;
      })
      .then((s) => {
        if (cancelled) return;
        setStats(s);
        setEngineReady(true);
      })
      .catch((err) => {
        if (cancelled) return;
        setEngineError(err instanceof Error ? err.message : 'Failed to initialize engine.');
        setEngineReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [engine, settings.tenant]);

  const openDocumentInVault = (docId: string) => {
    setVaultDocId(docId);
    navigate('vault');
  };

  const primaryNav: Array<{ id: TabId; label: string; icon: React.ReactNode }> = [
    { id: 'ask', label: 'Ask Memory', icon: <Sparkle size={17} /> },
    { id: 'vault', label: 'Knowledge Vault', icon: <Books size={17} /> },
    { id: 'graph', label: 'Knowledge Graph', icon: <Graph size={17} /> },
    { id: 'timetravel', label: 'Bitemporal Audit', icon: <ClockCounterClockwise size={17} /> },
  ];

  return (
    <div className="min-h-[100dvh] flex flex-col lg:flex-row bg-slate-50 text-slate-900">
      {/* Sidebar */}
      <aside className="w-full lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 bg-white flex flex-col">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between lg:block">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-slate-900 flex items-center justify-center shadow-xs">
              <Graph size={18} weight="bold" className="text-teal-400" />
            </div>
            <div>
              <div className="text-sm font-extrabold tracking-tight text-slate-900">
                TenukMemory
              </div>
              <div className="font-mono text-[10px] text-slate-500">
                Enterprise GraphRAG Hub
              </div>
            </div>
          </div>
        </div>

        <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible flex-1">
          {primaryNav.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.id)}
                className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-teal-50 text-teal-900 border border-teal-200/80'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-transparent'
                }`}
              >
                <span className={active ? 'text-teal-700' : 'text-slate-400'}>{item.icon}</span>
                {item.label}
              </button>
            );
          })}

          <div className="hidden lg:block my-3 border-t border-slate-100" />

          <div className="hidden lg:block px-3 pb-1 font-mono text-[10px] uppercase tracking-wider text-slate-400">
            Operations & Connections
          </div>

          <button
            type="button"
            onClick={() => navigate('ops')}
            className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              tab === 'ops'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Gauge size={17} className={tab === 'ops' ? 'text-teal-400' : 'text-slate-400'} />
            Ops & Load Lab
          </button>

          <button
            type="button"
            onClick={() => navigate('settings')}
            className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              tab === 'settings'
                ? 'bg-teal-50 text-teal-900 border border-teal-200/80'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-transparent'
            }`}
          >
            <GearSix size={17} className={tab === 'settings' ? 'text-teal-700' : 'text-slate-400'} />
            Connections & AI
          </button>
        </nav>

        {/* Bottom Engine Status Card */}
        <div className="hidden lg:block p-3.5 border-t border-slate-100 bg-slate-50/70 space-y-2 text-[11px]">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
              <Database size={13} className="text-teal-600" />
              {settings.mode === 'tapisaurus' ? 'TapisaurusDB Live' : 'TapirusDB WASM'}
            </span>
            <span
              className={`h-2 w-2 rounded-full ${
                engineError ? 'bg-rose-500' : 'bg-teal-500'
              }`}
            />
          </div>
          <div className="flex items-center justify-between text-slate-500 font-mono text-[10.5px] tabular-nums">
            <span>{stats?.docCount ?? 0} docs</span>
            <span>{stats?.vertexCount ?? 0} nodes</span>
            <span>LSN #{stats?.latestLsn ?? 0}</span>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Context Bar */}
        <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 backdrop-blur-xs px-5 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px] font-semibold text-slate-700"
              title={stats?.serverVersion ?? ''}
            >
              <Database size={13} className="text-teal-600" />
              {settings.mode === 'tapisaurus'
                ? `TapisaurusDB (${settings.tapisaurusUrl.replace(/^https?:\/\//, '')})`
                : stats?.serverVersion?.startsWith('TapirusDB')
                  ? stats.serverVersion
                  : 'TapirusDB WASM (Local .tapir)'}
            </span>

            <button
              type="button"
              onClick={() => navigate('settings')}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-mono text-[11px] text-slate-600 hover:border-teal-400 cursor-pointer"
            >
              <Cpu size={13} className="text-teal-600" />
              AI:{' '}
              <strong className="text-slate-900">
                {settings.aiProvider === 'workers-ai'
                  ? 'Cloudflare Workers AI'
                  : settings.aiProvider === 'cipanion'
                    ? 'Cipanion Local'
                    : settings.aiProvider === 'byok'
                      ? 'BYOK'
                      : 'Instant Extractive'}
              </strong>
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs relative">
            <ShieldCheck size={15} className="text-teal-600" />
            <span className="text-slate-500 font-medium hidden sm:inline">Workspace / RLS:</span>
            <select
              value={settings.tenant}
              onChange={(e) =>
                handleSaveSettings({ ...settings, tenant: e.target.value as TenantFilter })
              }
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 focus:border-teal-600 focus:outline-none max-w-[180px]"
            >
              <option value="all">All Workspaces</option>
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setAddingWs((v) => !v)}
              title="Create new Workspace / Department"
              className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white p-1 text-slate-600 hover:border-teal-600 hover:text-teal-700 cursor-pointer"
            >
              {addingWs ? <X size={14} weight="bold" /> : <Plus size={14} weight="bold" />}
            </button>

            {addingWs && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (handleCreateWorkspace(newWsInput)) {
                    setNewWsInput('');
                    setAddingWs(false);
                  }
                }}
                className="absolute right-0 top-9 z-30 flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-2 shadow-lg"
              >
                <input
                  autoFocus
                  value={newWsInput}
                  onChange={(e) => setNewWsInput(e.target.value)}
                  placeholder="e.g. USIM Postgraduate"
                  className="w-44 rounded-lg border border-slate-300 px-2.5 py-1 text-xs focus:border-teal-600 focus:outline-none"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-teal-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
                >
                  Add
                </button>
              </form>
            )}
          </div>
        </header>

        {/* Workspace Canvas */}
        <main className="flex-1 p-5 sm:p-6 max-w-[1400px] w-full mx-auto">
          {engineError && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900">
              <div className="flex items-center gap-2">
                <WarningCircle size={17} weight="bold" />
                <span>
                  <strong>Engine connection error:</strong> {engineError}
                </span>
              </div>
              <button
                type="button"
                onClick={() => handleSaveSettings({ ...settings, mode: 'local' })}
                className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 cursor-pointer"
              >
                Switch to Local-First Mode
              </button>
            </div>
          )}

          {!engineReady ? (
            <div className="py-16 text-center text-sm text-slate-500 font-mono">
              Initializing TenukMemory multi-model workspace...
            </div>
          ) : (
            <>
              {tab === 'ask' && (
                <AskView
                  engine={engine}
                  settings={settings}
                  onOpenDocument={openDocumentInVault}
                />
              )}
              {tab === 'vault' && (
                <VaultView
                  engine={engine}
                  settings={settings}
                  workspaces={workspaces}
                  onCreateWorkspace={handleCreateWorkspace}
                  initialDocId={vaultDocId}
                  onDataChanged={() => {
                    void refreshStats();
                  }}
                />
              )}
              {tab === 'graph' && (
                <GraphView
                  engine={engine}
                  settings={settings}
                  onOpenDocument={openDocumentInVault}
                />
              )}
              {tab === 'timetravel' && (
                <TimeTravelView engine={engine} settings={settings} />
              )}
              {tab === 'ops' && (
                <OpsLabView
                  engine={engine}
                  settings={settings}
                  stats={stats}
                  onDataChanged={() => {
                    void refreshStats();
                  }}
                />
              )}
              {tab === 'settings' && (
                <SettingsView
                  settings={settings}
                  engine={engine}
                  onSaveSettings={handleSaveSettings}
                  onDataChanged={() => {
                    void refreshStats();
                  }}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
};

export default App;
