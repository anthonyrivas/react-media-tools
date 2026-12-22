import { useEffect, useRef, useState } from "react";

export function useEditorSources<T extends { id: string; url?: string }>() {
  const [sourceMap, setSourceMap] = useState<Record<string, T>>({});
  const sourcesRef = useRef(sourceMap);
  sourcesRef.current = sourceMap;
  const knownIds = useRef(new Set<string>());

  // Sources stay loaded while the editor lives (undo can bring a deleted clip
  // back), so their object URLs are released when the editor unmounts.
  useEffect(
    () => () => {
      Object.values(sourcesRef.current).forEach((source) => {
        if (source.url?.startsWith("blob:")) URL.revokeObjectURL(source.url);
      });
    },
    [],
  );

  return { sourceMap, setSourceMap, sourcesRef, knownIds };
}
