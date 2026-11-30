import { useCallback, useEffect, useMemo, useRef, type MutableRefObject } from "react";
import type { EditorClip } from "../../types";
import { envelopeAt } from "../shared/audioGain";
import {
  attachElementGraph,
  clearMediaElement,
  cueMediaClip,
  playheadFromClipTime,
  sameSourceCutContinues,
} from "../shared/editorPlayback";
import {
  audioTrackClips,
  clamp,
  clipDuration,
  clipStartMs,
  isAudioClip,
  isPastPicture,
  isVideoClip,
  locateClip,
  timelineDuration,
  totalDuration,
  videoTrackClips,
} from "../timeline/timelineMath";
import { useExtraAudio } from "../shared/useExtraAudio";
import { useLiveGraph } from "../shared/useLiveGraph";
import { usePlaybackClock } from "../shared/usePlaybackClock";
import { usePlayheadScrub } from "../shared/usePlayheadScrub";

type PreviewSource = { id: string; url: string };

type AudioPreview = {
  clips: EditorClip[];
  clipsRef: MutableRefObject<EditorClip[]>;
  sourcesRef: MutableRefObject<Record<string, PreviewSource>>;
  playheadRef: MutableRefObject<number>;
  setPlayhead: (ms: number) => number;
  playing: boolean;
  playingRef: MutableRefObject<boolean>;
  setPlaying: (update: boolean | ((current: boolean) => boolean)) => void;
  clipIndexRef: MutableRefObject<number>;
  loadedSourceIdRef: MutableRefObject<string | null>;
  syncGenRef: MutableRefObject<number>;
  seekingRef: MutableRefObject<boolean>;
  skipClipSyncRef: MutableRefObject<boolean>;
};

/**
 * Preview for `AudioEditor`: one `<audio>` plays the magnetic main track in
 * order, and layer clips (`kind: "audio"`) play on their own elements on top.
 * When layers run past the main track, the playhead keeps going on a wall clock.
 */
export function useAudioPreview({
  clips,
  clipsRef,
  sourcesRef,
  playheadRef,
  setPlayhead,
  playing,
  playingRef,
  setPlaying,
  clipIndexRef,
  loadedSourceIdRef,
  syncGenRef,
  seekingRef,
  skipClipSyncRef,
}: AudioPreview) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const { audioCtxRef, gainNodeRef, mediaSourceRef } = useLiveGraph();
  const layerClips = useMemo(() => audioTrackClips(clips), [clips]);

  useEffect(() => {
    return () => {
      void audioCtxRef.current?.close().catch(() => undefined);
    };
  }, [audioCtxRef]);

  const connectGraph = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    attachElementGraph(audio, { audioCtxRef, gainNodeRef, mediaSourceRef });
  }, [audioCtxRef, gainNodeRef, mediaSourceRef]);

  const { extraAudioEls, syncExtraAudio, pauseExtraAudio } = useExtraAudio({
    clipsRef,
    sourcesRef,
    audioCtxRef,
    connectGraph,
  });

  /** Main-track gain. `null` silences it (past the main track, or nothing under the playhead). */
  const applyLiveGain = useCallback(
    (clip: EditorClip | null, localMs: number) => {
      const value = clip ? envelopeAt(clip, localMs) : 0;
      if (gainNodeRef.current) {
        gainNodeRef.current.gain.value = value;
        return;
      }
      const audio = audioRef.current;
      if (audio) audio.volume = Math.min(1, Math.max(0, value));
    },
    [gainNodeRef],
  );

  const showClip = useCallback(
    async (index: number, offsetMs: number, autoplay: boolean) => {
      const audio = audioRef.current;
      const clipsNow = clipsRef.current;
      const clip = clipsNow[index];
      if (!audio || !clip || isAudioClip(clip)) return;
      const source = sourcesRef.current[clip.sourceId];
      if (!source) return;

      const gen = (syncGenRef.current += 1);
      seekingRef.current = true;
      clipIndexRef.current = index;
      const local = clamp(offsetMs, 0, clipDuration(clip));
      const target = (clip.inMs + local) / 1000;
      applyLiveGain(clip, local);

      try {
        await cueMediaClip({
          media: audio,
          sourceId: source.id,
          url: source.url,
          targetSeconds: target,
          autoplay,
          gen,
          syncGen: () => syncGenRef.current,
          loadedSourceIdRef,
          connectGraph,
          resume: () => void audioCtxRef.current?.resume(),
        });
      } finally {
        if (gen === syncGenRef.current) seekingRef.current = false;
      }
    },
    [
      applyLiveGain,
      audioCtxRef,
      clipIndexRef,
      clipsRef,
      connectGraph,
      loadedSourceIdRef,
      seekingRef,
      sourcesRef,
      syncGenRef,
    ],
  );

  /** Past the main track: park the main element and let layers carry the sound. */
  const silenceMain = useCallback(() => {
    audioRef.current?.pause();
    applyLiveGain(null, 0);
    syncGenRef.current += 1;
    seekingRef.current = false;
  }, [applyLiveGain, seekingRef, syncGenRef]);

  const syncToPlayhead = useCallback(
    async (ms: number, autoplay: boolean) => {
      syncExtraAudio(ms, autoplay);
      const hit = isPastPicture(clipsRef.current, ms) ? null : locateClip(clipsRef.current, ms);
      if (!hit) {
        silenceMain();
        return;
      }
      await showClip(hit.index, hit.offsetMs, autoplay);
    },
    [clipsRef, showClip, silenceMain, syncExtraAudio],
  );

  const seek = useCallback(
    (ms: number) => {
      const next = setPlayhead(ms);
      const hit = locateClip(clipsRef.current, next);
      if (hit && !isPastPicture(clipsRef.current, next)) {
        clipIndexRef.current = hit.index;
        applyLiveGain(hit.clip, hit.offsetMs);
      }
      void syncToPlayhead(next, playingRef.current);
      return next;
    },
    [applyLiveGain, clipIndexRef, clipsRef, playingRef, setPlayhead, syncToPlayhead],
  );

  const queueScrub = usePlayheadScrub(syncToPlayhead);

  useEffect(() => {
    if (playing) return;
    audioRef.current?.pause();
    pauseExtraAudio();
  }, [pauseExtraAudio, playing]);

  useEffect(() => {
    if (!clips.length) {
      clearMediaElement(audioRef.current);
      loadedSourceIdRef.current = null;
      if (playheadRef.current !== 0) setPlayhead(0);
      return;
    }
    const total = timelineDuration(clips);
    if (playheadRef.current > total) setPlayhead(total);
    const hit = isPastPicture(clips, playheadRef.current) ? null : locateClip(clips, playheadRef.current);
    if (hit) {
      clipIndexRef.current = hit.index;
      applyLiveGain(hit.clip, hit.offsetMs);
    }
    if (skipClipSyncRef.current) return;
    if (!playingRef.current) void syncToPlayhead(playheadRef.current, false);
  }, [
    applyLiveGain,
    clipIndexRef,
    clips,
    loadedSourceIdRef,
    playheadRef,
    playingRef,
    setPlayhead,
    skipClipSyncRef,
    syncToPlayhead,
  ]);

  const stopAtEnd = useCallback(() => {
    playingRef.current = false;
    setPlaying(false);
    setPlayhead(timelineDuration(clipsRef.current));
    audioRef.current?.pause();
    pauseExtraAudio();
  }, [clipsRef, pauseExtraAudio, playingRef, setPlayhead, setPlaying]);

  const goToNextClip = useCallback(
    (keepPlaying: () => void) => {
      const audio = audioRef.current;
      const clipsNow = clipsRef.current;
      const prev = clipsNow[clipIndexRef.current];
      const main = videoTrackClips(clipsNow);
      const mainIndex = prev ? main.findIndex((item) => item.id === prev.id) : -1;
      const nextClip = main[mainIndex + 1];
      if (!nextClip) {
        const mainEnd = totalDuration(clipsNow);
        const timeline = timelineDuration(clipsNow);
        silenceMain();
        if (mainEnd < timeline && playheadRef.current < timeline - 30) {
          if (playheadRef.current < mainEnd) setPlayhead(mainEnd);
          syncExtraAudio(playheadRef.current, true);
          return;
        }
        stopAtEnd();
        return;
      }

      const nextIndex = clipsNow.findIndex((item) => item.id === nextClip.id);
      clipIndexRef.current = nextIndex;
      setPlayhead(clipStartMs(clipsNow, nextIndex));
      applyLiveGain(nextClip, 0);

      if (
        audio &&
        sameSourceCutContinues(prev, nextClip, loadedSourceIdRef.current, audio.currentTime * 1000)
      ) {
        keepPlaying();
        return;
      }

      void showClip(nextIndex, 0, true);
    },
    [
      applyLiveGain,
      clipIndexRef,
      clipsRef,
      loadedSourceIdRef,
      playheadRef,
      setPlayhead,
      showClip,
      silenceMain,
      stopAtEnd,
      syncExtraAudio,
    ],
  );

  usePlaybackClock({
    playing,
    mediaRef: audioRef,
    seekingRef,
    playingRef,
    audioCtxRef,
    onPlay: async () => {
      syncExtraAudio(playheadRef.current, true);
      const pastMain = isPastPicture(clipsRef.current, playheadRef.current);
      if (pastMain) silenceMain();
      const hit = pastMain ? null : locateClip(clipsRef.current, playheadRef.current);
      await (hit ? showClip(hit.index, hit.offsetMs, true) : Promise.resolve());
      syncExtraAudio(playheadRef.current, true);
    },
    onTick: ({ dt, keepPlaying }) => {
      const audio = audioRef.current;
      if (!audio || seekingRef.current) return true;
      const clipsNow = clipsRef.current;
      const index = clipIndexRef.current;
      const clip = clipsNow[index];
      const inMain = clip && isVideoClip(clip) && !isPastPicture(clipsNow, playheadRef.current);

      if (inMain && clip) {
        const sourceTime = audio.currentTime * 1000;
        if (sourceTime >= clip.outMs || audio.ended) {
          goToNextClip(keepPlaying);
        } else {
          const next = playheadFromClipTime(clipsNow, index, sourceTime);
          if (next != null) {
            setPlayhead(next);
            applyLiveGain(clip, sourceTime - clip.inMs);
            syncExtraAudio(next, true);
            keepPlaying();
          }
        }
        return true;
      }

      // Only layers left (or no main track at all): advance on the frame clock.
      const timeline = timelineDuration(clipsNow);
      const next = Math.min(timeline, playheadRef.current + dt);
      setPlayhead(next);
      syncExtraAudio(next, true);
      if (next >= timeline - 10) {
        stopAtEnd();
        return false;
      }
      return true;
    },
    onEnded: () => {
      const audio = audioRef.current;
      goToNextClip(() => {
        if (playingRef.current && audio?.paused && !seekingRef.current) {
          void audio.play().catch(() => undefined);
        }
      });
    },
  });

  const togglePlay = useCallback(() => {
    if (!clipsRef.current.length) return;
    if (playheadRef.current >= timelineDuration(clipsRef.current) - 250) {
      setPlayhead(0);
      const first = videoTrackClips(clipsRef.current)[0];
      clipIndexRef.current = first ? clipsRef.current.findIndex((item) => item.id === first.id) : 0;
    }
    connectGraph();
    void audioCtxRef.current?.resume();
    if (!playingRef.current) syncExtraAudio(playheadRef.current, true);
    setPlaying((value) => !value);
  }, [audioCtxRef, clipIndexRef, clipsRef, connectGraph, playheadRef, playingRef, setPlayhead, setPlaying, syncExtraAudio]);

  return {
    audioRef,
    layerClips,
    extraAudioEls,
    connectGraph,
    applyLiveGain,
    syncExtraAudio,
    showClip,
    syncToPlayhead,
    seek,
    queueScrub,
    togglePlay,
  };
}
