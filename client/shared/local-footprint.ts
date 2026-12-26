import type { NativeBackendLike } from "./bridge";

export interface LocalFootprint {
  /** Measured managed payload, not the compressed download size. */
  unpackedBytes: number | null;
  freeStorageBytes: number | null;
  totalMemoryBytes: number | null;
  availableMemoryBytes: number | null;
  /** Suggested headroom for a full install, not a condition for launching an existing runtime. */
  requiredStorageBytes: number | null;
}

function bytes(value: unknown, minimum = 0): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum
    ? value
    : null;
}

/** Probe only the local client. Older hosts and failed probes supply no estimates. */
export async function readLocalFootprint(
  backend: Pick<NativeBackendLike, "localFootprint">,
): Promise<LocalFootprint> {
  let report: Record<string, unknown> = {};
  try {
    const raw = await backend.localFootprint?.();
    if (raw) report = JSON.parse(raw) ?? {};
  } catch {
    // Diagnostics are optional and must not prevent installation.
  }
  const unpackedBytes = bytes(report.unpackedBytes, 1);
  const totalMemoryBytes = bytes(report.totalMemoryBytes, 1);
  const available = bytes(report.availableMemoryBytes);
  return {
    unpackedBytes,
    freeStorageBytes: bytes(report.freeStorageBytes),
    totalMemoryBytes,
    availableMemoryBytes:
      available !== null && totalMemoryBytes !== null && available > totalMemoryBytes
        ? null
        : available,
    requiredStorageBytes:
      unpackedBytes === null ? null : bytes(Math.ceil((unpackedBytes * 115) / 100)),
  };
}
