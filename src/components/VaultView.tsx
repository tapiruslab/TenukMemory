import React, { useEffect, useState } from 'react';
import {
  ClockCounterClockwise,
  FloppyDisk,
  MagnifyingGlass,
  Plus,
  Trash,
  UploadSimple,
} from '@phosphor-icons/react';
import { parseUploadedFile } from '../engine/fileImporter';
import type {
  BitemporalVersionRecord,
  DepartmentId,
  DocCategory,
  EngineSettings,
  KnowledgeDocument,
  MemoryEngine,
  WorkspaceOption,
} from '../types/memory';
import { MarkdownView } from './MarkdownView';

interface VaultViewProps {
  engine: MemoryEngine;
  settings: EngineSettings;
  workspaces: WorkspaceOption[];
  onCreateWorkspace: (label: string) => string | null;
  initialDocId?: string | null;
  onDataChanged: () => void;
}

const CATEGORIES: DocCategory[] = ['Policy', 'Architecture', 'Runbook', 'Decision', 'Meeting'];

export const VaultView: React.FC<VaultViewProps> = ({
  engine,
  settings,
  workspaces,
  onCreateWorkspace,
  initialDocId,
  onDataChanged,
}) => {
  const [docs, setDocs] = useState<KnowledgeDocument[]>([]);
  const [filterText, setFilterText] = useState('');
  const [visibleCount, setVisibleCount] = useState(60);
  const [selectedId, setSelectedId] = useState<string | null>(initialDocId ?? null);
  const [editing, setEditing] = useState(false);
  const [history, setHistory] = useState<BitemporalVersionRecord[]>([]);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Form state
  const [formId, setFormId] = useState<string | undefined>(undefined);
  const [title, setTitle] = useState('');
  const [department, setDepartment] = useState<DepartmentId>(
    workspaces[0]?.id ?? 'engineering',
  );
  const [newDeptName, setNewDeptName] = useState('');
  const [category, setCategory] = useState<DocCategory>('Policy');
  const [author, setAuthor] = useState('Ahmad Faiz');
  const [tagsText, setTagsText] = useState('');
  const [validFrom, setValidFrom] = useState(new Date().toISOString().slice(0, 10));
  const [validTo, setValidTo] = useState('9999-12-31');
  const [content, setContent] = useState('');

  const refresh = async (selectAfter?: string | null) => {
    const list = await engine.listDocuments(settings.tenant);
    setDocs(list);
    const target = selectAfter !== undefined ? selectAfter : selectedId ?? list[0]?.id ?? null;
    if (target && list.some((d) => d.id === target)) {
      setSelectedId(target);
      const hist = await engine.getHistory(target);
      setHistory(hist);
    } else if (list[0]) {
      setSelectedId(list[0].id);
      setHistory(await engine.getHistory(list[0].id));
    } else {
      setSelectedId(null);
      setHistory([]);
    }
  };

  useEffect(() => {
    void refresh(initialDocId ?? undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, settings.tenant, initialDocId]);

  const activeDoc = docs.find((d) => d.id === selectedId) ?? null;

  const startNewDoc = () => {
    setFormId(undefined);
    setTitle('');
    setDepartment(settings.tenant === 'all' ? 'engineering' : settings.tenant);
    setCategory('Policy');
    setAuthor('Ahmad Faiz');
    setTagsText('sop, internal');
    setValidFrom(new Date().toISOString().slice(0, 10));
    setValidTo('9999-12-31');
    setContent(
      `# New Knowledge Document\n\nOwned by @Ahmad.Faiz under #ProjectTenuk governing SYS:TapisaurusDB.\n\n## Key Points\n- Write clear policy rules, architecture decisions, or runbook steps.\n- Link related docs with [[adr-014-graphrag]] to enrich the Knowledge Graph.`,
    );
    setEditing(true);
    setStatusMsg(null);
  };

  const startEditDoc = (doc: KnowledgeDocument) => {
    setFormId(doc.id);
    setTitle(doc.title);
    setDepartment(doc.department);
    setCategory(doc.category);
    setAuthor(doc.author);
    setTagsText(doc.tags.join(', '));
    setValidFrom(doc.validFrom);
    setValidTo(doc.validTo);
    setContent(doc.content);
    setEditing(true);
    setStatusMsg(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const saved = await engine.upsertDocument({
        id: formId,
        title,
        department,
        category,
        author,
        tags: tagsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        validFrom,
        validTo,
        content,
      });
      setEditing(false);
      setStatusMsg(
        `Saved version v${saved.version} to Bitemporal Store, Vector Index, Knowledge Graph & CDC log.`,
      );
      onDataChanged();
      await refresh(saved.docId);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (doc: KnowledgeDocument) => {
    await engine.deleteDocument(doc.id);
    setStatusMsg(`Logical Bitemporal tombstone recorded for '${doc.id}' (audit trail preserved).`);
    onDataChanged();
    await refresh(null);
  };

  const handleFilesUpload = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((f) =>
      /\.(md|markdown|txt|pdf|csv|json)$/i.test(f.name),
    );
    if (files.length === 0) {
      setStatusMsg('Supported formats: .md, .txt, .pdf, .csv, .json');
      return;
    }
    setUploading(true);
    setStatusMsg(null);
    let lastDocId: string | null = null;
    const warnings: string[] = [];
    try {
      const targetDept: DepartmentId =
        settings.tenant === 'all' ? (workspaces[0]?.id ?? 'engineering') : settings.tenant;
      for (const file of files) {
        const parsed = await parseUploadedFile(file, targetDept, 'Policy');
        if (parsed.warning) warnings.push(`${file.name}: ${parsed.warning}`);
        const saved = await engine.upsertDocument(parsed.input);
        lastDocId = saved.docId;
      }
      onDataChanged();
      await refresh(lastDocId);
      setStatusMsg(
        `Imported & indexed ${files.length} file(s) into Bitemporal Store, Vector Index, Knowledge Graph & CDC log.${warnings.length ? ` Note: ${warnings[0]}` : ''}`,
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'File import failed.');
    } finally {
      setUploading(false);
      setDragActive(false);
    }
  };

  const visibleDocs = docs.filter((d) => {
    if (!filterText.trim()) return true;
    const q = filterText.toLowerCase();
    return (
      d.title.toLowerCase().includes(q) ||
      d.id.toLowerCase().includes(q) ||
      d.tags.some((t) => t.toLowerCase().includes(q)) ||
      d.department.toLowerCase().includes(q)
    );
  });

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left 4 cols: Document List */}
      <div className="lg:col-span-4 rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs">
        <div className="p-3.5 border-b border-slate-100 space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Knowledge Vault ({docs.length})</h2>
            <button
              type="button"
              onClick={startNewDoc}
              className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer"
            >
              <Plus size={14} weight="bold" />
              New Doc
            </button>
          </div>
          <div className="relative">
            <MagnifyingGlass
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Filter documents or tags..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-800 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
          </div>
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              if (e.dataTransfer.files?.length) void handleFilesUpload(e.dataTransfer.files);
            }}
            className={`flex items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-2 text-[11px] font-medium transition-colors cursor-pointer ${
              dragActive
                ? 'border-teal-600 bg-teal-50 text-teal-900'
                : 'border-slate-300 bg-slate-50/70 text-slate-600 hover:border-teal-500 hover:bg-teal-50/40'
            }`}
          >
            <UploadSimple size={15} className="text-teal-600 shrink-0" />
            <span>
              {uploading
                ? 'Indexing uploaded files...'
                : `Drop or Upload .md, .txt, .pdf${
                    settings.tenant !== 'all'
                      ? ` → ${workspaces.find((w) => w.id === settings.tenant)?.label ?? settings.tenant}`
                      : ''
                  }`}
            </span>
            <input
              type="file"
              multiple
              accept=".md,.markdown,.txt,.pdf,.csv,.json"
              onChange={(e) => {
                if (e.target.files?.length) void handleFilesUpload(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
          </label>
        </div>

        <div className="divide-y divide-slate-100 max-h-[640px] overflow-y-auto">
          {visibleDocs.slice(0, visibleCount).map((doc) => {
            const active = doc.id === selectedId && !editing;
            return (
              <button
                key={doc.id}
                type="button"
                onClick={async () => {
                  setEditing(false);
                  setSelectedId(doc.id);
                  setStatusMsg(null);
                  setHistory(await engine.getHistory(doc.id));
                }}
                className={`w-full text-left p-3.5 transition-colors cursor-pointer ${
                  active ? 'bg-teal-50/70 border-l-2 border-l-teal-600' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-wide text-teal-700 font-semibold">
                    {doc.department} · {doc.category}
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">v{doc.version}</span>
                </div>
                <div className="mt-1 text-sm font-semibold text-slate-900 line-clamp-1">
                  {doc.title}
                </div>
                <div className="mt-1 text-xs text-slate-500 line-clamp-2">{doc.summary}</div>
              </button>
            );
          })}
          {visibleDocs.length > visibleCount && (
            <button
              type="button"
              onClick={() => setVisibleCount((n) => n + 80)}
              className="w-full py-2.5 text-center text-xs font-semibold text-teal-700 hover:bg-teal-50/70 transition-colors cursor-pointer"
            >
              Show 80 more ({visibleDocs.length - visibleCount} remaining)
            </button>
          )}
          {visibleDocs.length === 0 && (
            <div className="p-6 text-center text-xs text-slate-500">
              No documents match your filter.
            </div>
          )}
        </div>
      </div>

      {/* Right 8 cols: Viewer or Editor */}
      <div className="lg:col-span-8 space-y-4">
        {statusMsg && (
          <div className="rounded-lg border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs font-medium text-teal-900">
            {statusMsg}
          </div>
        )}

        {editing ? (
          <form
            onSubmit={handleSave}
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {formId ? `New Bitemporal Revision (${formId})` : 'Create Knowledge Document'}
                </h2>
                <p className="text-xs text-slate-500">
                  Use <code className="font-mono">@Name</code>,{' '}
                  <code className="font-mono">#Project</code>,{' '}
                  <code className="font-mono">SYS:System</code>, and{' '}
                  <code className="font-mono">[[doc-id]]</code> to auto-link the Knowledge Graph.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                Cancel
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Title</label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                  placeholder="e.g. Corporate Travel & Expense Policy"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Workspace / Department (RLS Tenant)
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    {workspaces.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.label}
                      </option>
                    ))}
                  </select>
                  <input
                    value={newDeptName}
                    onChange={(e) => setNewDeptName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newDeptName.trim()) {
                        e.preventDefault();
                        const created = onCreateWorkspace(newDeptName);
                        if (created) {
                          setDepartment(created);
                          setNewDeptName('');
                        }
                      }
                    }}
                    placeholder="+ New..."
                    title="Type a new workspace name and press Enter"
                    className="w-28 rounded-lg border border-slate-300 px-2.5 py-2 text-xs focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as DocCategory)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Author</label>
                <input
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tags (comma-separated)
                </label>
                <input
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Business Valid From (SQL:2011)
                </label>
                <input
                  type="date"
                  value={validFrom}
                  onChange={(e) => setValidFrom(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Business Valid To (9999-12-31 = Open)
                </label>
                <input
                  value={validTo}
                  onChange={(e) => setValidTo(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Markdown Content
              </label>
              <textarea
                required
                rows={12}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                className="w-full rounded-lg border border-slate-300 p-3 font-mono text-xs leading-relaxed text-slate-800 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50 cursor-pointer"
              >
                <FloppyDisk size={15} weight="bold" />
                {saving ? 'Indexing...' : 'Commit Version & Index'}
              </button>
            </div>
          </form>
        ) : activeDoc ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-500">
                  <span className="rounded bg-teal-50 border border-teal-200 px-2 py-0.5 font-semibold text-teal-800 uppercase">
                    {activeDoc.department}
                  </span>
                  <span>{activeDoc.category}</span>
                  <span>·</span>
                  <span>id: {activeDoc.id}</span>
                  <span>·</span>
                  <span className="font-semibold text-slate-800">v{activeDoc.version}</span>
                </div>
                <h1 className="mt-1.5 text-xl font-bold text-slate-900 tracking-tight">
                  {activeDoc.title}
                </h1>
                <div className="mt-1 text-xs text-slate-500">
                  Author: <strong className="text-slate-700">{activeDoc.author}</strong> · Valid{' '}
                  <span className="font-mono text-slate-700">
                    {activeDoc.validFrom} → {activeDoc.validTo}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => startEditDoc(activeDoc)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Edit / New Revision
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(activeDoc)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                  title="Logical Bitemporal Delete (writes audit tombstone)"
                >
                  <Trash size={14} />
                </button>
              </div>
            </div>

            <MarkdownView content={activeDoc.content} />

            {/* Version Audit Strip */}
            <div className="pt-4 border-t border-slate-100">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-2">
                <ClockCounterClockwise size={15} className="text-teal-600" />
                <span>Immutable Bitemporal Version Chain ({history.length} versions)</span>
              </div>
              <div className="space-y-1.5">
                {history.map((ver) => (
                  <div
                    key={`${ver.docId}-${ver.version}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 font-mono text-[11px]"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-teal-700">v{ver.version}</span>
                      <span className="text-slate-600">
                        SYS: {new Date(ver.sysFrom).toISOString().slice(0, 10)}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-600">
                        VALID: {ver.document.validFrom} → {ver.document.validTo}
                      </span>
                    </div>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        ver.deleted
                          ? 'bg-rose-100 text-rose-800'
                          : ver.version === activeDoc.version
                            ? 'bg-teal-100 text-teal-800'
                            : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {ver.deleted ? 'TOMBSTONE' : ver.version === activeDoc.version ? 'CURRENT' : 'HISTORICAL'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
            Select a document from the Knowledge Vault or click <strong>New Doc</strong> to create one.
          </div>
        )}
      </div>
    </div>
  );
};
