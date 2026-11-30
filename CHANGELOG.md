# Changelog

All notable changes to `@anthonyrivas/react-media-tools` are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

Adds audio layering to `AudioEditor`, the way `VideoEditor` already layers extra audio.

### Added

- Layer track on `AudioEditor`. Layer clips keep their own start time, mix over the magnetic main track in preview and export, can be dragged in time, and stack onto extra rows when they overlap.
- Drop an audio file on the layer lane to put it there at the drop point. `AudioEditorHandle.addSource(input, name, { layer: true, startMs })` does the same from code (`AddSourceOptions` is exported).
- **Move to layer** (L) and `AudioEditorHandle.toggleLayerSelected()` move the selected clip between the main and layer tracks.
- **Split all tracks** (Shift+S) and `split(true)` on `AudioEditor`. Plain split cuts the selected layer clip, or the main track.

### Changed

- `AudioEditor` timeline length, playhead, and export now run to the end of the last layer when it outlasts the main track. With no layers, export is unchanged.
- Video and audio editors share the extra-audio preview hook, the stem mixer used for export, and the hidden `<audio>` elements for extra clips.

### Fixed

- Calling `addSource` again with the same file right after the first call finished (for example, one sound effect on two layers) no longer drops the second clip.
- Re-rendering `VideoEditor` or `AudioEditor` with a new `sources` array that holds the same entries (same `id`, or the same `Blob`) no longer appends duplicate clips. Before, every parent render added another copy, and an `onChange` that set parent state could loop forever. `addSource` still adds a clip every time it is called.

## [0.5.0] - 2026-09-22

Internal cleanup so the editors and timeline are easier to change and test. Behavior is meant to stay the same.

### Changed

- Shared editor helpers and hooks for clip lists, undo/redo, file drop, mixer (gain/mute/fades/normalize), hotkeys, playback clock, editor session (selection/playhead/sources/status), and media DOM (source ids, seek, drop filters). `VideoEditor` and `AudioEditor` no longer copy that logic.
- Timeline clip rows, waveforms, and trim/fade tooltips live in `TimelineClip`. Layout and pointer math (ruler ticks, playhead mapping, trim snap, fade drags) live beside the view.
- Timeline zoom, measure, playhead follow, and pointer gestures live in `useTimelineInteraction`. Split, unlink, duplicate, and delete list updates live in `editorOps`. Preview (live graph, extra audio, clock, blank frame) lives in `useVideoPreview` / `useAudioPreview`.
- Ingest, thumbs, and timeline/export callbacks live in `useEditorIngest`, `useClipThumbs`, `useVideoEdits`, and `useAudioEdits`. Shared toolbar/mixer/preview chrome is `EditorChrome`. Composer drawing is `composerDraw`.
- `MediaComposer` source capture, audio graph, hidden videos, and recorder session (queue, duration, pause/resume, chunk recorder) live beside the class. `AudioCapture` uses the same session helpers.
- Editor internals sit in `shared/`, `timeline/`, `video/`, and `audio/`. Recorder internals sit in `shared/`, `video/`, and `audio/`. Public components stay at `editor/` and `recorder/` so package exports do not change.
- Editor hotkeys resolve to commands beside the hook. Timeline clip layout/classes live in `timelineClipView`. `VideoRecorder` stage and source/action chrome live beside the component.
- `AudioRecorder` stage and actions live beside the component. `VideoEditor` / `AudioEditor` layout chrome and empty/mixer copy live beside each editor. Timeline pointer-move and pointer-up dispatch by drag kind. Video export codec pick and picture-write loops sit beside `exportTimeline`.

### Fixed

- Audio editor export always sends stereo 48 kHz buffers to the encoder, so a mono recording no longer fails when a stereo silence pad is appended.

## [0.4.0] - 2026-09-22

Puts clip audio controls and a second audio track into `VideoEditor`.

### Added

- Extra audio track on `VideoEditor`: drop or `addSource` an audio file to place it at the playhead. Drag to slip in time. Overlapping extras mix in preview and export, and stack onto extra timeline rows so they stay selectable.
- `EditorClip.kind`, `startMs`, and `linkedClipId`. Omitted `kind` stays magnetic (including `AudioEditor`).
- **Unlink audio** (U) moves a video clip’s soundtrack onto the extra track for J/L cuts. Picture stays silent in preview and export; the sound exists only on that track.
- **Split all tracks** (Shift+S) cuts picture and extra audio at the playhead. Linked halves stay paired.
- `VideoEditorHandle.unlinkSelected()`.
- **Duplicate** (D) copies the selected clip in `VideoEditor` and `AudioEditor`. Picture copies follow the original on the magnetic track; extra-audio copies start when the original ends.
- Demo app shows Download on the recorders and editors (`showDownload`).
- Trim handles snap to a hovered clip: extra audio ↔ video uses in→start / out→end; extra-audio neighbors snap to the nearest start or end. Hovering another clip’s trim handle snaps to that edge, clamped to min length and source bounds.
- Timeline zoom goes down to 0.5× (tenths). 1× leaves about 50px after the last clip so you can trim longer; zooming out gives more of that room.

### Changed

- Video clips already had gain, mute, fades, and normalize; export now mixes those envelopes with extra-track audio. Mixer controls stay disabled on picture-only clips (unlinked or silent sources).
- `VideoEditor` Open file / drop accepts audio as well as video. Export still needs at least one picture clip.
- While a trim handle is down, clip boxes and the ruler stay put; only the handle (and a dim overlay) follow the pointer until release.
- Magnetic snap uses a constant pixel radius, so zoom no longer changes how far away cuts attract.

### Fixed

- Extra-audio clips were drawn `8px` to the right of the picture track and ruler.
- Extra-track audio could stay silent in preview because `play()` ran after the click/key gesture.
- Extra-audio rows no longer reshuffle by length while trimming; a clip keeps its lane even if a shorter edit could fit on a row above.
- Camera overlay could freeze after screen capture started because the webcam `<video>` was not in the document. Source videos stay mounted (and playing) so the pip keeps moving.
- Camera overlay froze when switching to the shared tab: background tabs pause `requestAnimationFrame`. Compositing now follows live camera/screen tracks so frames keep arriving while the recorder is hidden.
- Playhead stopped at the last picture clip when extra audio ran longer. It now follows the full timeline; preview shows a blank frame in that tail (export already padded with black).
- Stopping a recording released the camera but left screen capture running. Stop now ends the display-media stream too.

## [0.3.0] - 2026-09-21

Adds a standalone audio editor.

### Added

- `AudioEditor` for standalone audio timelines: ingest `AudioRecorder` blobs and audio files, trim/split/reorder, gain, mute, fade in/out (drag on the clip waveform), normalize, and export an audio `Blob` (M4A or WebM).
- Clip fields `volume`, `muted`, `fadeInMs`, and `fadeOutMs` on `EditorClip` (optional; `VideoEditor` still ignores them).

### Fixed

- Audio editor preview waveform used editor foreground, so it vanished in light mode.

## [0.2.0] - 2026-09-21

Adds an audio-only recorder and aligns compact toolbar controls across the package.

### Added

- `AudioRecorder` for microphone takes that produce an audio `Blob` (WebM/Opus, or M4A on Safari). Pause, resume, and `showDownload` match `VideoRecorder`.
- `AudioRecordingResult`: `{ blob, mimeType, filename, durationMs }`.
- `pickAudioMimeType()` for audio-only `MediaRecorder` types; `extensionForMime` also maps `m4a` / `ogg` / `mp3`.
- Shared icon buttons for compact tools (sources, pause/resume, download, editor tools, zoom).

### Changed

- Recorder source toggles, pause/resume, download, and timeline zoom use the same icon buttons as the editor. Start, Stop, Export, and Fit stay labeled text.
- `downloadLabel` on `VideoEditor` is the accessible name of the Download icon.

## [0.1.0] - 2026-09-20

Initial public release: in-browser React recorder and editor. Nothing is uploaded; both components produce a `Blob`.

### Added

- `VideoRecorder` for camera, screen, or camera-on-screen composition, with optional microphone and system audio, pause/resume, and a movable camera overlay.
- `VideoEditor` for trim, split, reorder, preview, undo/redo, timeline zoom, waveform overlay, and client-side export (Mediabunny / WebCodecs).
- Imperative handles (`start` / `stop` / `addSource` / `exportVideo` / `download`, and related methods) so hosts can skip built-in Download and Open file controls.
- `exportLabel` and `downloadLabel` on the editor; `showDownload` and `showOpenFile` default to off.
- Dark palette by default; `data-theme="light"` or `data-theme="dark"` on an ancestor switches tokens (`rmt-*` CSS variables).
- Helpers `detectCapabilities`, `pickMimeType`, and `extensionForMime`.

[Unreleased]: https://github.com/anthonyrivas/react-media-tools/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/anthonyrivas/react-media-tools/releases/tag/v0.4.0
[0.3.0]: https://github.com/anthonyrivas/react-media-tools/releases/tag/v0.3.0
[0.2.0]: https://github.com/anthonyrivas/react-media-tools/releases/tag/v0.2.0
[0.1.0]: https://github.com/anthonyrivas/react-media-tools/releases/tag/v0.1.0
