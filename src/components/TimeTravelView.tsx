import React, { useEffect, useState } from 'react';
import { ClockCounterClockwise, Code, GitDiff } from '@phosphor-icons/react';
import type { BitemporalVersionRecord, EngineSettings, MemoryEngine } from '../types/memory';

interface TimeTravelViewProps {
  engine: MemoryEngine;
  settings: EngineSettings;
}

export const TimeTravelView: React.FC<TimeTravelViewProps> = ({ engine, settings }) => {
  const [sysDate, setSysDate] = useState('2025-06-01');
  const [validDate, setValidDate] = useState('2025-06-01');
  const [useSystemFilter, setUseSystemFilter] = useState(true);
  const [useValidFilter, setUseValidFilter] = useState(true);
  const [includeDeleted, setIncludeDeleted] = useState(true);

  const [versions, setVersions] = useState<BitemporalVersionRecord[]>([]);
  const [visibleCount, setVisibleCount] = useState(60);
  const [sqlPreview, setSqlPreview] = useState('');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [fullChain, setFullChain] = useState<BitemporalVersionRecord[]>([]);

  const executeSlice = async (
    sDate = sysDate,
    vDate = validDate,
    useSys = useSystemFilter,
    useVal = useValidFilter,
  ) => {
    const res = await engine.queryBitemporal({
      systemTimeAsOf: useSys ? sDate : undefined,
      validTimeAsOf: useVal ? vDate : undefined,
      includeDeleted,
      tenant: settings.tenant,
    });
    setVersions(res.versions);
    setSqlPreview(res.sqlPreview);
    setElapsedMs(res.elapsedMs);
    if (res.versions[0]) {
      const targetId = selectedDocId && res.versions.some((v) => v.docId === selectedDocId)
        ? selectedDocId
        : res.versions[0].docId;
      setSelectedDocId(targetId);
      setFullChain(await engine.getHistory(targetId));
    } else {
      setFullChain([]);
    }
  };

  useEffect(() => {
    void executeSlice();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, settings.tenant]);

  const applyPreset = (s: string, v: string, useSys: boolean, useVal: boolean) => {
    setSysDate(s);
    setValidDate(v);
    setUseSystemFilter(useSys);
    setUseValidFilter(useVal);
    void executeSlice(s, v, useSys, useVal);
  };

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900 tracking-tight flex items-center gap-2">
              <ClockCounterClockwise size={20} className="text-teal-600" />
              SQL:2011 Bitemporal Audit & Time-Travel
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Query any 2-dimensional slice across <strong>System Time</strong> (what the database
              knew) and <strong>Valid Time</strong> (when the policy was legally effective).
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => applyPreset('2025-06-01', '2025-06-01', true, true)}
              className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer"
            >
              Audit FY2025 (Jun 2025)
            </button>
            <button
              type="button"
              onClick={() => applyPreset('2026-08-01', '2026-08-01', true, true)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              Current FY2026 (Aug 2026)
            </button>
            <button
              type="button"
              onClick={() => applyPreset(sysDate, validDate, false, false)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              All Current Rows
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-4 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 mb-1.5">
              <input
                type="checkbox"
                checked={useSystemFilter}
                onChange={(e) => setUseSystemFilter(e.target.checked)}
                className="accent-teal-600"
              />
              FOR SYSTEM_TIME AS OF
            </label>
            <input
              type="date"
              disabled={!useSystemFilter}
              value={sysDate}
              onChange={(e) => setSysDate(e.target.value)}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs disabled:opacity-50"
            />
          </div>

          <div className="md:col-span-4 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 mb-1.5">
              <input
                type="checkbox"
                checked={useValidFilter}
                onChange={(e) => setUseValidFilter(e.target.checked)}
                className="accent-teal-600"
              />
              FOR VALID_TIME AS OF
            </label>
            <input
              type="date"
              disabled={!useValidFilter}
              value={validDate}
              onChange={(e) => setValidDate(e.target.value)}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs disabled:opacity-50"
            />
          </div>

          <div className="md:col-span-4 flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={includeDeleted}
                onChange={(e) => setIncludeDeleted(e.target.checked)}
                className="accent-teal-600"
              />
              Show tombstones
            </label>
            <button
              type="button"
              onClick={() => void executeSlice()}
              className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
            >
              Run Temporal Query
            </button>
          </div>
        </div>

        {/* SQL:2011 Preview */}
        <div className="rounded-lg border border-slate-800 bg-slate-900 p-3.5 text-slate-100">
          <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1.5">
            <span className="inline-flex items-center gap-1.5 font-mono">
              <Code size={14} className="text-teal-400" />
              SQL:2011 Equivalent Query
            </span>
            <span className="font-mono text-teal-400 tabular-nums">
              {versions.length} rows in {elapsedMs} ms
            </span>
          </div>
          <pre className="font-mono text-xs text-teal-200 whitespace-pre-wrap leading-relaxed">
            {sqlPreview}
          </pre>
        </div>
      </section>

      {/* Results & Immutable Version Diff */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-slate-100 text-xs font-bold uppercase tracking-wider text-slate-500">
            Matched Slice Snapshot ({versions.length})
          </div>
          <div className="divide-y divide-slate-100 max-h-[520px] overflow-y-auto">
            {versions.slice(0, visibleCount).map((ver) => {
              const active = ver.docId === selectedDocId;
              return (
                <button
                  key={`${ver.docId}-${ver.version}`}
                  type="button"
                  onClick={async () => {
                    setSelectedDocId(ver.docId);
                    setFullChain(await engine.getHistory(ver.docId));
                  }}
                  className={`w-full text-left p-3.5 transition-colors cursor-pointer ${
                    active ? 'bg-teal-50/70 border-l-2 border-l-teal-600' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between font-mono text-[10.5px]">
                    <span className="font-semibold text-teal-700 uppercase">
                      {ver.document.department} · v{ver.version}
                    </span>
                    <span className="text-slate-400">
                      valid {ver.document.validFrom} → {ver.document.validTo}
                    </span>
                  </div>
                  <div className="mt-1 text-sm font-semibold text-slate-900">
                    {ver.document.title}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 line-clamp-2">
                    {ver.document.summary}
                  </div>
                </button>
              );
            })}
            {versions.length > visibleCount && (
              <button
                type="button"
                onClick={() => setVisibleCount((n) => n + 80)}
                className="w-full py-2.5 text-center text-xs font-semibold text-teal-700 hover:bg-teal-50/70 transition-colors cursor-pointer"
              >
                Show 80 more ({versions.length - visibleCount} remaining)
              </button>
            )}
            {versions.length === 0 && (
              <div className="p-6 text-center text-xs text-slate-500">
                No document versions existed in this 2D temporal slice.
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <GitDiff size={17} className="text-teal-600" />
              <span>
                Immutable Version History {selectedDocId ? `(${selectedDocId})` : ''}
              </span>
            </div>
            <span className="font-mono text-xs text-slate-500">
              {fullChain.length} recorded version(s)
            </span>
          </div>

          {fullChain.length > 0 ? (
            <div className="space-y-4">
              {fullChain.map((ver) => (
                <div
                  key={`${ver.docId}-v${ver.version}`}
                  className={`rounded-lg border p-4 ${
                    ver.deleted
                      ? 'border-rose-200 bg-rose-50/40'
                      : 'border-slate-200 bg-slate-50/50'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-200/70 font-mono text-[11px]">
                    <span className="font-bold text-teal-800">
                      Version v{ver.version} {ver.deleted ? '(DELETED TOMBSTONE)' : ''}
                    </span>
                    <span className="text-slate-500">
                      SYS: {new Date(ver.sysFrom).toISOString().slice(0, 10)} · VALID:{' '}
                      {ver.document.validFrom} → {ver.document.validTo}
                    </span>
                  </div>
                  <pre className="whitespace-pre-wrap font-mono text-xs text-slate-700 leading-relaxed max-h-60 overflow-y-auto">
                    {ver.document.content}
                  </pre>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-10 text-center text-xs text-slate-500">
              Select any document on the left to inspect all historical versions side by side.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
