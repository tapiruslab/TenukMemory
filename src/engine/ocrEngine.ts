import type { Scheduler, Worker } from 'tesseract.js';

export interface RenderedScanPage {
  pageNum: number;
  /** Preprocessed high-contrast grayscale canvas/image for fast local Tesseract OCR */
  localCanvas: HTMLCanvasElement;
  /** Compact JPEG data URI kept only in transient RAM for optional user-consented Cloud Vision OCR */
  cloudDataUrl: string;
  approxKb: number;
}

export interface LocalOcrPageResult {
  pageNum: number;
  text: string;
  confidence: number;
}

export interface CloudOcrResult {
  text: string;
  model: string;
  elapsedMs: number;
  pageCount: number;
}

const FAST_TESSDATA_URL = 'https://tessdata.projectnaptha.com/4.0.0_fast';

let schedulerPromise: Promise<Scheduler> | null = null;
let progressListener: ((msg: string) => void) | null = null;

/**
 * Downscales and produces:
 *  1) A fast grayscale + auto-contrast canvas optimized for Tesseract LSTM speed & accuracy
 *  2) A compact JPEG data URI (max 1536px) for optional user-consented Cloud Vision AI upgrade
 */
export function prepareCanvasForOcr(
  source: HTMLCanvasElement,
  pageNum: number,
  maxLocalDim = 1600,
  maxCloudDim = 1536,
): RenderedScanPage {
  // 1. Cloud JPEG copy (color preserved for signatures/stamps, compressed ~120-250 KB)
  const cloudScale = Math.min(1, maxCloudDim / Math.max(source.width, source.height));
  const cloudCanvas = document.createElement('canvas');
  cloudCanvas.width = Math.max(1, Math.round(source.width * cloudScale));
  cloudCanvas.height = Math.max(1, Math.round(source.height * cloudScale));
  const cloudCtx = cloudCanvas.getContext('2d');
  if (cloudCtx) {
    cloudCtx.fillStyle = '#ffffff';
    cloudCtx.fillRect(0, 0, cloudCanvas.width, cloudCanvas.height);
    cloudCtx.drawImage(source, 0, 0, cloudCanvas.width, cloudCanvas.height);
  }
  const cloudDataUrl = cloudCanvas.toDataURL('image/jpeg', 0.82);
  const approxKb = Math.max(1, Math.round((cloudDataUrl.length * 0.75) / 1024));

  // 2. Local OCR canvas: cap size + O(N) grayscale auto-contrast stretch (~10 ms)
  const localScale = Math.min(1, maxLocalDim / Math.max(source.width, source.height));
  const localCanvas = document.createElement('canvas');
  localCanvas.width = Math.max(1, Math.round(source.width * localScale));
  localCanvas.height = Math.max(1, Math.round(source.height * localScale));
  const ctx = localCanvas.getContext('2d', { willReadFrequently: true });
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, localCanvas.width, localCanvas.height);
    ctx.drawImage(source, 0, 0, localCanvas.width, localCanvas.height);

    const imgData = ctx.getImageData(0, 0, localCanvas.width, localCanvas.height);
    const data = imgData.data;
    const hist = new Uint32Array(256);

    for (let i = 0; i < data.length; i += 4) {
      // BT.709 luminance
      const lum = (data[i] * 54 + data[i + 1] * 183 + data[i + 2] * 19) >> 8;
      data[i] = lum;
      hist[lum]++;
    }

    // 2nd and 98th percentile contrast stretch (handles dim photos & gray scans cleanly)
    const totalPx = localCanvas.width * localCanvas.height;
    const lowCut = Math.floor(totalPx * 0.02);
    const highCut = Math.floor(totalPx * 0.98);
    let acc = 0;
    let lo = 0;
    let hi = 255;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= lowCut) {
        lo = v;
        break;
      }
    }
    acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= highCut) {
        hi = v;
        break;
      }
    }

    const span = Math.max(16, hi - lo);
    const scale = 255 / span;
    for (let i = 0; i < data.length; i += 4) {
      let stretched = (data[i] - lo) * scale;
      if (stretched < 0) stretched = 0;
      else if (stretched > 255) stretched = 255;
      // Gentle boost so near-white paper backgrounds snap to crisp white
      if (stretched > 215) stretched = 255;
      data[i] = stretched;
      data[i + 1] = stretched;
      data[i + 2] = stretched;
      data[i + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);
  }

  return {
    pageNum,
    localCanvas,
    cloudDataUrl,
    approxKb,
  };
}

/**
 * Renders an uploaded image file (.png, .jpg, .webp) onto an HTMLCanvasElement.
 */
export async function renderImageFileToCanvas(file: File): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Unable to decode image file '${file.name}'.`));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
    }
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function createFastWorker(
  Tesseract: typeof import('tesseract.js'),
  workerIdx: number,
): Promise<Worker> {
  // OEM.LSTM_ONLY (1) + tessdata_fast (~1.9 MB gzipped, cached in IndexedDB)
  // Disabling English DAWG dictionaries avoids corrupting Bahasa Melayu words, names, & IDs
  // while making LSTM decoding noticeably faster.
  const worker = await Tesseract.createWorker(
    'eng',
    Tesseract.OEM.LSTM_ONLY,
    {
      langPath: FAST_TESSDATA_URL,
      gzip: true,
      cacheMethod: 'write',
      logger: (m) => {
        if (workerIdx !== 0 || !progressListener) return;
        if (m.status === 'loading tesseract core') {
          progressListener('Loading local WASM OCR engine...');
        } else if (m.status === 'loading language traineddata') {
          const pct = Math.round((m.progress ?? 0) * 100);
          progressListener(`Caching fast local OCR model (1.9 MB, ${pct}%)...`);
        } else if (m.status === 'recognizing text') {
          const pct = Math.round((m.progress ?? 0) * 100);
          progressListener(`Running 100% local OCR (${pct}%)...`);
        }
      },
    },
    {
      load_system_dawg: '0',
      load_freq_dawg: '0',
      load_unambig_dawg: '0',
      load_bigram_dawg: '0',
    },
  );

  await worker.setParameters({
    tessedit_pageseg_mode: Tesseract.PSM.AUTO,
    preserve_interword_spaces: '1',
    user_defined_dpi: '180',
  });

  return worker;
}

/**
 * Returns a warm, reusable WASM SIMD Tesseract scheduler.
 * First invocation initializes & caches the ~1.9 MB fast model in IndexedDB;
 * subsequent scans start with ~0 ms init overhead.
 */
async function getLocalOcrScheduler(desiredWorkers: number): Promise<Scheduler> {
  if (schedulerPromise) return schedulerPromise;

  schedulerPromise = (async () => {
    const Tesseract = await import('tesseract.js');
    const scheduler = Tesseract.createScheduler();
    const hw = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
    const workerCount = Math.min(desiredWorkers, hw >= 4 ? 2 : 1);
    const workers = await Promise.all(
      Array.from({ length: workerCount }, (_, idx) => createFastWorker(Tesseract, idx)),
    );
    for (const w of workers) {
      scheduler.addWorker(w);
    }
    return scheduler;
  })().catch((err) => {
    schedulerPromise = null;
    throw err;
  });

  return schedulerPromise;
}

function cleanOcrText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Fast, 100% on-device local OCR over one or more preprocessed pages.
 * Zero bytes leave the user's browser.
 */
export async function runLocalOcrOnPages(
  pages: RenderedScanPage[],
  onProgress?: (msg: string) => void,
): Promise<{
  results: LocalOcrPageResult[];
  elapsedMs: number;
}> {
  if (pages.length === 0) return { results: [], elapsedMs: 0 };
  const t0 = performance.now();
  progressListener = onProgress ?? null;

  try {
    onProgress?.(
      pages.length > 1
        ? `Initializing fast local OCR (${pages.length} pages)...`
        : 'Initializing fast local OCR...',
    );
    const scheduler = await getLocalOcrScheduler(pages.length >= 2 ? 2 : 1);

    let done = 0;
    const jobs = pages.map(async (page) => {
      const res = await scheduler.addJob(
        'recognize',
        page.localCanvas,
        {},
        {
          text: true,
          blocks: false,
          hocr: false,
          tsv: false,
          box: false,
          unlv: false,
          osd: false,
        },
      );
      done++;
      if (pages.length > 1) {
        onProgress?.(`Local OCR completed page ${done}/${pages.length}...`);
      }
      return {
        pageNum: page.pageNum,
        text: cleanOcrText(res.data.text ?? ''),
        confidence: Math.round(res.data.confidence ?? 0),
      };
    });

    const results = (await Promise.all(jobs)).sort((a, b) => a.pageNum - b.pageNum);
    return {
      results,
      elapsedMs: Math.round(performance.now() - t0),
    };
  } finally {
    progressListener = null;
  }
}

/**
 * Explicit user-consented Cloud Vision AI OCR via Cloudflare Workers AI (`/api/ai/ocr`).
 * Never called automatically — requires `consentConfirmed: true`.
 */
export async function runCloudVisionOcr(params: {
  fileName: string;
  pages: Array<{ pageNum: number; dataUrl: string }>;
  consentConfirmed: boolean;
  onProgress?: (msg: string) => void;
}): Promise<CloudOcrResult> {
  if (!params.consentConfirmed) {
    throw new Error('User permission is required before sending scans to Cloud Vision AI.');
  }
  const t0 = performance.now();
  const blocks: string[] = [];
  let usedModel = '@cf/meta/llama-4-scout-17b-16e-instruct';

  for (let i = 0; i < params.pages.length; i++) {
    const page = params.pages[i];
    params.onProgress?.(
      `Cloud Vision AI scanning page ${i + 1}/${params.pages.length}...`,
    );
    const res = await fetch('/api/ai/ocr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageDataUrl: page.dataUrl,
        fileName: params.fileName,
        pageNum: page.pageNum,
        totalPages: params.pages.length,
        consentConfirmed: true,
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      text?: string;
      model?: string;
      error?: string;
    };

    if (!res.ok || !data.ok) {
      throw new Error(data.error ?? `Cloud Vision OCR failed (${res.status}).`);
    }
    if (data.model) usedModel = data.model;
    const cleaned = (data.text ?? '').trim();
    if (cleaned) {
      blocks.push(
        params.pages.length > 1 ? `## Page ${page.pageNum}\n\n${cleaned}` : cleaned,
      );
    }
  }

  return {
    text: blocks.join('\n\n').trim(),
    model: usedModel,
    elapsedMs: Math.round(performance.now() - t0),
    pageCount: params.pages.length,
  };
}
