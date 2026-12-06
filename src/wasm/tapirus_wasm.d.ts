/* tslint:disable */
/* eslint-disable */

/**
 * Origin Private File System (`FileSystemSyncAccessHandle`) Zero-Copy 4KB Pager for `TapirusWasm`.
 *
 * Streams and caches only active `4,096`-byte `.tapir` pages inside a bounded LRU table so
 * multi-gigabyte databases can be queried and decrypted on demand inside a Browser Web Worker
 * without loading the entire file into the `wasm32` heap.
 */
export class OpfsSyncPager {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Maximum number of 4KB pages allowed in the bounded LRU cache.
     */
    cache_capacity_pages(): number;
    /**
     * Total 4KB page hits served from the bounded LRU cache.
     */
    cache_hits(): number;
    /**
     * Clear dirty page markers after `FileSystemSyncAccessHandle.flush()` completes.
     */
    clear_dirty_flags(): void;
    /**
     * Return sorted list of dirty 1-indexed `PageId`s waiting to be flushed to OPFS.
     */
    dirty_page_ids(): Uint32Array;
    /**
     * Initialize an `OpfsSyncPager` for a `.tapir` file of `total_size_bytes` with a bounded
     * in-memory cache of `cache_capacity_pages` 4KB pages (e.g., `256` pages = `1 MB` max RAM).
     */
    constructor(total_size_bytes: bigint, cache_capacity_pages: number);
    /**
     * Total 4KB page reads pulled from the underlying OPFS sync handle.
     */
    opfs_page_reads(): number;
    /**
     * Total 4KB page writes recorded on the OPFS sync handle.
     */
    opfs_page_writes(): number;
    /**
     * Return the 0-based byte offset for a 1-indexed 4KB `page_id` (`(page_id - 1) * 4096`).
     */
    page_byte_offset(page_id: number): bigint;
    /**
     * Read a `4,096`-byte page by 1-indexed `page_id` from the bounded LRU cache.
     */
    read_page_4kb(page_id: number): Uint8Array;
    /**
     * Current number of 4KB pages resident in WASM linear memory.
     */
    resident_page_count(): number;
    /**
     * Stage a `4,096`-byte page read via `FileSystemSyncAccessHandle.read(buf, { at: offset })`
     * into the bounded 4KB LRU cache.
     */
    stage_page_4kb(page_id: number, page_bytes: Uint8Array | number[]): void;
    /**
     * Write a byte slice at `offset` into 4KB page slots and mark affected pages dirty.
     */
    write_range(offset: bigint, data: Uint8Array | number[]): void;
}

/**
 * In-memory WebAssembly database connection
 */
export class TapirusWasm {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Execute a non-query SQL command (CREATE, INSERT, UPDATE, DELETE, BEGIN, COMMIT, etc.)
     */
    execute(sql: string): number;
    /**
     * Execute SQL with typed parameters, including vectors, blobs and exact integers.
     */
    execute_params(sql: string, params_json: string): number;
    /**
     * Export the entire database state as raw binary bytes (.tapir format).
     * Used by browser applications to persist database state into OPFS or trigger a file download.
     */
    export_bytes(): Uint8Array;
    /**
     * Delete a persisted source, propagating storage errors.
     */
    forget_memory(id: bigint): boolean;
    /**
     * Mount a `TapirusWasm` database backed by an on-demand 4KB `OpfsSyncPager`
     * (`FileSystemSyncAccessHandle` in a Browser Web Worker), supporting optional
     * ChaCha20-Poly1305 page-level decryption without copying the whole file into WASM RAM.
     */
    static from_opfs_pager(pager: OpfsSyncPager, passphrase?: string | null): TapirusWasm;
    /**
     * Execute GraphRAG query with micro-hop traversal and RRF fusion in WASM
     */
    graph_rag_query_json(query: string, top_seeds: number, max_hops: number, limit: number): string;
    /**
     * Import and mount a database directly from raw binary bytes (.tapir format).
     * Used by browser applications to restore database state from OPFS, IndexedDB, or user file picker.
     */
    static import_bytes(data: Uint8Array | number[]): TapirusWasm;
    /**
     * Import a native snapshot with admission limits applied before source loading.
     */
    static import_bytes_with_memory_config(data: Uint8Array | number[], config_json: string): TapirusWasm;
    /**
     * Import and mount an encrypted database from raw binary bytes with passphrase.
     */
    static import_encrypted_bytes(data: Uint8Array | number[], passphrase: string): TapirusWasm;
    /**
     * Return `true` when page-level ChaCha20-Poly1305 encryption is active.
     */
    is_encrypted(): boolean;
    /**
     * Whether an explicit SQL transaction is active (not yet exportable).
     */
    is_in_transaction(): boolean;
    /**
     * Recall memories via hybrid BM25 + Recency scoring in WASM
     */
    memory_recall_json(query: string, limit: number): string;
    /**
     * Recall memories via Reciprocal Rank Fusion (RRF) in WASM
     */
    memory_recall_rrf_json(query: string, limit: number, rrf_k: number): string;
    /**
     * Store a memory in WASM environment (AI Agent Memory)
     */
    memory_remember(content: string, importance: number, tags_csv: string): bigint;
    /**
     * Source lifecycle, configuration, retrieval diagnostics and storage health.
     */
    memory_request_json(operation: string, payload: string): string;
    /**
     * Create a new in-memory TapirusDB database instance in WebAssembly
     */
    constructor();
    /**
     * Create a new encrypted in-memory TapirusDB instance in WebAssembly using ChaCha20-Poly1305.
     * `export_bytes()` produces an encrypted `.tapir` snapshot ready for OPFS/IndexedDB persistence.
     */
    static new_encrypted(passphrase: string): TapirusWasm;
    /**
     * Return the active WASM build profile (`"quad"` or `"lite"`).
     */
    static profile(): string;
    /**
     * Execute a SQL query and return rows as a JSON string
     */
    query_json(sql: string): string;
    /**
     * Return plain JSON row objects for parameterized SQL.
     */
    query_params_json(sql: string, params_json: string): string;
    /**
     * Quantize a high-dimensional vector using RaBitQ 1-bit or 2-bit quantization in WebAssembly.
     * Returns JSON containing bits, norm, dimensions, and compression ratio.
     */
    rabitq_quantize_json(vector_json: string, num_bits: number): string;
    /**
     * Convenient 1-line memory recall in WASM (returns JSON string)
     */
    recall_json(query: string, limit: number): string;
    /**
     * Return prompt-ready context string formatted for LLM prompts in WASM
     */
    recall_prompt(query: string, limit: number): string;
    /**
     * Convenient 1-line memory storage in WASM
     */
    remember(content: string): bigint;
    /**
     * Read the actual engine catalog for browser schema navigation.
     */
    schema_json(): string;
    /**
     * Hybrid retrieval with source IDs/text and separate lexical and vector scores.
     */
    search_memories_json(search_json: string): string;
    /**
     * Persist a document with an optional external model embedding and namespace/session.
     */
    store_memory_json(document_json: string): bigint;
    /**
     * Classify text using the TAP heuristic engine in WASM.
     */
    tap_classify(text: string, candidates_csv: string): string;
    /**
     * Verify hypothesis against premise using TAP NLI in WASM
     */
    tap_verify(premise: string, hypothesis: string): string;
    /**
     * Return engine version string
     */
    static version(): string;
}

/**
 * Forward Rust panic details to the host console instead of an opaque WASM trap.
 */
export function initialize_runtime(): void;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_opfssyncpager_free: (a: number, b: number) => void;
    readonly __wbg_tapiruswasm_free: (a: number, b: number) => void;
    readonly initialize_runtime: () => void;
    readonly opfssyncpager_cache_capacity_pages: (a: number) => number;
    readonly opfssyncpager_cache_hits: (a: number) => number;
    readonly opfssyncpager_clear_dirty_flags: (a: number) => void;
    readonly opfssyncpager_dirty_page_ids: (a: number, b: number) => void;
    readonly opfssyncpager_new: (a: bigint, b: number) => number;
    readonly opfssyncpager_opfs_page_reads: (a: number) => number;
    readonly opfssyncpager_opfs_page_writes: (a: number) => number;
    readonly opfssyncpager_page_byte_offset: (a: number, b: number) => bigint;
    readonly opfssyncpager_read_page_4kb: (a: number, b: number, c: number) => void;
    readonly opfssyncpager_resident_page_count: (a: number) => number;
    readonly opfssyncpager_stage_page_4kb: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly opfssyncpager_write_range: (a: number, b: number, c: bigint, d: number, e: number) => void;
    readonly tapiruswasm_execute: (a: number, b: number, c: number, d: number) => void;
    readonly tapiruswasm_execute_params: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly tapiruswasm_export_bytes: (a: number, b: number) => void;
    readonly tapiruswasm_forget_memory: (a: number, b: number, c: bigint) => void;
    readonly tapiruswasm_from_opfs_pager: (a: number, b: number, c: number, d: number) => void;
    readonly tapiruswasm_graph_rag_query_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly tapiruswasm_import_bytes: (a: number, b: number, c: number) => void;
    readonly tapiruswasm_import_bytes_with_memory_config: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly tapiruswasm_import_encrypted_bytes: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly tapiruswasm_is_encrypted: (a: number) => number;
    readonly tapiruswasm_is_in_transaction: (a: number) => number;
    readonly tapiruswasm_memory_recall_json: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly tapiruswasm_memory_recall_rrf_json: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly tapiruswasm_memory_remember: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly tapiruswasm_memory_request_json: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly tapiruswasm_new: (a: number) => void;
    readonly tapiruswasm_new_encrypted: (a: number, b: number, c: number) => void;
    readonly tapiruswasm_profile: (a: number) => void;
    readonly tapiruswasm_query_json: (a: number, b: number, c: number, d: number) => void;
    readonly tapiruswasm_query_params_json: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly tapiruswasm_rabitq_quantize_json: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly tapiruswasm_recall_json: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly tapiruswasm_recall_prompt: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly tapiruswasm_remember: (a: number, b: number, c: number, d: number) => void;
    readonly tapiruswasm_schema_json: (a: number, b: number) => void;
    readonly tapiruswasm_search_memories_json: (a: number, b: number, c: number, d: number) => void;
    readonly tapiruswasm_store_memory_json: (a: number, b: number, c: number, d: number) => void;
    readonly tapiruswasm_tap_classify: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly tapiruswasm_tap_verify: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly tapiruswasm_version: (a: number) => void;
    readonly __wbindgen_export: (a: number) => void;
    readonly __wbindgen_export2: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
    readonly __wbindgen_export3: (a: number, b: number, c: number) => void;
    readonly __wbindgen_export4: (a: number) => void;
    readonly __wbindgen_export5: (a: number, b: number) => number;
    readonly __wbindgen_export6: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
