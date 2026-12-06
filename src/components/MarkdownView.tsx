import React from 'react';

interface MarkdownViewProps {
  content: string;
  onCitationClick?: (index: number) => void;
}

function renderInline(
  text: string,
  onCitationClick?: (index: number) => void,
): React.ReactNode[] {
  // Tokenize bold (**x**), inline code (`x`), citations ([1]), mentions (@x), tags (#x)
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[\d+\])/g;
  const parts = text.split(pattern);

  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[0.82em] text-slate-800 border border-slate-200"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (/^\[\d+\]$/.test(part)) {
      const num = Number(part.slice(1, -1));
      return (
        <button
          key={idx}
          type="button"
          onClick={() => onCitationClick?.(num - 1)}
          className="mx-0.5 inline-flex items-center rounded bg-teal-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-teal-800 border border-teal-200 hover:bg-teal-100 transition-colors cursor-pointer"
          title={`Inspect source [${num}]`}
        >
          {part}
        </button>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const MarkdownView: React.FC<MarkdownViewProps> = ({ content, onCitationClick }) => {
  const lines = content.split('\n');
  const elements: React.ReactNode[] = [];
  let listBuffer: React.ReactNode[] = [];
  let tableBuffer: string[][] = [];

  const flushList = (key: string) => {
    if (listBuffer.length > 0) {
      elements.push(
        <ul key={key} className="my-2.5 space-y-1.5 pl-4 list-disc marker:text-teal-600">
          {listBuffer}
        </ul>,
      );
      listBuffer = [];
    }
  };

  const flushTable = (key: string) => {
    if (tableBuffer.length > 0) {
      const [header, ...rows] = tableBuffer;
      elements.push(
        <div key={key} className="my-3 overflow-x-auto rounded-lg border border-slate-200">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50">
              <tr>
                {header.map((cell, ci) => (
                  <th
                    key={ci}
                    className="px-3 py-2 text-left font-semibold text-slate-700 whitespace-nowrap"
                  >
                    {renderInline(cell, onCitationClick)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {rows.map((row, ri) => (
                <tr key={ri} className="hover:bg-slate-50/70">
                  {header.map((_, ci) => (
                    <td key={ci} className="px-3 py-2 text-slate-700">
                      {renderInline(row[ci] ?? '', onCitationClick)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      tableBuffer = [];
    }
  };

  lines.forEach((rawLine, i) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(`list-${i}`);
      flushTable(`table-${i}`);
      return;
    }

    if (line.startsWith('|') && line.endsWith('|') && line.includes('|')) {
      flushList(`list-${i}`);
      const cells = line
        .slice(1, -1)
        .split('|')
        .map((c) => c.trim());
      // Skip separator row like | --- | :---: |
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) {
        return;
      }
      tableBuffer.push(cells);
      return;
    }

    flushTable(`table-${i}`);

    if (line.startsWith('### ')) {
      flushList(`list-${i}`);
      elements.push(
        <h3 key={i} className="mt-4 mb-1.5 text-sm font-semibold text-slate-900 tracking-tight">
          {renderInline(line.slice(4), onCitationClick)}
        </h3>,
      );
      return;
    }

    if (line.startsWith('## ')) {
      flushList(`list-${i}`);
      elements.push(
        <h2 key={i} className="mt-4 mb-2 text-base font-semibold text-slate-900 tracking-tight">
          {renderInline(line.slice(3), onCitationClick)}
        </h2>,
      );
      return;
    }

    if (line.startsWith('# ')) {
      flushList(`list-${i}`);
      elements.push(
        <h1 key={i} className="mt-2 mb-2 text-lg font-bold text-slate-900 tracking-tight">
          {renderInline(line.slice(2), onCitationClick)}
        </h1>,
      );
      return;
    }

    if (line.startsWith('- ') || /^\d+\.\s/.test(line)) {
      const cleaned = line.replace(/^(-|\d+\.)\s+/, '');
      listBuffer.push(
        <li key={i} className="text-sm leading-relaxed text-slate-700">
          {renderInline(cleaned, onCitationClick)}
        </li>,
      );
      return;
    }

    flushList(`list-${i}`);
    elements.push(
      <p key={i} className="my-2 text-sm leading-relaxed text-slate-700">
        {renderInline(line, onCitationClick)}
      </p>,
    );
  });

  flushList('list-end');
  flushTable('table-end');

  return <div className="space-y-0.5">{elements}</div>;
};
