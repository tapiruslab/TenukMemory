import type { AiProviderId, EngineSettings, GraphRagQueryResult } from '../types/memory';

export interface AiStreamProgress {
  partialText: string;
  ttftMs?: number;
  tokens: number;
  decodeTokSec?: number;
}

export interface AiAnswerResult {
  answer: string;
  providerUsed: AiProviderId;
  modelUsed: string;
  latencyMs: number;
  ttftMs?: number;
  tokensPerSec?: number;
  completionTokens?: number;
  fallbackNotice?: string;
}

export interface CipanionProbeResult {
  ok: boolean;
  url: string;
  models: string[];
  activeModel: string;
  latencyMs: number;
  error?: string;
}

/**
 * Probes a local or Cloudflare-Tunneled Cipanion instance via OpenAI /v1/models
 * (default port 11434 from `cipanion serve --port 11434`).
 */
export async function probeCipanion(baseUrl: string): Promise<CipanionProbeResult> {
  const cleanUrl = baseUrl.replace(/\/+$/, '');
  const t0 = performance.now();
  try {
    const res = await fetch(`${cleanUrl}/v1/models`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return {
        ok: false,
        url: cleanUrl,
        models: [],
        activeModel: '',
        latencyMs: Number((performance.now() - t0).toFixed(1)),
        error: `Cipanion returned HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as { data?: Array<{ id?: string }> };
    const models = (data.data ?? []).map((m) => m.id).filter((id): id is string => Boolean(id));
    return {
      ok: true,
      url: cleanUrl,
      models,
      activeModel: models[0] ?? 'cipanion-local',
      latencyMs: Number((performance.now() - t0).toFixed(1)),
    };
  } catch (err) {
    return {
      ok: false,
      url: cleanUrl,
      models: [],
      activeModel: '',
      latencyMs: Number((performance.now() - t0).toFixed(1)),
      error:
        err instanceof Error
          ? `${err.message} (Ensure Cipanion is running locally or via cloudflared tunnel)`
          : 'Unreachable',
    };
  }
}

/**
 * Zero-LLM Instant Extractive GraphRAG synthesizer.
 * Works 100% offline, RM0, sub-millisecond, grounded strictly in retrieved documents and graph hops.
 */
export function synthesizeExtractiveAnswer(
  question: string,
  rag: GraphRagQueryResult,
): AiAnswerResult {
  const t0 = performance.now();
  if (rag.hits.length === 0) {
    return {
      answer:
        'No matching enterprise documents were found for the active workspace/time slice. Try switching tenant scope to **All Departments**, broadening the Bitemporal date filter, or adding a document in the Knowledge Vault.',
      providerUsed: 'extractive',
      modelUsed: 'instant-extractive-graphrag',
      latencyMs: Number((performance.now() - t0).toFixed(2)),
    };
  }

  const lines: string[] = [];
  if (rag.asOfSystemTime || rag.asOfValidTime) {
    lines.push(
      `**Bitemporal Audit Context:** System Time \`${rag.asOfSystemTime ?? 'CURRENT'}\` · Valid Time \`${rag.asOfValidTime ?? 'ALL'}\``,
    );
    lines.push('');
  }

  const primary = rag.hits[0];
  lines.push(
    `Based on **${primary.doc.title}** (\`v${primary.doc.version}\`, valid \`${primary.doc.validFrom} → ${primary.doc.validTo}\`) [1]:`,
  );
  lines.push('');

  const qWords = question
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);

  const extractedBullets: string[] = [];
  rag.hits.slice(0, 3).forEach((hit, idx) => {
    const docLines = hit.doc.content
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('- ') || l.startsWith('1.') || l.startsWith('2.') || l.startsWith('3.'));

    const ranked = docLines
      .map((l) => ({
        line: l.replace(/^[-*\d.]+\s*/, ''),
        matches: qWords.reduce((acc, w) => acc + (l.toLowerCase().includes(w) ? 1 : 0), 0),
      }))
      .sort((a, b) => b.matches - a.matches);

    const chosen = ranked.slice(0, idx === 0 ? 3 : 1);
    for (const item of chosen) {
      extractedBullets.push(`- ${item.line} **[${idx + 1}]**`);
    }
    if (chosen.length === 0) {
      extractedBullets.push(`- ${hit.snippet} **[${idx + 1}]**`);
    }
  });

  lines.push(...extractedBullets);

  const connectedEntities = Array.from(
    new Set(rag.hits.flatMap((h) => h.matchedEntities).filter(Boolean)),
  ).slice(0, 6);
  if (connectedEntities.length > 0) {
    lines.push('');
    lines.push(
      `**Connected Knowledge Graph Entities (${rag.traversedNodes.length} nodes / ${rag.traversedEdges.length} edges):** ${connectedEntities.join(' · ')}`,
    );
  }

  return {
    answer: lines.join('\n'),
    providerUsed: 'extractive',
    modelUsed: 'instant-extractive-graphrag',
    latencyMs: Number((performance.now() - t0).toFixed(2)),
  };
}

/**
 * Compact prompt builder for local LLMs (keeps prefill fast while preserving high-signal GraphRAG citations).
 */
function buildCompactContext(rag: GraphRagQueryResult, maxChars = 3000): string {
  const parts: string[] = [];
  let used = 0;
  for (let i = 0; i < Math.min(3, rag.hits.length); i++) {
    const h = rag.hits[i];
    const header = `[${i + 1}] ${h.doc.title} (${h.doc.department}, v${h.doc.version}, valid ${h.doc.validFrom}..${h.doc.validTo})\n`;
    const budget = Math.max(240, Math.floor((maxChars - used) / (Math.min(3, rag.hits.length) - i)) - header.length);
    const body = h.doc.content.slice(0, budget).trim();
    const block = `${header}${body}`;
    parts.push(block);
    used += block.length + 2;
    if (used >= maxChars) break;
  }
  return parts.join('\n\n');
}

export async function generateGraphRagAnswer(
  question: string,
  rag: GraphRagQueryResult,
  settings: EngineSettings,
  options?: {
    maxTokens?: number;
    onProgress?: (progress: AiStreamProgress) => void;
  },
): Promise<AiAnswerResult> {
  if (settings.aiProvider === 'extractive') {
    return synthesizeExtractiveAnswer(question, rag);
  }

  // 1. Cloudflare Workers AI (Free Daily Tier via /api/ai/chat)
  if (settings.aiProvider === 'workers-ai') {
    const t0 = performance.now();
    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: settings.workersAiModel,
          question,
          context: rag.graphContextMarkdown,
          asOfSystemTime: rag.asOfSystemTime,
          asOfValidTime: rag.asOfValidTime,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        answer?: string;
        model?: string;
        latencyMs?: number;
        error?: string;
      };
      if (res.ok && data.ok && data.answer) {
        return {
          answer: data.answer,
          providerUsed: 'workers-ai',
          modelUsed: data.model ?? settings.workersAiModel,
          latencyMs: Number((performance.now() - t0).toFixed(1)),
        };
      }
      const fallback = synthesizeExtractiveAnswer(question, rag);
      return {
        ...fallback,
        fallbackNotice:
          data.error ??
          'Cloudflare Workers AI is active after deploying with `wrangler deploy`. Showing Instant Extractive GraphRAG.',
      };
    } catch {
      const fallback = synthesizeExtractiveAnswer(question, rag);
      return {
        ...fallback,
        fallbackNotice:
          'Workers AI edge endpoint is offline in local preview. Showing Instant Extractive GraphRAG.',
      };
    }
  }

  // 2. Cipanion Local Engine (SSE Streaming + exact TTFT & pure Decode tok/s!)
  if (settings.aiProvider === 'cipanion') {
    const t0 = performance.now();
    const base = settings.cipanionUrl.replace(/\/+$/, '');
    const compactCtx = buildCompactContext(rag, 2800);
    const maxTokens = options?.maxTokens ?? 256;

    try {
      const res = await fetch(`${base}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: settings.cipanionModel || 'default',
          stream: true,
          temperature: 0.2,
          max_tokens: maxTokens,
          messages: [
            {
              role: 'system',
              content:
                'You are TenukMemory on local Cipanion. Answer concisely using ONLY the numbered context [1][2][3] with inline citations. Match user language (English or Bahasa Melayu).',
            },
            {
              role: 'user',
              content: `${compactCtx}\n\nQuestion: ${question}`,
            },
          ],
        }),
      });
      if (!res.ok) {
        throw new Error(`Cipanion returned HTTP ${res.status}`);
      }

      const contentType = res.headers.get('content-type') ?? '';
      // Handle SSE streaming response (`text/event-stream`)
      if (contentType.includes('text/event-stream') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let fullText = '';
        let modelUsed = settings.cipanionModel || 'cipanion-local';
        let firstTokenAt: number | null = null;
        let lastTokenAt = t0;
        let tokenEvents = 0;
        let reportedCompletionTokens: number | undefined;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;

            try {
              const chunk = JSON.parse(payload) as {
                model?: string;
                choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
                usage?: { completion_tokens?: number };
              };
              if (chunk.model) modelUsed = chunk.model;
              if (chunk.usage?.completion_tokens) {
                reportedCompletionTokens = chunk.usage.completion_tokens;
              }
              const delta =
                chunk.choices?.[0]?.delta?.content ??
                chunk.choices?.[0]?.message?.content ??
                '';
              if (delta) {
                const now = performance.now();
                if (firstTokenAt === null) firstTokenAt = now;
                lastTokenAt = now;
                fullText += delta;
                tokenEvents += 1;

                const decodeSec = Math.max((lastTokenAt - firstTokenAt) / 1000, 0.001);
                options?.onProgress?.({
                  partialText: fullText,
                  ttftMs: Number((firstTokenAt - t0).toFixed(1)),
                  tokens: tokenEvents,
                  decodeTokSec:
                    tokenEvents > 1 ? Number(((tokenEvents - 1) / decodeSec).toFixed(1)) : undefined,
                });
              }
            } catch {
              // Ignore partial non-JSON SSE heartbeat frames
            }
          }
        }

        const totalMs = performance.now() - t0;
        const answer = fullText.trim();
        if (!answer) throw new Error('Cipanion stream finished with empty completion.');

        const ttftMs = firstTokenAt !== null ? Number((firstTokenAt - t0).toFixed(1)) : Number(totalMs.toFixed(1));
        const finalTokens = reportedCompletionTokens ?? Math.max(tokenEvents, Math.round(answer.length / 4));
        const decodeWindowSec =
          firstTokenAt !== null && lastTokenAt > firstTokenAt
            ? (lastTokenAt - firstTokenAt) / 1000
            : Math.max(totalMs / 1000, 0.001);
        const pureDecodeTokSec = Number((Math.max(1, finalTokens - 1) / decodeWindowSec).toFixed(1));

        return {
          answer,
          providerUsed: 'cipanion',
          modelUsed,
          latencyMs: Number(totalMs.toFixed(1)),
          ttftMs,
          tokensPerSec: pureDecodeTokSec,
          completionTokens: finalTokens,
        };
      }

      // Fallback: non-streaming JSON response
      const data = (await res.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { completion_tokens?: number };
      };
      const elapsedMs = performance.now() - t0;
      const answer = data.choices?.[0]?.message?.content?.trim();
      if (!answer) throw new Error('Cipanion returned an empty completion.');
      const completionTokens = data.usage?.completion_tokens ?? Math.max(1, Math.round(answer.length / 4));
      return {
        answer,
        providerUsed: 'cipanion',
        modelUsed: data.model ?? (settings.cipanionModel || 'cipanion-local'),
        latencyMs: Number(elapsedMs.toFixed(1)),
        tokensPerSec: Number(((completionTokens / Math.max(elapsedMs, 1)) * 1000).toFixed(1)),
        completionTokens,
      };
    } catch (err) {
      const fallback = synthesizeExtractiveAnswer(question, rag);
      return {
        ...fallback,
        fallbackNotice: `Cipanion unreachable at ${base} (${err instanceof Error ? err.message : 'network error'}). Showing Instant Extractive GraphRAG.`,
      };
    }
  }

  // 3. BYOK (OpenAI / Gemini OpenAI-compat / OpenRouter)
  const t0 = performance.now();
  const base = settings.byokBaseUrl.replace(/\/+$/, '');
  if (!settings.byokApiKey.trim()) {
    const fallback = synthesizeExtractiveAnswer(question, rag);
    return {
      ...fallback,
      fallbackNotice: 'BYOK API key is empty in Settings. Showing Instant Extractive GraphRAG.',
    };
  }
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.byokApiKey.trim()}`,
      },
      body: JSON.stringify({
        model: settings.byokModel || 'gpt-4o-mini',
        temperature: 0.2,
        max_tokens: 640,
        messages: [
          {
            role: 'system',
            content:
              'You are TenukMemory, an enterprise GraphRAG assistant. Answer strictly from the provided verified context with [1][2] citations.',
          },
          {
            role: 'user',
            content: `${rag.graphContextMarkdown.slice(0, 10000)}\n\nQuestion: ${question}`,
          },
        ],
      }),
    });
    if (!res.ok) throw new Error(`BYOK endpoint returned HTTP ${res.status}`);
    const data = (await res.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };
    const answer = data.choices?.[0]?.message?.content?.trim();
    if (!answer) throw new Error('BYOK endpoint returned empty completion.');
    return {
      answer,
      providerUsed: 'byok',
      modelUsed: data.model ?? settings.byokModel,
      latencyMs: Number((performance.now() - t0).toFixed(1)),
    };
  } catch (err) {
    const fallback = synthesizeExtractiveAnswer(question, rag);
    return {
      ...fallback,
      fallbackNotice: `BYOK request failed (${err instanceof Error ? err.message : 'error'}). Showing Instant Extractive GraphRAG.`,
    };
  }
}
