import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AudioEditorHandle } from "./AudioEditor";

vi.mock("./shared/probe", () => ({
  probeMedia: vi.fn(async () => ({
    durationMs: 2000,
    width: 0,
    height: 0,
    hasAudio: true,
  })),
}));

vi.mock("./shared/waveform", () => ({
  extractPeaks: vi.fn(async () => null),
  paintWaveform: vi.fn(),
}));

const exportAudioTimeline = vi.fn();
const measureClipPeak = vi.fn(async () => 0.5);
vi.mock("./audio/exportAudio", () => ({
  exportAudioTimeline: (...args: unknown[]) => exportAudioTimeline(...args),
  measureClipPeak: (...args: unknown[]) => measureClipPeak(...args),
}));

import { AudioEditor } from "./AudioEditor";
import { NORMALIZE_PEAK } from "./shared/audioGain";

const exported = {
  blob: new Blob(["edit"]),
  mimeType: "audio/mp4",
  filename: "audio.m4a",
  durationMs: 2000,
  width: 0,
  height: 0,
};

describe("AudioEditor", () => {
  afterEach(() => {
    cleanup();
    exportAudioTimeline.mockReset();
    measureClipPeak.mockReset();
    measureClipPeak.mockResolvedValue(0.5);
  });

  it("ingests a source, uses custom export copy, and exports", async () => {
    const user = userEvent.setup();
    const onExport = vi.fn();
    const onChange = vi.fn();
    const ref = createRef<AudioEditorHandle>();
    exportAudioTimeline.mockResolvedValue(exported);

    render(
      <AudioEditor
        ref={ref}
        exportLabel="Save audio"
        downloadLabel="Get file"
        showDownload
        showOpenFile
        onExport={onExport}
        onChange={onChange}
      />,
    );

    expect(screen.getByText("No clips yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save audio" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Open file" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Get file" })).toBeDisabled();

    await ref.current?.addSource({
      file: new Blob(["audio"], { type: "audio/webm" }),
      name: "Take 1",
      durationMs: 2000,
    });

    await waitFor(() => expect(screen.getByText("Take 1")).toBeInTheDocument());
    expect(onChange).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save audio" })).toBeEnabled();
    expect(screen.getByRole("slider", { name: "Gain" })).toHaveValue("100");

    await user.click(screen.getByRole("button", { name: "Save audio" }));
    await waitFor(() => expect(onExport).toHaveBeenCalledWith(exported));
    expect(exportAudioTimeline).toHaveBeenCalled();
  });

  it("releases source object URLs when it unmounts", async () => {
    let count = 0;
    const create = vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:source-${(count += 1)}`);
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    try {
      const ref = createRef<AudioEditorHandle>();
      const { unmount } = render(<AudioEditor ref={ref} />);
      await ref.current?.addSource({ file: new Blob(["one"], { type: "audio/webm" }), name: "One" });
      await ref.current?.addSource({ file: new Blob(["two"], { type: "audio/webm" }), name: "Two" });
      const created = create.mock.results.map((result) => result.value as string);
      expect(created).toHaveLength(2);
      expect(revoke).not.toHaveBeenCalled();

      unmount();

      expect(revoke.mock.calls.map(([url]) => url).sort()).toEqual([...created].sort());
    } finally {
      create.mockRestore();
      revoke.mockRestore();
    }
  });

  it("releases the URL of a file that finishes loading after unmount", async () => {
    const create = vi.spyOn(URL, "createObjectURL").mockImplementation(() => "blob:late");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const { probeMedia } = await import("./shared/probe");
    let finishProbe: () => void = () => undefined;
    vi.mocked(probeMedia).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishProbe = () => resolve({ durationMs: 2000, width: 0, height: 0, hasAudio: true, hasVideo: false });
        }),
    );
    try {
      const ref = createRef<AudioEditorHandle>();
      const { unmount } = render(<AudioEditor ref={ref} />);
      const loading = ref.current?.addSource({ file: new Blob(["late"], { type: "audio/webm" }), name: "Late" });
      unmount();
      finishProbe();
      await loading;

      expect(create).toHaveBeenCalledTimes(1);
      expect(revoke).toHaveBeenCalledWith("blob:late");
    } finally {
      create.mockRestore();
      revoke.mockRestore();
    }
  });

  it("mutes the selected clip and normalizes its gain", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const ref = createRef<AudioEditorHandle>();
    render(<AudioEditor ref={ref} onChange={onChange} />);

    await ref.current?.addSource({
      file: new Blob(["audio"], { type: "audio/webm" }),
      name: "Take 1",
      durationMs: 2000,
    });
    await waitFor(() => expect(screen.getByText("Take 1")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Mute" }));
    expect(screen.getByRole("button", { name: "Unmute" })).toHaveAttribute("aria-pressed", "true");
    expect(onChange.mock.calls.at(-1)?.[0]?.[0]).toMatchObject({ muted: true });

    await user.click(screen.getByRole("button", { name: "Normalize" }));
    await waitFor(() => {
      expect(measureClipPeak).toHaveBeenCalled();
      const clips = onChange.mock.calls.at(-1)?.[0] as Array<{ volume?: number; muted?: boolean }>;
      expect(clips[0]?.muted).toBe(false);
      expect(clips[0]?.volume).toBeCloseTo(NORMALIZE_PEAK / 0.5);
    });
  });

  it("splits at the playhead after the editor is focused", async () => {
    const user = userEvent.setup();
    const ref = createRef<AudioEditorHandle>();
    render(<AudioEditor ref={ref} />);

    await ref.current?.addSource({
      file: new Blob(["audio"], { type: "audio/webm" }),
      name: "Take 1",
      durationMs: 2000,
    });
    await waitFor(() => expect(screen.getByText("Take 1")).toBeInTheDocument());

    await user.click(screen.getByRole("region", { name: "Audio editor" }));
    await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
    await user.keyboard("s");

    await waitFor(() => {
      expect(screen.getAllByText("Take 1")).toHaveLength(2);
    });
  });

  it("duplicates the selected clip after the original", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const ref = createRef<AudioEditorHandle>();
    render(<AudioEditor ref={ref} onChange={onChange} />);

    await ref.current?.addSource({
      file: new Blob(["audio"], { type: "audio/webm" }),
      name: "Take 1",
      durationMs: 2000,
    });
    await waitFor(() => expect(screen.getByText("Take 1")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Duplicate" }));

    await waitFor(() => {
      const clips = onChange.mock.calls.at(-1)?.[0] as Array<{ id: string; inMs: number; outMs: number }>;
      expect(clips).toHaveLength(2);
      expect(clips[0]?.id).not.toBe(clips[1]?.id);
      expect(clips[0]?.outMs).toBe(clips[1]?.outMs);
    });
    expect(screen.getAllByText("Take 1")).toHaveLength(2);
  });

  it("adds a source on the layer track and exports the mix", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const ref = createRef<AudioEditorHandle>();
    exportAudioTimeline.mockResolvedValue(exported);
    render(<AudioEditor ref={ref} onChange={onChange} />);

    expect(screen.getByLabelText("Layer track")).toHaveTextContent(/drop audio here/i);

    await ref.current?.addSource({ file: new Blob(["voice"], { type: "audio/webm" }), name: "Voice" });
    await ref.current?.addSource(
      { file: new Blob(["music"], { type: "audio/webm" }), name: "Music" },
      undefined,
      { layer: true, startMs: 500 },
    );

    await waitFor(() => expect(within(screen.getByLabelText("Layer track")).getByText("Music")).toBeInTheDocument());
    const clips = onChange.mock.calls.at(-1)?.[0] as Array<{ kind?: string; startMs?: number }>;
    expect(clips).toHaveLength(2);
    expect(clips[0]?.kind).toBeUndefined();
    expect(clips[1]).toMatchObject({ kind: "audio", startMs: 500 });
    expect(screen.getByRole("button", { name: "Move to main track" })).toBeEnabled();
    // Main track is 2s; the layer ends at 2.5s, so the timeline runs that long.
    expect(screen.getByRole("slider", { name: "Playhead" })).toHaveAttribute("aria-valuemax", "2500");

    await user.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(exportAudioTimeline).toHaveBeenCalled());
    const payload = exportAudioTimeline.mock.calls[0]?.[0] as { clips: Array<{ kind?: string; file: Blob }> };
    expect(payload.clips.map((clip) => clip.kind)).toEqual([undefined, "audio"]);
    expect(payload.clips.every((clip) => clip.file instanceof Blob)).toBe(true);
  });

  it("moves the selected clip to the layer track and back", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const ref = createRef<AudioEditorHandle>();
    render(<AudioEditor ref={ref} onChange={onChange} />);

    expect(screen.getByRole("button", { name: "Move to layer" })).toBeDisabled();
    await ref.current?.addSource({ file: new Blob(["one"], { type: "audio/webm" }), name: "Take 1" });
    await ref.current?.addSource({ file: new Blob(["two"], { type: "audio/webm" }), name: "Take 2" });
    await waitFor(() => expect(screen.getByText("Take 2")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Move to layer" }));
    await waitFor(() => {
      const clips = onChange.mock.calls.at(-1)?.[0] as Array<{ kind?: string; startMs?: number }>;
      expect(clips[1]).toMatchObject({ kind: "audio", startMs: 2000 });
    });
    expect(within(screen.getByLabelText("Layer track")).getByText("Take 2")).toBeInTheDocument();

    await user.click(screen.getByRole("region", { name: "Audio editor" }));
    await user.keyboard("l");
    await waitFor(() => {
      const clips = onChange.mock.calls.at(-1)?.[0] as Array<{ kind?: string; startMs?: number }>;
      expect(clips.map((clip) => clip.kind)).toEqual([undefined, undefined]);
    });
    expect(screen.getByRole("button", { name: "Move to layer" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Move to main track" })).toBeInTheDocument());
  });

  it("runs one export at a time, even from the handle", async () => {
    const ref = createRef<AudioEditorHandle>();
    let finish: (value: typeof exported) => void = () => undefined;
    exportAudioTimeline.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<AudioEditor ref={ref} />);
    await ref.current?.addSource({ file: new Blob(["take"], { type: "audio/webm" }), name: "Take" });

    let first: Promise<unknown> | undefined;
    let second: Promise<unknown> | undefined;
    act(() => {
      first = ref.current?.exportAudio();
      second = ref.current?.exportAudio();
    });
    await expect(second).resolves.toBeNull();
    finish(exported);
    await expect(first).resolves.toBe(exported);
    expect(exportAudioTimeline).toHaveBeenCalledTimes(1);
  });

  it("stays busy until every running task finishes", async () => {
    const ref = createRef<AudioEditorHandle>();
    let finish: (value: typeof exported) => void = () => undefined;
    exportAudioTimeline.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<AudioEditor ref={ref} />);
    await ref.current?.addSource({ file: new Blob(["one"], { type: "audio/webm" }), name: "One" });

    let exporting: Promise<unknown> | undefined;
    act(() => {
      exporting = ref.current?.exportAudio();
    });
    const exportButton = screen.getByRole("button", { name: /^Export/ });
    expect(exportButton).toBeDisabled();

    // A file that finishes loading mid-export must not re-enable Export.
    await act(async () => {
      await ref.current?.addSource({ file: new Blob(["two"], { type: "audio/webm" }), name: "Two" });
    });
    expect(exportButton).toBeDisabled();

    await act(async () => {
      finish(exported);
      await exporting;
    });
    expect(exportButton).toBeEnabled();
  });
});
