import { describe, expect, it } from "vitest";
import type { EditorClip } from "../../types";
import { audioEditorEmptyBody, audioEditorEmptyHint, audioMixerText, stageClipAt } from "./audioEditorView";

describe("audioEditorView", () => {
  it("keeps empty-stage body copy distinct from the timeline hint", () => {
    expect(audioEditorEmptyBody(false)).toBe("Drop audio here, or send a recording.");
    expect(audioEditorEmptyHint(false)).toBe("Drop audio, or send a recording.");
    expect(audioEditorEmptyBody(true)).toBe("Drop audio here, send a recording, or open a file.");
    expect(audioEditorEmptyHint(true)).toBe("Drop audio, send a recording, or open a file.");
  });

  it("shows a dash, muted, or gain percent in the mixer", () => {
    const selected: EditorClip = { id: "a", sourceId: "src", inMs: 0, outMs: 1000 };
    expect(audioMixerText(null, 100)).toBe("—");
    expect(audioMixerText({ ...selected, muted: true }, 80)).toBe("Muted");
    expect(audioMixerText(selected, 75)).toBe("75%");
  });

  it("follows the selected layer, then the main track, then any layer for the stage waveform", () => {
    const main: EditorClip = { id: "m", sourceId: "src", inMs: 0, outMs: 1000 };
    const layer: EditorClip = { id: "l", sourceId: "src", inMs: 0, outMs: 2000, kind: "audio", startMs: 500 };
    const clips = [main, layer];

    expect(stageClipAt(clips, "l", 700)).toEqual({ clip: layer, localMs: 200 });
    expect(stageClipAt(clips, "m", 700)).toEqual({ clip: main, localMs: 700 });
    expect(stageClipAt(clips, null, 1500)).toEqual({ clip: layer, localMs: 1000 });
    expect(stageClipAt(clips, "l", 3000)).toEqual({ clip: main, localMs: 1000 });
    expect(stageClipAt([layer], "l", 100)).toEqual({ clip: layer, localMs: 0 });
    expect(stageClipAt([], null, 0)).toBeNull();
  });
});
