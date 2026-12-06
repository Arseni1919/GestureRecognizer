# Session 1 summary (2026-12-05 → 12-06)

How the project evolved, what was measured, and why things were replaced. Current state: see `CLAUDE.md`.

## 1. UI shell (no model)
- Vite + TS app: categories with progress bars (left), mirrored live camera (right), fps/latency readout.
- Bars animate with a frame-rate-independent exponential approach (τ = 60 ms): a new winner reaches 90% in ~135 ms
  (replaced an EMA + CSS transition that took ~300–400 ms).

## 2. Ollama decision model `d1` (Liquid AI)
- `d1` = 3B "decision model": `/v1/systemone`, a `choice` question returns a calibrated probability per option in
  **one forward pass, 0 output tokens**; accepts images.
- Needed Ollama ≥ 0.40.21 for the MLX tags (updated the desktop app from 0.40.11).
- Benchmark (60 HaGRID photos, 10/gesture), `d1:3b` GGUF on M3:
  | size | p50 | acc |
  |---|---|---|
  | original 683 px | 1146 ms | 97% |
  | 224 px | 547 ms | 80% |
  The vision encoder costs ~350 ms fixed; text-only request ~135–190 ms.
- PoC default `d1:2b-nvfp4` (1.7 GB): ~470 ms on new frames (a 231 ms reading was a cache artefact).
- Findings: short, plain descriptions ("closed fist") beat long ones (264 → 159 tokens, 816 → 614 ms);
  d1 **cannot tell thumb left from right** (a mirrored pair both → "right", even full-res); whole-frame recognition
  flips on tiny image differences at 224 px. Canvas downscale set to high quality.

## 3. Gesture sets tried
Generic (👍✌️✋✊👌☝️) → military + dog signals (17) → movement arm signals → hand signs (open palm, thumb left/right,
fist, L-shapes, index up) → turn-in-place left/right → **open-hand joystick** (current). All in `gestures.json`.

## 4. MediaPipe hand landmarks
- 21 points/hand in the browser at ~60 fps; finger states from geometry; no hand → instant stop.
- Bug fixed: normalized image coords are aspect-distorted → use world coords for extension, aspect-corrected image
  coords for direction; thumb rule = tip farther from pinky base than its IP joint.
- First with d1 on finger-state text (~180–250 ms/call, cached per hand shape; left/right now 97%), then
  **rules only** (finger patterns in JSON): decision 3–56 µs, sign → robot **36–90 ms**, 0 model calls.
- Photo sweep (30 full-body HaGRID photos): hand found 20/30, correct command 17/20 when found.

## 5. Robot + views
- three.js quadruped, kinematic trot; endless grid with wrapping markers; WebGL failure doesn't break recognition.
- Robot-relative control, turning eased (30–45°/s), power-off pose (lies down, visor dark).
- Hand-points panel (skeleton, per-finger colours, finger-state row), command-vector 3D arrow panel.

## 6. Joystick iterations (user feedback in order)
1. Tilt forward = speed, steering tilt = turn, sideways offset = strafe → tilt read from MediaPipe 3D was unreliable;
   switched to foreshortening + depth sign for backward.
2. **Raise/lower the hand** replaced tilting (simpler for the user); tilt code removed.
3. More sensitive (dead zone 0.5 → 0.25, full 2 → 1), then bigger rest square (0.4, then 0.6 / full 1.3).
4. START moved from the wrist to the **palm centre**; a wrist-pivot compensation kept the dot off the palm when
   rotating → removed; dot = real palm centre.
5. Turning from the **index finger** only; safe zone 6° → 10° → 18° (full 35°).
6. Turn only from inside the square → self-locked at ~31° (palm swings out) → **turn/move modes** with hysteresis.
7. Fist made the robot lie down: closing the hand passes through a ✌️ shape → power must be held 300 ms.
8. Turning the hand over re-sets START.
9. Orientation: relative angle + relative axes → fixed both → **relative angle + fixed axes (current)**; a
   "fixed angle + relative axes" attempt was reverted at the user's request. Still to be confirmed with the user.

## Test assets
- `bench/bench.mjs` (Ollama benchmark), `bench/data/` (HaGRID photos via the HF dataset viewer; git-ignored).
- `tests/*.test.ts` (`npm test`). Browser E2E scripts lived in the session scratchpad (Playwright + fake camera);
  recipe in `CLAUDE.md`.
