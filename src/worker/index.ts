/// <reference path="../../worker-configuration.d.ts" />

interface ChatRequestBody {
  model?: string;
  question: string;
  context: string;
  asOfSystemTime?: string;
  asOfValidTime?: string;
}

interface EmbedRequestBody {
  texts: string[];
  model?: string;
}

interface OcrRequestBody {
  imageDataUrl: string;
  fileName?: string;
  pageNum?: number;
  totalPages?: number;
  consentConfirmed?: boolean;
}

const OCR_VISION_MODELS = [
  '@cf/google/gemma-3-12b-it',
  '@cf/meta/llama-4-scout-17b-16e-instruct',
] as const;

const ALLOWED_CHAT_MODELS = new Set([
  '@cf/meta/llama-3.1-8b-instruct-fast',
  '@cf/meta/llama-3.1-8b-instruct',
  '@cf/qwen/qwen2.5-coder-32b-instruct',
  '@cf/google/gemma-3-12b-it',
]);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return jsonResponse({
        ok: true,
        service: 'tenuk-memory-edge',
        workersAiBound: Boolean(env.AI),
        timestamp: new Date().toISOString(),
      });
    }

    if (url.pathname === '/api/ai/chat' && request.method === 'POST') {
      if (!env.AI) {
        return jsonResponse(
          {
            ok: false,
            fallback: 'extractive',
            error: 'Cloudflare Workers AI binding (env.AI) is not active in this runtime.',
          },
          503,
        );
      }

      const t0 = Date.now();
      let payload: ChatRequestBody;
      try {
        payload = (await request.json()) as ChatRequestBody;
      } catch {
        return jsonResponse({ ok: false, error: 'Invalid JSON request body.' }, 400);
      }

      const question = (payload.question ?? '').trim();
      if (!question) {
        return jsonResponse({ ok: false, error: 'Question must not be empty.' }, 400);
      }

      const requestedModel = payload.model ?? '@cf/meta/llama-3.1-8b-instruct-fast';
      const model = ALLOWED_CHAT_MODELS.has(requestedModel)
        ? requestedModel
        : '@cf/meta/llama-3.1-8b-instruct-fast';

      const temporalNote =
        payload.asOfSystemTime || payload.asOfValidTime
          ? `\nTemporal Audit Slice Active — System Time: ${payload.asOfSystemTime ?? 'CURRENT'}, Valid Time: ${payload.asOfValidTime ?? 'ALL'}. Answer strictly using the policy/document versions from this time slice.`
          : '';

      const systemPrompt = [
        'You are TenukMemory, an enterprise GraphRAG knowledge assistant backed by SQL:2011 Bitemporal versioning and a Knowledge Graph.',
        'Answer concisely, accurately, and strictly grounded in the verified context below.',
        'Always cite supporting documents inline using [1], [2], etc.',
        'If the user asks in Bahasa Melayu, reply in clear Bahasa Melayu; if in English, reply in clear English.',
        'Never invent figures, limits, or approvals not present in the context.',
        temporalNote,
      ]
        .filter(Boolean)
        .join('\n');

      try {
        const result = (await env.AI.run(model as keyof AiModels, {
          messages: [
            { role: 'system', content: systemPrompt },
            {
              role: 'user',
              content: `Verified GraphRAG Context:\n${(payload.context ?? '').slice(0, 12000)}\n\nQuestion: ${question}`,
            },
          ],
          max_tokens: 640,
          temperature: 0.2,
        } as Record<string, unknown>)) as { response?: string; choices?: Array<{ message?: { content?: string } }> };

        const answer =
          result?.response ??
          result?.choices?.[0]?.message?.content ??
          'No response returned by Workers AI.';

        console.log(
          JSON.stringify({
            event: 'workers_ai_chat',
            model,
            latencyMs: Date.now() - t0,
            questionLen: question.length,
          }),
        );

        return jsonResponse({
          ok: true,
          provider: 'workers-ai',
          model,
          answer,
          latencyMs: Date.now() - t0,
        });
      } catch (err) {
        return jsonResponse(
          {
            ok: false,
            fallback: 'extractive',
            error: err instanceof Error ? err.message : 'Workers AI inference failed.',
          },
          502,
        );
      }
    }

    if (url.pathname === '/api/ai/embed' && request.method === 'POST') {
      if (!env.AI) {
        return jsonResponse({ ok: false, error: 'Workers AI binding unavailable.' }, 503);
      }
      try {
        const body = (await request.json()) as EmbedRequestBody;
        const texts = Array.isArray(body.texts) ? body.texts.slice(0, 32) : [];
        if (texts.length === 0) {
          return jsonResponse({ ok: false, error: 'texts array is required.' }, 400);
        }
        const model = body.model ?? '@cf/baai/bge-small-en-v1.5';
        const out = (await env.AI.run(model as keyof AiModels, {
          text: texts,
        } as Record<string, unknown>)) as { data?: number[][] };

        return jsonResponse({
          ok: true,
          model,
          embeddings: out?.data ?? [],
        });
      } catch (err) {
        return jsonResponse(
          { ok: false, error: err instanceof Error ? err.message : 'Embedding request failed.' },
          502,
        );
      }
    }

    if (url.pathname === '/api/ai/ocr' && request.method === 'POST') {
      if (!env.AI) {
        return jsonResponse(
          { ok: false, error: 'Cloudflare Workers AI binding (env.AI) is not active.' },
          503,
        );
      }
      const t0 = Date.now();
      let body: OcrRequestBody;
      try {
        body = (await request.json()) as OcrRequestBody;
      } catch {
        return jsonResponse({ ok: false, error: 'Invalid JSON request body.' }, 400);
      }

      if (body.consentConfirmed !== true) {
        return jsonResponse(
          { ok: false, error: 'Explicit user consent is required for Cloud Vision OCR.' },
          400,
        );
      }

      const imageDataUrl = (body.imageDataUrl ?? '').trim();
      if (!/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(imageDataUrl)) {
        return jsonResponse(
          { ok: false, error: 'imageDataUrl must be a base64 JPEG, PNG, or WebP data URI.' },
          400,
        );
      }
      if (imageDataUrl.length > 4_500_000) {
        return jsonResponse(
          { ok: false, error: 'Image payload exceeds 4 MB edge limit.' },
          413,
        );
      }

      const pageHint =
        body.pageNum && body.totalPages
          ? ` (Page ${body.pageNum} of ${body.totalPages})`
          : '';
      const ocrInstruction = [
        `Perform high-accuracy OCR on this scanned document image${pageHint}.`,
        'Extract ALL visible text verbatim in its original language (Bahasa Melayu, English, or bilingual).',
        'Preserve headings, dates, IDs, signatures/checkmarks (mark as ✓ or [Signed]), and format any tables as clean GitHub-flavored Markdown tables.',
        'Do NOT summarize, translate, skip rows, or add conversational commentary. Output ONLY the extracted Markdown content.',
      ].join(' ');

      let lastErr = 'Cloud Vision OCR failed.';
      for (const model of OCR_VISION_MODELS) {
        try {
          const result = (await env.AI.run(model as keyof AiModels, {
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: ocrInstruction },
                  { type: 'image_url', image_url: { url: imageDataUrl } },
                ],
              },
            ],
            max_tokens: 2048,
            temperature: 0.1,
          } as Record<string, unknown>)) as {
            response?: string;
            choices?: Array<{ message?: { content?: string } }>;
          };

          const extracted = (
            result?.response ??
            result?.choices?.[0]?.message?.content ??
            ''
          ).trim();

          if (extracted) {
            console.log(
              JSON.stringify({
                event: 'workers_ai_ocr',
                model,
                latencyMs: Date.now() - t0,
                fileName: body.fileName ?? 'scan',
                pageNum: body.pageNum ?? 1,
                chars: extracted.length,
              }),
            );
            return jsonResponse({
              ok: true,
              provider: 'workers-ai-vision',
              model,
              text: extracted,
              latencyMs: Date.now() - t0,
            });
          }
        } catch (err) {
          lastErr = err instanceof Error ? err.message : String(err);
        }
      }

      return jsonResponse({ ok: false, error: lastErr }, 502);
    }

    // Fall back to Workers Static Assets SPA handler
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Not found', { status: 404 });
  },
};
