import { renderHook, waitFor } from "@testing-library/react";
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
        setBusy: vi.fn(),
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

describe("useEditorIngest sources prop", () => {
  function setup(incoming: { id?: string; file: Blob }[]) {
    const onSource = vi.fn();
    const createSource = vi.fn(async (item: { file: Blob }, id: string) => ({
      id,
      file: item.file,
      url: "blob:x",
      durationMs: 1000,
    }));
    const sourcesRef = { current: {} as Record<string, Source> };
    const knownIds = { current: new Set<string>() };
    const hook = renderHook(
      ({ items }) =>
        useEditorIngest<Source>({
          incoming: items,
          sourcesRef,
          knownIds,
          setSourceMap: vi.fn(),
          setBusy: vi.fn(),
          setError: vi.fn(),
          report: vi.fn(),
          createSource,
          onSource,
        }),
      { initialProps: { items: incoming } },
    );
    return { ...hook, onSource, createSource };
  }

  it("does not append again when re-rendered with a new array of the same ids", async () => {
    const file = new Blob(["take"]);
    const { rerender, onSource } = setup([{ id: "take-1", file }]);
    await waitFor(() => expect(onSource).toHaveBeenCalledTimes(1));

    rerender({ items: [{ id: "take-1", file }] });
    rerender({ items: [{ id: "take-1", file }] });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(onSource).toHaveBeenCalledTimes(1);
  });

  it("does not append again when re-rendered with the same Blob and no id", async () => {
    const file = new Blob(["take"]);
    const { rerender, onSource } = setup([{ file }]);
    await waitFor(() => expect(onSource).toHaveBeenCalledTimes(1));

    rerender({ items: [{ file }] });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(onSource).toHaveBeenCalledTimes(1);
  });

  it("ingests entries added to the array later", async () => {
    const first = new Blob(["one"]);
    const second = new Blob(["two"]);
    const { rerender, onSource } = setup([{ file: first }]);
    await waitFor(() => expect(onSource).toHaveBeenCalledTimes(1));

    rerender({ items: [{ file: first }, { file: second }] });

    await waitFor(() => expect(onSource).toHaveBeenCalledTimes(2));
    expect(onSource.mock.calls[1]?.[0].file).toBe(second);
  });
});
