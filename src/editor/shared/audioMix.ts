import { ALL_FORMATS, AudioBufferSink, BlobSource, Input, type AudioBufferSource } from "mediabunny";
import type { EditorClip } from "../../types";
import { clipGain, envelopeAt } from "./audioGain";

/** A clip to mix: magnetic clips play in order, `kind: "audio"` clips sit at `startMs`. */
export type MixClip = {
  file: Blob;
  inMs: number;
  outMs: number;
  volume?: number;
  muted?: boolean;
  fadeInMs?: number;
  fadeOutMs?: number;
  kind?: "video" | "audio";
  startMs?: number;
};

export type AudioStem = {
  timelineStartMs: number;
  clip: EditorClip;
  buffer: AudioBuffer;
};

export const MIX_SAMPLE_RATE = 48000;
export const MIX_CHANNELS = 2;
const MIX_CHUNK_SEC = 0.5;

export function splitMixClips<T extends { kind?: "video" | "audio" }>(clips: T[]): { main: T[]; layers: T[] } {
  return {
    main: clips.filter((clip) => clip.kind !== "audio"),
    layers: clips.filter((clip) => clip.kind === "audio"),
  };
}

export function mixClipLengthMs(clip: Pick<MixClip, "inMs" | "outMs">): number {
  return Math.max(0, clip.outMs - clip.inMs);
}

/** End of the main track or the last layer, whichever is later. */
export function mixTimelineLengthMs(main: MixClip[], layers: MixClip[]): number {
  const mainMs = main.reduce((sum, clip) => sum + mixClipLengthMs(clip), 0);
  const layerEndMs = layers.reduce(
    (max, clip) => Math.max(max, Math.max(0, clip.startMs ?? 0) + mixClipLengthMs(clip)),
    0,
  );
  return Math.max(mainMs, layerEndMs);
}

/** Decode every audible clip into a stem placed on the timeline. */
export async function collectStems(options: {
  main: MixClip[];
  layers: MixClip[];
  inputs: Input[];
  throwIfAborted: () => void;
  onClip?: (done: number, total: number) => void;
}): Promise<AudioStem[]> {
  const { main, layers, inputs, throwIfAborted, onClip } = options;
  const total = main.length + layers.length;
  let done = 0;
  const stems: AudioStem[] = [];
  let timelineMs = 0;
  for (const clip of main) {
    throwIfAborted();
    if (clipGain(clip) > 0) {
      const buffer = await decodeClipAudio(clip.file, clip.inMs, clip.outMs, inputs);
      if (buffer) stems.push({ timelineStartMs: timelineMs, clip: asEnvelopeClip(clip), buffer });
    }
    timelineMs += mixClipLengthMs(clip);
    onClip?.((done += 1), total);
  }
  for (const clip of layers) {
    throwIfAborted();
    if (clipGain(clip) > 0) {
      const buffer = await decodeClipAudio(clip.file, clip.inMs, clip.outMs, inputs);
      if (buffer) {
        stems.push({
          timelineStartMs: Math.max(0, clip.startMs ?? 0),
          clip: asEnvelopeClip(clip),
          buffer,
        });
      }
    }
    onClip?.((done += 1), total);
  }
  return stems;
}

/** Sum stems into stereo 48 kHz chunks and feed them to the encoder. */
export async function writeMixedAudio(options: {
  audioSource: AudioBufferSource;
  main: MixClip[];
  layers: MixClip[];
  durationSec: number;
  inputs: Input[];
  throwIfAborted: () => void;
  onProgress?: (value: number) => void;
}): Promise<void> {
  const { audioSource, main, layers, durationSec, inputs, throwIfAborted, onProgress } = options;
  const stems = await collectStems({
    main,
    layers,
    inputs,
    throwIfAborted,
    onClip: (done, total) => onProgress?.((done / Math.max(1, total)) * 0.5),
  });

  for (let t = 0; t < durationSec; t += MIX_CHUNK_SEC) {
    throwIfAborted();
    const dur = Math.min(MIX_CHUNK_SEC, durationSec - t);
    const mixed = silentMixBuffer(dur);
    const startMs = t * 1000;
    for (const stem of stems) {
      mixStem(mixed, startMs, stem);
    }
    await audioSource.add(mixed);
    onProgress?.(0.5 + Math.min(1, (t + dur) / Math.max(durationSec, 0.001)) * 0.5);
  }
}

export async function decodeClipAudio(
  file: Blob,
  inMs: number,
  outMs: number,
  inputs: Input[],
): Promise<AudioBuffer | null> {
  let input: Input | null = null;
  try {
    input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  } catch {
    return null;
  }
  inputs.push(input);
  const audioTrack = await input.getPrimaryAudioTrack().catch(() => null);
  if (!audioTrack || !(await audioTrack.canDecode())) return null;
  const start = inMs / 1000;
  const end = Math.max(start + 0.05, outMs / 1000);
  const sink = new AudioBufferSink(audioTrack);
  const chunks: { buffer: AudioBuffer; timestamp: number }[] = [];
  for await (const chunk of sink.buffers(start, end)) {
    chunks.push({ buffer: chunk.buffer, timestamp: chunk.timestamp });
  }
  if (!chunks[0]) return null;
  const sampleRate = chunks[0].buffer.sampleRate;
  const channels = chunks[0].buffer.numberOfChannels;
  const length = Math.max(1, Math.round((end - start) * sampleRate));
  const out = new AudioBuffer({ length, numberOfChannels: channels, sampleRate });
  for (const chunk of chunks) {
    copyBuffer(out, chunk.buffer, Math.round((chunk.timestamp - start) * sampleRate));
  }
  return out;
}

/** Add `stem` into `dest` (which starts at `destStartMs` on the timeline), resampling and applying its envelope. */
export function mixStem(dest: AudioBuffer, destStartMs: number, stem: AudioStem): void {
  const destRate = dest.sampleRate;
  const src = stem.buffer;
  const srcRate = src.sampleRate;
  const clipDur = Math.max(0, stem.clip.outMs - stem.clip.inMs);
  const destEndMs = destStartMs + (dest.length / destRate) * 1000;
  const stemEndMs = stem.timelineStartMs + clipDur;
  if (stemEndMs <= destStartMs || stem.timelineStartMs >= destEndMs) return;

  for (let i = 0; i < dest.length; i += 1) {
    const tMs = destStartMs + (i / destRate) * 1000;
    const localMs = tMs - stem.timelineStartMs;
    if (localMs < 0 || localMs >= clipDur) continue;
    const gain = envelopeAt(stem.clip, localMs);
    if (gain === 0) continue;
    const srcIndex = (localMs / 1000) * srcRate;
    const i0 = Math.floor(srcIndex);
    if (i0 < 0 || i0 >= src.length) continue;
    const frac = srcIndex - i0;
    for (let ch = 0; ch < dest.numberOfChannels; ch += 1) {
      const srcCh = Math.min(ch, src.numberOfChannels - 1);
      const channel = src.getChannelData(srcCh);
      const s0 = channel[i0] ?? 0;
      const s1 = channel[i0 + 1] ?? s0;
      const dst = dest.getChannelData(ch);
      dst[i] = clampSample((dst[i] ?? 0) + (s0 + (s1 - s0) * frac) * gain);
    }
  }
}

export function silentMixBuffer(durationSec: number): AudioBuffer {
  const length = Math.max(1, Math.round(Math.max(durationSec, 0) * MIX_SAMPLE_RATE));
  return new AudioBuffer({ length, numberOfChannels: MIX_CHANNELS, sampleRate: MIX_SAMPLE_RATE });
}

function copyBuffer(dest: AudioBuffer, src: AudioBuffer, offset: number): void {
  const destStart = Math.max(0, offset);
  const srcStart = offset < 0 ? -offset : 0;
  const count = Math.min(src.length - srcStart, dest.length - destStart);
  if (count <= 0) return;
  const channels = Math.min(dest.numberOfChannels, src.numberOfChannels);
  for (let ch = 0; ch < channels; ch += 1) {
    dest.getChannelData(ch).set(src.getChannelData(ch).subarray(srcStart, srcStart + count), destStart);
  }
}

function asEnvelopeClip(clip: MixClip): EditorClip {
  return {
    id: "export",
    sourceId: "export",
    inMs: clip.inMs,
    outMs: clip.outMs,
    volume: clip.volume,
    muted: clip.muted,
    fadeInMs: clip.fadeInMs,
    fadeOutMs: clip.fadeOutMs,
  };
}

function clampSample(value: number): number {
  return Math.max(-1, Math.min(1, value));
}
