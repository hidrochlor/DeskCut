# DeskCut — Build plan

Working name. A PC video editor for solo creators. You talk to it through your own AI app over MCP (Claude Desktop is one example; any MCP-capable app works); the editor stays clean and every advanced control hides in a floating panel.

Design reference: the Design canvas, page "v2 · Studio layout" (screens 1–17).

## Words we use

- **AI app**: the program the user chats in (Claude Desktop, or any other app that supports MCP). In MCP terms it's the _client_.
- **Model**: the AI model inside that app. DeskCut never assumes which one.
- **DeskCut's MCP server**: our side of the plug.
- In the UI, always say **"your AI"** or **"AI"**, never a product name. The connected app's name only appears as connection info ("connected via MCP · Claude Desktop").

## Principles

1. **The canvas is the focus.** Nothing is permanent except the top bar, left bar, canvas and timeline. Everything else floats in when you click something, and closes again.
2. **Common controls visible, advanced ones folded.** Every panel shows the 2–3 things people use most; the rest sits under "More".
3. **AI proposes, you approve.** The AI never changes the timeline directly. Every AI edit arrives as a proposal in Review.
4. **One edit list, two renderers.** The project is a list of edits (JSON). The preview plays it live; export turns the same list into an FFmpeg command. Nothing else holds editing state.
5. **Brand kit is global, the video can differ.** A video starts linked to the brand kit. Changes made in a video stay in that video unless you save them to the brand kit.
6. **Building blocks, not features.** DeskCut grows a few blocks your AI can combine (layers, poses, keyframes, masks), not a shelf of presets with a panel each. A new block is added only when real requests keep asking for it (`requestedFeatures` is the roadmap). Combinations worth keeping are saved as named **recipes**.

## Phases

Each phase ends with something you can open and use. Don't start the next phase until the "done when" line is true.

### P0 — Foundations

- Repo, Electron + TypeScript + Vite, folder layout from ARCHITECTURE.md.
- The shell from the design: frame (top bar + left bar with the rounded inner corner), dotted canvas, timeline area, bottom bar.
- `PanelManager`: opens one floating panel at a time, closes on × or Esc, remembers anchor (next-to-click or fixed spot).
- Design tokens (colours, fonts, spacing, radius) in one file.

**Done when:** the empty app looks like screen 3 and each left-bar icon opens and closes an empty floating panel.

### P1 — Media in ✅

- Import by button, drag-drop and a watched folder (any source: phone, OBS, camera card, screen recorder).
- On import: read file info (ffprobe), make a thumbnail, a waveform and a light editing copy (proxy, short side 540 px).
- Uneven frame timing (common in phone and screen recordings) is evened out in the editing copy and again at export. Originals are never converted or changed.
- Generated files are cached per file in the app data folder, so re-importing an unchanged file is instant.
- Media panel (screen 7) with real stat cards, progress, skipped files and the watched folder.
- FFmpeg ships inside the app (npm packages `ffmpeg-static`, `ffprobe-static`); users install nothing.

**Done when:** you drop 3 recordings from different sources and see them in the Media panel with "Ready to edit".

### P2 — Timeline & preview ✅

- Rows (video, sound, text), clips you can move (also to another row of the same kind), trim, split and delete; playhead; zoom with Ctrl + scroll, Fit button; snapping to clip edges and the playhead.
- Preview plays the edit list in sync (picture rows stacked, top row on top), from the editing copies. Click a picture to select it, drag to move, corners to resize.
- Undo/redo for everything (snapshots of versions, see ARCHITECTURE.md). A whole drag is one undo step.
- Layers panel (screen 12): add/hide/lock/rename/reorder/delete rows.
- Clip panel (screen 4): layout presets (Full, Corner, Hide row), size, snap-to grid, volume, split, delete; "More" holds later options.
- Keyboard: Space, S, Del, Ctrl+Z / Ctrl+Shift+Z, arrows (Shift = 1 s), Home, End, Esc.

**Done when:** you can cut a 10-minute recording down, put a camera clip in the corner, and undo every step.

**Known limits:** volume above 100% needs the audio mixer (P3/P8); sound files the browser engine can't play (e.g. `.wma`) play silent in preview until audio editing copies exist.

### P2b — Save & open projects ✅

- Start screen (screen 1): name, what you're making, files to bring in, auto-import folder, Create & connect AI / Create without AI, Recent projects, Open another project.
- Each project is a folder inside the projects folder (Settings → Import & folders; default `Videos/DeskCut`) with `project.json` (previous version kept as `project.json.bak`). Original media stays where it is.
- Saves by itself about a second after each change; Ctrl+S saves at once; closing the window waits for the last save. Bottom bar shows SAVED / SAVING… / EDITED / COULDN'T SAVE · RETRY.
- Opening: files that moved are found next to the project or in the watched folder; the rest show as "Missing · find" in Media and striped red on the timeline. Thumbnails and editing copies missing from the cache are made again.
- Logo in the top bar goes back to the Start screen; double-click the project name to rename it.

**Done when:** you close DeskCut mid-edit, reopen it, and continue exactly where you were.

### P3 — Export v1 ✅

- One FFmpeg command per export, built from the edit list (`main/export/exportPlan.ts`): each clip is cut from its original file, pictures are placed with the same maths as the preview and stacked bottom row first, sounds (sound rows plus the sound of video clips) are delayed, set to their volume (up to 200%) and mixed. Hidden rows are left out. Text joined in P6 (drawn pictures laid over the video); transitions follow.
- Intel Quick Sync (`h264_qsv`) when this PC has it, checked once; falls back to `libx264` if it's missing or fails to start.
- Export panel (screen 8): version, shape, quality (720p / 1080p / Original), faster export switch, save place (project folder by default, or pick one), progress with time left, Cancel, Show in folder. The project is saved before exporting.
- Written as `<name>.exporting.mp4` and renamed when done, so an unfinished file never looks finished; cancelled or failed exports leave nothing behind.

**Done when:** the exported MP4 matches what the preview showed.

### P4 — MCP, read-only ✅

- Bridge in the app: a small web server on 127.0.0.1 only, with a secret key; refuses web pages. It writes its address to `bridge.json` in the app data folder.
- `deskcut-mcp` (`src/mcp`, built to `out/main/mcp.js`): the program the AI app starts. It runs with DeskCut's own executable in Node mode (`ELECTRON_RUN_AS_NODE=1`), so users don't need Node.js. It speaks MCP on stdin/stdout and forwards calls to the running app; the tool list works even while DeskCut is closed.
- Connect screen (screen 2): Add to an AI app (Claude Desktop detected, including the Store version; settings merged, backup kept), Copy setup for other apps, key with Copy / New key, per-project switches (timeline, sound levels, frames; "apply without asking" waits for P5), live status.
- Plug icon dot (green connected / yellow waiting), ✦ panel (screen 9) with what the AI sees, activity, prompts to try; ✦ dot for new activity.
- Read tools: `get_project`, `get_timeline`, `get_audio_levels`, `get_scene_changes`, `get_frames` (rendered with the export code, so frames show exactly what the export will). Resources: `deskcut://project`, `deskcut://timeline`, `deskcut://capabilities`.

**Done when:** in an AI app (e.g. Claude Desktop) you ask "what's in my project?" and get a correct answer.

**Changed from the design:** one key per PC instead of one per project. A per-project key would mean editing the AI app's settings for every new project. The key still only reaches the project that's open, and the switches are per project.

### P5 — Proposals & Review ✅

- `propose_edits` / `update_proposal` tools. Edits are a small JSON language (`delete_range`, `split`, `trim_clip`, `move_clip`, `delete_clip`, `set_clip`, `add_clip`, `add_row`, `set_row`, `set_shape`) in `shared/ai/edits.ts`, turned into ordinary commands; all times refer to the timeline as the AI saw it (cuts run last, latest first).
- Shared checker: every change is tried on its own; rejected ones go back to the AI with a reason it can act on ("No clip … (clip ids come from get_timeline)", "… is locked").
- New `RippleDelete` command: removes a stretch from every row and closes the gap, so picture and sound stay in step.
- Review panel (screen 6): you asked, one checkbox per change, "≈ closest match · not built in", "Not built in yet" list, new length, Apply selected / As new version / Discard; changes that no longer fit after your own edits are flagged.
- Hatched "Would be removed" stretches on the timeline; bar over the frame with Play preview (shows the result, blocks other edits, never saved) and Apply.
- One undo step per apply (`AI: <summary>`); "As new version" is undoable too. "Apply edits without asking me" works.
- Requests DeskCut can't do are kept in the project as `requestedFeatures`.

**Done when:** "cut the slow parts" in your AI app ends in a hatched preview you can apply or discard.

### P6 — Style ✅ (auto captions moved to P6b)

- Brand kit (fonts, colours, title / caption / callout look, editing rules) saved in the app's settings; Settings → Brand kit and Editing rules (screen 13).
- This video's changes live in the project (`project.style`); Text panel (screen 14) and Style panel (screen 15) show 🔗 Brand / 🟡 This video + ↺, reset one or all, and save picked changes to the kit.
- Text clips (title, caption, callout) on text rows: T key / T tool / "+ Text at playhead", edited in the Clip panel; `*stars*` highlight words.
- Text is drawn once per look in the app (where the fonts are) as a transparent picture (`renderer/text/drawText.ts`, named by `shared/style/textImage.ts`), shown in the preview and handed to the main process (`main/text/TextCache.ts`) so export and the AI's still frames use the same picture.
- AI: `get_brand_kit`, `propose_brand_kit` (the kit interview → Brand kit dialog, screen 10: Save kit / Ask your AI to change / Skip), and `add_text` / `set_text` edits. Editing rules are in every session's instructions.

**Done when:** a new project picks up your brand kit and you can change captions for one video without touching the kit. ✅

**Changed from the design:** no "Chapter" heading style yet (Title and Callout only), the kit has three colours (no separate "Ink"), and logo / intro / outro / transitions / music level show as "arrives later".

### P6b — Auto captions ✅

- Local speech-to-text with whisper.cpp (`main/speech/`): downloaded once on first use (program ~14 MB from the pinned GitHub build `b5907`, model 142 MB "Fast" or 466 MB "Better" from Hugging Face), each checked against a fixed SHA-256 / SHA-1 before use. Nothing is uploaded.
- Words with times are cached per file, model and language next to the thumbnail; FFmpeg makes 16 kHz mono sound, whisper-cli writes one-word segments, `shared/speech/transcript.ts` groups them into short lines (pauses, sentence ends, 6 words / 3 s / 32 characters) and follows each clip's trim and position.
- Text panel: "Auto captions from <row>" switch, language (Detect / English / German / …), accuracy (Fast / Better), download and listening progress with Stop, "N lines on Captions · Redo". The lines go on their own "Captions" text row (one undo step); switching off removes it. Each line is an ordinary caption clip you can edit.
- AI: `get_transcript` (what's said, as timeline lines; starts the work if needed) and the `add_captions {row?}` edit, which DeskCut turns into the exact lines before Review. New per-project switch "Read what's said".

**Done when:** switching on Auto captions on a talking-head video gives editable captions in the kit style, and the AI can find "the part about pricing". ✅ (checked with a stand-in engine here; first real run is on Windows.)

**Not yet:** Windows x64 only (Mac/Linux show "not available yet"); captions don't follow clips you move after making them (Redo remakes them; cuts made with delete_range do follow).

### P7 — Versions & Shorts ✅

- Versions share media and keep their own edits (`shared/versions/versions.ts`). The version dropdown adds "New 9:16 Short from this", "Copy this version" and "Version settings…"; the 9:16 shape button opens (or makes) the Short of the version on screen, 16:9 goes back to it.
- Vertical layouts: each picture fills a strip of the frame (`ClipTransform.band`), cropped to it: Camera on top (36 / 64), No camera (camera row hidden), Split 50/50. Preview cuts with CSS `clip-path`; export scales to cover and `crop`s, with the same maths (`placement` in `shared/timeline/geometry.ts`).
- Drag a strip picture to move its crop (Clip panel: Zoom, Centre it). App button zones shown over the frame (right 15%, bottom 15%).
- Follow the action: FFmpeg reads 64×36 grey frames at 2 per second (from the editing copy), finds where the picture changes most per crop-sized window, eases and speed-limits it (`shared/versions/action.ts`, cached per file). It becomes a few focus keys per clip; export moves the crop with an FFmpeg expression.
- Bring in new changes: the Short remembers its moments by file and file time, so it can be remade from the Full cut as it is now (same moments, layout and crops; its own rows kept). One undo step.
- Version card (screen 11): name (click to rename), layout, follow, app zones, bring in changes, delete (asks first; undo brings it back).
- AI: `propose_short` (moments → Review, one checkbox each, "Make 9:16 version"; the original stays), `set_layout`, `set_focus` (crop path with timeline times); versions, layouts and crops in get_project / get_timeline.

**Done when:** the AI makes a 60 s Short from the full cut and you can export both. ✅ (real FFmpeg export of a moving crop checked in tests.)

**Changed from the design:** closing the Version card just closes it (the design's ✕ went back to the Full cut; the shape buttons and the dropdown do that now).

### P8 — The rest (in progress)

**Part 1 — Transitions (built by Victor):**

- Transitions are motions: an "out" on the clip before a cut and an "in" on the clip after, each a short move of position, size and see-through (`shared/motion/*`). Built-ins (fade, slides, zoom) and your own motions use the same format.
- Transitions panel, a strip on the timeline showing each motion, drag to place. Preview poses the picture (`poseBox`); export uses the same numbers (`motionFilters`).
- AI: `check_motion` (try a motion, nothing changes) and the `add_transition` edit. AI permissions moved to Settings → This project.

**P8a — Sound, look, settings ✅**

- Sound panel (opens for clips on sound rows): volume, fades (In & out / In / Out / None, 1 s), "Lower it when someone talks", MORE: noise clean-up.
- Ducking: speech levels come from the import waveforms; music drops to 30% while another row talks (short pauses bridged), with smooth slopes (`shared/sound/sound.ts`). The preview and the export use the same curve.
- Clip MORE: crop edges, rounded corners, see-through, colour fix (brightness, contrast, colour, warmth), fades and noise clean-up for clips with sound.
- Colour fix is one recipe (`shared/look/look.ts`): an SVG filter in the preview, `colorchannelmixer` + `lutrgb` in the export.
- Settings: export defaults (quality, faster export on Intel graphics) and the AI switches.
- AI: `set_sound`, `set_look` edits; get_timeline shows each clip's fades, ducking, look and crop.
- Versions: bringing in changes keeps transitions added only in the Short.

**Not yet:** noise clean-up is heard in the export only (the preview plays the original); shadows and borders; speed changes.

**Start screen:** ✅ "How to get the best cut" under the cards: Script → Raw footage → First cut → Polish, one line of advice each (advice only; the timeline is where each step is reviewed).

**Still to do in P8:** image edit mode, speed and pitch, logo / intro / outro (see HTML overlays below), an in-app chat with your own API key (any provider).

### P9 — Keyframes, masks & recipes ✅

Goal: your AI can build effects like a reveal or "the mountain's name rises from behind the clouds" by combining a few blocks, and a combination you like is saved as a named recipe and used again, the same way its custom transitions are.

**Blocks (data, never code; one evaluator for preview and export, like `MotionSpec`):**

| Block     | Shape (sketch)                                                                                                    | Notes                                                                                       |
| --------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Layers    | rows, top over bottom                                                                                             | have it                                                                                     |
| Pose      | `x, y, scale, opacity, rotation, blur` (`wipe` not yet)                                                           | `shared/motion/MotionSpec.ts`, reused as-is                                                 |
| Keyframes | `clip.keys?: { t: number /* s into the clip */, pose: Partial<Pose>, ease: Ease }[]`                              | over the whole clip, not just in/out; pictures and text; validated and clamped like motions |
| Mask      | `clip.mask?: { kind: 'rect' \| 'edge', box or angle + offset, feather: number, invert?: boolean }`, keyframe-able | `edge` = everything on one side of a line (the horizon trick); grows out of `wipe`          |
| Duplicate | edit: copy a clip onto a new row above, same timing                                                               | so the AI can put text between a shot and its own masked copy                               |

**Recipes:**

- A recipe is a named, saved combination: `{ id, name, description, params: [{ name, kind: 'text' | 'time' | 'number' | 'clip', default? }], steps: EditOp[] }` with placeholders for the params (e.g. the title text, the horizon height).
- Saved like custom motions: per project, with a "keep for all projects" option (stored next to the brand kit).
- `deskcut://recipes` lists built-in and saved recipes with a worked JSON example each. Built-ins to start: **Reveal**, **Title from behind the horizon**, **Ken Burns**, **Lower third slide-in**.
- AI: `save_recipe` (after a combination the user liked; saved straight away with a message, since it doesn't change the timeline, and easy to remove) and `apply_recipe` (fills the params, arrives as one proposal like any other edit). The `unsupported` answer lists which block was missing.
- Humans: a Recipes list in the Transitions panel (fill in the blanks, apply as one undo step, rename, keep for all projects, remove). No recipe editor; the AI writes them.

**Steps:**

1. ✅ Keyframes: `clip.keys`, evaluator shared with motions, preview posing, FFmpeg export (time-based `overlay`/`scale` expressions, piecewise per ease). Diamonds on the selected clip in the timeline; "add keyframe here" takes the current pose (dragging in the frame already sets it); one ease dropdown. No curve editor.
2. ✅ Masks: `rect` and `edge`, feathered, keyframe-able. Preview with a CSS mask; export with `geq`/`alphamerge` (check speed on the i5-7200U; if slow, pre-render the mask as a small video).
3. ✅ Duplicate-to-row edit, then recipes: format, validator, storage, `deskcut://recipes`, `save_recipe` / `apply_recipe`, the four built-ins as worked examples.
4. ✅ Rotation and blur: keyframe channels drawn the same by the preview (CSS rotate/blur) and the export (`rotate`, `gblur` + `sendcmd`); text turns about itself. Rotate/Blur fields in Transitions → Keyframes; each transition shows on its clip as a shaded ramp with a badge.

Every addition comes with a preview recipe and an FFmpeg recipe in `capabilities.ts`, passes the Validator and arrives through Review (CLAUDE.md rules). No schema bump: `keys`, `mask` and `recipes` are optional fields, so old files open unchanged.

**Not doing in P9:** curve/graph editor, AI cut-outs (segmenting a person or sky), 3D, particles, trackers. Revisit only if `requestedFeatures` keeps asking.

**Done when:** in your AI app you say "make the mountain's name rise from behind the clouds at 0:12"; the proposal shows the masked copy, the text and its keyframes; after applying, the preview and the export match; you say "save that as a recipe" and next time "use the horizon title for 'Lake Nakuru' at 1:05" works in one step.

### P9b — Timeline placement rules ✅

Goal: where a clip goes, and what shows in front, is predictable without reading anything. One rule (a higher row is in front, only where clips overlap) made visible. Full rules: ARCHITECTURE.md → Timeline placement rules; board: "DeskCut timeline: where clips go".

- Main = the bottom video row, the story. Add from Media goes to the end of Main (before: the top video row, so new clips landed on overlay rows).
- Dropping or adding on a taken spot keeps the time and lands on the row above (new row if needed); before, the clip slid sideways to the nearest free spot. Sound lands on a row below.
- Bring to front / Send back: Clip panel buttons and Ctrl+] / Ctrl+[.
- Hidden parts hatched; black stretches striped on Main with Close gap.
- AI: told the rule, sees `main: true` and `blackGaps` in `get_timeline`; `add_clip` without a row goes to Main.

**Not doing:** a priority number per clip (invisible on the timeline), rows that change order over time, pushing later clips right when dropping (moves things you didn't touch).

**Open (guesses on the board stand until changed):** Main stays the bottom row; dropping on a taken spot goes to the row above.

### P10 — Board, chat and history (v3 screens, in progress)

Design: canvas page "v3 · As built + chat & board" (A Chat, B Board, C History). Built in pieces, smallest first; each piece ends tested.

1. ✅ **History.** Clock button next to Undo/Redo (and H) opens History: steps newest first with time, You/AI, what and where; AI steps list their edits; Undo on the newest takes it off; clicking a step marks where it changed on the timeline and moves the playhead. Undo stays newest-first only (undoing a middle step while keeping later ones breaks edits that depend on it). Nothing new is saved: history still lives only while the app is open.
2. ✅ **Board (edit.md).** An optional `board` on the project (no schema bump; a broken one is dropped on open): goal, mood words, target length, story parts with lengths, must-keep moments, references, look, sound, steps, notes. "Checked by DeskCut" comes from DeskCut's own log of refused requests (`requestedFeatures`), never from typing; the AI may only add what it will do instead. `edit.md` is written next to `project.json` on every save and never read back. UI: FRAME / BOARD switch in the canvas, a Board button at the top of the rail (B, dot when the AI changed it), a strip pinned at the top of the AI panel. AI: `get_board`, `set_board`. Changed from the first plan: `set_board` saves straight away instead of going through Review, like `save_recipe`, because it never touches the timeline; the board offers "Undo AI change". Board edits are not part of Ctrl+Z (history covers the timeline only).
3. ✅ **Chat in the AI panel.** First provider: Anthropic (more can be added in `PROVIDER_MODELS` and `CHAT_PROVIDERS`). Settings → AI holds the creator's own API key: checked with the provider before saving, encrypted by Windows for this user (Electron `safeStorage`) in `chat-key.json` in the app data folder, never in a project, never sent to the UI (only its last 4 characters); no subscription login in third-party apps. The main process (`ChatService`) keeps the conversation, streams replies over plain HTTPS (no extra library) and runs the same tools as MCP (plus `read_resource`, since the chat model can't read MCP resources), with the client name "DeskCut chat" so Review says FROM THE CHAT. Edits still go through Review. Chat is the first tab, Edits stays; Activity folded into steps (one folded group per reply, and one for an AI app connected over MCP). Fast / Balanced / Best map to Haiku / Sonnet / Opus 5.5; the cost line is an estimate from the token counts the provider reports (prices in `shared/chat/chat.ts`, checked December 2026). The + button tags the selected clips (with ids, row and times for the AI) or the playhead. Cost control: prompt caching on instructions and tools; frames from earlier turns are replaced by a note; at most 24 tool rounds per reply. The conversation lives while the app is open and starts over when another project opens (not saved).
4. ~~Dictation~~: left out for now (SCREENS.md → Removed / not doing).

5. ✅ **Polish after first use (December 2026).**
   - **Board:** + and × respond at once and new rows get the cursor. Must keep is picture tiles from the footage: click to jump, click the time to type a new one, an arrow moves it to the playhead, and the same spot can't be added twice. References take pictures (drop, paste, choose; shrunk into the project, the AI gets only their notes) as well as notes and links. Look & sound shows the style's colours and caption look. Steps have Review and Start. The goal is a headline with shape and length. "Edit parts" is a small dropdown. An AI change shows even while the cursor rests in a field.
   - **Plan first (board before edits):** the AI's `propose_edits`, `propose_short` and `apply_recipe` are refused while the board has no steps. Each proposal is for one step (`step`, or the one marked next), which shows "waiting for review". Apply or discard moves it to done or back to next. Per-project switch, on by default (MCP.md → Plan first).
   - **Review inside the AI panel:** it opens in place of Chat / Edits, and ‹ goes back to the tab you came from. The old Review panel id stays registered for saved layouts.
   - **Connections:** Settings → Connections with MCP and API key tabs in the header. The plug icon opens a one-line pop-up (MCP connected / not connected · Settings). The Connect dialog is gone. Settings keeps one size on every section, so it never jumps.
   - **Keys:** Settings → Keyboard shortcuts, grouped (Playback, Editing, History & saving, Views & panels, Mouse & more) with search, read from the list the app runs. Space plays and pauses everywhere except text fields and dialogs, even right after clicking a button.
   - **Rows and text:** a bin on each Layers row, timeline row label (on hover) and Text item. Ctrl+Z brings it back; the last video row stays.
   - **Smaller fixes:** full screen keeps the video's shape; the import picker opens where you last imported from; the Start screen's "How to get the best cut" is Import footage → Write the script → First cut → Polish.

**Next in P10:** dictation stays out for now. Ideas for later:

- Keep chats with the project, and a second provider.
- Detachable sound (expand in place for J/L cuts, detach on request), weighed against always-attached; not started.
- A clicked control sometimes needing a second click was reported but couldn't be reproduced; it needs the exact steps.

## Later (candidates, not scheduled)

Ideas worth keeping, checked against the principle "building blocks, not features". None starts before the current phase is done.

- **HTML overlay clips (candidate P10).** For custom graphics only (logo stings, intros, outros, designed titles): your AI writes a small HTML/CSS animation, kept as a clip like any other (trim, move, keyframes, mask, Review). The preview shows it in a sandboxed frame (no scripts, no network); the export steps the animation frame by frame in Electron's Chromium and hands the frames to FFmpeg, like text pictures today. Edits stay in DeskCut's own edit language. Costs to plan: sandboxing, stepping CSS animations exactly, speed on the i5-7200U.
- **Optional cloud transcription (your own key).** whisper.cpp stays the default (local, free, offline). A cloud service could be offered for more accuracy and speaker labels, off by default and clearly marked as uploading sound.

**Not taking:** videos-as-code as the main way of editing, cloud rendering, template marketplaces, anything that hides the timeline.

## Gaps to plan for

- **FFmpeg licence.** The bundled FFmpeg builds are GPL. Running them as a separate program is fine for development; before selling or distributing DeskCut, add the licence notice and source offer, or switch to an LGPL build.
- **Old FFmpeg off Windows.** On Windows, `npm run setup` fetches FFmpeg/ffprobe 7.1.1 into `vendor/ffmpeg` (needed for HEIC). Elsewhere the npm builds are used (FFmpeg 6.1, ffprobe 4.0), so HEIC photos and very new formats don't import there yet.
- **Packaging.** When the installer is added (P8), FFmpeg must be unpacked from the app archive (`asarUnpack`); `FfmpegLocator` already looks there.

- **The model can't hear audio over MCP.** Solved in P6b with a local transcript (whisper.cpp, MIT licence). On the i5-7200U, "Fast" (base) is the default; expect roughly 1–2 minutes per 10 minutes of speech.
- **Laptop power.** Two video rows at once is heavy; proxies are required, not optional. Preview at proxy quality, export from originals.
- **Preview vs export mismatch.** Two renderers can drift. Keep transitions/effects defined once (one pose function, `poseOf`; masks in `shared/motion/mask.ts`) and add a "render this 5 s exactly" check.
- **Long videos and frames.** Never send all frames to the model. Send sound levels and scene changes first; the model asks for frames around interesting spots.

## Decisions

1. **TypeScript** (strict). The same types describe the edit list, the validator and the MCP tools.
2. **UI: class-based components + one shared state store + design tokens.** No UI framework. See `docs/CONVENTIONS.md`.
3. **Repo:** `hidrochlor/DeskCut`, one commit per step.
4. **Speech-to-text is local** (whisper.cpp): sound never leaves the computer, it's free and works offline. A cloud service may only ever be an opt-in extra (see Later).
5. **Building blocks, not features.** New effects are combinations of layers, poses, keyframes, masks and copies, saved as recipes, before anything new is built.
