export type Rig = { readonly mesh: unknown };
export declare function rigFor(shape: string, def?: unknown): Rig | null;
export declare function rigJob(shape: string, def?: unknown): () => boolean;
export declare function rigReady(shape: string, def?: unknown): boolean;
