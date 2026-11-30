import { describe, expect, it, vi } from "vitest";
import type { EditorClip } from "../../types";
import { mixStem, mixTimelineLengthMs, silentMixBuffer, splitMixClips, type MixClip } from "./audioMix";

class TestAudioBuffer {
  numberOfChannels: number;
  length: number;
  sampleRate: number;
  private channels: Float32Array[];

  constructor(options: { length: number; numberOfChannels: number; sampleRate: number }) {
    this.length = options.length;
    this.numberOfChannels = options.numberOfChannels;
    this.sampleRate = options.sampleRate;
    this.channels = Array.from({ length: options.numberOfChannels }, () => new Float32Array(options.length));
  }

  getChannelData(channel: number) {
    return this.channels[channel] ?? new Float32Array(this.length);
  }
}

if (typeof AudioBuffer === "undefined") {
  vi.stubGlobal("AudioBuffer", TestAudioBuffer);
}

const file = new Blob(["x"]);

function constant(value: number, ms: number, sampleRate = 1000): AudioBuffer {
  const length = Math.round((ms / 1000) * sampleRate);
  const buffer = new AudioBuffer({ length, numberOfChannels: 1, sampleRate });
  buffer.getChannelData(0).fill(value);
  return buffer;
}

function envelope(outMs: number, extra: Partial<EditorClip> = {}): EditorClip {
  return { id: "s", sourceId: "s", inMs: 0, outMs, ...extra };
}

describe("audioMix", () => {
  it("splits main and layer clips and measures the longer of the two", () => {
    const main: MixClip[] = [
      { file, inMs: 0, outMs: 1000 },
      { file, inMs: 500, outMs: 1500 },
    ];
    const layers: MixClip[] = [{ file, inMs: 0, outMs: 800, kind: "audio", startMs: 1500 }];
    expect(splitMixClips([...main, ...layers])).toEqual({ main, layers });
    expect(mixTimelineLengthMs(main, layers)).toBe(2300);
    expect(mixTimelineLengthMs(main, [])).toBe(2000);
    expect(mixTimelineLengthMs([], [{ file, inMs: 0, outMs: 300, kind: "audio", startMs: -50 }])).toBe(300);
  });

  it("sums overlapping stems at their timeline offsets", () => {
    const dest = silentMixBuffer(1);
    mixStem(dest, 0, { timelineStartMs: 0, clip: envelope(1000), buffer: constant(0.25, 1000) });
    mixStem(dest, 0, { timelineStartMs: 500, clip: envelope(400, { volume: 2 }), buffer: constant(0.25, 400) });

    const left = dest.getChannelData(0);
    const right = dest.getChannelData(1);
    const at = (ms: number) => Math.round((ms / 1000) * dest.sampleRate);
    expect(left[at(100)]).toBeCloseTo(0.25);
    expect(left[at(600)]).toBeCloseTo(0.75);
    expect(right[at(600)]).toBeCloseTo(0.75);
    expect(left[at(950)]).toBeCloseTo(0.25);
  });

  it("skips stems outside the chunk and clamps the sum", () => {
    const dest = silentMixBuffer(0.5);
    mixStem(dest, 1000, { timelineStartMs: 0, clip: envelope(500), buffer: constant(1, 500) });
    expect(Math.max(...dest.getChannelData(0))).toBe(0);

    mixStem(dest, 0, { timelineStartMs: 0, clip: envelope(500), buffer: constant(0.8, 500) });
    mixStem(dest, 0, { timelineStartMs: 0, clip: envelope(500), buffer: constant(0.8, 500) });
    expect(dest.getChannelData(0)[10]).toBe(1);
  });
});
