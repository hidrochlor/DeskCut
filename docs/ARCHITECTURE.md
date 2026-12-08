# DeskCut — Architecture

## Stack

| Part             | Choice                                                            | Why                                                         |
| ---------------- | ----------------------------------------------------------------- | ----------------------------------------------------------- |
| App shell        | Electron                                                          | Already used for DeskPlan; full access to files and FFmpeg  |
| Language         | TypeScript                                                        | One set of types for the edit list, validator and MCP tools |
| Build            | Vite (electron-vite)                                              | Fast reloads                                                |
| UI               | Class-based components, no framework                              | Same OOP style as DeskPlan; full control of the timeline    |
| Video work       | FFmpeg + ffprobe (bundled binaries)                               | Import, proxies, analysis, export                           |
| Preview          | Stacked `<video>` elements (proxies) + DOM text, one master clock | Simple and fast enough for v1                               |
| Timeline drawing | DOM for clips, `<canvas>` for waveforms                           | Waveforms are too many points for DOM                       |
| AI               | MCP server (`@modelcontextprotocol/sdk`)                          | Users bring their own AI app                                |
| Speech-to-text   | whisper.cpp (local, downloaded on first use, P6b)                 | Captions without uploading audio                            |

## Processes

```
AI app (e.g. Claude Desktop) ──starts──▶ deskcut-mcp (small Node program, stdio)
                               │  local WebSocket + project key
                               ▼
Electron main process ── BridgeServer ── services (media, analysis, export, store)
        │ IPC
        ▼
Renderer (the UI) ── components, PanelManager, PreviewEngine, TimelineView

In-app chat (P10): Renderer ──IPC──▶ ChatService (main) ──HTTPS + creator's key──▶ AI provider
                                         └── runs the same AiTools as the MCP bridge
```

- **Main** owns files, FFmpeg jobs and the project on disk. Heavy work never runs in the renderer.
- **Renderer** owns the screen. It sends commands to main and receives project updates.
- **deskcut-mcp** is separate because the AI app starts its own copy; it only forwards calls to the app that is already open. If the app isn't open, it answers "DeskCut isn't running".

## Folder layout

```
deskcut/
  docs/                      PLAN, ARCHITECTURE, MCP, SCREENS
  CLAUDE.md                  rules for Claude Code
  src/
    shared/                  used by main, renderer and mcp
      types/                 Project, Version, Row, Clip, Transition, TextStyle, BrandKit
      schema/                runtime checks for all of the above
      capabilities.ts        what the editor can do (transitions, layouts, text styles)
      commands/              Command classes and undo history (see below)
      timeline/              timeline maths, frameAt (what plays at time t), picture geometry
      versions/              versions.ts (Short from a version, keep moments, layouts, bring in changes, SetFocus…), action.ts (follow the action)
      speech/transcript.ts   whisper JSON → words, words → caption lines, lines on the timeline per clip
      style/                 brandKit (kit, this video's changes, cleaning untrusted kits), textImage (names a drawn text picture)
      ai/edits.ts            the AI's edit language → commands, and the shared checker
      chat/chat.ts           P10 chat: providers, Fast/Balanced/Best → model ids and prices, events, tags, chat instructions
      motion/                MotionSpec (poses, channels, eases), builtins, motionWindows (where transitions play), keyframes (clip keys), mask (edge / box masks)
      recipes/               recipe format with {{blanks}} (recipe.ts) and the built-ins (builtins.ts)
      Validator.ts           checks every edit, user or AI
    main/
      index.ts               starts services, window, IPC
      ffmpeg/                FfmpegLocator (vendor/ffmpeg 7.1 on Windows → ffmpeg-static → PATH), runProcess (no shell, cancellable, progress)
      media/                 MediaService (import + prepare), probe, ffmpegArgs, PeakAccumulator, MediaCache
                             HEIC/HEIF photos get a full-size JPG copy (proxyPath) used by preview and export
      jobs/JobQueue.ts       one heavy job at a time, by priority
      folders/               FolderWatcher, StableFileWaiter (waits until a recording finishes saving)
      settings/              SettingsStore (versioned JSON in the app data folder; also the Recent list)
      projects/              ProjectService (create/open/save), projectFiles (safe names, atomic writes, moved files)
      protocol/              deskcut-media:// serves only imported and generated files to the UI
      ipc/registerIpc.ts     every request the UI can make, inputs checked
      export/                ExportService (runs FFmpeg, progress, cancel, Quick Sync check), exportPlan (edit list → FFmpeg command)
      bridge/                BridgeServer (127.0.0.1 + key), AiTools (MCP tools on the open project), AiLink (status, activity), aiApps (AI app setup), audioLevels, sceneChanges, frames
      text/TextCache.ts      drawn text pictures (PNG) from the UI, plus where the text sits (<key>.box.json), for export and the AI's frames
      chat/                  P10 in-app chat: ChatService (conversation, tool rounds, steps, cost), AnthropicClient (streamed Messages API), ChatKeyStore (the creator's key, encrypted by the OS), chatTypes
      ipc/registerChatIpc.ts chat.* calls (key, send, stop, reset); replies go out as AI events { type: 'chat' }
      speech/                SpeechEngine (one-time download of whisper.cpp + model, fingerprints checked), SpeechService (sound → words, cached per file)
      ProposalService.ts     (P5)
    preload/
      index.ts               the only bridge between UI and main (versioned API)
    renderer/
      main.ts                starts the app
      core/                  Component base class, Store, h() DOM helper, icons
      state/                 AppState shape, initial state, named actions
      styles/                tokens.css (design tokens), base.css
      shell/                 Shell, TopBar, Rail, Canvas, Workspace (docks, Sash), StartScreen, WorkflowStrip (start-screen advice), Toast
      panels/                FloatingPanel, PanelManager, panel registry, one file per panel body
      preview/PreviewEngine.ts   plays the timeline in the frame; follows the playhead
      timeline/              TimelineView (ruler, rows, clips, drag/trim/drop), waveforms
      services/              Playback (master clock), ProjectSession (autosave, open, create), Shortcuts (one grouped list: runs the keys, fills Settings → Keyboard shortcuts; Space caught first), MediaBridge, WindowDropHandler
      board/                 BoardView and its cards (MomentsCard with MomentThumbnails, ReferencesCard, LookCard), BoardFields
      state/EditOps.ts       everyday edits that pick rows/clips before running a Command
      state/VersionOps.ts    new Short / copy / rename / delete, shape buttons, follow the action, bring in changes
      state/StyleOps.ts      brand kit + this video's style: set, reset, save to kit, kit drafts, add text
      state/ChatOps.ts       P10 chat: send/stop/new chat, + tags, key in Settings; new chat per project
      chat/                  ChatView (Chat tab: messages, folded steps, Review cards, message box, cost), chatState (reply events → messages, tags)
      state/RecipeOps.ts     recipes: list (project, all projects, built in), apply as one undo step, save, rename, remove
      text/drawText.ts       draws a title / caption / callout on a transparent canvas
      services/TextImages.ts draws text once per look, keeps it for the preview, hands it to main
      services/SpeechBridge.ts Auto captions: download, write down each file of a row, SetCaptions
    mcp/                     deskcut-mcp: MCP over stdin/stdout (McpServer), forwards to the app (BridgeClient)
```

## Data model (stored as JSON in the project folder)

```
Project
  id, name, type ("talking" | "gaming" | "tutorial" | "event" | "other")
  settings: { width, height, fps }
  media: [{ id, path, hash, kind, duration, proxyPath, waveformPath }]
  versions: [Version]               // "Full cut", "60 s Short", ...
  style?: { ...only what this video changed from the brand kit }   // v6
  proposals: [Proposal]             // waiting in Review
  requestedFeatures: [{ text, at }] // things the AI was asked for but can't do
  recipes?: [Recipe]                // P9: saved with this project (all-project ones live in settings.json)
  board?: { goal, words, target{min,max}, story[{name,sec}], keep[{at,note,by?}], refs, pictures[{data,note}], look, sound,
            steps[{title,state}], notes, instead{asked: what instead}, updatedAt, updatedBy }   // P10, shared/board/board.ts; written out as edit.md

Version
  id, name, aspect ("16:9" | "9:16" | "1:1")
  vertical?: { layout, follow, showZones }      // P7
  source?: { versionId, moments[{mediaId, inSec, outSec}], at }   // made from another version
  rows: [Row]                       // order = top to bottom on screen
  transitions: [Transition]

Row
  id, kind ("video" | "sound" | "text"), name, hidden, locked
  clips: [Clip]

Clip
  id, mediaId | textContent
  start                             // position on the timeline (s)
  in, out                           // part of the source used (s)
  transform: { x, y, scale, band?, focus?, crop? }  // video only; band = strip of a vertical frame, focus = crop path, crop = trimmed edges (0..0.45 each)
  look?: { radius, opacity, brightness, contrast, saturation, warmth }   // video only; only changed values are stored
  volume, fadeInSec?, fadeOutSec?, duck?, denoise?                       // P8a
  speed                             // later
  text, textKind ("title" | "caption" | "callout")   // text only; *stars* highlight words
  keys?: [{ t, pose: { x?, y?, scale?, opacity?, rotation?, blur? }, ease? }]   // P9, t = seconds into the clip
  mask?: { kind: "edge" | "rect", angle / box, at, feather, invert?, keys? }   // P9
  recipe?: { name, run, made?, newRow?, before?, unset? }   // P9: the recipe run that made or changed it

Recipe (P9)
  id, name, description, params: [{ name, kind: "text" | "time" | "number" | "clip", default? }]
  steps: [edit ops with {{blanks}}], source? ("builtin" | "user" | "ai")

Transition
  id, rowId, at (s), type, direction, duration, motion?   // motion = { name, in?, out? } (P8)

BrandKit (global, in settings.json, schemaVersion 1)
  headingFont, bodyFont, accent, highlight, textColor,
  title (size, capitals, line, position), captions (look, size, position),
  rules: [{ text, on }], answers?   // later: logo, intro, outro, transitions
```

The project folder: `project.json`, `edit.md` (P10: the board as markdown, written on every save, never read back), `proxies/`, `waveforms/`, `frames/` (cache). Original media stays where it is; the project stores paths and a file hash to detect moves.

## Timeline placement rules

One rule decides what you see: **a higher row is in front, but only where clips overlap in time.** Rows never swap order over time; to put something in front for a stretch, it goes on a higher row for that stretch. Sound rows don't cover each other: they all play. Code: `shared/timeline/placement.ts`; the commands below use it, the timeline draws it, the AI is told it.

1. **Main.** The bottom video row is Main, the story (`mainRow`). Add from Media (button, double-click) puts the clip at the end of Main; sound goes at the end of the first sound row (`defaultRowFor`). If Main is locked, the lowest unlocked video row is used. AI `add_clip` without a row does the same.
2. **Drop.** A clip lands where you let go (time and row). If that spot is taken, it keeps its time and lands on the nearest free row above (pictures and text, so it shows in front) or below (sound); if none is free, a new row is made right next to the target (`landingRow`, `insertRowNextTo`). Nothing is overwritten and nothing else moves. Applies to `AddClip`, `MoveClip` and `AddText`, so drag, drop, add and AI edits all behave the same. While dragging, the clip says where it will go ("Goes on Video 2").
3. **In front.** Where a clip on a higher visible video row covers the whole frame, the part of the clip under it is drawn hatched (`hiddenSpans`). "Covers" (`coversFrame`) means: fills the frame at its size and position (a 9:16 clip in a 16:9 frame leaves bars, so it doesn't), not see-through, no rounded corners, no mask, no strip of a vertical layout, no keyframes. Transitions are ignored for this.
4. **Bring to front / Send back** (`ClipToRow`, Clip panel buttons, Ctrl+] / Ctrl+[): moves a picture or text clip one row up or down at the same time. Up uses the nearest free row above, else a new row right above. Down uses the nearest free row below; if there is none it says why (already on the bottom row, or the row below has a clip there) instead of overwriting. Leaving Main leaves a gap there; Send back fills it again while it is free.
5. **Gaps.** Stretches with no picture on any visible video row play as black (`blackSpans`, from 0 to the end of the version). They show as a yellow warning stripe on Main with **Close gap**, which removes that empty stretch from every row so everything after it slides left (`RippleDelete` labelled "Close gap"; a locked row in the way stops it with a reason). `get_timeline` lists them as `blackGaps`.
6. **Rows** are never removed by these rules; empty rows stay until deleted in Layers.

## Commands and undo

Every change is a `Command` with `label` and `apply(version, context) → version`. `apply` is pure: it returns a new version and never changes the old one. If the edit can't happen it throws a `CommandError` with a sentence for the user ("Video 1 is locked. Unlock it first.").

`AddClip`, `AddText`, `MoveClip` (these three follow the placement rules: a taken spot lands the clip on a row above), `ClipToRow` (Bring to front / Send back), `TrimClip`, `SplitClips`, `DeleteClips`, `DuplicateClip`, `ApplyRecipe` / `RemoveRecipe` (`recipeCommands.ts`: a recipe run tags the clips it made or changed, so it can be taken off later), `SetClipTransform`, `SetClipVolume`, `SetClipKeys`, `SetClipMask`, `AddRow`, `RemoveRow`, `RenameRow`, `SetRowFlag`, `MoveRow`, `SetAspect`, and `CommandBundle` (several commands as one step; all apply or none).

Undo stores the versions before and after each step (`shared/commands/history.ts`). Unchanged rows and clips are shared between snapshots, so this costs little memory, and undo can never get out of step the way hand-written `revert` code can. Media is not part of undo.

- User actions create one Command.
- A drag sends many commands with the same `mergeKey`; they merge into one undo step (within 1.5 s of each other).
- An AI proposal is a list of Commands. Applying it pushes one bundle, so one undo removes the whole proposal.
- The `Validator` (P4) checks AI edits before they become Commands: does the clip exist, is the time inside the video, is the transition type in `capabilities.ts`?
- History keeps the last 200 steps and is not saved with the project.
- Each step can say who made it (`source: 'ai'`; missing means you) and the single edits inside it (`steps`, the change titles of an applied AI proposal). The History panel shows them; `changedSpans` (`shared/commands/historyDiff.ts`) works out where a step changed the timeline by comparing clips before and after.

## Projects and saving

A project is a folder (`<projects folder>/<name>/project.json`; the projects folder is a setting, default `Videos/DeskCut`). The renderer owns the open project in the store; `ProjectSession` writes it through `project.save` about a second after each change (writes never overlap), on Ctrl+S, and before the window closes (main asks with `app:before-close` and waits up to 4 s for `app:ready-to-close`). Main writes `project.json` atomically (temporary file, then rename) and keeps the previous file as `project.json.bak`. Main only writes into folders it created or opened in this session.

Opening a project calls `MediaService.useProject`: it forgets the previous project's imports, allows the new project's files in the media protocol, drops cache paths that no longer exist and queues their preparation again. Files not found at their path are looked for next to the project and in the watched folder (same name and size); the rest are reported as missing and can be pointed to from the Media panel (`project.locateMedia`).

## Playback

`Playback` is the only clock. While playing it moves `editor.playheadSec` every animation frame. `PreviewEngine` reads the playhead, asks `frameAt` what should be visible and audible, and makes each video/audio element match: while playing it only corrects drift over 0.25 s; while paused it seeks exactly. Clips starting within 1.5 s are loaded ahead (hidden) so cuts don't flash black.

## Export

The renderer sends the whole project plus the chosen version, shape, quality and output path (`export.start`). Main checks the project with `loadProject`, accepts only output paths it suggested (`export.defaultOutput`) or the user picked (`export.pickOutput`), and builds one FFmpeg command with `buildExportPlan`. Each clip is its own input (`-ss`/`-t` on the original), so only the used parts are read. Picture placement uses `pictureBox`, the same function the preview uses. Progress comes from `-progress pipe:1`; events go to every window as `export:event`.

## Text

Text is drawn in the UI, where the fonts are loaded, never by FFmpeg. `TextImages` draws each text clip once per look as a transparent PNG the size of the frame, named `txt-<hash>` from everything that changes how it looks (words, kind, style, size). The preview shows it from memory; the PNG is sent to main (`text.store`), which checks the name and the PNG header. Export and `get_frames` find it by the same name; Export draws every text clip first, and a missing picture gives "Text is still being drawn".

## Preview vs export

Both read the same Version. Anything that changes how a clip looks or sounds is defined once as numbers in `shared/`, and both renderers read those numbers:

- Transitions and keyframes: motion specs and clip keys (`shared/motion/`) → one pose per moment (`poseOf` in `frameAt`) → CSS position, size, opacity, `rotate()` and `blur()` in the preview; `motionFilters` in the export (overlay/scale expressions, `blend` for opacity, `rotate`, `gblur` driven by `sendcmd`). Pictures turn about the part that shows; text turns about the text.
- Masks: `maskAt` → a CSS mask gradient in the preview, a `geq` alpha image + `alphamerge` in the export.
- Colour fix: `colorRecipe` (3×3 matrix + contrast) → SVG `feColorMatrix` / `feComponentTransfer` in the preview, `colorchannelmixer` / `lutrgb` in the export.
- Rounded corners: CSS `clip-path: inset(... round)` in the preview, a `geq` alpha mask in the export.
- Fades and ducking: `fadeGain` and `duckEnvelope` (`shared/sound/sound.ts`) → element volume in the preview, `afade` and a `volume` expression in the export.

Noise clean-up (`afftdn`) is export-only for now. Something without both versions doesn't ship.

## Performance on the i5-7200U

- Always preview from proxies (540p). Export from originals.
- FFmpeg jobs in main, one at a time, with progress events.
- Waveforms and transcripts are computed once after import and cached.
- Export with `h264_qsv` (Intel Quick Sync), fall back to `libx264 -preset veryfast`.
- Editing copies are decoded, resized and encoded on Quick Sync for upright H.264/HEVC files, with the same fallback.
