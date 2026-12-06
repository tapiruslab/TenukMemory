import type { DepartmentId, DocCategory, UpsertDocInput } from '../types/memory';

export interface ImportedFileResult {
  input: UpsertDocInput;
  fileName: string;
  warning?: string;
}

function cleanTitleFromFilename(name: string): string {
  return name
    .replace(/\.(md|markdown|txt|pdf|json|csv)$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Full-fidelity PDF text extraction via lazy-loaded Mozilla PDF.js (`pdfjs-dist`).
 * Properly decodes /ToUnicode CMaps, CIDFonts, ligatures (fi/fl), and skips all
 * embedded binary images/font streams with zero external CDN calls.
 */
async function extractPdfText(buffer: ArrayBuffer): Promise<{
  text: string;
  pageCount: number;
  warning?: string;
}> {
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
  const pageBlocks: string[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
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
        currentLine += currentLine && !currentLine.endsWith(' ') && !str.startsWith(' ') ? ` ${str}` : str;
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

    if (pageText) {
      pageBlocks.push(pdf.numPages > 1 ? `## Page ${pageNum}\n\n${pageText}` : pageText);
    }
  }

  const pageCount = pdf.numPages;
  await loadingTask.destroy();

  const combined = pageBlocks.join('\n\n').trim();
  if (combined.length < 20) {
    return {
      text:
        combined ||
        '(No selectable text found in this PDF — this file appears to be a scanned image PDF. Use OCR or paste text manually.)',
      pageCount,
      warning: 'This PDF appears to be a scanned image without an embedded text layer.',
    };
  }
  return { text: combined, pageCount };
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
): Promise<ImportedFileResult> {
  const lower = file.name.toLowerCase();
  const fallbackTitle = cleanTitleFromFilename(file.name) || 'Imported Document';
  const today = new Date().toISOString().slice(0, 10);

  if (lower.endsWith('.pdf')) {
    const buf = await file.arrayBuffer();
    const { text, pageCount, warning } = await extractPdfText(buf);
    return {
      fileName: file.name,
      warning,
      input: {
        title: fallbackTitle,
        department,
        category,
        author: 'Imported PDF',
        tags: ['imported', 'pdf', department],
        validFrom: today,
        validTo: '9999-12-31',
        content: `# ${fallbackTitle}\n\nImported from \`${file.name}\` (${pageCount} page${pageCount === 1 ? '' : 's'}).\n\n${text}`,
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
