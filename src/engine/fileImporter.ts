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

function unescapePdfLiteral(str: string): string {
  return str
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\');
}

function extractTextOperators(streamText: string): string {
  const chunks: string[] = [];
  // Extract BT ... ET text blocks
  const blocks = streamText.match(/BT[\s\S]*?ET/g) ?? [streamText];
  for (const block of blocks) {
    // 1. Literal strings inside Tj: (Hello world) Tj
    const tjMatches = block.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g);
    for (const m of tjMatches) {
      const decoded = unescapePdfLiteral(m[1]).trim();
      if (decoded) chunks.push(decoded);
    }

    // 2. Arrays inside TJ: [(Hel) -10 (lo)] TJ
    const tjArrMatches = block.matchAll(/\[([\s\S]*?)\]\s*TJ/g);
    for (const m of tjArrMatches) {
      const inner = m[1];
      const parts: string[] = [];
      const strs = inner.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g);
      for (const s of strs) {
        parts.push(unescapePdfLiteral(s[1]));
      }
      const joined = parts.join('').trim();
      if (joined) chunks.push(joined);
    }
  }
  return chunks.join(' ').replace(/\s+/g, ' ').trim();
}

async function inflateBytes(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  for (const algo of ['deflate', 'deflate-raw'] as const) {
    try {
      const ds = new DecompressionStream(algo);
      const writer = ds.writable.getWriter();
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      void writer.write(copy).then(() => writer.close());
      const out = await new Response(ds.readable).arrayBuffer();
      return new Uint8Array(out);
    } catch {
      // Try next zlib framing format
    }
  }
  return null;
}

/**
 * Pure-browser PDF text extractor (supports uncompressed and FlateDecode streams via Web DecompressionStream).
 * Zero external dependencies, works offline inside Cloudflare Workers SPA.
 */
async function extractPdfText(buffer: ArrayBuffer): Promise<{ text: string; warning?: string }> {
  const bytes = new Uint8Array(buffer);
  const latin1 = new TextDecoder('latin1').decode(bytes);
  const extractedParts: string[] = [];

  // Scan all PDF stream ... endstream blocks
  let pos = 0;
  while (pos < latin1.length) {
    const sIdx = latin1.indexOf('stream', pos);
    if (sIdx === -1) break;

    const headerWindow = latin1.slice(Math.max(0, sIdx - 320), sIdx);
    const isFlate = headerWindow.includes('/FlateDecode');

    let dataStart = sIdx + 6;
    if (latin1[dataStart] === '\r' && latin1[dataStart + 1] === '\n') dataStart += 2;
    else if (latin1[dataStart] === '\n' || latin1[dataStart] === '\r') dataStart += 1;

    const eIdx = latin1.indexOf('endstream', dataStart);
    if (eIdx === -1) break;

    let dataEnd = eIdx;
    if (dataEnd > dataStart && latin1[dataEnd - 1] === '\n') dataEnd -= 1;
    if (dataEnd > dataStart && latin1[dataEnd - 1] === '\r') dataEnd -= 1;

    const rawSlice = bytes.subarray(dataStart, dataEnd);
    let streamStr = '';

    if (isFlate) {
      const inflated = await inflateBytes(rawSlice);
      if (inflated) {
        streamStr = new TextDecoder('latin1').decode(inflated);
      }
    } else {
      streamStr = latin1.slice(dataStart, dataEnd);
    }

    if (streamStr && (streamStr.includes('Tj') || streamStr.includes('TJ'))) {
      const text = extractTextOperators(streamStr);
      if (text.length >= 2) extractedParts.push(text);
    }

    pos = eIdx + 9;
  }

  const combined = extractedParts.join('\n\n').trim();
  if (combined.length < 20) {
    return {
      text: combined || '(No selectable text stream found in this PDF — it may be a scanned image or custom-encoded CMap PDF. Paste text manually or edit below.)',
      warning:
        'Limited selectable text extracted from PDF (scanned image or custom font encoding). Review and edit the document in Vault if needed.',
    };
  }
  return { text: combined };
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
    const { text, warning } = await extractPdfText(buf);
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
        content: `# ${fallbackTitle}\n\nImported from \`${file.name}\`.\n\n${text}`,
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
