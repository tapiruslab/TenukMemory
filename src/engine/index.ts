import type { EngineSettings, MemoryEngine, WorkspaceOption } from '../types/memory';
import { LocalMemoryEngine } from './localEngine';
import { TapisaurusMemoryEngine } from './tapisaurusEngine';

const SETTINGS_KEY = 'tenuk_memory_settings_v1';

export const BUILTIN_WORKSPACE_LABELS: Record<string, string> = {
  engineering: 'Engineering',
  finance: 'Finance & Legal',
  hr: 'HR & People',
  executive: 'Executive',
};

export function slugifyWorkspace(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
}

export function formatWorkspaceLabel(id: string, custom: WorkspaceOption[] = []): string {
  const found = custom.find((w) => w.id === id);
  if (found) return found.label;
  if (BUILTIN_WORKSPACE_LABELS[id]) return BUILTIN_WORKSPACE_LABELS[id];
  return id
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export const DEFAULT_SETTINGS: EngineSettings = {
  mode: 'local',
  tapisaurusUrl: 'http://127.0.0.1:27018',
  tapisaurusToken: '',
  tenant: 'all',
  customWorkspaces: [],
  aiProvider: 'workers-ai',
  workersAiModel: '@cf/meta/llama-3.1-8b-instruct-fast',
  cipanionUrl: 'http://127.0.0.1:11434',
  cipanionModel: '',
  byokBaseUrl: 'https://api.openai.com/v1',
  byokModel: 'gpt-4o-mini',
  byokApiKey: '',
};

export function loadSettings(): EngineSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<EngineSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      customWorkspaces: Array.isArray(parsed.customWorkspaces) ? parsed.customWorkspaces : [],
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: EngineSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore private-browsing quota errors
  }
}

const singletonLocal = new LocalMemoryEngine();

export function createMemoryEngine(settings: EngineSettings): MemoryEngine {
  if (settings.mode === 'tapisaurus') {
    return new TapisaurusMemoryEngine(
      settings.tapisaurusUrl,
      settings.tapisaurusToken,
      settings.tenant,
    );
  }
  return singletonLocal;
}
