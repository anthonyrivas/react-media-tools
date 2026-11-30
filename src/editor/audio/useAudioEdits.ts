import { useCallback, useRef, type MutableRefObject } from "react";
import type { EditorClip, ExportResult } from "../../types";
import { downloadBlob, uid } from "../../utils";
import { withClampedAudio } from "../shared/audioGain";
import {
  duplicateAfterSelected,
  extraAudioClip,
  moveClipToLayer,
  moveClipToMainTrack,
  pictureClip,
  playheadForTrim,
  removeSelectedClip,
  reorderVideoTrack,
  seekAfterRemove,
  splitClipsAtPlayhead,
} from "../shared/editorOps";
import { exportAudioTimeline } from "./exportAudio";
import type { EditorSnapshot } from "../shared/history";
import {
  clipStartMs,
  isAudioClip,
  isPastPicture,
  locateClip,
  totalDuration,
} from "../timeline/timelineMath";

type AudioSource = { file: Blob };

type AudioEdits = {
  clips: EditorClip[];
  clipsRef: MutableRefObject<EditorClip[]>;
  setClips: (update: EditorClip[] | ((current: EditorClip[]) => EditorClip[])) => EditorClip[];
  patchClipList: (id: string, patch: Partial<EditorClip>) => EditorClip[];
  selectedIdRef: MutableRefObject<string | null>;
  setSelectedId: (id: string | null) => void;
  playheadRef: MutableRefObject<number>;
  setPlayhead: (ms: number) => number;
  playingRef: MutableRefObject<boolean>;
  setPlaying: (update: boolean | ((current: boolean) => boolean)) => void;
  clipIndexRef: MutableRefObject<number>;
  skipClipSyncRef: MutableRefObject<boolean>;
  sourceMap: Record<string, AudioSource>;
  captureState: () => EditorSnapshot;
  commitCoalesced: (before: MutableRefObject<EditorSnapshot | null>) => void;
  recordHistory: () => void;
  applyLiveGain: (clip: EditorClip | null, localMs: number) => void;
  syncExtraAudio: (ms: number, autoplay: boolean) => void;
  showClip: (index: number, offsetMs: number, autoplay: boolean) => Promise<void>;
  syncToPlayhead: (ms: number, autoplay: boolean) => Promise<void>;
  seek: (ms: number) => number;
  queueScrub: (ms: number) => void;
  beginBusy: () => () => void;
  setProgress: (progress: number | null) => void;
  setError: (error: string | null) => void;
  setLastExport: (result: ExportResult | null) => void;
  lastExport: ExportResult | null;
  report: (err: unknown) => void;
  onExport?: (result: ExportResult) => void;
};

export function useAudioEdits({
  clips,
  clipsRef,
  setClips,
  patchClipList,
  selectedIdRef,
  setSelectedId,
  playheadRef,
  setPlayhead,
  playingRef,
  setPlaying,
  clipIndexRef,
  skipClipSyncRef,
  sourceMap,
  captureState,
  commitCoalesced,
  recordHistory,
  applyLiveGain,
  syncExtraAudio,
  showClip,
  syncToPlayhead,
  seek,
  queueScrub,
  beginBusy,
  setProgress,
  setError,
  setLastExport,
  lastExport,
  report,
  onExport,
}: AudioEdits) {
  const trimBeforeRef = useRef<EditorSnapshot | null>(null);
  // Guards the imperative export too, which the disabled button does not cover.
  const exportingRef = useRef(false);
  const moveBeforeRef = useRef<EditorSnapshot | null>(null);

  const appendClip = useCallback(
    (sourceId: string, durationMs: number) => {
      recordHistory();
      const clip = pictureClip(sourceId, durationMs, uid("clip"));
      const start = totalDuration(clipsRef.current);
      const main = clipsRef.current.filter((item) => !isAudioClip(item));
      const layers = clipsRef.current.filter(isAudioClip);
      // Keep main-track clips ahead of layers so the list reads in track order.
      setClips([...main, clip, ...layers]);
      setSelectedId(clip.id);
      setPlayhead(start);
      clipIndexRef.current = main.length;
    },
    [clipIndexRef, clipsRef, recordHistory, setClips, setPlayhead, setSelectedId],
  );

  /** Put a source on the layer track at `startMs` (default: the playhead). */
  const appendLayerClip = useCallback(
    (sourceId: string, durationMs: number, startMs?: number) => {
      recordHistory();
      const start = Math.max(0, startMs ?? playheadRef.current);
      const clip = extraAudioClip(sourceId, durationMs, start, uid("clip"));
      setClips((current) => [...current, clip]);
      setSelectedId(clip.id);
    },
    [playheadRef, recordHistory, setClips, setSelectedId],
  );

  const patchClip = useCallback(
    (id: string, patch: Partial<EditorClip>) => {
      const next = patchClipList(id, patch);
      const ms = playheadRef.current;
      const hit = isPastPicture(next, ms) ? null : locateClip(next, ms);
      if (hit) applyLiveGain(hit.clip, hit.offsetMs);
      syncExtraAudio(ms, playingRef.current);
    },
    [applyLiveGain, patchClipList, playheadRef, playingRef, syncExtraAudio],
  );

  const handleTrim = useCallback(
    (id: string, inMs: number, outMs: number, edge: "in" | "out") => {
      if (!trimBeforeRef.current) trimBeforeRef.current = captureState();
      skipClipSyncRef.current = true;
      const next = setClips(
        clipsRef.current.map((clip) => (clip.id === id ? withClampedAudio({ ...clip, inMs, outMs }) : clip)),
      );
      const index = next.findIndex((clip) => clip.id === id);
      const clip = next[index];
      if (!clip) return;
      const start = clipStartMs(next, index);
      const duration = Math.max(0, outMs - inMs);
      const { playhead, local } = playheadForTrim(start, duration, edge);
      setPlayhead(playhead);
      if (isAudioClip(clip)) {
        syncExtraAudio(playhead, false);
        return;
      }
      applyLiveGain(clip, local);
      clipIndexRef.current = index;
      void showClip(index, local, false);
    },
    [
      applyLiveGain,
      captureState,
      clipIndexRef,
      clipsRef,
      setClips,
      setPlayhead,
      showClip,
      skipClipSyncRef,
      syncExtraAudio,
    ],
  );

  const handleTrimEnd = useCallback(() => {
    commitCoalesced(trimBeforeRef);
    skipClipSyncRef.current = false;
    if (!playingRef.current) void syncToPlayhead(playheadRef.current, false);
  }, [commitCoalesced, playheadRef, playingRef, skipClipSyncRef, syncToPlayhead]);

  const handleMoveAudio = useCallback(
    (id: string, startMs: number) => {
      if (!moveBeforeRef.current) moveBeforeRef.current = captureState();
      patchClip(id, { startMs: Math.max(0, startMs) });
    },
    [captureState, patchClip],
  );

  const handleMoveAudioEnd = useCallback(() => {
    commitCoalesced(moveBeforeRef);
  }, [commitCoalesced]);

  const handleScrub = useCallback(
    (ms: number) => {
      playingRef.current = false;
      setPlaying(false);
      const next = setPlayhead(ms);
      const pastMain = isPastPicture(clipsRef.current, next);
      const hit = pastMain ? null : locateClip(clipsRef.current, next);
      if (hit) {
        clipIndexRef.current = hit.index;
        const selected = clipsRef.current.find((clip) => clip.id === selectedIdRef.current);
        // Scrubbing keeps a selected layer clip selected so its controls stay put.
        if (!selected || !isAudioClip(selected)) setSelectedId(hit.clip.id);
        applyLiveGain(hit.clip, hit.offsetMs);
      } else {
        applyLiveGain(null, 0);
      }
      queueScrub(next);
    },
    [
      applyLiveGain,
      clipIndexRef,
      clipsRef,
      playingRef,
      queueScrub,
      selectedIdRef,
      setPlayhead,
      setPlaying,
      setSelectedId,
    ],
  );

  const handleReorder = useCallback(
    (from: number, to: number) => {
      const next = reorderVideoTrack(clipsRef.current, from, to);
      if (!next) return;
      recordHistory();
      setClips(next);
    },
    [clipsRef, recordHistory, setClips],
  );

  const handleSeek = useCallback(
    (ms: number) => {
      playingRef.current = false;
      setPlaying(false);
      const next = seek(ms);
      const selected = clipsRef.current.find((clip) => clip.id === selectedIdRef.current);
      if (selected && isAudioClip(selected)) return;
      if (isPastPicture(clipsRef.current, next)) return;
      const hit = locateClip(clipsRef.current, next);
      if (hit) setSelectedId(hit.clip.id);
    },
    [clipsRef, playingRef, seek, selectedIdRef, setPlaying, setSelectedId],
  );

  /** Cut the selected layer clip, or the main track, at the playhead. `allTracks` cuts everything there. */
  const split = useCallback(
    (allTracks = false) => {
      const result = splitClipsAtPlayhead(
        clipsRef.current,
        playheadRef.current,
        selectedIdRef.current,
        allTracks,
        () => uid("clip"),
        { clearInnerFades: true },
      );
      if (!result) return;
      recordHistory();
      setClips(result.clips);
      if (result.nextSelectedId) setSelectedId(result.nextSelectedId);
      if (result.videoRight) {
        clipIndexRef.current = result.clips.findIndex((clip) => clip.id === result.videoRight?.id);
      }
    },
    [clipIndexRef, clipsRef, playheadRef, recordHistory, selectedIdRef, setClips, setSelectedId],
  );

  /** Move the selected clip between the main track and the layer track. */
  const toggleLayerSelected = useCallback(() => {
    const id = selectedIdRef.current;
    const selected = clipsRef.current.find((clip) => clip.id === id);
    if (!id || !selected) return;
    if (isAudioClip(selected)) {
      const result = moveClipToMainTrack(clipsRef.current, id);
      if (!result) return;
      recordHistory();
      setClips(result.clips);
      setSelectedId(result.clip.id);
      clipIndexRef.current = result.clips.findIndex((clip) => clip.id === result.clip.id);
      seek(result.startMs);
      return;
    }
    const result = moveClipToLayer(clipsRef.current, id);
    if (!result) return;
    recordHistory();
    setClips(result.clips);
    setSelectedId(result.clip.id);
    seek(playheadRef.current);
  }, [clipIndexRef, clipsRef, playheadRef, recordHistory, seek, selectedIdRef, setClips, setSelectedId]);

  const duplicateSelected = useCallback(() => {
    const result = duplicateAfterSelected(clipsRef.current, selectedIdRef.current, uid("clip"));
    if (!result) return;
    recordHistory();
    setClips(result.clips);
    setSelectedId(result.copy.id);
    if (!isAudioClip(result.copy)) {
      clipIndexRef.current = result.clips.findIndex((item) => item.id === result.copy.id);
    }
  }, [clipIndexRef, clipsRef, recordHistory, selectedIdRef, setClips, setSelectedId]);

  const deleteSelected = useCallback(() => {
    const result = removeSelectedClip(clipsRef.current, selectedIdRef.current);
    if (!result) return;
    recordHistory();
    setClips(result.clips);
    setSelectedId(result.neighbor?.id ?? null);
    const nextTime = seekAfterRemove(result.clips, result.neighbor, result.index, playheadRef.current);
    if (nextTime != null) seek(nextTime);
  }, [clipsRef, playheadRef, recordHistory, seek, selectedIdRef, setClips, setSelectedId]);

  const exportAudio = useCallback(async () => {
    if (!clips.length || exportingRef.current) return null;
    exportingRef.current = true;
    const endBusy = beginBusy();
    setProgress(0);
    setError(null);
    try {
      const result = await exportAudioTimeline({
        clips: clips.map((clip) => ({
          ...clip,
          file: sourceMap[clip.sourceId]?.file ?? new Blob(),
        })),
        onProgress: setProgress,
      });
      setLastExport(result);
      onExport?.(result);
      return result;
    } catch (err) {
      report(err);
      return null;
    } finally {
      exportingRef.current = false;
      endBusy();
      setProgress(null);
    }
  }, [clips, beginBusy, onExport, report, setError, setLastExport, setProgress, sourceMap]);

  const download = useCallback(
    (filename?: string) => {
      if (!lastExport) return;
      downloadBlob(lastExport.blob, filename ?? lastExport.filename);
    },
    [lastExport],
  );

  return {
    appendClip,
    appendLayerClip,
    patchClip,
    handleTrim,
    handleTrimEnd,
    handleMoveAudio,
    handleMoveAudioEnd,
    handleScrub,
    handleReorder,
    handleSeek,
    split,
    toggleLayerSelected,
    duplicateSelected,
    deleteSelected,
    exportAudio,
    download,
  };
}
