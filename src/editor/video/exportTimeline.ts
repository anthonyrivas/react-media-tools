import {
  ALL_FORMATS,
  AudioBufferSource,
  BlobSource,
  BufferTarget,
  CanvasSource,
  Input,
  Mp4OutputFormat,
  Output,
  Quality,
  VideoSampleSink,
  WebMOutputFormat,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
} from "mediabunny";
import { filenameFor } from "../../browser";
import type { ExportResult } from "../../types";
import { fitContain } from "../../utils";
import { mixTimelineLengthMs, splitMixClips, writeMixedAudio, type MixClip } from "../shared/audioMix";
import { rasterizeClip } from "../shared/probe";

export type ExportClip = MixClip;

export function pictureAndExtraClips(clips: ExportClip[]): { picture: ExportClip[]; extras: ExportClip[] } {
  const { main, layers } = splitMixClips(clips);
  return { picture: main, extras: layers };
}

export function exportTimelineLengthMs(picture: ExportClip[], extras: ExportClip[]): number {
  return mixTimelineLengthMs(picture, extras);
}

async function pickExportMuxer(width: number, height: number) {
  const quality = new Quality("high");
  const mp4 = new Mp4OutputFormat();
  let videoCodec = await getFirstEncodableVideoCodec(mp4.getSupportedVideoCodecs(), {
    width,
    height,
    quality,
  });
  let audioCodec = await getFirstEncodableAudioCodec(mp4.getSupportedAudioCodecs(), { quality });
  let format: Mp4OutputFormat | WebMOutputFormat = mp4;

  if (!videoCodec) {
    const webm = new WebMOutputFormat();
    videoCodec = await getFirstEncodableVideoCodec(webm.getSupportedVideoCodecs(), {
      width,
      height,
      quality,
    });
    audioCodec = await getFirstEncodableAudioCodec(webm.getSupportedAudioCodecs(), { quality });
    format = webm;
  }

  if (!videoCodec) {
    throw new Error("This browser cannot encode video. Export needs WebCodecs (Chrome, Firefox, or Safari 16.4+).");
  }

  return { quality, format, videoCodec, audioCodec };
}

export async function exportTimeline(options: {
  clips: ExportClip[];
  width: number;
  height: number;
  onProgress?: (value: number) => void;
  signal?: AbortSignal;
}): Promise<ExportResult> {
  const { clips, width, height, onProgress, signal } = options;
  const { picture, extras } = pictureAndExtraClips(clips);
  if (!picture.length) throw new Error("Add at least one clip before exporting.");

  const { quality, format, videoCodec, audioCodec } = await pickExportMuxer(width, height);

  const target = new BufferTarget();
  const output = new Output({ format, target });
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Could not create an export canvas.");

  const videoSource = new CanvasSource(canvas, {
    codec: videoCodec,
    quality,
    sizeChangeBehavior: "contain",
  });
  output.addVideoTrack(videoSource, { frameRate: 30 });

  const audioSource = audioCodec ? new AudioBufferSource({ codec: audioCodec, quality }) : null;
  if (audioSource) output.addAudioTrack(audioSource);

  const totalMs = exportTimelineLengthMs(picture, extras);
  const inputs: Input[] = [];

  const throwIfAborted = () => {
    if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
  };

  try {
    await output.start();
    const outputTime = await writePictureTrack({
      picture,
      ctx,
      videoSource,
      width,
      height,
      totalMs,
      throwIfAborted,
      onProgress,
      inputs,
    });

    if (audioSource) {
      await writeMixedAudio({
        audioSource,
        main: picture,
        layers: extras,
        durationSec: outputTime,
        inputs,
        throwIfAborted,
      });
    }

    videoSource.close();
    audioSource?.close();
    await output.finalize();
    onProgress?.(1);

    const buffer = target.buffer;
    if (!buffer) throw new Error("Export finished without producing a file.");
    const mimeType = format.mimeType;
    const blob = new Blob([buffer], { type: mimeType });
    return {
      blob,
      mimeType,
      filename: filenameFor("edit", mimeType),
      durationMs: outputTime * 1000,
      width,
      height,
    };
  } catch (error) {
    if (output.state === "started" || output.state === "finalizing") {
      await output.cancel().catch(() => undefined);
    }
    throw error;
  } finally {
    inputs.forEach((input) => input.dispose());
  }
}

type PictureWriteCtx = {
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  videoSource: CanvasSource;
  width: number;
  height: number;
  totalMs: number;
  throwIfAborted: () => void;
  onProgress?: (value: number) => void;
  inputs: Input[];
};

async function writePictureTrack(
  options: PictureWriteCtx & { picture: ExportClip[] },
): Promise<number> {
  const { picture, ...write } = options;
  let outputTime = 0;

  for (const clip of picture) {
    outputTime += await writePictureClip({ ...write, clip, outputTime });
  }

  if (outputTime + 0.02 < options.totalMs / 1000) {
    const pad = options.totalMs / 1000 - outputTime;
    options.ctx.fillStyle = "#000";
    options.ctx.fillRect(0, 0, options.width, options.height);
    await options.videoSource.add(outputTime, pad);
    outputTime += pad;
  }

  return outputTime;
}

async function writePictureClip(
  options: PictureWriteCtx & { clip: ExportClip; outputTime: number },
): Promise<number> {
  const { clip, ctx, videoSource, width, height, outputTime, totalMs, throwIfAborted, onProgress, inputs } =
    options;
  throwIfAborted();
  const start = clip.inMs / 1000;
  const end = Math.max(start + 0.05, clip.outMs / 1000);
  const clipDuration = end - start;
  let videoWritten = 0;

  const decoded = await decodeClip(clip.file);

  if (decoded) {
    inputs.push(decoded.input);
    if (decoded.videoTrack && (await decoded.videoTrack.canDecode())) {
      const sink = new VideoSampleSink(decoded.videoTrack);
      for await (const sample of sink.samples(start, end)) {
        throwIfAborted();
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, width, height);
        const fitted = fitContain(sample.displayWidth, sample.displayHeight, width, height);
        sample.draw(ctx, fitted.x, fitted.y, fitted.w, fitted.h);
        const duration = sample.duration > 0 ? sample.duration : 1 / 30;
        await videoSource.add(outputTime + videoWritten, duration);
        videoWritten += duration;
        sample.close();
        onProgress?.(Math.min(0.8, (outputTime + videoWritten) / Math.max(totalMs / 1000, 0.001)));
      }
    }
  }

  if (videoWritten < 1 / 30) {
    const rasterized = await rasterizeClip(clip.file, start, end, async (video) => {
      throwIfAborted();
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, width, height);
      const fitted = fitContain(video.videoWidth || width, video.videoHeight || height, width, height);
      ctx.drawImage(video, fitted.x, fitted.y, fitted.w, fitted.h);
      await videoSource.add(outputTime + videoWritten, 1 / 30);
      videoWritten += 1 / 30;
      onProgress?.(Math.min(0.8, (outputTime + videoWritten) / Math.max(totalMs / 1000, 0.001)));
    });
    videoWritten = Math.max(videoWritten, rasterized);
  }

  if (videoWritten < 1 / 30) {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, width, height);
    await videoSource.add(outputTime, clipDuration);
    videoWritten = clipDuration;
  }

  return Math.max(videoWritten, clipDuration);
}

function createCanvas(width: number, height: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(width, height);
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

async function decodeClip(file: Blob) {
  let input: Input | null = null;
  try {
    input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
    const videoTrack = await input.getPrimaryVideoTrack();
    const audioTrack = await input.getPrimaryAudioTrack();
    return { input, videoTrack, audioTrack };
  } catch {
    input?.dispose();
    return null;
  }
}
