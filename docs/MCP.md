# DeskCut — MCP design

MCP is the standard plug between an AI app (the MCP _client_: Claude Desktop or any other MCP-capable app) and DeskCut (the MCP _server_). Nothing here assumes a specific model or app. DeskCut describes what it can do as **tools** (actions) and **resources** (documents the AI can read). The AI picks tools; DeskCut checks and runs them.

## Connecting

1. Start screen → "Create & connect AI" (or the plug icon in the editor).
2. "Add to an AI app" lists known apps (one-click install where the app supports it, e.g. a Claude Desktop extension) and "Copy setup" for everything else.
3. Each project has a **project key**. `deskcut-mcp` sends it with every call; the app only accepts calls for the open project with the right key. A key never works for another project and can be regenerated.
4. The plug icon dot: green = connected, yellow = waiting.

## Permission switches (Connect screen, stored per project)

- Read the timeline and clip names — on
- Listen to sound levels — on
- Look at still frames when it asks — on
- Apply edits without asking me — **off** (proposals only)

## Resources (read every session)

| Resource                 | Content                                                                                  |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| `deskcut://project`      | name, type, versions, lengths, media list                                                |
| `deskcut://brand-kit`    | global kit: colours, fonts, text styles, editing rules                                   |
| `deskcut://style`        | this video's style = brand kit + overrides, with which items differ                      |
| `deskcut://capabilities` | every transition, layout, text style and effect the editor supports, with allowed values |
| `deskcut://transcript`   | speech-to-text of sound rows (after P6)                                                  |

## Tools

Read (P4):

- `get_timeline(version)` → rows, clips, transitions, times
- `get_audio_levels(range, every)` → loudness over time, silences
- `get_scene_changes(range)` → times where the picture changes a lot
- `get_frames(times[] | range+every, max 12)` → still images (MCP can return images)

Propose (P5):

- `propose_edits(version, summary, edits[])` → creates a proposal for Review; returns its id and any rejected edits with reasons
- `update_proposal(id, edits[])` → when the user says "keep the 3rd slow part"

Each edit in `edits[]` is one Command in JSON, e.g.
`{ "op": "delete_range", "row": "v1", "from": 92.4, "to": 128.0 }`
`{ "op": "add_transition", "at": 294.0, "type": "smooth", "direction": "left", "duration": 0.6, "requested": "fade in left" }`

Style (P6):

- `propose_style_change(scope: "video" | "brand", changes)` — brand changes always need approval
- `draft_brand_kit(answers, kit)` — the onboarding interview result (screen 10)

Versions (P7):

- `create_version(from, name, aspect, edits[])` — e.g. the 60 s Short
- `propose_crop_path(version, clipId, keyframes[])` — "follow the action"

Export:

- `export(version, preset)` — asks for confirmation in the app first

## What happens with a request the editor can't do

Example: "use fade in left at 8:12" when there is no transition called that.

1. **The model sees the menu.** `deskcut://capabilities` and the tool's allowed values list every transition. The model knows "fade in left" isn't one.
2. **Closest match.** The model picks the nearest option (soft wipe from the left) and sends it with `"requested": "fade in left"`. Review shows **"≈ closest match · not built in"** on that edit.
3. **Build it (P8).** The model writes a custom transition recipe (FFmpeg `xfade` custom formula + CSS preview). The app renders a 1-second test; Review shows the "Your AI built a transition" card with Preview / Use instead / Save to brand kit.
4. **Honest no.** If nothing is close (e.g. 3D page curl), the tool returns `unsupported` with the supported list. The model says so and suggests alternatives. The request is saved to `requestedFeatures` (your roadmap).

## Validator rules (shared code, runs in the app)

- Every op must exist in `capabilities.ts`, with allowed values only.
- Times must be inside the version; clips/rows must exist and not be locked.
- A proposal can't touch another version unless it says so.
- Rejected edits come back with a reason the AI can read and fix ("8:12 is inside clip c7, no cut there — add `split` first").
- Nothing applies without the user, unless "Apply edits without asking me" is on, and even then export and brand-kit changes still ask.
