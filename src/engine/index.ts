import type { EngineSettings, MemoryEngine } from '../types/memory';
import { LocalMemoryEngine } from './localEngine';
import { TapisaurusMemoryEngine } from './tapisaurusEngine';

const SETTINGS_KEY = 'tenuk_memory_settings_v1';

export const DEFAULT_SETTINGS: EngineSettings = {
  mode: 'local',
  tapisaurusUrl: 'http://127.0.0.1:27018',
  tapisaurusToken: '',
  tenant: 'all',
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
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<EngineSettings>) };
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
