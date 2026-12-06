# GestureRecognizer — notes for Claude Code sessions

Browser app (Vite + TypeScript, no framework): live camera → MediaPipe hand tracking → hand-gesture / open-hand
joystick → a 3D quadruped robot (three.js) executes the command. Main goal from day one: **blazingly fast**.
History and measurements: [`docs/SESSION_SUMMARY.md`](docs/SESSION_SUMMARY.md). Plan checklist: `README.md`.

## Working agreement with the user
- Show a plan before executing big changes; **test after every step** (unit + browser E2E) and report real numbers.
- Iterate in small steps; ship a working proof of concept first, tune performance after (don't run long benchmark
  sweeps before the PoC works).
- Keep the **README plan checklist (with emojis) updated** after every step.
- Gestures/config live in **`gestures.json`**, never hardcoded in code.
- The user often refines a requirement mid-task; when an instruction is ambiguous (especially "relative" vs "fixed"
  orientation), restate it with a concrete example before building — it was misread twice in session 1.
- Commit/push only when asked. Repo: `github.com/Arseni1919/GestureRecognizer` (public), push over HTTPS works.

## Run / test
```bash
npm install          # postinstall copies MediaPipe wasm → public/mediapipe-wasm
npm run dev          # http://localhost:5173 (camera permission)
npm test             # esbuild-bundled unit tests: finger geometry, rules, joystick (synthetic hands)
npm run build        # tsc --noEmit + vite build
```
URL flags: `?manual` (keys only) · `?mock` (fake scores) · `?debug` (exposes `window.__joy = {anchor, drive}` for tests)
· `?scorer=d1` (MediaPipe → Ollama d1 on finger-state text) · `?scorer=image` (whole frame → d1, `&size=`, `&model=`).
Keys 1–9 send gesture N's action directly.

Browser E2E tests used Playwright (`playwright-core`, Chrome for Testing from `~/Library/Caches/ms-playwright`) with a
**fake camera**: `navigator.mediaDevices.getUserMedia` overridden to return a canvas `captureStream()` that draws
HaGRID photos (letterboxed, never stretched) and moves/rotates them *smoothly* (teleporting loses tracking). Rotate
around the palm (`?debug` → anchor) to simulate steering. Measure timings in-page, not by polling from Playwright.

## Architecture (src/)
- `main.ts` — UI, recognition loop (one step per animation frame), **single `decide()`** per result that drives the
  camera label, highlighted row and robot (keep them in sync — earlier they used different rules), overlays, HUD.
- `handTracker.ts` — MediaPipe HandLandmarker (VIDEO mode, GPU → CPU fallback, model in `public/models/`).
  Returns mirrored image landmarks (selfie view), world landmarks, aspect.
- `handFeatures.ts` — `handState` (finger extended/curled + direction; world coords for extension, aspect-corrected
  image coords for direction) and `handPose` (palm centre, wrist, knuckle width = scale, index-finger angle `rollDeg`,
  palm/back `facing`).
- `ruleScorer.ts` — **default scorer**: finger states matched to per-gesture `fingers` patterns in `gestures.json`
  (`up/down/left/right/extended/curled/any`), softmax over matched fingers; no hand → `none`.
- `joystick.ts` — open-hand joystick maths (pure, unit-tested): `makeAnchor`, `driveCommand`, `FlipDetector`.
- `robot.ts` — three.js quadruped, kinematic (not physics): `setVelocity(forward, sideways, turn°/s)`, power off pose.
- `vectorView.ts` — 3D arrow of the command (x sideways, −z forward, y turn), orbit controls.
- `landmarkScorer.ts`, `ollamaScorer.ts`, `mockScorer.ts` — alternative scorers (Ollama d1 / mock).

## Current control scheme (gestures.json)
- 🖐️ open hand = **drive** · ✊ fist = stop + clear START · ✌️ = power **off**, 🤘 = power **on** (held `robot.powerHoldMs` = 300 ms),
  1 s cooldown · ∅ no hand = stop (START cleared after `resetAfterMs` = 400 ms).
- Open hand sets **START at the palm centre** (palm dot drawn there; dot/square intensify toward the square edge).
- **Movement**: palm offset from START along **fixed screen axes** (up = forward, down = backward, left/right =
  sideways), in hand widths; rest square `lift/shiftDeadzone` 0.86 (0.5 → 0.71 → 1.07 → 0.86), full at 1.26 — keep ~0.4 hand-widths of ramp past the edge (0.2 felt too abrupt).
- **Turning**: index-finger angle **relative to its direction when the hand was captured** (that = 0°); safe zone
  `rollDeadzone` 35°, full at `rollFull` 51°. The turn-start "inside the square" check undoes the wrist-pivot swing of the rotation (otherwise ≥24° made turning impossible); a test with the real gestures.json guards this, `maxTurn` 45°/s.
- **Turn mode / move mode**: turning starts only when the palm is inside its square (a larger turn circle was tried and reverted); held while rotated (even if the
- Leaving the square while turning → turning stops, movement takes over immediately ("blocked until back in the square" was tried and removed).
  rotation swings the palm out); movement paused while turning; rotating while outside the square is ignored.
- Turning the hand over (palm ↔ back, 3 consecutive frames, ignored edge-on) re-sets START.
- The user rejected: tilt-forward/back for speed (replaced by raise/lower), absolute (vertical) turning angle,
  movement axes rotated to the captured hand orientation, wrist-pivot "steady palm" compensation for the dot.

## Open issues / next ideas
- Not yet validated live with a real hand for every feature (tests used synthetic hands + photos).
- The orientation semantics were still being discussed at the end of session 1 — confirm with the user first.
- Real physics sim (MuJoCo + Unitree Go2/ANYmal + locomotion policy) was suggested; commands already map to
  velocity commands (vx, vy, yaw rate).
- Dynamic (motion) gestures and voice (speech-to-text → d1 text) were discussed, not built.
