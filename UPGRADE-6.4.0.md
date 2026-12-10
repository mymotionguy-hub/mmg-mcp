# MMG MCP 6.4.0 — advanced After Effects tools

Source baseline: original MCP ZIP plus the 6.3.1 GitHub patch (interactive panel, folder permissions, authenticated bridge and native release build). This package changes only the MCP repository. No Claude API, integrated chat or new backend endpoints are required. The source is not a signed or prebuilt installer. Do not publish a production release before local testing.

## Test on Apple Silicon with the existing Studio website

1. Quit After Effects/Premiere and stop Studio with Ctrl+C. Keep ngrok running. Extract this ZIP to a new directory and retain your known-working 6.3.1 folder and Studio database. If you made local fixes after the hotfix, review the incremental patch rather than replacing them. The ZIP has a top-level `mmg-mcp-main` folder; put it next to the Studio folder (or pass its full path using MMG_MCP_SOURCE).
2. In the MCP folder, run `cd server && npm ci && npm test`. This needs network access. Use Node 22 and the existing dependency versions. Fix any npm/build/test errors before building.
3. In VS Code open the current `mmg-mcp-studio-main` project. Run `MMG_DEV_INSTALLER_SOURCE=local MMG_DEV_ORIGIN=https://deck-unfair-proud.ngrok-free.dev MMG_MCP_SOURCE=../mmg-mcp-main npm run dev`. Use your actual ngrok URL. This assumes the 6.3.1 hotfix or later Studio distribution update. The old `native/dev.mjs` ignores MMG_DEV_ORIGIN, so verify it recognizes that setting. Do not modify your existing database or disable gateway security. If the source directory has a different name, use its absolute path.
4. Download the rebuilt development package from the website and install with Adobe apps closed. Reopen AE and reconnect if necessary. Confirm the panel says 6.4.0 and the correct gateway. Re-select folders if required. Reconnect the Claude connector if its cached tool list does not refresh. Existing installed packages do not automatically change.
5. Test against a disposable project and non-sensitive sample assets before updating team PCs. See the acceptance checklist below.

## New tools (33; 72 total registry entries across all applications, 33 additions relative to 6.3.1)

- Project/asset: `ae_getProjectState`, `ae_importFiles`, `ae_addProjectItem`, `ae_createFolder`, `ae_moveProjectItem`, `ae_replaceFootage`.
- Vector graphics: `ae_createPath`, `ae_editPath`, `ae_addStroke`, `ae_addFill`, `ae_addTrimPaths`, `ae_addRepeater`, `ae_addMask`, `ae_setTrackMatte`, `ae_setBlendMode`.
- Animation/layer editing: `ae_copyLayers`, `ae_timeRemap`, `ae_copyKeyframes`, `ae_setMotionBlur`, `ae_setAudioLevels`, `ae_addMarker`, `ae_setLayerSwitches`, `ae_applyPreset` (logoReveal, pulse, spin, lowerThirdIn, fadeOut).
- Inspection: `ae_listFonts`, `ae_inspectProperties`.
- Rendering: `ae_addToRenderQueue`, `ae_getRenderQueue`, `ae_setRenderSettings`, `ae_startRender`.
- Project saving: `ae_saveProject`, `ae_saveProjectAs`.
- Script and approval status: `ae_runScript`, `ae_getApprovalStatus`.

Tool listing remains app-specific via the existing Studio gateway. Read project state before editing; use stable project item IDs. Shape coordinates are relative to their selected layer/group, and tangent vectors relative to each vertex. Use property paths returned by inspection for subsequent edits. Existing visual preview (`ae_exportFrame`), old presets and batch tools remain. New structured AE tools participate in undo and are available to `ae_batch` when safe. Import/replace are server-side checked and cannot be called from batch. Local approval operations cannot be batched.

### Approval behavior

The AE panel has an Advanced approvals section. Scripts are disabled by default. An employee must explicitly enable them for that panel session, then approve the exact displayed script for each operation. Save/Save As and render configuration/start also require local approval. The tool returns a pending request ID immediately; Claude must call `ae_getApprovalStatus` to see completion, rejection, expiry, or failure. Requests expire after 120 seconds if not approved. No remote approval endpoint exists. Approved operations are not automatically retried. A local audit records operation, ID, status and a SHA-256 hash of reviewed arguments (not script content). Logs are in the existing MMG MCP/Studio local application support directory.

**Script execution is not sandboxed.** An approved ExtendScript can act with After Effects' full privileges, including potentially accessing files outside the selected folders, making network/system calls, or performing changes that cannot be undone. Do not approve code you cannot verify. Use structured tools first. A script's declared reason is supplied by Claude and does not prove what the script actually does. Closing the panel or disconnecting rejects unapproved requests, but cannot stop a script or render already running. Save As only accepts new absolute .aep paths; normal Save overwrites the currently opened project as usual. A render queue item is initially disabled; explicitly approve enabling it and starting rendering. Inspect actual queue and outputs before approval. Rendering can block AE and may overwrite existing output files. No full rollback is claimed.

## Three identified fixes

- `moveTo`: use `moveBefore`/`moveAfter` based on source/destination indices instead of a nonexistent `Layer.moveTo`.
- `allCaps`: use `TextDocument.fontCapsOption` rather than assigning read-only `allCaps`. Requires AE 24+.
- Missing fonts: preflight PostScript name using Fonts API when available; reject substitute fonts and check the applied font instead of merely issuing a note. AE 24+ recommended.

Three additional bugs mentioned by the team have no description or reproduction steps. They are not claimed fixed. Relevant ExtendScript docs: https://ae-scripting.docsforadobe.dev/text/textdocument/ and https://ae-scripting.docsforadobe.dev/layer/avlayer/.

## Acceptance checklist (live AE, recommended 24+)

- Existing 16 AE tool suite and Premiere workflow; verify prior folder permissions and connector.
- Create a composition; import a logo from authorized folder and place it; import from unauthorized folder must fail. Place an existing project item by ID. Replace footage from approved path.
- Draw a closed Bézier graphic, add stroke/fill and animate trim end. Inspect frame. Add mask, track matte, and multiply/screen blend modes.
- Copy parented and matted layers into a different comp. Confirm order, links, effects, and undo; external expression/rig dependencies need manual verification. Verify copied keyframes; custom ease and spatial tangents are not copied by the new keyframe tool.
- Move layer both directions; style text with caps on/off and attempt nonexistent font. Apply a preset, time remap a footage layer, mute audio and add a marker.
- Run a batch of safe edits, undo once. Inspect nested properties and export frame. Queue a test render, choose non-existing output, approve settings and start render; verify actual output. Test Save As with a disposable new project filename.
- Test script opt-in with simple harmless `app.project.numItems;`; inspect exact script in panel. Reject first, then approve a fresh request. Verify status and audit. Never test against production projects.

## Test status

8 focused automated mock/bridge tests + 1 existing folder-policy test passed. ES3 syntax parsed all 15 JSX files. Three changed TypeScript files passed transpilation (syntax only). Full dependency install failed offline because zod-to-json-schema was not cached; full TypeScript typecheck, complete end-to-end MCP test, real AE/Premiere execution, and native Mac/Windows package builds remain unverified. New Premiere-specific editing features, complete animation templates replicating Yudi, and unknown bugs are outside this implemented AE-focused source upgrade. Five new layer animation presets are provided, not a full template library.

## GitHub

Use the full source ZIP or apply `MMG-MCP-6.4.0-from-6.3.1.patch` to the exact 6.3.1 source. Run `git apply --check` before applying. The release pipeline is retained, including version/tag verification and signed production builds. GitHub write permissions/signing/runners are still required to publish; do not tag production before approval and live tests. Studio GitHub demo mode can use a published Mac prerelease after a successful local build. No remote GitHub change was made by this upgrade.
