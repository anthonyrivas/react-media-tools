import { useCallback, useRef, type MutableRefObject } from "react";
import type { EditorClip } from "../../types";
import { applyExtraAudioElement, extraAudioAtPlayhead } from "./editorPlayback";
import { isAudioClip } from "../timeline/timelineMath";

type ExtraSource = { id: string; url: string };

/**
 * Hidden `<audio>` elements for free-positioned (`kind: "audio"`) clips. Each one
 * routes through its own gain node on the editor's shared `AudioContext`, so
 * overlapping clips mix in preview.
 */
export function useExtraAudio({
  clipsRef,
  sourcesRef,
  audioCtxRef,
  connectGraph,
}: {
  clipsRef: MutableRefObject<EditorClip[]>;
  sourcesRef: MutableRefObject<Record<string, ExtraSource>>;
  audioCtxRef: MutableRefObject<AudioContext | null>;
  connectGraph: () => void;
}) {
  const extraAudioEls = useRef(new Map<string, HTMLAudioElement>());
  const extraGainNodes = useRef(new Map<string, GainNode>());
  const extraConnected = useRef(new Set<string>());

  /** Forget per-element nodes after the shared context was closed and replaced. */
  const resetExtraGraph = useCallback(() => {
    extraConnected.current.clear();
    extraGainNodes.current.clear();
  }, []);

  const connectExtra = useCallback(
    (id: string, el: HTMLAudioElement) => {
      connectGraph();
      const ctx = audioCtxRef.current;
      if (!ctx || ctx.state === "closed" || extraConnected.current.has(id)) return;
      try {
        const gain = ctx.createGain();
        const source = ctx.createMediaElementSource(el);
        source.connect(gain);
        gain.connect(ctx.destination);
        extraGainNodes.current.set(id, gain);
        extraConnected.current.add(id);
        void ctx.resume();
      } catch {
        extraGainNodes.current.delete(id);
      }
    },
    [audioCtxRef, connectGraph],
  );

  const syncExtraAudio = useCallback(
    (ms: number, autoplay: boolean) => {
      const clipsNow = clipsRef.current;
      extraAudioEls.current.forEach((el, id) => {
        const clip = clipsNow.find((item) => item.id === id);
        if (!clip || !isAudioClip(clip)) {
          el.pause();
          return;
        }
        const source = sourcesRef.current[clip.sourceId];
        if (!source) {
          el.pause();
          return;
        }
        connectExtra(id, el);
        applyExtraAudioElement(
          el,
          extraAudioAtPlayhead(clip, ms),
          source,
          extraGainNodes.current.get(id),
          autoplay,
        );
      });
    },
    [clipsRef, connectExtra, sourcesRef],
  );

  const pauseExtraAudio = useCallback(() => {
    extraAudioEls.current.forEach((el) => el.pause());
  }, []);

  return { extraAudioEls, resetExtraGraph, syncExtraAudio, pauseExtraAudio };
}
