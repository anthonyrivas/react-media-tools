import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("./waveform", () => ({ extractPeaks: vi.fn(async () => null) }));

import { useEditorIngest } from "./useEditorIngest";

type Source = { id: string; file: Blob; url: string; durationMs: number };

describe("useEditorIngest", () => {
  it("reuses a just-loaded file for a second awaited addSource before the next render", async () => {
    const onSource = vi.fn();
    const createSource = vi.fn(async (item: { file: Blob }, id: string) => ({
      id,
      file: item.file,
      url: "blob:x",
      durationMs: 1000,
    }));
    // The source map setter never re-renders here, like a browser that has not flushed yet.
    const sourcesRef = { current: {} as Record<string, Source> };
    const { result } = renderHook(() =>
      useEditorIngest<Source>({
        sourcesRef,
        knownIds: { current: new Set<string>() },
        setSourceMap: vi.fn(),
        beginBusy: () => () => undefined,
        setError: vi.fn(),
        report: vi.fn(),
        createSource,
        onSource,
      }),
    );

    const chime = new Blob(["chime"]);
    await result.current(chime, "Chime", { layer: true, startMs: 0 });
    await result.current(chime, "Chime", { layer: true, startMs: 3000 });

    expect(createSource).toHaveBeenCalledTimes(1);
    expect(onSource).toHaveBeenCalledTimes(2);
    expect(onSource.mock.calls[1]?.[1]).toEqual({ layer: true, startMs: 3000 });
  });
});
