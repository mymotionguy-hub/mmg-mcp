# MMG MCP 6.5.0 — combined Premiere Pro power upgrade

This candidate combines the proposed 6.5.0 and 6.6.0 scope: advanced Premiere controls plus locally executed media intelligence. It adds **36 tools** (108 registry entries overall; 50 Premiere tools including the 14 existing ones). Studio discovers them automatically through its existing `pr_` prefix. After Effects tools, automatic script approval settings, authenticated bridge, website and release-fetching mechanism remain unchanged.

## New Premiere capabilities

| Area | Tool | Purpose |
|---|---|---|
| Timeline | `pr_getClipDetails` | Clip ID, media/source range, components and animation parameters |
| | `pr_trackControl` | Mute and lock tracks where supported |
| | `pr_addTracks` | Experimental QE track creation; verifies counts |
| | `pr_timelineAudit` | Track gaps, disabled clips, offline items and locks |
| | `pr_removeRanges` | Dry run or copy sequence and ripple-delete reviewed nonoverlapping ranges |
| Effects | `pr_getEffects` | Experimental QE available-effect discovery |
| | `pr_addEffect` | Experimental QE effect application on unambiguous clip |
| | `pr_setEffectProperties` | Static effect parameter values |
| | `pr_setKeyframes` | Native editable keyframes (linear, hold, supported Bezier) |
| | `pr_copyEffectSettings` | Copy compatible existing effect parameters and keyframes |
| | `pr_motionPreset` | Editable fade-in/out and zoom-in/out |
| Audio | `pr_audioGain` | Static dB level and relative adjustments |
| | `pr_audioKeyframes` | Editable audio volume automation |
| | `pr_duckMusic` | Duck music around reviewed dialogue intervals |
| | `pr_analyzeAudio` | FFmpeg source peak/mean dBFS plus padded silence intervals |
| | `pr_normalizeAudio` | Source peak normalization plan or application |
| | `pr_planSilenceRemoval` | Map silence source intervals to timeline cut plan |
| | `pr_syncAudio` | Estimate timing offset between recordings with matching audio |
| Captions & graphics | `pr_importMogrt` | Place local MOGRT and inspect editable parameters |
| | `pr_editMogrt` | Change exposed template text, numeric and compatible properties |
| | `pr_animatedCaptions` | Copy sequence, place/trim supplied animated caption MOGRTs |
| | `pr_importCaptions` | Import SRT as caption track |
| | `pr_createSrt` | Write new ordered timestamped subtitle file |
| | `pr_transcribe` | Local whisper.cpp speech-to-text background job |
| | `pr_captionFromTranscript` | Create SRT from transcript and optionally import |
| Footage | `pr_probeFootage` | Metadata and audio/video stream details |
| | `pr_viewFootage` | Contact sheets for visual AI review |
| | `pr_detectScenes` | Estimate scene transitions |
| | `pr_detectBeats` | Estimate rhythmic onset/beat timestamps and tempo |
| | `pr_markMediaEvents` | Preview or place beat/scene markers on matched timeline clip |
| Export | `pr_queueExport` | Queue Adobe Media Encoder export with approved preset |
| | `pr_startExports` | Explicitly start entire AME queue |
| | `pr_exportStatus` | Callback status and output existence/size check |
| Infrastructure | `pr_mediaCapabilities` | See installed media engines |
| | `pr_mediaJobStatus` | Poll background job and retrieve result |
| | `pr_cancelMediaJob` | Cancel running analysis |

All new media intelligence runs locally. Input media, SRTs, MOGRTs, export presets and new output paths are checked against selected folders in Studio mode. No remote process command, script interpreter tool, or global approval bypass has been added. Existing legacy direct MCP behavior without folder grants is unchanged. Long analytics return a job ID immediately rather than blocking the Studio 75-second RPC deadline, and the server limits concurrent jobs to two. Poll results in the same MCP session, and avoid sending concurrent edits to the Adobe host.

## Local transcription setup (optional)

The installers already provide FFmpeg/FFprobe; the new transcription tool requires a separate local `whisper-cli` (whisper.cpp) executable plus compatible model. It does not download models or send the user's recordings to a cloud service. IT should obtain the trusted binary and model locally and verify with `whisper-cli --help`.

Configure a local JSON file `whisper-config.json` within the existing MMG MCP/Studio directory:
- macOS: `~/Library/Application Support/MMG MCP/Studio/whisper-config.json`
- Windows: `%LOCALAPPDATA%\MMG MCP\Studio\whisper-config.json`

JSON example (change both values to actual absolute file paths):
```json
{"binary":"/absolute/path/to/whisper-cli","model":"/absolute/path/to/ggml-base.bin"}
```
Alternatively the local operator may set MMG_WHISPER_BINARY and MMG_WHISPER_MODEL in the launching environment. These cannot be set by remote MCP tool arguments. Check `pr_mediaCapabilities`, then submit `pr_transcribe` on a test recording and poll. Whisper returns segment-level timings, not verified word-level alignment. For animated word graphics, supply reviewed word timestamps and a trusted silent pre-animated AE-created MOGRT with an exposed text property; this release does not bundle a MOGRT. Use batches of up to 30 cues on consecutive copies, with a dedicated video track and empty audio track. CLI-generated captions remain editable Premiere subtitle tracks; stylized graphics remain editable MOGRTs.

## Example workflows

**Silence removal:** read timeline and clip IDs → analyze exact source span with `pr_analyzeAudio` → poll `pr_mediaJobStatus` → `pr_planSilenceRemoval` → review other tracks/gaps and add markers if needed → dry-run `pr_removeRanges` → apply with a unique copy name. Original sequence remains unchanged; a failed operation may leave a partial copy. Use short ranges and inspect after each batch. Existing captions/markers, linked/grouped clips and complex sequences need manual review after ripple edits.

**Caption generation:** `pr_transcribe` → poll → review transcript → `pr_captionFromTranscript` with new approved SRT path, optional source offset and timeline offset. For text correction use `pr_createSrt` with edited cues. Import in the target sequence.

**Music and effects:** analyze music beats → preview `pr_markMediaEvents` → apply markers → use existing cuts and transitions. Inspect exact native parameter values with `pr_getClipDetails` before adding effects, keyframes or copying settings. QE is an undocumented API and may differ by Premiere version or language.

**Export:** choose an approved Adobe .epr preset and new filename → `pr_queueExport` → inspect AME queue → confirm `pr_startExports` only if starting ALL AME jobs is intended → poll `pr_exportStatus`. AME callbacks are best-effort; verify in AME UI. Output existence is not proof of export completion. Do not reuse an output path or assume queued jobs stop upon disconnect/folder revocation.

## Automated tests and outstanding live verification

Run `cd server && npm ci && npm test` on the OS build host. The Linux development verification used the installed system FFmpeg 7.1.6 in place of the ffmpeg-static binary (npm install scripts skipped) and the package's ffprobe. It checked TypeScript build, ES3 parse, MCP registry/bridge, existing AE and folder/approval regression, generated WAV and video scene detection, signal processing, job status, transcription JSON parsing, SRT creation and path enforcement, and mock Premiere operations.

No Adobe Premiere Pro, Adobe Media Encoder or real whisper.cpp model was available in the Linux workspace. This is a source release candidate, not a verified or signed installer. Real native tests are mandatory before tagging a production release:
1. Install on a disposable macOS Apple Silicon workstation; connect the Premiere panel and verify 50 pr_ tools. Confirm old AE tools and session-based auto approval remain unchanged.
2. Create 20-second disposable sequence; check stable IDs, track mute/lock, add tracks/effects, inspect exact keys. Verify keyframes on a clip with a non-zero source in point and on different FPS sequences; verify undo and real frame output.
3. Test peak normalization and ducking on audio clips, compare visible volume keyframes, sync separately recorded files using reported offset.
4. Generate a transcript from a non-sensitive test recording; review timestamps, create/import SRT; test an animated silent MOGRT with three cues, inspect timing/text and preserve original.
5. Analyze silence, beats and scenes on test footage. Preview markers and inspect them. Apply a short silence cut plan on a copy, verify all tracks stay synchronized and no media is deleted. Do not use on production footage until validated.
6. Export a small sequence through AME using a local preset. Check queue, actual output file, codec, status, and error behavior. Test a pre-existing output path (must be rejected).
7. Test selected-folder denial, symlink denial, repeated job polling, disconnect/reconnect, existing tool regressions. Verify all three native installers on target OSs before publishing.

## Release

Keep the GitHub candidate branch separate from the live release until tests pass. Build and validate mac-arm64, mac-x64 and windows-x64 using the existing native builder, same Studio origin, correct code signing and production tag. Do not overwrite v6.4.1. The existing Studio installer catalog/release workflow is not modified. Bumping source versions does not publish or install the update.
