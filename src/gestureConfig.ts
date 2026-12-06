import type { Category } from "./types";
import type { JoystickConfig } from "./joystick";

/** Shape of gestures.json (project root) — the single source of truth for gestures. */
export interface GestureConfig {
  model: {
    /** "rules" (MediaPipe → finger patterns, default) · "landmarks" (MediaPipe → d1) · "image" (whole frame → d1). */
    mode?: "rules" | "landmarks" | "image";
    /** Question for landmarks mode. */
    handInstructions: string;
    /** Image mode: description of the frame. */
    state: string;
    /** Image mode: question. */
    instructions: string;
    /** Image mode: flip frames horizontally before sending (selfie view). */
    mirror?: boolean;
  };
  groups: Record<string, string>;
  /** Robot switches command only when the top gesture's probability ≥ threshold. */
  robot?: { threshold: number; walkEase?: number; turnEase?: number; /** ignore gestures this long after a power toggle */ cooldownMs?: number; /** power signs (✌️ off / 🤘 on) must be held this long */ powerHoldMs?: number; joystick?: Partial<JoystickConfig> };
  gestures: Category[];
}

export async function loadConfig(): Promise<GestureConfig> {
  const res = await fetch("/api/gestures");
  if (!res.ok) throw new Error(`Failed to load gestures.json (HTTP ${res.status})`);
  return res.json();
}

/** Writes the config back to gestures.json (dev server only). */
export async function saveConfig(cfg: GestureConfig): Promise<void> {
  const res = await fetch("/api/gestures", { method: "PUT", body: JSON.stringify(cfg) });
  if (!res.ok) throw new Error(`Failed to save gestures.json (HTTP ${res.status})`);
}

export function makeId(label: string): string {
  const base = label.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "gesture";
  return `${base}_${Math.random().toString(36).slice(2, 6)}`;
}
