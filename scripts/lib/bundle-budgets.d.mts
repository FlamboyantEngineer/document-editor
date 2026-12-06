// Declarations for the tests, which TypeScript checks without JavaScript (bundle-budgets.mjs).

/** Raw and gzipped bytes. */
export interface Sizes {
  raw: number;
  gzip: number;
}

/** The reviewed budgets: the allowance, a suspension with its cause, and each consumer's baseline. */
export interface Budgets {
  allowance: { relative: number; absolute: number };
  suspended?: { since: string; cause: string };
  consumers: Record<string, Sizes>;
}

/** What a comparison found: problems that fail, notes, and growth reported while suspended. */
export interface Comparison {
  problems: string[];
  notes: string[];
  suspended: string[];
}

/** A module of a chunk, as webpack gives it: concatenated modules hold others. */
export interface ChunkModule<Shortener> {
  readonly modules?: Iterable<ChunkModule<Shortener>>;
  readableIdentifier(shortener: Shortener): string;
}

/** The parts of a webpack compilation `chunksOf` reads. */
export interface ChunkCompilation<Shortener, Chunk> {
  readonly requestShortener: Shortener;
  readonly chunks: Iterable<Chunk>;
  readonly chunkGraph: {
    getChunkModulesIterable(chunk: NoInfer<Chunk>): Iterable<ChunkModule<NoInfer<Shortener>>>;
  };
}

/** The parts of a webpack compilation `loadsOf` reads. */
export interface LoadCompilation {
  readonly chunkGroups: Iterable<{
    isInitial(): boolean;
    readonly origins: readonly { readonly request?: string | null | undefined }[];
    readonly chunks: readonly { readonly files: Iterable<string> }[];
  }>;
}

/** What one `import()` loads on first use. */
export interface Load {
  requests: string[];
  files: string[];
}

export function chunksOf<
  Shortener,
  Chunk extends { canBeInitial(): boolean; readonly files: Iterable<string> },
>(
  compilation: ChunkCompilation<Shortener, Chunk>,
): { initial: boolean; files: string[]; modules: string[] }[];

export function loadsOf(compilation: LoadCompilation): Load[];

export function loadedFiles(loads: readonly Load[], pattern: string): string[];

export function measureFiles(contents: readonly Uint8Array[]): Sizes;

export function matchingModules(modules: readonly string[], patterns: readonly string[]): string[];

export function allowedGrowth(baseline: number, allowance: Budgets['allowance']): number;

export function compareBudgets(measured: Record<string, Sizes>, budgets: Budgets): Comparison;

export function updatedBudgets(measured: Record<string, Sizes>, budgets: Budgets): Budgets;
