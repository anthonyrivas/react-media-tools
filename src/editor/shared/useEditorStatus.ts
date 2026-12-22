import { useCallback, useRef, useState } from "react";
import type { ExportResult } from "../../types";

export function useEditorStatus(onError?: (error: Error) => void) {
  // Ingest, normalize, and export can overlap, so `busy` counts running tasks
  // instead of trusting whichever task finished last. Each `setBusy(true)` must
  // be paired with one `setBusy(false)` (in a `finally`).
  const busyCount = useRef(0);
  const [busy, setBusyState] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastExport, setLastExport] = useState<ExportResult | null>(null);

  const setBusy = useCallback((next: boolean) => {
    busyCount.current = Math.max(0, busyCount.current + (next ? 1 : -1));
    setBusyState(busyCount.current > 0);
  }, []);

  const report = useCallback(
    (err: unknown) => {
      const next = err instanceof Error ? err : new Error(String(err));
      setError(next.message);
      onError?.(next);
    },
    [onError],
  );

  return { busy, setBusy, progress, setProgress, error, setError, lastExport, setLastExport, report };
}
