# ✋ Gesture Recognizer

Real-time hand-gesture recognition in the browser. **You** define the gesture categories; the app streams your
camera (right) and shows a live confidence bar per category (left), scored by a local **Ollama** model.

> 🎯 Main goal: **blazingly fast** classification of the gesture you show.

## 🚀 Run

```bash
ollama pull d1:2b-nvfp4   # needs Ollama ≥ 0.40.21
npm install
npm run dev               # → http://localhost:5173 (allow camera access)
```

URL options: `?scorer=d1` (MediaPipe → d1) · `?model=d1:3b` · `?scorer=image` (old whole-frame mode, `?size=320`) · `?mock` (fake scores) · `?manual` (keys only) · keys **1–9** command the robot directly · `npm test`

## 🏗️ Architecture

- ⚡ **Vite + TypeScript** (+ three.js for the robot) — browser grabs camera frames and talks **directly** to Ollama (`localhost:11434`), no backend hop.
- 🧩 Pluggable `Scorer` interface (`src/types.ts`) — mock scorer today, Ollama scorer next.
- 🔁 Inference loop keeps **one request in flight** and always sends the **latest frame** (no queue build-up).
- 🎞️ Bars animate at 60 fps with a frame-rate-independent exponential approach (τ = 60 ms) → a new winner's bar reaches 90% in **~135 ms** after the model result arrives.

## 🗺️ Plan

### Step 1 — 🖼️ UI shell (no model)
- [x] Vite + TS project scaffold
- [x] Live camera stream on the right (mirrored)
- [x] Categories list with animated progress bars on the left
- [x] Add / remove categories (persisted in `localStorage`)
- [x] Mock scorer driving the bars + fps / latency readout
- [x] ⚡ Fast bar animation (rAF, τ = 60 ms; measured ~135 ms to 90%)
- [x] Verified: type-check, build, headless-browser screenshot
- [ ] 👀 Your review of the look & feel

### Step 2 — 🔎 Model search & Ollama wiring
- [x] Research Ollama decision models → 🏆 **[`d1`](https://ollama.com/library/d1)** (Liquid AI, 3B, vision, `/v1/systemone`): one forward pass, **0 output tokens**, calibrated probability per option
- [x] Verified local Ollama (0.40.11) exposes `/v1/systemone`
- [x] Pulled `d1:3b` ✅ — `d1:2b-mxfp8` / `d1:2b-nvfp4` initially ❌ (412: needed newer Ollama)
- [x] Benchmark harness: `node bench/bench.mjs --model d1:3b` (60 HaGRID images, 10 per gesture)
- [x] ⬆️ Updated Ollama 0.40.11 → 0.40.21, pulled MLX `d1:2b-nvfp4` + `d1:2b-mxfp8`
- [x] 🎯 PoC default: **`d1:2b-nvfp4`** (smallest, 1.7 GB) — ~470 ms/frame on new frames @ 224 px
- [ ] Full benchmark of MLX variants (deferred to Step 4)

#### 📊 Results — `d1:3b` (GGUF q8, M3, 100% GPU)
| frame size | input tokens | p50 latency | ~fps | top-1 acc | mean p(true) |
|---|---|---|---|---|---|
| original (683 px) | 286 | 1146 ms | 0.9 | **97%** | 0.89 |
| 320 px | 174 | 667 ms | 1.5 | 82% | 0.73 |
| 224 px | 164 | **547 ms** | 1.8 | 80% | 0.73 |
| 160 px | 164 | 554 ms | 1.8 | 77% | 0.68 |

🔍 Breakdown: text-only request ≈ 135–190 ms → the **vision encoder adds ~350 ms fixed** per frame; below 224 px there's no gain.
HaGRID photos are full scenes with small hands — webcam close-ups (or a hand crop, Step 5) should hold accuracy at low res.
- [ ] Ollama client: health check, warm-up, `keep_alive`, thinking off

### Step 3 — 🔴 Live classification loop
- [x] `OllamaScorer` implementing `Scorer` (Vite proxy `/ollama` → `localhost:11434`)
- [x] Per-category probabilities from a single d1 `choice` question (category descriptions → criteria)
- [x] Measured in-app: ~2 fps, ~490 ms latency; fake camera → "No gesture 84%" ✅
- [ ] 👀 Your test with real hand gestures

### Step 3b — 🎖️🐕 Military & dog gesture set
- [x] 17 static signals (11 military, 5 dog, 1 "no signal") in **`gestures.json`** — no gestures hardcoded in code *(superseded by 3c)*
- [x] Model prompt (`state` / `instructions`) also lives in `gestures.json`
- [x] UI add/remove writes back to `gestures.json` (dev-server API); hand-editing the file live-reloads the app
- [x] Add form takes a visual description (sent to the model)
- [x] Verified: GET/PUT round-trip, UI add → JSON → UI delete restores the file exactly, no console errors
- [ ] ⚠️ Latency rose to ~1.1–1.2 s/frame with 17 options — needs clean re-measurement (Step 4)

### Step 3c — 🧭 Movement signals *(superseded by 3e)*
- [x] Replaced military/dog set with 7 one-hand movement signals: ⬅️ Left · ➡️ Right · ↖️ Side-left · ↗️ Side-right · ⏫ Straight fast · ✋ Stand still · ∅ No gesture
- [x] Rule: hand near / touching the face = **No gesture** (in prompt + "none" description)
- [x] Frames sent to the model are **mirrored** (`"mirror": true`) so left = person's left = image left (verified on the sent frame)
- [ ] 👀 Confirm pose definitions (esp. side-left/right and straight-fast)
- [ ] 🧪 Live accuracy test with real gestures

### Step 3d — 🤖 Robot simulator (third screen)
- [x] 3D quadruped robot (three.js) with trot gait, walking on an endless grid with markers
- [x] Gesture → robot command mapping lives in `gestures.json` (`action`: `heading` / `speed` / `stop`)
- [x] Robot switches only when top gesture ≥ `robot.threshold` (0.6); ~~No gesture = keep last command~~ → now stops (3f)
- [x] Layout: gestures panel · camera (top) · robot (bottom)
- [x] Verified with `?mock`: robot executed left / right / side-left / side-right / fast / stop, no errors
- [ ] 👀 Your review: robot look, speeds, and "No gesture keeps last command" behaviour

### Step 3e — ✋ Hand-sign command set
- [x] 8 hand signs in `gestures.json` *(sideways removed in 3f)*: ✋ straight slow · 👈 left · 👉 right · ✊ stop · ⇇ sideways left · ⇉ sideways right · ☝️ straight fast · ∅ none
- [x] Descriptions written to contrast look-alikes (fist vs. thumb-out vs. L-shape); prompt tells the model to look at thumb & index
- [x] Robot strafing: `facing` in an action → crab-walk sideways while facing forward (verified in screenshot)
- [x] Robot is optional: if WebGL fails, recognition keeps working (verified)
- [ ] 🧪 Live accuracy test with real hand signs (224 px may be too small for thumb direction → hand crop, Step 5)
- [x] 🐞 "Straight slow doesn't move": robot verified moving at 0.40 m/s via keyboard → likely model confidence < threshold or low visual cue
- [x] Robot HUD shows live speed; keys **1–8** send gesture N's command directly; markers wrap around the robot (never run out)

### Step 3f — 🔄 Turn-in-place controls (current)
- [x] Removed sideways gestures → 6 signs: ✋ straight slow · 👈 turn left · 👉 turn right · ✊ stop · ☝️ straight fast · ∅ none
- [x] Robot-relative control: 👈/👉 rotate in place (±30°/s) until the next command; ✋/☝️ walk along the current facing
- [x] Action schema simplified to `speed` / `turn` / `stop` (removed `heading` / `facing` / strafe code)
- [x] HUD shows speed and turn rate; verified with keys (turn left → faces left → walks left; stop zeroes both)
- [x] ∅ No gesture → robot **stops** where it is (`action: {stop: true}` on `none`)
- [x] Smoother, slower turning: ±30°/s, eased over ~0.5 s (`robot.turnEase` / `robot.walkEase` in `gestures.json`); a brief flicker no longer halts the turn

### Step 3g — ✂️ Back to concise descriptions (current)
- [x] Descriptions rewritten in the original short style (3–6 words, e.g. "closed fist", "thumb pointing left, other fingers curled")
- [x] Original short prompt restored ("Which hand gesture is the person showing?"); face rule dropped
- [x] ∅ No gesture = "no hand visible"
- [x] Measured: input tokens **264 → 159** (−40%), latency **816 → 614 ms** median (alternating A/B, same load)
- [ ] 🧪 Your live test of the 6 signs

### Step 3h — 🧪 End-to-end check: recognition → robot
- [x] Fake-camera E2E test (scripted HaGRID photos → app → d1 → robot): no hand / ✋ / 👉 → correct robot action; stop verified at 0.00 m/s · 0°/s
- [x] ∅ No gesture ≡ ✊ Stop; **low confidence (< threshold) is now treated as No gesture → stop**
- [x] High-quality canvas downscale for frames sent to the model
- [x] 🔗 One decision per model result drives camera label, highlighted row and robot (were 3 different rules) — sync test: **0 mismatches / 240 samples**
- [ ] ❌ ✊ fist and ☝️ pointing misread in-app (fine in pre-check) → whole-frame recognition is fragile at 224 px
- [ ] ❌ 👈 vs 👉: d1 can't tell thumb direction (mirrored identical hand → "right" both ways, even at full res)
- [ ] 🐢 Gesture → robot reaction ≈ 3 s (≈2 model calls + queueing; image adds ~350 ms per call)

### Step 4a — ✋ MediaPipe hand points + d1 (current pipeline)
- [x] MediaPipe Hand Landmarker in the browser (GPU, CPU fallback; model + wasm served locally) — tracking at ~60 fps
- [x] Finger states from 21 points (3D world coords for extended/curled, aspect-correct thumb direction, ±55° tolerance)
- [x] d1 decides from finger-state **text** (no image): ~180–250 ms per call; answers **cached per hand shape**; no hand → instant stop (0.06 s)
- [x] Live skeleton overlay on the camera + separate **Hand points** panel (per-finger colours, finger-state row)
- [x] 👈 vs 👉 now works (mirrored pair: left 97% — impossible with images)
- [x] Photo sweep (30 HaGRID full-body photos): hand found 20/30, correct robot command **17/20 when found**
- [x] `npm test`: finger-geometry unit tests (thumb left/right/diagonal/up/folded, curled fingers) — all pass
- [x] d1 maps all 6 canonical finger states correctly (85–99%)
- [ ] Re-run photo sweep after the latest thumb-rule change
- [x] ❓ Decided: try **rules only** (4c)

### Step 4b — ✌️ Power toggle
- [x] ✌️ toggles robot off/on; off = lies down, visor dark, ignores all gestures except ✌️
- [x] 1 s cooldown after each toggle (`robot.cooldownMs`); toggles only when the sign appears (holding ✌️ doesn't flip it)
- [x] `?manual` mode: keys only, no recognition overriding them
- [x] Verified with keys: 8/8 checks (off, ignored while off, ignored during cooldown, on, walks after cooldown)

### Step 4c — ⚡ Rules only (no d1) — current default
- [x] `RuleScorer`: MediaPipe finger states matched against per-gesture **finger patterns in `gestures.json`** (`up/down/left/right/extended/curled/any`)
- [x] Scoring: softmax over matched fingers; ambiguous hands → below threshold → stop
- [x] Unit tests: all 6 signs + "thumbs up" → unsure; match takes **3–56 µs**
- [x] E2E (in-page timing): sign shown → robot command in **36–90 ms**; 0 d1 calls
- [x] d1 still available for comparison: `?scorer=d1` (MediaPipe → d1) or `?scorer=image` (whole frame → d1)

### Step 5 — 🕹️ Open-hand joystick (current)
- [x] Gestures: 🖐️ open hand = drive · ✊ fist = stop + clear start point · ✌️ power (held 0.3 s) · ∅ no hand = stop
- [x] Open hand sets a **START point** (drawn on the camera with the sideways dead-zone band and a link to the wrist)
- [x] Continuous command, all at once: ~~forward tilt → speed~~ (replaced, see below) · **steering → turn** (now: index-finger direction relative to START) · **wrist offset → sideways**
- [x] Robot: continuous `setVelocity(forward, sideways, turn)` with sideways walking
- [x] Hand lost > 0.4 s → start point cleared (brief tracking drops don't reset it)
- [x] Live gauges on the camera (forward / sideways / turn + tilt, roll, offset)
- [x] **Command vector** panel: 3D arrow (x = sideways, z = forward, y = turn), floor shadow = walking direction, drag to orbit
- [x] Tunable in `gestures.json → robot.joystick` (max speeds, dead zones, full-scale angles, reset delay)
- [x] Tests: 14 joystick checks on synthetic hands (dead zones, symmetry, no cross-talk) · E2E: start / sideways / steer / fist / no hand
- [x] 🐞 Fist made the robot lie down: closing the hand passes through a ✌️ shape → power toggled. Fix: ✌️ must be held 0.3 s (`robot.powerHoldMs`); verified (150 ms flash → stays on, 1.5 s hold → off)
- [x] ~~⏪ Lean hand back → walk backward~~ (replaced by lowering the hand)
- [x] 🔄 Turning the hand over (palm ↔ back) re-sets START at the current position (winding of wrist/index/pinky knuckles; ignored when edge-on or tilted hard; must persist 3 frames) — 6 unit checks + E2E ("START · reset (hand flipped)")
- [x] ↕️ **Forward/back = raise/lower the hand from START** (replaces tilt; tilt code removed): up → forward (max 1.4), down → backward (max 0.6), dead-zone **box** around START (`liftDeadzone` / `liftFull` in hand widths)
- [x] Tests: 23 joystick checks (incl. "tilting no longer moves the robot") · E2E with a smoothly moving fake hand: up → +1.40, down → −0.60, up-right → +1.40 & +0.60, fist → stop
- [x] 🎚️ More sensitive around START: dead zone 0.5 → **0.25** hand-widths, full speed at 2 → **1** hand-width (up/down and left/right)
- [x] Rest box around START enlarged: dead zone 0.25 → **0.4** hand-widths (full speed still at 1 hand-width)
- [x] Rest box enlarged again: **0.6** hand-widths (full speed at 1.3)
- [x] Rest square slightly smaller: **0.5** hand-widths (full speed still at 1.3)
- [x] Faster ramp: full speed at **0.9** hand-widths (was 1.3) — max speed only 0.4 hand-widths past the square edge (0.7 tried, too abrupt, reverted)
- [x] Rest square area ×2: **±0.71** hand-widths (side ×√2), full speed at **1.1** (same 0.4 ramp past the edge)
- [x] Rest square sides ×1.5: **±1.07** hand-widths, full speed at **1.47**
- [x] Rest square sides −20%: **±0.86** hand-widths, full speed at **1.26**
- [x] 🔴 Live palm dot relative to START; dot + square get more intense toward the square's edge, ring when outside (= moving)
- [x] 🐞 Dot left the palm when rotating (it showed a wrist-pivot-compensated point). Fix: measure and draw the **real palm centre**; the 0.6 rest square absorbs the swing of rotations up to ~30°
- [x] 🔒 Turning only while the palm is **inside its square** (turn in place, then move); rays dim + HUD says "locked" outside
- [x] 🔁 Turn mode / move mode: rotating past the safe angle from inside the square enters turn mode (held even if the rotation swings the palm out; movement paused); finger back in the safe angle → move mode. Fixes self-locking at ~31°
- [x] 🛑 Leaving the square **while turning** stops the turning and movement takes over immediately (a "blocked until back in the square" variant was tried and removed)
- [x] 🧭 Back to **fixed orientation**: square axis-aligned (up = forward), turning measured from straight up (±18° safe zone); START position (palm centre) still relative
- [x] 🎯 Final mix: **angle relative** (index direction when captured = 0°) · **movement relative to the START position** along **fixed screen axes** (square axis-aligned)
- [x] ⚡ Power split: **✌️ = power off**, **🤘 rock sign = power on** (each held 0.3 s, 1 s cooldown; repeating the current state is a no-op)
- [x] 🎥 Robot view is a **third-person chase camera**: 1.6 m behind, 0.8 m above, looking ahead, turning with the robot (eased); tune `CAM` in `src/robot.ts`
- [x] 🎯 START and offsets measured at the **palm centre** (was the wrist); steering swing cancelled by rotating the palm offset back around the wrist → 30° steer leaks 0.00 into sideways/forward (tests + E2E)
- [x] ☝️ **Turning from the index finger only**, relative to its direction at START (any starting angle = zero); overlay: dashed START ray, blue current ray, arc — tests (incl. relative start) + E2E: ±25° → −20 / +19 °/s
- [x] 🔁 More aggressive turning: dead zone 10° → **6°**, full turn rate at 45° → **20°** of index rotation
- [x] 🛡️ Safe zone **±35°** (×1.5; full turn at 51°), drawn as a shaded wedge. Turn-start check ignores the palm swing caused by the rotation itself (wrist pivot), so large safe angles still work with the 0.5 square (guarded by a test); dot and movement still use the real palm
- [x] ↩️ Removed the relative START angle for turning: index **straight up = no turning** (absolute); START angle kept only to cancel the palm swing
- [x] 🧭 **Relative frame is back, for everything**: index direction at START = "forward"; turning = rotation from it; forward/back = movement along it; sideways = across it; rest box + safe wedge drawn rotated
- [ ] 🧪 Your live test (tune dead zones / max speeds)

### Step 4 — 🏎️ Speed tuning
- [ ] 💡 Proposed: MediaPipe hand landmarks in browser (~5–10 ms) → finger-state JSON → d1 **text-only** decision (no image); no hand → instant stop; left/right exact
- [ ] Frame downscale sweep (e.g. 160 / 224 / 320 px), JPEG quality
- [ ] Prompt minimization, `num_predict` cap, context size
- [ ] Smoothing window tuning
- [ ] Results table → choose best config

- [ ] Pause/resume button so benchmarks don't compete with the live app

### Step 5 — ✂️ (Optional) Hand detection gate
- [ ] MediaPipe hand landmarker in browser (~5 ms)
- [ ] Skip frames with no hand; crop to hand ROI before sending
- [ ] Compare speed / accuracy with vs. without

### Step 5b — 🌀 (Optional) Dynamic / motion gestures
- [ ] Hand-landmark trajectory (MediaPipe) → JSON `state` for d1, or a short frame strip as one image

### Step 6 — ✨ Polish
- [ ] Model picker in UI
- [ ] Latency HUD & top-gesture callout refinements
- [ ] Final review
