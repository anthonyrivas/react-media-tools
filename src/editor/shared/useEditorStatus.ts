import { useCallback, useRef, useState } from "react";
import type { ExportResult } from "../../types";

export function useEditorStatus(onError?: (error: Error) => void) {
  // Ingest, normalize, and export can overlap, so `busy` counts running tasks
  // instead of trusting whichever task finished last.
  const busyCount = useRef(0);
  const [busy, setBusyState] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastExport, setLastExport] = useState<ExportResult | null>(null);

  /** Mark a task as running. Call the returned function once when it settles. */
  const beginBusy = useCallback(() => {
    busyCount.current += 1;
    setBusyState(true);
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      busyCount.current -= 1;
      if (busyCount.current === 0) setBusyState(false);
    };
  }, []);

  const report = useCallback(
    (err: unknown) => {
      const next = err instanceof Error ? err : new Error(String(err));
      setError(next.message);
      onError?.(next);
    },
    [onError],
  );

  return { busy, beginBusy, progress, setProgress, error, setError, lastExport, setLastExport, report };
}
