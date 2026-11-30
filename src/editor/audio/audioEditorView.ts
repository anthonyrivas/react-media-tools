import type { EditorClip } from "../../types";
import { audioClipStart, audioClipsAt, isPastPicture, locateClip } from "../timeline/timelineMath";

export function audioEditorEmptyBody(showOpenFile: boolean): string {
  return showOpenFile
    ? "Drop audio here, send a recording, or open a file."
    : "Drop audio here, or send a recording.";
}

export function audioEditorEmptyHint(showOpenFile: boolean): string {
  return showOpenFile
    ? "Drop audio, send a recording, or open a file."
    : "Drop audio, or send a recording.";
}

export function audioMixerText(selected: EditorClip | null, gainPercent: number): string {
  if (!selected) return "—";
  return selected.muted ? "Muted" : `${gainPercent}%`;
}

/**
 * Clip the stage waveform follows: a selected layer under the playhead, then the
 * main-track clip there, then any layer there, then the main track's last frame,
 * then whatever is selected.
 */
export function stageClipAt(
  clips: EditorClip[],
  selectedId: string | null,
  playheadMs: number,
): { clip: EditorClip; localMs: number } | null {
  const layersHere = audioClipsAt(clips, playheadMs);
  const selectedLayer = layersHere.find((clip) => clip.id === selectedId);
  if (selectedLayer) return { clip: selectedLayer, localMs: playheadMs - audioClipStart(selectedLayer) };
  const hit = locateClip(clips, playheadMs);
  if (hit && !isPastPicture(clips, playheadMs)) return { clip: hit.clip, localMs: hit.offsetMs };
  const layer = layersHere[0];
  if (layer) return { clip: layer, localMs: playheadMs - audioClipStart(layer) };
  if (hit) return { clip: hit.clip, localMs: hit.offsetMs };
  const selected = clips.find((clip) => clip.id === selectedId);
  return selected ? { clip: selected, localMs: 0 } : null;
}

export const LAYER_TRACK_HINT = "Layer track · drop audio here to play it over the main track";
