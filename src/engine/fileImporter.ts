import type { DepartmentId, DocCategory, UpsertDocInput } from '../types/memory';
import {
  prepareCanvasForOcr,
  renderImageFileToCanvas,
  runLocalOcrOnPages,
  type RenderedScanPage,
} from './ocrEngine';

export interface OcrScanMeta {
  fileName: string;
  title: string;
  engine: 'local-tesseract' | 'cloud-vision';
  elapsedMs: number;
  scannedPageCount: number;
  totalPageCount: number;
  avgConfidence: number;
  extractedChars: number;
  /** True when local OCR got sparse/low-confidence text (e.g. handwriting or dense table) */
  lowConfidence: boolean;
  /** Kept only in transient RAM for optional user-consented Cloud Vision AI upgrade */
  pageImages: Array<{ pageNum: number; dataUrl: string; approxKb: number }>;
  /** Preserves digital pages on mixed PDFs so Cloud Vision upgrade merges cleanly */
  digitalPageTexts: Record<number, string>;
}

export interface ImportedFileResult {
  input: UpsertDocInput;
  fileName: string;
  warning?: string;
  ocrMeta?: OcrScanMeta;
}

const MAX_AUTO_OCR_PAGES = 8;

function cleanTitleFromFilename(name: string): string {
  return name
    .replace(/\.(md|markdown|txt|pdf|json|csv|png|jpg|jpeg|webp)$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildDocumentMarkdown(
  title: string,
  fileName: string,
  pageCount: number,
  bodyText: string,
  ocrBadge?: string,
): string {
  const metaLine = ocrBadge
    ? `Imported from \`${fileName}\` (${pageCount} page${pageCount === 1 ? '' : 's'} · ${ocrBadge}).`
    : `Imported from \`${fileName}\` (${pageCount} page${pageCount === 1 ? '' : 's'}).`;
  return `# ${title}\n\n${metaLine}\n\n${bodyText}`;
}

/**
 * Full-fidelity PDF extraction via lazy-loaded Mozilla PDF.js (`pdfjs-dist`).
 * - Digital text pages are extracted natively with /ToUnicode CMap & ligature support.
 * - Scanned image pages (< 20 chars selectable text) automatically run Fast Local OCR
 *   (Tesseract WASM SIMD + tessdata_fast, 100% on-device — zero data sent to cloud).
 */
async function extractPdfWithLocalOcr(
  buffer: ArrayBuffer,
  fileName: string,
  title: string,
  onProgress?: (msg: string) => void,
): Promise<{
  text: string;
  pageCount: number;
  warning?: string;
  ocrMeta?: OcrScanMeta;
}> {
  onProgress?.(`Reading PDF structure (${fileName})...`);
  const [pdfjs, workerMod] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;

  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
  });
  const pdf = await loadingTask.promise;
  const pageCount = pdf.numPages;

  const digitalPageTexts: Record<number, string> = {};
  const scannedPageNums: number[] = [];

  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const lines: string[] = [];
    let currentLine = '';
    let lastY: number | null = null;

    for (const rawItem of content.items) {
      if (!('str' in rawItem)) continue;
      const item = rawItem as { str: string; hasEOL?: boolean; transform?: number[] };
      const str = item.str;
      const y = Array.isArray(item.transform) ? item.transform[5] : null;

      if (lastY !== null && y !== null && Math.abs(y - lastY) > 4 && currentLine.trim()) {
        lines.push(currentLine.trim());
        currentLine = '';
      }

      if (str) {
        currentLine +=
          currentLine && !currentLine.endsWith(' ') && !str.startsWith(' ') ? ` ${str}` : str;
      }

      if (item.hasEOL && currentLine.trim()) {
        lines.push(currentLine.trim());
        currentLine = '';
      }
      if (y !== null) lastY = y;
    }

    if (currentLine.trim()) {
      lines.push(currentLine.trim());
    }

    const pageText = lines
      .join('\n')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (pageText.length >= 20) {
      digitalPageTexts[pageNum] = pageText;
    } else {
      scannedPageNums.push(pageNum);
    }
  }

  let ocrMeta: OcrScanMeta | undefined;
  let warning: string | undefined;
  const ocrPageTexts: Record<number, string> = {};

  if (scannedPageNums.length > 0) {
    const pagesToScan = scannedPageNums.slice(0, MAX_AUTO_OCR_PAGES);
    if (scannedPageNums.length > MAX_AUTO_OCR_PAGES) {
      warning = `Scanned PDF has ${scannedPageNums.length} image pages — auto-OCR processed the first ${MAX_AUTO_OCR_PAGES} pages to keep browser speed fast.`;
    }

    const renderedPages: RenderedScanPage[] = [];
    for (let i = 0; i < pagesToScan.length; i++) {
      const pNum = pagesToScan[i];
      onProgress?.(
        `Rendering scanned page ${pNum}/${pageCount} for fast local OCR...`,
      );
      const page = await pdf.getPage(pNum);
      const baseVp = page.getViewport({ scale: 1 });
      const targetScale = Math.min(2.2, Math.max(1.3, 1600 / Math.max(baseVp.width, baseVp.height)));
      const viewport = page.getViewport({ scale: targetScale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        renderedPages.push(prepareCanvasForOcr(canvas, pNum));
      }
    }

    const ocrOut = await runLocalOcrOnPages(renderedPages, onProgress);
    let totalConf = 0;
    let totalChars = 0;
    for (const r of ocrOut.results) {
      if (r.text) {
        ocrPageTexts[r.pageNum] = r.text;
        totalChars += r.text.length;
      }
      totalConf += r.confidence;
    }
    const avgConfidence =
      ocrOut.results.length > 0 ? Math.round(totalConf / ocrOut.results.length) : 0;
    const lowConfidence = totalChars < 40 || avgConfidence < 58;

    ocrMeta = {
      fileName,
      title,
      engine: 'local-tesseract',
      elapsedMs: ocrOut.elapsedMs,
      scannedPageCount: renderedPages.length,
      totalPageCount: pageCount,
      avgConfidence,
      extractedChars: totalChars,
      lowConfidence,
      pageImages: renderedPages.map((p) => ({
        pageNum: p.pageNum,
        dataUrl: p.cloudDataUrl,
        approxKb: p.approxKb,
      })),
      digitalPageTexts,
    };

    if (lowConfidence && !warning) {
      warning =
        'Local OCR detected faint text, complex tables, or handwriting. You may optionally approve Cloud Vision AI enhancement below.';
    }
  }

  await loadingTask.destroy();

  const pageBlocks: string[] = [];
  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    const content = digitalPageTexts[pageNum] ?? ocrPageTexts[pageNum];
    if (content) {
      pageBlocks.push(pageCount > 1 ? `## Page ${pageNum}\n\n${content}` : content);
    }
  }

  const combined = pageBlocks.join('\n\n').trim();
  if (!combined) {
    return {
      text: '(Local OCR could not read printed text from this scanned PDF — it may contain handwriting or low-contrast tables. Click "Enhance with Cloud Vision AI" above if you allow cloud scanning, or paste text manually.)',
      pageCount,
      warning: warning ?? 'Local OCR found minimal text on this scan.',
      ocrMeta,
    };
  }

  return { text: combined, pageCount, warning, ocrMeta };
}

function parseFrontmatter(raw: string): {
  title?: string;
  tags?: string[];
  author?: string;
  validFrom?: string;
  body: string;
} {
  if (!raw.startsWith('---')) return { body: raw };
  const end = raw.indexOf('\n---', 3);
  if (end === -1) return { body: raw };

  const fm = raw.slice(3, end).trim();
  const body = raw.slice(end + 4).trim();
  let title: string | undefined;
  let author: string | undefined;
  let validFrom: string | undefined;
  let tags: string[] | undefined;

  for (const line of fm.split('\n')) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const k = line.slice(0, idx).trim().toLowerCase();
    const v = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    if (k === 'title' && v) title = v;
    if (k === 'author' && v) author = v;
    if ((k === 'valid_from' || k === 'date') && /^\d{4}-\d{2}-\d{2}/.test(v)) {
      validFrom = v.slice(0, 10);
    }
    if (k === 'tags' && v) {
      tags = v
        .replace(/^\[|\]$/g, '')
        .split(',')
        .map((t) => t.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean);
    }
  }

  return { title, tags, author, validFrom, body };
}

export async function parseUploadedFile(
  file: File,
  department: DepartmentId,
  category: DocCategory = 'Policy',
  onProgress?: (msg: string) => void,
): Promise<ImportedFileResult> {
  const lower = file.name.toLowerCase();
  const fallbackTitle = cleanTitleFromFilename(file.name) || 'Imported Document';
  const today = new Date().toISOString().slice(0, 10);

  if (lower.endsWith('.pdf')) {
    const buf = await file.arrayBuffer();
    const { text, pageCount, warning, ocrMeta } = await extractPdfWithLocalOcr(
      buf,
      file.name,
      fallbackTitle,
      onProgress,
    );
    const ocrBadge = ocrMeta
      ? `100% Local OCR · ${(ocrMeta.elapsedMs / 1000).toFixed(1)}s`
      : undefined;
    return {
      fileName: file.name,
      warning,
      ocrMeta,
      input: {
        title: fallbackTitle,
        department,
        category,
        author: ocrMeta ? 'Local OCR (PDF)' : 'Imported PDF',
        tags: ocrMeta
          ? ['imported', 'pdf', 'local-ocr', department]
          : ['imported', 'pdf', department],
        validFrom: today,
        validTo: '9999-12-31',
        content: buildDocumentMarkdown(fallbackTitle, file.name, pageCount, text, ocrBadge),
      },
    };
  }

  if (/\.(png|jpg|jpeg|webp)$/i.test(lower)) {
    onProgress?.(`Preparing image (${file.name}) for fast local OCR...`);
    const canvas = await renderImageFileToCanvas(file);
    const rendered = prepareCanvasForOcr(canvas, 1);
    const ocrOut = await runLocalOcrOnPages([rendered], onProgress);
    const pageRes = ocrOut.results[0];
    const extracted = pageRes?.text ?? '';
    const avgConfidence = pageRes?.confidence ?? 0;
    const lowConfidence = extracted.length < 40 || avgConfidence < 58;

    const ocrMeta: OcrScanMeta = {
      fileName: file.name,
      title: fallbackTitle,
      engine: 'local-tesseract',
      elapsedMs: ocrOut.elapsedMs,
      scannedPageCount: 1,
      totalPageCount: 1,
      avgConfidence,
      extractedChars: extracted.length,
      lowConfidence,
      pageImages: [
        {
          pageNum: 1,
          dataUrl: rendered.cloudDataUrl,
          approxKb: rendered.approxKb,
        },
      ],
      digitalPageTexts: {},
    };

    const bodyText =
      extracted ||
      '(Local OCR could not read printed text from this image. Click "Enhance with Cloud Vision AI" above if you allow cloud scanning.)';

    return {
      fileName: file.name,
      warning: lowConfidence
        ? 'Local OCR detected faint text, tables, or handwriting. You may optionally approve Cloud Vision AI enhancement below.'
        : undefined,
      ocrMeta,
      input: {
        title: fallbackTitle,
        department,
        category,
        author: 'Local OCR (Image)',
        tags: ['imported', 'image', 'local-ocr', department],
        validFrom: today,
        validTo: '9999-12-31',
        content: buildDocumentMarkdown(
          fallbackTitle,
          file.name,
          1,
          bodyText,
          `100% Local OCR · ${(ocrOut.elapsedMs / 1000).toFixed(1)}s`,
        ),
      },
    };
  }

  const rawText = await file.text();
  const fm = parseFrontmatter(rawText);
  const headingMatch = fm.body.match(/^#\s+(.+)$/m);
  const title = fm.title || headingMatch?.[1]?.trim() || fallbackTitle;

  return {
    fileName: file.name,
    input: {
      title,
      department,
      category,
      author: fm.author || 'Workspace Member',
      tags: fm.tags && fm.tags.length > 0 ? fm.tags : ['imported', department],
      validFrom: fm.validFrom || today,
      validTo: '9999-12-31',
      content: fm.body || rawText,
    },
  };
}
