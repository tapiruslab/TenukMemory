import initTapirusWasm, { TapirusWasm } from '../wasm/tapirus_wasm';
import type {
  BitemporalVersionRecord,
  CdcConsumerGroup,
  CdcRecord,
  KnowledgeDocument,
  TenantFilter,
} from '../types/memory';

const TAPIR_IDB_NAME = 'tenuk_tapirus_wasm_v1';
const TAPIR_IDB_STORE = 'files';
const TAPIR_IDB_KEY = 'tenuk-memory.tapir';

let wasmInitPromise: Promise<void> | null = null;

async function ensureTapirusWasmLoaded(): Promise<void> {
  if (!wasmInitPromise) {
    wasmInitPromise = initTapirusWasm({
      module_or_path: '/wasm/tapirus_wasm_bg.wasm',
    }).then(() => undefined);
  }
  await wasmInitPromise;
}

function openTapirIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(TAPIR_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(TAPIR_IDB_STORE)) {
          db.createObjectStore(TAPIR_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbLoadTapirBytes(): Promise<Uint8Array | null> {
  const db = await openTapirIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(TAPIR_IDB_STORE, 'readonly');
      const req = tx.objectStore(TAPIR_IDB_STORE).get(TAPIR_IDB_KEY);
      req.onsuccess = () => {
        const res = req.result;
        if (res instanceof Uint8Array && res.byteLength > 0) {
          resolve(res);
        } else if (res instanceof ArrayBuffer && res.byteLength > 0) {
          resolve(new Uint8Array(res));
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSaveTapirBytes(bytes: Uint8Array): Promise<void> {
  const db = await openTapirIdb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(TAPIR_IDB_STORE, 'readwrite');
      tx.objectStore(TAPIR_IDB_STORE).put(bytes, TAPIR_IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export interface LoadedTapirState {
  version: string;
  profile: string;
  byteLength: number;
  versions: BitemporalVersionRecord[];
  cdcRecords: CdcRecord[];
  cdcGroups: Record<string, CdcConsumerGroup>;
  latestLsn: number;
}

interface RawVersionRow {
  doc_id: string;
  version: number;
  sys_from: number;
  sys_to: number;
  valid_from: number;
  valid_to: number;
  deleted: number;
  doc_json: string;
}

interface RawCdcRow {
  lsn: number;
  ts: number;
  collection: string;
  op: string;
  doc_id: string;
  department: string;
  title: string;
}

interface RawGroupRow {
  group_name: string;
  collection: string;
  last_acked_lsn: number;
  updated_at: number;
}

function rowToVersion(row: RawVersionRow): BitemporalVersionRecord {
  const doc = JSON.parse(row.doc_json) as KnowledgeDocument;
  return {
    docId: String(row.doc_id),
    version: Number(row.version),
    sysFrom: Number(row.sys_from),
    sysTo: Number(row.sys_to),
    validFrom: Number(row.valid_from),
    validTo: Number(row.valid_to),
    deleted: Number(row.deleted) === 1,
    document: doc,
  };
}

/**
 * Real Rust TapirusDB WebAssembly storage engine managing a genuine `.tapir` binary
 * database persisted in IndexedDB. Executes parameterized SQL:2011 Bitemporal & CDC
 * transactions directly inside `TapirusWasm`.
 */
export class TapirusWasmStore {
  private db: TapirusWasm | null = null;
  private versionStr = '1.3.0';
  private profileStr = 'quad';
  private lastTapirBytes = 0;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  get isReady(): boolean {
    return this.db !== null;
  }

  get engineLabel(): string {
    const kb = this.lastTapirBytes > 0 ? ` · ${Math.max(1, Math.round(this.lastTapirBytes / 1024))} KB .tapir` : '';
    return `TapirusDB v${this.versionStr} WASM (${this.profileStr}${kb})`;
  }

  private ensureSchema(db: TapirusWasm): void {
    db.execute(
      'CREATE TABLE IF NOT EXISTS tenuk_versions (doc_id TEXT NOT NULL, version INTEGER NOT NULL, department TEXT NOT NULL, sys_from INTEGER NOT NULL, sys_to INTEGER NOT NULL, valid_from INTEGER NOT NULL, valid_to INTEGER NOT NULL, deleted INTEGER NOT NULL, doc_json TEXT NOT NULL)',
    );
    db.execute(
      'CREATE TABLE IF NOT EXISTS tenuk_cdc_records (lsn INTEGER NOT NULL, ts INTEGER NOT NULL, collection TEXT NOT NULL, op TEXT NOT NULL, doc_id TEXT NOT NULL, department TEXT NOT NULL, title TEXT NOT NULL)',
    );
    db.execute(
      'CREATE TABLE IF NOT EXISTS tenuk_cdc_groups (group_name TEXT NOT NULL, collection TEXT NOT NULL, last_acked_lsn INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
    );
  }

  async open(): Promise<LoadedTapirState> {
    await ensureTapirusWasmLoaded();
    this.versionStr = TapirusWasm.version();
    this.profileStr = TapirusWasm.profile();

    const savedBytes = await idbLoadTapirBytes();
    if (savedBytes && savedBytes.byteLength > 0) {
      try {
        this.db = TapirusWasm.import_bytes(savedBytes);
        this.lastTapirBytes = savedBytes.byteLength;
      } catch {
        // Fallback to clean DB if stored bytes were corrupted
        this.db = new TapirusWasm();
      }
    } else {
      this.db = new TapirusWasm();
    }

    this.ensureSchema(this.db);
    return this.readAllFromWasm();
  }

  private readAllFromWasm(): LoadedTapirState {
    if (!this.db) {
      throw new Error('TapirusWasm database is not initialized.');
    }
    const verRows = JSON.parse(
      this.db.query_json(
        'SELECT doc_id, version, sys_from, sys_to, valid_from, valid_to, deleted, doc_json FROM tenuk_versions ORDER BY sys_from ASC, version ASC',
      ),
    ) as RawVersionRow[];
    const versions = verRows.map(rowToVersion);

    const cdcRows = JSON.parse(
      this.db.query_json(
        'SELECT lsn, ts, collection, op, doc_id, department, title FROM tenuk_cdc_records ORDER BY lsn ASC',
      ),
    ) as RawCdcRow[];
    const cdcRecords: CdcRecord[] = cdcRows.map((r) => ({
      lsn: Number(r.lsn),
      timestamp: Number(r.ts),
      collection: String(r.collection),
      op: (r.op === 'UPDATE' || r.op === 'DELETE' ? r.op : 'INSERT') as CdcRecord['op'],
      docId: String(r.doc_id),
      department: String(r.department),
      title: String(r.title),
    }));

    const latestLsn = cdcRecords.reduce((m, r) => Math.max(m, r.lsn), 0);

    const grpRows = JSON.parse(
      this.db.query_json(
        'SELECT group_name, collection, last_acked_lsn, updated_at FROM tenuk_cdc_groups',
      ),
    ) as RawGroupRow[];
    const cdcGroups: Record<string, CdcConsumerGroup> = {};
    for (const g of grpRows) {
      const acked = Number(g.last_acked_lsn);
      cdcGroups[g.group_name] = {
        group: String(g.group_name),
        collection: String(g.collection),
        lastAckedLsn: acked,
        latestLsn,
        lag: Math.max(0, latestLsn - acked),
        updatedAt: Number(g.updated_at),
      };
    }

    return {
      version: this.versionStr,
      profile: this.profileStr,
      byteLength: this.lastTapirBytes,
      versions,
      cdcRecords,
      cdcGroups,
      latestLsn,
    };
  }

  recordVersionWrite(params: {
    rec: BitemporalVersionRecord;
    closedPrevVersion?: { docId: string; version: number; sysTo: number };
    cdc: CdcRecord;
    updatedGroups?: CdcConsumerGroup[];
  }): void {
    if (!this.db) return;
    const { rec, closedPrevVersion, cdc, updatedGroups } = params;
    this.db.execute('BEGIN');
    try {
      if (closedPrevVersion) {
        this.db.execute_params(
          'UPDATE tenuk_versions SET sys_to = ? WHERE doc_id = ? AND version = ?',
          JSON.stringify([
            closedPrevVersion.sysTo,
            closedPrevVersion.docId,
            closedPrevVersion.version,
          ]),
        );
      }
      this.db.execute_params(
        'INSERT INTO tenuk_versions (doc_id, version, department, sys_from, sys_to, valid_from, valid_to, deleted, doc_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        JSON.stringify([
          rec.docId,
          rec.version,
          rec.document.department,
          rec.sysFrom,
          rec.sysTo,
          rec.validFrom,
          rec.validTo,
          rec.deleted ? 1 : 0,
          JSON.stringify(rec.document),
        ]),
      );
      this.db.execute_params(
        'INSERT INTO tenuk_cdc_records (lsn, ts, collection, op, doc_id, department, title) VALUES (?, ?, ?, ?, ?, ?, ?)',
        JSON.stringify([
          cdc.lsn,
          cdc.timestamp,
          cdc.collection,
          cdc.op,
          cdc.docId,
          cdc.department,
          cdc.title,
        ]),
      );
      if (updatedGroups) {
        for (const g of updatedGroups) {
          this.upsertGroupInTx(g);
        }
      }
      this.db.execute('COMMIT');
    } catch (err) {
      try {
        this.db.execute('ROLLBACK');
      } catch {
        // Ignore rollback failure
      }
      throw err;
    }
    this.scheduleFlush();
  }

  recordBatchInsert(versions: BitemporalVersionRecord[], cdcRecords: CdcRecord[]): void {
    if (!this.db || versions.length === 0) return;
    this.db.execute('BEGIN');
    try {
      for (let i = 0; i < versions.length; i++) {
        const rec = versions[i];
        this.db.execute_params(
          'INSERT INTO tenuk_versions (doc_id, version, department, sys_from, sys_to, valid_from, valid_to, deleted, doc_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          JSON.stringify([
            rec.docId,
            rec.version,
            rec.document.department,
            rec.sysFrom,
            rec.sysTo,
            rec.validFrom,
            rec.validTo,
            rec.deleted ? 1 : 0,
            JSON.stringify(rec.document),
          ]),
        );
      }
      for (let i = 0; i < cdcRecords.length; i++) {
        const cdc = cdcRecords[i];
        this.db.execute_params(
          'INSERT INTO tenuk_cdc_records (lsn, ts, collection, op, doc_id, department, title) VALUES (?, ?, ?, ?, ?, ?, ?)',
          JSON.stringify([
            cdc.lsn,
            cdc.timestamp,
            cdc.collection,
            cdc.op,
            cdc.docId,
            cdc.department,
            cdc.title,
          ]),
        );
      }
      this.db.execute('COMMIT');
    } catch (err) {
      try {
        this.db.execute('ROLLBACK');
      } catch {
        // Ignore rollback failure
      }
      throw err;
    }
    this.scheduleFlush();
  }

  private upsertGroupInTx(g: CdcConsumerGroup): void {
    if (!this.db) return;
    this.db.execute_params(
      'DELETE FROM tenuk_cdc_groups WHERE group_name = ?',
      JSON.stringify([g.group]),
    );
    this.db.execute_params(
      'INSERT INTO tenuk_cdc_groups (group_name, collection, last_acked_lsn, updated_at) VALUES (?, ?, ?, ?)',
      JSON.stringify([g.group, g.collection, g.lastAckedLsn, g.updatedAt]),
    );
  }

  saveConsumerGroup(g: CdcConsumerGroup): void {
    if (!this.db) return;
    this.db.execute('BEGIN');
    try {
      this.upsertGroupInTx(g);
      this.db.execute('COMMIT');
    } catch {
      try {
        this.db.execute('ROLLBACK');
      } catch {
        // Ignore
      }
    }
    this.scheduleFlush();
  }

  /**
   * Executes a real parameterized SQL:2011 Bitemporal slice query directly inside Rust TapirusWasm.
   */
  queryBitemporalSql(params: {
    sysTs: number | null;
    validTs: number | null;
    infinityMs: number;
    includeDeleted: boolean;
    tenant: TenantFilter;
  }): BitemporalVersionRecord[] {
    if (!this.db) return [];
    const clauses: string[] = [];
    const args: unknown[] = [];

    if (!params.includeDeleted) {
      clauses.push('deleted = 0');
    }
    if (params.tenant !== 'all') {
      clauses.push('department = ?');
      args.push(params.tenant);
    }
    if (params.sysTs !== null) {
      clauses.push('sys_from <= ? AND sys_to > ?');
      args.push(params.sysTs, params.sysTs);
    } else if (params.validTs === null) {
      clauses.push('sys_to >= ?');
      args.push(params.infinityMs);
    }
    if (params.validTs !== null) {
      clauses.push('valid_from <= ? AND valid_to >= ?');
      args.push(params.validTs, params.validTs);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const sql = `SELECT doc_id, version, sys_from, sys_to, valid_from, valid_to, deleted, doc_json FROM tenuk_versions ${whereSql}`;
    const raw =
      args.length > 0
        ? this.db.query_params_json(sql, JSON.stringify(args))
        : this.db.query_json(sql);
    const rows = JSON.parse(raw) as RawVersionRow[];
    return rows.map(rowToVersion);
  }

  async replaceAll(
    versions: BitemporalVersionRecord[],
    cdcRecords: CdcRecord[],
    cdcGroups: CdcConsumerGroup[],
  ): Promise<void> {
    if (!this.db) return;
    // Recreate clean TapirusWasm DB so .tapir binary stays compact after resets/imports
    this.db.free();
    this.db = new TapirusWasm();
    this.ensureSchema(this.db);

    this.db.execute('BEGIN');
    try {
      for (const rec of versions) {
        this.db.execute_params(
          'INSERT INTO tenuk_versions (doc_id, version, department, sys_from, sys_to, valid_from, valid_to, deleted, doc_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          JSON.stringify([
            rec.docId,
            rec.version,
            rec.document.department,
            rec.sysFrom,
            rec.sysTo,
            rec.validFrom,
            rec.validTo,
            rec.deleted ? 1 : 0,
            JSON.stringify(rec.document),
          ]),
        );
      }
      for (const cdc of cdcRecords.slice(-1500)) {
        this.db.execute_params(
          'INSERT INTO tenuk_cdc_records (lsn, ts, collection, op, doc_id, department, title) VALUES (?, ?, ?, ?, ?, ?, ?)',
          JSON.stringify([
            cdc.lsn,
            cdc.timestamp,
            cdc.collection,
            cdc.op,
            cdc.docId,
            cdc.department,
            cdc.title,
          ]),
        );
      }
      for (const g of cdcGroups) {
        this.upsertGroupInTx(g);
      }
      this.db.execute('COMMIT');
    } catch (err) {
      try {
        this.db.execute('ROLLBACK');
      } catch {
        // Ignore
      }
      throw err;
    }
    await this.flushNow();
  }

  scheduleFlush(): void {
    if (this.flushTimer !== null) clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flushNow();
    }, 180);
  }

  async flushNow(): Promise<Uint8Array | null> {
    if (!this.db) return null;
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    const bytes = this.db.export_bytes();
    this.lastTapirBytes = bytes.byteLength;
    await idbSaveTapirBytes(bytes);
    return bytes;
  }

  async exportTapirBinary(): Promise<Uint8Array> {
    const bytes = await this.flushNow();
    if (!bytes) throw new Error('TapirusDB WASM engine is not active.');
    return bytes;
  }

  async importTapirBinary(bytes: Uint8Array): Promise<LoadedTapirState> {
    await ensureTapirusWasmLoaded();
    const nextDb = TapirusWasm.import_bytes(bytes);
    this.ensureSchema(nextDb);
    if (this.db) this.db.free();
    this.db = nextDb;
    this.lastTapirBytes = bytes.byteLength;
    await idbSaveTapirBytes(bytes);
    return this.readAllFromWasm();
  }
}
