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
| Speech-to-text   | whisper.cpp (local, later phase)                                  | Captions without uploading audio                            |

## Processes

```
AI app (e.g. Claude Desktop) ──starts──▶ deskcut-mcp (small Node program, stdio)
                               │  local WebSocket + project key
                               ▼
Electron main process ── BridgeServer ── services (media, analysis, export, store)
        │ IPC
        ▼
Renderer (the UI) ── components, PanelManager, PreviewEngine, TimelineView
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
    shared/                  used by main, renderer and mcp-bridge
      types/                 Project, Version, Row, Clip, Transition, TextStyle, BrandKit
      schema/                runtime checks for all of the above
      capabilities.ts        what the editor can do (transitions, layouts, text styles)
      commands/              Command classes (see below)
      Validator.ts           checks every edit, user or AI
    main/
      index.ts               starts services, window, IPC
      ffmpeg/                FfmpegLocator (finds bundled FFmpeg), runProcess (no shell, cancellable, progress)
      media/                 MediaService (import + prepare), probe, ffmpegArgs, PeakAccumulator, MediaCache
      jobs/JobQueue.ts       one heavy job at a time, by priority
      folders/               FolderWatcher, StableFileWaiter (waits until a recording finishes saving)
      settings/              SettingsStore (versioned JSON in the app data folder)
      protocol/              deskcut-media:// serves only imported and generated files to the UI
      ipc/registerIpc.ts     every request the UI can make, inputs checked
      ExportService.ts, FilterGraphBuilder.ts, BridgeServer.ts, ProposalService.ts   (later phases)
    preload/
      index.ts               the only bridge between UI and main (versioned API)
    renderer/
      main.ts                starts the app
      core/                  Component base class, Store, h() DOM helper, icons
      state/                 AppState shape, initial state, named actions
      styles/                tokens.css (design tokens), base.css
      shell/                 Shell, TopBar, Rail, Canvas, Timeline, BottomBar
      panels/                FloatingPanel, PanelManager, panel registry, one file per panel body
      preview/PreviewEngine.ts            (P2)
      timeline/TimelineView.ts, ClipView.ts, WaveformCanvas.ts   (P2)
      History.ts             undo/redo stack of Commands     (P2)
    mcp-bridge/
      index.ts               MCP server: tools + resources, forwards to BridgeServer
```

## Data model (stored as JSON in the project folder)

```
Project
  id, name, type ("talking" | "gaming" | "tutorial" | "event" | "other")
  settings: { width, height, fps }
  media: [{ id, path, hash, kind, duration, proxyPath, waveformPath }]
  versions: [Version]               // "Full cut", "60 s Short", ...
  styleOverrides: { ...only what differs from the brand kit }
  proposals: [Proposal]             // waiting in Review
  requestedFeatures: [{ text, at }] // things the AI was asked for but can't do

Version
  id, name, aspect ("16:9" | "9:16" | "1:1")
  rows: [Row]                       // order = top to bottom on screen
  transitions: [Transition]

Row
  id, kind ("video" | "sound" | "text"), name, hidden, locked
  clips: [Clip]

Clip
  id, mediaId | textContent
  start                             // position on the timeline (s)
  in, out                           // part of the source used (s)
  transform: { x, y, scale, crop }  // video only
  look: { radius, shadow, opacity } // video only
  volume, speed
  styleRef                          // text only: name of a kit text style

Transition
  id, rowId, at (s), type, direction, duration

BrandKit (global, app data folder)
  colors, fonts, textStyles, rules, intro, outro, transitions (incl. saved custom ones)
```

The project folder: `project.json`, `proxies/`, `waveforms/`, `frames/` (cache). Original media stays where it is; the project stores paths and a file hash to detect moves.

## Commands and undo

Every change is a `Command` object with `apply(project)` and `revert(project)`:
`AddClip`, `MoveClip`, `TrimClip`, `SplitClip`, `DeleteRange`, `AddTransition`, `SetClipTransform`, `AddRow`, `SetStyleOverride`, …

- User actions create one Command.
- An AI proposal is a list of Commands. Applying it pushes one bundle, so one undo removes the whole proposal.
- The `Validator` checks a Command before it runs: does the clip exist, is the time inside the video, is the transition type in `capabilities.ts`?

## Preview vs export

Both read the same Version. Effects and transitions are defined once as "recipes" in `capabilities.ts`: each has a CSS version (preview) and an FFmpeg version (export, mostly the `xfade` filter). A recipe without both doesn't ship.

## Performance on the i5-7200U

- Always preview from proxies (540p). Export from originals.
- FFmpeg jobs in main, one at a time, with progress events.
- Waveforms and transcripts are computed once after import and cached.
- Export with `h264_qsv` (Intel Quick Sync), fall back to `libx264 -preset veryfast`.
