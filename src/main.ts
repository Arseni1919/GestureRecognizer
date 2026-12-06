import "./style.css";
import { loadConfig, saveConfig, makeId, type GestureConfig } from "./gestureConfig";
import { MockScorer } from "./mockScorer";
import { OllamaScorer } from "./ollamaScorer";
import { LandmarkScorer } from "./landmarkScorer";
import { RuleScorer } from "./ruleScorer";
import { RobotView } from "./robot";
import { VectorView } from "./vectorView";
import { driveCommand, makeAnchor, FlipDetector, DEFAULT_JOYSTICK, type Anchor, type DriveCommand } from "./joystick";
import type { HandPose } from "./handFeatures";
import type { Category, Scorer, Scores } from "./types";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const video = $<HTMLVideoElement>("video");
const camMsg = $("cam-msg");
const list = $<HTMLUListElement>("categories");
const statFps = $("stat-fps");
const statLat = $("stat-lat");
const statusEl = $("status");
const topEl = $("top-gesture");
const scorerName = $("scorer-name");

let config: GestureConfig;
let categories: Category[] = [];
let target: Scores = {}; // latest model output
const shown: Scores = {}; // what the bars currently display (animated toward target)
const TAU_MS = 60; // display time constant: ~90% of a change in ~140 ms
const rows = new Map<string, { li: HTMLLIElement; bar: HTMLElement; pct: HTMLElement }>();

// URL params: ?mock  |  ?model=d1:3b  |  ?size=320
const params = new URLSearchParams(location.search);
let scorer: Scorer;
// The robot is optional: if WebGL is unavailable the rest of the app still works.
let robot: RobotView | null = null;
function createRobot(): void {
  try {
    robot = new RobotView($("robot"), config.robot);
    // 3D command vector: the robot's actual velocities, each normalized by its joystick maximum
    const vr = $("vector-readout");
    new VectorView($("vector"), () => {
      const st = robot!.state();
      const j = { ...DEFAULT_JOYSTICK, ...config.robot?.joystick };
      const v = { forward: st.speed / (st.speed >= 0 ? j.maxForward : j.maxBackward), sideways: st.side / j.maxSideways, turn: st.turnDeg / j.maxTurn };
      const sgn = (x: number) => (x >= 0 ? "+" : "") + x.toFixed(2);
      vr.innerHTML = `<span style="color:#7cf29c">▲ ${sgn(v.forward)}</span><span style="color:#ff7a7a">↔ ${sgn(v.sideways)}</span><span style="color:#8ab4ff">⟳ ${sgn(v.turn)}</span>`;
      return v;
    });
  } catch (e) {
    console.warn("Robot view disabled:", e);
    $("robot").insertAdjacentHTML("afterbegin", '<div class="cam-msg">3D robot unavailable (WebGL not supported)</div>');
  }
}
const robotCmd = $("robot-cmd");
let robotGestureId: string | null = null;

let robotOn = true;
let cooldownUntil = 0; // after a power toggle, ignore gestures until this time

function setRobotLabel(emoji: string, text: string, on: boolean): void {
  robotCmd.querySelector(".tg-emoji")!.textContent = emoji;
  robotCmd.querySelector(".tg-label")!.textContent = text;
  robotCmd.classList.toggle("on", on);
}

function commandRobot(c: Category, source: string): void {
  if (!c.action || performance.now() < cooldownUntil) return;
  robotGestureId = c.id;
  if (c.action.power) {
    const next = c.action.power === "toggle" ? !robotOn : c.action.power === "on";
    if (next === robotOn) return; // already in that state: nothing to do (no cooldown)
    robotOn = next;
    robot?.setPower(robotOn);
    cooldownUntil = performance.now() + (config.robot?.cooldownMs ?? 1000);
    setRobotLabel(c.emoji, `Power ${robotOn ? "on" : "off"}${source}`, robotOn);
    return;
  }
  if (c.action.reset) anchor = null;
  if (!robotOn) return; // powered off: only the power gesture works
  if (c.action.drive) return; // continuous: applied every frame in decide()
  robot?.setAction(c.action);
  const verb = c.action.stop ? "stopped" : c.action.turn ? "turning" : "walking";
  setRobotLabel(c.emoji, `${c.label} · ${verb}${source}`, true);
}

// Keys 1–9 send gesture N's command directly (test the robot without the model).
addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement).tagName === "INPUT") return;
  const c = categories[Number(e.key) - 1];
  if (c) commandRobot(c, " (key)");
});

// Live speed readout
const robotSpeed = $("robot-speed");
setInterval(() => {
  if (!robot) return;
  const st = robot.state();
  robotSpeed.textContent = `▲ ${st.speed.toFixed(2)} · ↔ ${st.side >= 0 ? "+" : ""}${st.side.toFixed(2)} m/s · ⟳ ${Math.round(st.turnDeg)}°/s`;
}, 150);

/**
 * The single decision per model result — used by the camera label, the highlighted row and the robot.
 * Top gesture if its probability ≥ threshold, otherwise "no gesture".
 */
let decidedId: string | null = null;
let anchor: Anchor | null = null; // joystick start point (set when the open hand appears)
let lostSince: number | null = null; // when the hand disappeared
let powerSince: number | null = null; // when the current power sign (✌️ / 🤘) started being shown
let powerId: string | null = null;
const flip = new FlipDetector(3);
let anchorResetAt = -1e9; // last time the start point was re-set by a flip (for the on-screen flash)
let drive: DriveCommand | null = null;
function decide(scores: Scores, pose: HandPose | null | undefined): void {
  let best: Category | undefined;
  let bestP = 0;
  for (const c of categories) {
    const p = scores[c.id] ?? 0;
    if (p > bestP) {
      bestP = p;
      best = c;
    }
  }
  const confident = !!best && bestP >= (config.robot?.threshold ?? 0.6);
  const chosen = confident ? best : categories.find((c) => c.id === "none");
  decidedId = chosen?.id ?? null;

  // camera label: exactly what was decided (+ what the model leaned toward when unsure)
  topEl.querySelector(".tg-emoji")!.textContent = chosen?.emoji ?? "∅";
  topEl.querySelector(".tg-label")!.textContent = confident
    ? `${chosen!.label} · ${Math.round(bestP * 100)}%`
    : `${chosen?.label ?? "No gesture"} · unsure (${best?.label ?? "—"} ${Math.round(bestP * 100)}%)`;
  topEl.classList.toggle("on", confident);

  // robot: same decision, same moment
  // hand left the camera for longer than a brief tracking drop → new start point next time
  if (pose === null) {
    lostSince ??= performance.now();
    if (performance.now() - lostSince > (config.robot?.joystick?.resetAfterMs ?? DEFAULT_JOYSTICK.resetAfterMs)) anchor = null;
  } else {
    lostSince = null;
  }
  // power must be held steadily: closing/opening the hand briefly passes through a ✌️-like shape
  const now = performance.now();
  if (chosen?.action?.power) {
    if (powerId !== chosen.id) powerSince = now; // each power sign must be held on its own
    powerId = chosen.id;
  } else {
    powerSince = null;
    powerId = null;
  }
  const powerHeld = powerSince !== null && now - powerSince >= (config.robot?.powerHoldMs ?? 300);
  if (chosen?.action && chosen.id !== robotGestureId && (!chosen.action.power || powerHeld)) commandRobot(chosen, "");

  // open-hand joystick: continuous, every frame
  drive = null;
  if (chosen?.action?.drive && pose && robotOn && performance.now() >= cooldownUntil) {
    if (!anchor) anchor = makeAnchor(pose);
    else if (flip.update(anchor, pose)) {
      anchor = makeAnchor(pose); // hand turned over → new start point right here
      anchorResetAt = performance.now();
    }
    drive = driveCommand(pose, anchor, { ...DEFAULT_JOYSTICK, ...config.robot?.joystick });
    robot?.setVelocity(drive.forward, drive.sideways, drive.turn);
    setRobotLabel(chosen.emoji, drive.turning ? "Turning" : "Drive", true);
  }
  if (params.has("debug")) (window as unknown as { __joy: unknown }).__joy = { anchor, drive }; // for tests
  paintScores(); // row highlight in the same tick
}

// ---------- Categories UI ----------
async function persist(): Promise<void> {
  config.gestures = categories;
  try {
    await saveConfig(config);
  } catch (e) {
    setStatus("error", (e as Error).message);
  }
}

function renderList(): void {
  list.replaceChildren();
  rows.clear();
  let lastGroup: string | undefined;
  for (const c of categories) {
    if (c.group !== lastGroup) {
      lastGroup = c.group;
      const h = document.createElement("li");
      h.className = "group-head";
      h.textContent = config.groups[c.group ?? ""] ?? c.group ?? "";
      if (h.textContent) list.append(h);
    }
    const li = document.createElement("li");
    li.className = "cat";
    li.innerHTML = `
      <div class="cat-row">
        <span class="cat-emoji"></span>
        <span class="cat-label"></span>
        <span class="cat-pct">0%</span>
        <button class="cat-del" title="Remove" aria-label="Remove">×</button>
      </div>
      <div class="bar"><div class="bar-fill"></div></div>`;
    li.querySelector(".cat-emoji")!.textContent = c.emoji || "•";
    li.querySelector(".cat-label")!.textContent = c.label;
    li.querySelector(".cat-del")!.addEventListener("click", () => {
      categories = categories.filter((x) => x.id !== c.id);
      renderList();
      void persist();
    });
    list.append(li);
    rows.set(c.id, {
      li,
      bar: li.querySelector(".bar-fill") as HTMLElement,
      pct: li.querySelector(".cat-pct") as HTMLElement,
    });
  }
  paintScores();
}

$<HTMLFormElement>("add-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const labelIn = $<HTMLInputElement>("add-label");
  const emojiIn = $<HTMLInputElement>("add-emoji");
  const label = labelIn.value.trim();
  if (!label) return;
  const descIn = $<HTMLInputElement>("add-desc");
  const gesture: Category = { id: makeId(label), label, emoji: emojiIn.value.trim() || "•", group: "other" };
  if (descIn.value.trim()) gesture.description = descIn.value.trim();
  // keep "none" last
  const noneIdx = categories.findIndex((c) => c.id === "none");
  categories.splice(noneIdx >= 0 ? noneIdx : categories.length, 0, gesture);
  labelIn.value = emojiIn.value = descIn.value = "";
  renderList();
  void persist();
});

function paintScores(): void {
  for (const c of categories) {
    const v = shown[c.id] ?? 0;
    const r = rows.get(c.id);
    if (!r) continue;
    r.bar.style.transform = `scaleX(${v.toFixed(4)})`;
    r.pct.textContent = `${Math.round(v * 100)}%`;
    r.li.classList.toggle("top", c.id === decidedId);
  }
}

function setStatus(kind: "idle" | "live" | "error", text: string): void {
  statusEl.dataset.kind = kind;
  statusEl.querySelector("span")!.textContent = text;
}

// ---------- Camera ----------
async function startCamera(): Promise<boolean> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
    camMsg.hidden = true;
    return true;
  } catch (err) {
    camMsg.textContent = `Camera unavailable: ${(err as Error).message}`;
    setStatus("error", "no camera");
    return false;
  }
}

// ---------- Inference loop: one request in flight, always the freshest frame ----------
let frames = 0;
let lastFpsT = performance.now();

async function loop(): Promise<void> {
  setStatus("idle", "loading model…");
  let first = true;
  for (;;) {
    if (!categories.length || video.readyState < 2) {
      await new Promise((r) => setTimeout(r, 100));
      continue;
    }
    try {
      await new Promise((r) => requestAnimationFrame(r)); // at most one step per screen frame
      const { scores, latencyMs, hand, fingers, pose, detail, cached } = await scorer.score(video, categories);
      target = scores;
      decide(scores, pose);
      if (hand !== undefined) {
        drawHand(hand);
        drawHandPanel(hand, fingers ?? null, cached);
      }
      paintDriveHud(pose ?? null); // after drawHand (which clears the overlay)
      if (detail !== undefined) handDetail.textContent = detail;
      if (first) {
        first = false;
        setStatus("live", "live");
      }
      if (!cached) statLat.textContent = String(Math.round(latencyMs)); // last model call
      frames++;
      const now = performance.now();
      if (now - lastFpsT >= 1000) {
        statFps.textContent = ((frames * 1000) / (now - lastFpsT)).toFixed(1);
        frames = 0;
        lastFpsT = now;
      }
    } catch (err) {
      setStatus("error", (err as Error).message);
      await new Promise((r) => setTimeout(r, 1000));
      setStatus("live", "live");
    }
  }
}

// ---------- Hand overlay ----------
const overlay = $<HTMLCanvasElement>("overlay");
const octx = overlay.getContext("2d")!;
const handDetail = $("hand-detail");
const BONES = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
function drawHand(pts: { x: number; y: number }[] | null): void {
  const W = overlay.clientWidth;
  const H = overlay.clientHeight;
  const dpr = devicePixelRatio || 1;
  if (overlay.width !== W * dpr || overlay.height !== H * dpr) {
    overlay.width = W * dpr;
    overlay.height = H * dpr;
  }
  octx.setTransform(dpr, 0, 0, dpr, 0, 0);
  octx.clearRect(0, 0, W, H);
  if (!pts || !video.videoWidth) return;
  // map normalized coords into the letterboxed (object-fit: contain) video area
  const s = Math.min(W / video.videoWidth, H / video.videoHeight);
  const vw = video.videoWidth * s;
  const vh = video.videoHeight * s;
  const ox = (W - vw) / 2;
  const oy = (H - vh) / 2;
  const X = (p: { x: number }) => ox + p.x * vw;
  const Y = (p: { y: number }) => oy + p.y * vh;
  octx.lineWidth = 3;
  octx.strokeStyle = "rgba(124, 242, 156, 0.85)";
  octx.beginPath();
  for (const [a, b] of BONES) {
    octx.moveTo(X(pts[a]), Y(pts[a]));
    octx.lineTo(X(pts[b]), Y(pts[b]));
  }
  octx.stroke();
  octx.fillStyle = "#3ed3c4";
  for (const p of pts) {
    octx.beginPath();
    octx.arc(X(p), Y(p), 4, 0, Math.PI * 2);
    octx.fill();
  }
}

// ---------- Joystick overlay + HUD ----------
const driveHud = $("drive-hud");
function paintDriveHud(pose: HandPose | null): void {
  const W = overlay.clientWidth;
  const H = overlay.clientHeight;
  if (anchor && pose && video.videoWidth) {
    const ar = video.videoWidth / video.videoHeight;
    const s = Math.min(W / video.videoWidth, H / video.videoHeight);
    const vw = video.videoWidth * s;
    const vh = video.videoHeight * s;
    const ox = (W - vw) / 2;
    const oy = (H - vh) / 2;
    const X = (cx: number) => ox + (cx / ar) * vw;
    const Y = (cy: number) => oy + cy * vh;
    const ax = X(anchor.cx);
    const ay = Y(anchor.cy);
    const jc = { ...DEFAULT_JOYSTICK, ...config.robot?.joystick };
    const dzx = ((jc.shiftDeadzone * pose.width) / ar) * vw; // dead zone half-width in pixels
    const dzy = jc.liftDeadzone * pose.width * vh; // dead zone half-height in pixels
    octx.save();
    // how close the palm is to the edge of the rest square: 0 = at START … 1 = on the edge (≥1 = moving)
    const edge = drive
      ? Math.max(Math.abs(drive.lift) / jc.liftDeadzone, Math.abs(drive.shift) / jc.shiftDeadzone)
      : 0;
    const k = Math.min(1, edge);
    // colour ramps from soft orange to intense red-orange as the palm nears the edge
    const rgb = `${255}, ${Math.round(190 - 120 * k)}, ${Math.round(110 - 70 * k)}`;

    // dead zone box (fixed orientation: up = forward)
    octx.save();
    octx.translate(ax, ay);
    octx.fillStyle = `rgba(${rgb}, ${0.08 + 0.17 * k})`;
    octx.fillRect(-dzx, -dzy, dzx * 2, dzy * 2);
    octx.strokeStyle = `rgba(${rgb}, ${0.3 + 0.7 * k})`;
    octx.lineWidth = 1 + 1.5 * k;
    octx.strokeRect(-dzx, -dzy, dzx * 2, dzy * 2);
    octx.restore();

    // current palm dot (steady palm point used for the command)
    if (drive) {
      const px = X(drive.px);
      const py = Y(drive.py);
      octx.fillStyle = `rgba(${rgb}, ${0.45 + 0.55 * k})`;
      octx.beginPath();
      octx.arc(px, py, 5 + 4 * k, 0, Math.PI * 2);
      octx.fill();
      if (edge >= 1) {
        // outside the square: the robot is moving
        octx.strokeStyle = `rgba(${rgb}, 0.9)`;
        octx.lineWidth = 2;
        octx.beginPath();
        octx.arc(px, py, 14, 0, Math.PI * 2);
        octx.stroke();
      }
    }
    // link start → palm
    octx.setLineDash([6, 6]);
    octx.strokeStyle = "rgba(255, 184, 107, 0.9)";
    octx.lineWidth = 2;
    octx.beginPath();
    octx.moveTo(ax, ay);
    octx.lineTo(X(drive?.px ?? pose.cx), Y(drive?.py ?? pose.cy));
    octx.stroke();
    octx.setLineDash([]);
    // start marker
    octx.beginPath();
    octx.arc(ax, ay, 12, 0, Math.PI * 2);
    octx.moveTo(ax - 18, ay);
    octx.lineTo(ax + 18, ay);
    octx.moveTo(ax, ay - 18);
    octx.lineTo(ax, ay + 18);
    octx.stroke();
    // index-finger steering: dashed = index direction when captured (0°) + safe-zone wedge, blue = now, arc = turn
    if (drive) {
      octx.globalAlpha = drive.canTurn ? 1 : 0.25; // turning locked while the palm is outside its square
      const R = 46;
      const toRad = (deg: number) => ((deg - 90) * Math.PI) / 180; // 0° = up on screen, + = clockwise
      const a0 = toRad(anchor.roll0);
      const a1 = toRad(anchor.roll0 + drive.roll);
      // safe zone: rotating the index finger inside this wedge doesn't turn the robot
      const safe = ((config.robot?.joystick?.rollDeadzone ?? DEFAULT_JOYSTICK.rollDeadzone) * Math.PI) / 180;
      octx.fillStyle = "rgba(255, 184, 107, 0.16)";
      octx.beginPath();
      octx.moveTo(ax, ay);
      octx.arc(ax, ay, R * 1.15, a0 - safe, a0 + safe);
      octx.closePath();
      octx.fill();
      octx.lineWidth = 2;
      octx.setLineDash([4, 4]);
      octx.strokeStyle = "rgba(255, 184, 107, 0.7)";
      octx.beginPath();
      octx.moveTo(ax, ay);
      octx.lineTo(ax + Math.cos(a0) * R, ay + Math.sin(a0) * R);
      octx.stroke();
      octx.setLineDash([]);
      octx.strokeStyle = "#8ab4ff";
      octx.lineWidth = 3;
      octx.beginPath();
      octx.moveTo(ax, ay);
      octx.lineTo(ax + Math.cos(a1) * R, ay + Math.sin(a1) * R);
      octx.stroke();
      octx.lineWidth = 2;
      octx.beginPath();
      octx.arc(ax, ay, R * 0.6, Math.min(a0, a1), Math.max(a0, a1));
      octx.stroke();
      octx.globalAlpha = 1;
    }
    octx.fillStyle = "#ffb86b";
    octx.font = "600 12px Inter, sans-serif";
    const flipped = performance.now() - anchorResetAt < 1200;
    octx.fillText(flipped ? "START · reset (hand flipped)" : "START", ax + 16, ay - 14);
    octx.restore();
  }
  if (!drive) {
    driveHud.hidden = true;
    return;
  }
  driveHud.hidden = false;
  const cfg = { ...DEFAULT_JOYSTICK, ...config.robot?.joystick };
  const bar = (id: string, v: number, centered: boolean) => {
    const el = driveHud.querySelector<HTMLElement>(`[data-g="${id}"] i`)!;
    if (centered) {
      el.style.left = v >= 0 ? "50%" : `${50 + v * 50}%`;
      el.style.width = `${Math.abs(v) * 50}%`;
    } else {
      el.style.left = "0";
      el.style.width = `${v * 100}%`;
    }
  };
  bar("fwd", drive.forward >= 0 ? drive.forward / cfg.maxForward : drive.forward / cfg.maxBackward, true);
  bar("side", drive.sideways / cfg.maxSideways, true);
  bar("turn", drive.turn / cfg.maxTurn, true);
  driveHud.querySelector('[data-g="fwd"] b')!.textContent = `${drive.forward >= 0 ? "+" : ""}${drive.forward.toFixed(2)} m/s · ${drive.lift >= 0 ? "+" : ""}${drive.lift.toFixed(1)} hands`;
  driveHud.querySelector('[data-g="side"] b')!.textContent = `${drive.sideways >= 0 ? "+" : ""}${drive.sideways.toFixed(2)} m/s · ${drive.shift >= 0 ? "+" : ""}${drive.shift.toFixed(1)} hands`;
  driveHud.querySelector('[data-g="turn"] b')!.textContent = drive.canTurn
    ? `${drive.turn >= 0 ? "+" : ""}${Math.round(drive.turn)}°/s · roll ${Math.round(drive.roll)}°`
    : `locked (palm outside square)`;
  if (drive.turning) driveHud.querySelector('[data-g="fwd"] b')!.textContent = "paused while turning";
}

// ---------- Hand points panel: skeleton scaled to fit, one colour per finger ----------
const handCanvas = $<HTMLCanvasElement>("hand-canvas");
const hctx = handCanvas.getContext("2d")!;
const fingerList = $<HTMLUListElement>("finger-list");
const handMeta = $("hand-meta");
const FINGERS: { name: string; chain: number[]; color: string }[] = [
  { name: "thumb", chain: [0, 1, 2, 3, 4], color: "#ffb86b" },
  { name: "index", chain: [0, 5, 6, 7, 8], color: "#7cf29c" },
  { name: "middle", chain: [9, 10, 11, 12], color: "#3ed3c4" },
  { name: "ring", chain: [13, 14, 15, 16], color: "#8ab4ff" },
  { name: "pinky", chain: [0, 17, 18, 19, 20], color: "#d78cff" },
];
const PALM = [5, 9, 13, 17];
const ARROWS: Record<string, string> = { up: "↑", down: "↓", left: "←", right: "→" };

function drawHandPanel(pts: { x: number; y: number }[] | null, fingers: Record<string, string> | null, cached?: boolean): void {
  const W = handCanvas.clientWidth;
  const H = handCanvas.clientHeight;
  const dpr = devicePixelRatio || 1;
  if (handCanvas.width !== W * dpr || handCanvas.height !== H * dpr) {
    handCanvas.width = W * dpr;
    handCanvas.height = H * dpr;
  }
  hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  hctx.clearRect(0, 0, W, H);

  handMeta.textContent = !pts ? "no hand" : cached === undefined ? "tracking" : cached ? "tracking · cached decision" : "tracking · asked d1";
  fingerList.replaceChildren(
    ...FINGERS.map((f) => {
      const li = document.createElement("li");
      const v = fingers?.[f.name];
      const sym = !v ? "–" : v.startsWith("extended") ? ARROWS[v.split(" ").pop()!] : "✕";
      li.innerHTML = `<b></b><span></span>`;
      li.querySelector("b")!.textContent = sym;
      (li.querySelector("b") as HTMLElement).style.color = v?.startsWith("extended") ? f.color : "";
      li.querySelector("span")!.textContent = f.name;
      return li;
    }),
  );

  if (!pts) {
    hctx.fillStyle = "#4b5566";
    hctx.font = "13px Inter, sans-serif";
    hctx.textAlign = "center";
    hctx.fillText("show your hand to the camera", W / 2, H / 2);
    return;
  }
  // fit the hand's bounding box into the panel (aspect-correct in video pixels), with padding
  const ar = video.videoWidth / video.videoHeight || 16 / 9;
  const xs = pts.map((p) => p.x * ar);
  const ys = pts.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const pad = 24;
  const s = Math.min((W - 2 * pad) / (maxX - minX || 1), (H - 2 * pad) / (maxY - minY || 1));
  const ox = (W - (maxX - minX) * s) / 2 - minX * s;
  const oy = (H - (maxY - minY) * s) / 2 - minY * s;
  const X = (i: number) => ox + pts[i].x * ar * s;
  const Y = (i: number) => oy + pts[i].y * s;

  // palm outline
  hctx.strokeStyle = "rgba(138, 147, 163, 0.5)";
  hctx.lineWidth = 2;
  hctx.beginPath();
  PALM.forEach((i, k) => (k ? hctx.lineTo(X(i), Y(i)) : hctx.moveTo(X(i), Y(i))));
  hctx.stroke();
  // fingers
  hctx.lineCap = "round";
  hctx.lineWidth = 5;
  for (const f of FINGERS) {
    hctx.strokeStyle = f.color;
    hctx.beginPath();
    f.chain.forEach((i, k) => (k ? hctx.lineTo(X(i), Y(i)) : hctx.moveTo(X(i), Y(i))));
    hctx.stroke();
  }
  // joints
  for (let i = 0; i < pts.length; i++) {
    hctx.fillStyle = i === 0 ? "#e8ebf0" : "#0e1116";
    hctx.strokeStyle = "#e8ebf0";
    hctx.lineWidth = 1.5;
    hctx.beginPath();
    hctx.arc(X(i), Y(i), i === 0 ? 6 : 4, 0, Math.PI * 2);
    hctx.fill();
    hctx.stroke();
  }
}

// ---------- Render loop: frame-rate-independent exponential approach ----------
let lastT = performance.now();
function animate(t: number): void {
  const k = 1 - Math.exp(-(t - lastT) / TAU_MS);
  lastT = t;
  for (const c of categories) {
    const cur = shown[c.id] ?? 0;
    shown[c.id] = cur + k * ((target[c.id] ?? 0) - cur);
  }
  paintScores();
  requestAnimationFrame(animate);
}

async function init(): Promise<void> {
  try {
    config = await loadConfig();
  } catch (e) {
    setStatus("error", (e as Error).message);
    return;
  }
  categories = config.gestures;
  createRobot();
  const model = params.get("model") ?? "d1:2b-nvfp4";
  const mode = params.has("mock") ? "mock" : (params.get("scorer") ?? config.model.mode ?? "rules");
  setStatus("idle", mode === "image" ? "loading…" : "loading hand tracker…");
  try {
    scorer =
      mode === "mock"
        ? new MockScorer()
        : mode === "image"
          ? new OllamaScorer(model, Number(params.get("size") ?? 224), config.model)
          : mode === "d1" || mode === "landmarks"
            ? await LandmarkScorer.create(model, config.model.handInstructions)
            : await RuleScorer.create();
  } catch (e) {
    setStatus("error", `scorer: ${(e as Error).message}`);
    return;
  }
  scorerName.textContent = `scorer: ${scorer.name}`;
  renderList();
  requestAnimationFrame(animate);
  if (params.has("manual")) {
    // keys-only mode: no recognition loop, so nothing overrides keyboard commands
    scorerName.textContent = "scorer: manual (keys 1–9)";
    setStatus("idle", "manual");
    await startCamera();
    return;
  }
  if (await startCamera()) void loop();
}

void init();
