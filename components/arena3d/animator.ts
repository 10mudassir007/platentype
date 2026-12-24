import type { Finisher } from "../Fighter";
import {
  FINISHER_MOVES,
  GUARD,
  HURT,
  JAB,
  type Move,
  type Pose,
  type Vec3,
} from "./poses";

const FIELDS = Object.keys(GUARD) as (keyof Pose)[];

interface Track {
  field: keyof Pose;
  /** -1 for a plain number, otherwise the vector component. */
  axis: number;
  times: number[];
  values: number[];
  slopes: number[];
}

function read(pose: Partial<Pose>, field: keyof Pose, axis: number) {
  const value = pose[field];
  if (value === undefined) return undefined;
  return axis < 0 ? (value as number) : (value as Vec3)[axis];
}

/** Monotone cubic slopes: strikes flow through keys and never overshoot. */
function slopesFor(times: number[], values: number[]): number[] {
  const last = times.length - 1;
  const slopes = new Array<number>(times.length).fill(0);
  for (let i = 1; i < last; i += 1) {
    const h0 = times[i] - times[i - 1];
    const h1 = times[i + 1] - times[i];
    const d0 = (values[i] - values[i - 1]) / h0;
    const d1 = (values[i + 1] - values[i]) / h1;
    if (d0 * d1 <= 0) continue;
    const w0 = 2 * h1 + h0;
    const w1 = h1 + 2 * h0;
    slopes[i] = (w0 + w1) / (w0 / d0 + w1 / d1);
  }
  return slopes;
}

function sample(track: Track, at: number): number {
  const { times, values, slopes } = track;
  if (at <= times[0]) return values[0];
  let i = 1;
  while (i < times.length && times[i] < at) i += 1;
  if (i >= times.length) return values[values.length - 1];
  const h = times[i] - times[i - 1];
  const t = (at - times[i - 1]) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * values[i - 1] +
    (t3 - 2 * t2 + t) * h * slopes[i - 1] +
    (-2 * t3 + 3 * t2) * values[i] +
    (t3 - t2) * h * slopes[i]
  );
}

function clonePose(pose: Pose): Pose {
  const next = {} as Record<string, unknown>;
  for (const field of FIELDS) {
    const value = pose[field];
    next[field] = Array.isArray(value) ? [...value] : value;
  }
  return next as unknown as Pose;
}

function buildTracks(from: Pose, move: Move): Track[] {
  const tracks: Track[] = [];
  for (const field of FIELDS) {
    const axes = Array.isArray(GUARD[field]) ? [0, 1, 2] : [-1];
    for (const axis of axes) {
      const times = [0];
      const values = [read(from, field, axis) as number];
      for (const key of move.keys) {
        const value = read(key.pose, field, axis);
        if (value === undefined) continue;
        times.push(key.at);
        values.push(value);
      }
      times.push(move.duration);
      values.push(read(GUARD, field, axis) as number);
      tracks.push({ field, axis, times, values, slopes: slopesFor(times, values) });
    }
  }
  return tracks;
}

/** A finisher owns the body until just after it lands. */
const COMMIT_MS: Record<Finisher, number> = {
  kick: 300,
  cross: 190,
  slap: 175,
  hook: 200,
  uppercut: 225,
  elbow: 235,
};

/** Turns game events into one continuous pose. */
export class PoseAnimator {
  readonly pose: Pose = clonePose(GUARD);
  /** Limb leaving a streak right now, if any. */
  trail: Move["trail"] = null;

  private tracks: Track[] = [];
  private duration = 0;
  private clock = 0;
  private lockedUntil = 0;
  private idle = Math.random() * 10;
  private base: Pose = clonePose(GUARD);

  play(move: Move, lock = 0) {
    this.tracks = buildTracks(this.base, move);
    this.duration = move.duration;
    this.clock = 0;
    this.lockedUntil = lock;
    this.trail = move.trail;
  }

  jab() {
    if (this.duration && this.clock < this.lockedUntil) return;
    this.play(JAB);
  }

  heavy(kind: Finisher) {
    this.play(FINISHER_MOVES[kind], COMMIT_MS[kind]);
  }

  hurt() {
    this.play(HURT);
  }

  reset() {
    this.duration = 0;
    this.trail = null;
    this.base = clonePose(GUARD);
  }

  update(deltaMs: number, energy: number, still: boolean) {
    const base = this.base as unknown as Record<string, number | number[]>;
    if (this.duration) {
      this.clock += deltaMs;
      const at = Math.min(this.clock, this.duration);
      for (const track of this.tracks) {
        const value = sample(track, at);
        if (track.axis < 0) base[track.field] = value;
        else (base[track.field] as number[])[track.axis] = value;
      }
      if (this.clock >= this.duration) {
        this.duration = 0;
        this.trail = null;
      }
    }

    const out = this.pose as unknown as Record<string, number | number[]>;
    for (const field of FIELDS) {
      const value = base[field];
      if (Array.isArray(value)) {
        const target = out[field] as number[];
        target[0] = value[0];
        target[1] = value[1];
        target[2] = value[2];
      } else out[field] = value;
    }
    if (still) return;

    // Breathing at rest, a light bounce on the balls of the feet in a run.
    this.idle += (deltaMs / 1000) * (1 + energy * 0.9);
    const breath = Math.sin(this.idle * 1.7);
    const bounce = Math.sin(this.idle * 5.2) * energy;
    const sway = Math.sin(this.idle * 0.83);
    const pose = out as unknown as Record<string, number> & Record<string, number[]>;
    const lift = breath * 0.004 + bounce * 0.007;
    (pose.hips as unknown as number[])[1] += lift - 0.004;
    (pose.hips as unknown as number[])[0] += sway * 0.006;
    (out.chestPitch as number) += breath * -0.9;
    (out.chestYaw as number) += sway * 1.6;
    const calm = this.duration ? 0.25 : 1;
    for (const hand of ["leadHand", "rearHand"] as const) {
      const phase = hand === "leadHand" ? 0 : 0.9;
      const target = out[hand] as number[];
      target[0] += Math.sin(this.idle * 1.3 + phase) * 0.007 * calm;
      target[1] += (lift + Math.sin(this.idle * 1.7 + phase) * 0.006) * calm;
    }
  }
}
