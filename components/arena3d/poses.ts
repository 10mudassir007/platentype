import type { Finisher } from "../Fighter";

/**
 * Strikes for the 3D fighter, authored as sparse keyframes over one guard
 * pose. Positions are metres in fighter space: +X toward the words, +Y up,
 * +Z toward the camera, origin on the floor under the hips. The solver turns
 * these targets into joint rotations, so feet stay planted and the glove
 * always arrives exactly on the strike line.
 */
export type Vec3 = readonly [number, number, number];

export interface Pose {
  /** Pelvis position. */
  hips: Vec3;
  /** Facing in degrees: 0 looks at the words, 90 looks at the camera. */
  hipsYaw: number;
  hipsPitch: number;
  /** Side bend, positive leans away from the words. */
  hipsRoll: number;
  /** Shoulder turn, same axis as the hips but independent of them. */
  chestYaw: number;
  /** Forward crunch. */
  chestPitch: number;
  chestRoll: number;
  headYaw: number;
  headPitch: number;
  /** Lead hand is the far, left one. Rear hand is nearer the camera. */
  leadHand: Vec3;
  leadElbow: Vec3;
  leadRoll: number;
  rearHand: Vec3;
  rearElbow: Vec3;
  rearRoll: number;
  leadFoot: Vec3;
  leadFootYaw: number;
  leadFootPitch: number;
  leadKnee: Vec3;
  rearFoot: Vec3;
  rearFootYaw: number;
  rearFootPitch: number;
  rearKnee: Vec3;
}

export interface Key {
  /** Milliseconds from the trigger. */
  at: number;
  pose: Partial<Pose>;
}

export interface Move {
  duration: number;
  keys: Key[];
  /** Which part leaves a motion streak. */
  trail: "leadHand" | "rearHand" | "rearFoot" | null;
}

/** Where every strike lands. The scene pins this point to the caret. */
export const STRIKE: Vec3 = [0.94, 1.34, 0.02];

/** Distance from the wrist joint to the front of the glove. */
export const GLOVE_REACH = 0.175;

const HIT_X = STRIKE[0] - GLOVE_REACH;
const HIT_Y = STRIKE[1];

export const GUARD: Pose = {
  hips: [0, 0.845, 0],
  hipsYaw: 46,
  hipsPitch: 5,
  hipsRoll: 0,
  chestYaw: 40,
  chestPitch: 13,
  chestRoll: 0,
  headYaw: 14,
  headPitch: 9,
  leadHand: [0.41, 1.33, -0.05],
  leadElbow: [0.2, 0.9, -0.12],
  leadRoll: 20,
  rearHand: [0.25, 1.245, 0.15],
  rearElbow: [0.02, 0.9, 0.34],
  rearRoll: 20,
  leadFoot: [0.27, 0.09, -0.08],
  leadFootYaw: 24,
  leadFootPitch: 0,
  leadKnee: [1.2, 0.5, 0.1],
  rearFoot: [-0.3, 0.115, 0.16],
  rearFootYaw: 52,
  rearFootPitch: 16,
  rearKnee: [0.8, 0.4, 1.0],
};

/** Contact at 68 ms, so the fist meets the letter as it leaves the line. */
export const JAB: Move = {
  duration: 230,
  trail: "leadHand",
  keys: [
    {
      at: 68,
      pose: {
        hips: [0.035, 0.838, 0],
        chestYaw: 58,
        chestPitch: 15,
        headYaw: 12,
        leadHand: [HIT_X, HIT_Y, 0.02],
        leadElbow: [0.4, 0.8, -0.3],
        leadRoll: 88,
      },
    },
    {
      at: 92,
      pose: {
        hips: [0.035, 0.838, 0],
        chestYaw: 58,
        leadHand: [HIT_X, HIT_Y, 0.02],
        leadElbow: [0.4, 0.8, -0.3],
        leadRoll: 88,
      },
    },
  ],
};

export const FINISHER_MOVES: Record<Finisher, Move> = {
  /* Rear roundhouse: pivot, chamber, then the shin whips through. */
  kick: {
    duration: 700,
    trail: "rearFoot",
    keys: [
      {
        at: 90,
        pose: {
          hips: [0.05, 0.86, 0],
          hipsYaw: 24,
          hipsRoll: 8,
          chestYaw: 30,
          chestRoll: 8,
          rearFoot: [-0.02, 0.5, 0.42],
          rearFootYaw: 10,
          rearFootPitch: 50,
          rearKnee: [1.2, 1.1, 0.7],
          leadFootYaw: 4,
          leadKnee: [1.2, 0.5, -0.2],
          leadHand: [0.3, 1.36, -0.02],
          rearHand: [0.12, 1.24, 0.26],
        },
      },
      {
        at: 170,
        pose: {
          hips: [0.05, 0.9, 0],
          hipsYaw: -24,
          hipsRoll: 30,
          chestYaw: 14,
          chestPitch: 4,
          chestRoll: 26,
          headYaw: 6,
          rearFoot: [0.36, 1.04, 0.42],
          rearFootYaw: 0,
          rearFootPitch: 66,
          rearKnee: [1.0, 1.7, 0.9],
          leadFootYaw: -30,
          leadKnee: [1.0, 0.5, -0.7],
          leadHand: [0.2, 1.4, -0.02],
          rearHand: [-0.2, 1.12, 0.3],
          rearElbow: [-0.3, 0.8, 0.4],
        },
      },
      {
        at: 235,
        pose: {
          hips: [0.06, 0.91, 0],
          hipsYaw: -52,
          hipsRoll: 40,
          chestYaw: 4,
          chestPitch: 0,
          chestRoll: 36,
          headYaw: 0,
          headPitch: 0,
          rearFoot: [0.8, 1.3, 0.05],
          rearFootYaw: -34,
          rearFootPitch: 70,
          rearKnee: [0.6, 1.9, 0.9],
          leadFootYaw: -58,
          leadKnee: [0.8, 0.5, -1.0],
          leadHand: [0.12, 1.4, -0.04],
          rearHand: [-0.38, 1.0, 0.24],
          rearElbow: [-0.5, 0.8, 0.3],
        },
      },
      {
        at: 295,
        pose: {
          hips: [0.06, 0.905, 0],
          hipsYaw: -62,
          hipsRoll: 38,
          chestYaw: 2,
          chestRoll: 33,
          rearFoot: [0.76, 1.27, -0.1],
          rearFootYaw: -44,
          rearFootPitch: 70,
          rearKnee: [0.6, 1.9, 0.6],
          leadFootYaw: -58,
          leadKnee: [0.8, 0.5, -1.0],
          leadHand: [0.12, 1.38, -0.04],
          rearHand: [-0.36, 1.0, 0.24],
        },
      },
      {
        at: 430,
        pose: {
          hips: [0.03, 0.87, 0],
          hipsYaw: 0,
          hipsRoll: 14,
          chestYaw: 20,
          chestRoll: 12,
          rearFoot: [0.18, 0.62, 0.36],
          rearFootYaw: 10,
          rearFootPitch: 50,
          rearKnee: [1.2, 1.0, 0.6],
          leadFootYaw: -14,
          leadKnee: [1.1, 0.5, -0.2],
          rearHand: [0.02, 1.2, 0.26],
        },
      },
      {
        at: 570,
        pose: {
          rearFoot: [-0.26, 0.16, 0.2],
          rearFootYaw: 44,
          rearFootPitch: 22,
          leadFootYaw: 14,
        },
      },
    ],
  },

  /* Rear straight: heel turns out, hips drive, shoulder follows the fist. */
  cross: {
    duration: 440,
    trail: "rearHand",
    keys: [
      {
        at: 62,
        pose: {
          hips: [-0.03, 0.83, 0.01],
          hipsYaw: 56,
          chestYaw: 56,
          rearHand: [0.14, 1.32, 0.2],
        },
      },
      {
        at: 145,
        pose: {
          hips: [0.055, 0.825, 0],
          hipsYaw: -4,
          hipsPitch: 9,
          chestYaw: -34,
          chestPitch: 17,
          headYaw: 4,
          rearHand: [HIT_X, HIT_Y, 0.03],
          rearElbow: [0.35, 0.85, 0.5],
          rearRoll: 88,
          leadHand: [0.4, 1.36, -0.06],
          rearFootYaw: 12,
          rearFootPitch: 36,
          rearFoot: [-0.29, 0.15, 0.17],
        },
      },
      {
        at: 185,
        pose: {
          hips: [0.065, 0.825, 0],
          hipsYaw: -8,
          chestYaw: -38,
          rearHand: [HIT_X + 0.02, HIT_Y, 0.02],
          rearElbow: [0.35, 0.85, 0.5],
          rearRoll: 88,
          leadHand: [0.4, 1.36, -0.06],
          rearFootYaw: 12,
          rearFootPitch: 36,
          rearFoot: [-0.29, 0.15, 0.17],
        },
      },
    ],
  },

  /* Lead arm sweeps flat across the line, open and fast. */
  slap: {
    duration: 420,
    trail: "leadHand",
    keys: [
      {
        at: 55,
        pose: {
          hipsYaw: 34,
          chestYaw: 20,
          leadHand: [0.3, 1.3, -0.42],
          leadElbow: [0.1, 1.0, -0.7],
          leadRoll: 20,
        },
      },
      {
        at: 126,
        pose: {
          hips: [0.07, 0.84, 0],
          hipsYaw: 56,
          chestYaw: 66,
          headYaw: 12,
          leadHand: [HIT_X + 0.03, HIT_Y, 0.0],
          leadElbow: [0.35, 1.1, -0.6],
          leadRoll: 10,
        },
      },
      {
        at: 190,
        pose: {
          hips: [0.07, 0.84, 0],
          hipsYaw: 64,
          chestYaw: 84,
          headYaw: 16,
          leadHand: [0.56, 1.32, 0.3],
          leadElbow: [0.4, 1.1, -0.3],
          leadRoll: 10,
        },
      },
    ],
  },

  /* Lead hook: elbow up level with the fist, torso does the turning. */
  hook: {
    duration: 480,
    trail: "leadHand",
    keys: [
      {
        at: 70,
        pose: {
          hips: [0.02, 0.815, -0.01],
          hipsYaw: 28,
          chestYaw: 10,
          chestRoll: -5,
          leadHand: [0.3, 1.2, -0.34],
          leadElbow: [0.0, 1.0, -0.6],
        },
      },
      {
        at: 150,
        pose: {
          hips: [0.3, 0.82, 0],
          hipsYaw: 70,
          chestYaw: 82,
          chestPitch: 9,
          headYaw: 6,
          leadHand: [HIT_X + 0.06, HIT_Y, -0.07],
          leadElbow: [0.62, 1.4, -0.9],
          leadRoll: 60,
          leadFootYaw: 62,
          leadFootPitch: 18,
          leadFoot: [0.46, 0.12, -0.08],
        },
      },
      {
        at: 215,
        pose: {
          hips: [0.29, 0.825, 0],
          hipsYaw: 80,
          chestYaw: 100,
          chestPitch: 9,
          headYaw: 8,
          leadHand: [0.62, 1.35, 0.22],
          leadElbow: [0.6, 1.42, -0.5],
          leadRoll: 60,
          leadFootYaw: 66,
          leadFootPitch: 18,
          leadFoot: [0.46, 0.12, -0.08],
        },
      },
    ],
  },

  /* Rear uppercut: dip under, then the legs lift the fist through. */
  uppercut: {
    duration: 520,
    trail: "rearHand",
    keys: [
      {
        at: 88,
        pose: {
          hips: [0.08, 0.725, 0.03],
          hipsYaw: 56,
          hipsPitch: 12,
          chestYaw: 60,
          chestPitch: 22,
          headPitch: 0,
          rearHand: [0.2, 0.98, 0.3],
          rearElbow: [-0.1, 0.75, 0.45],
          rearRoll: -60,
        },
      },
      {
        at: 170,
        pose: {
          hips: [0.45, 0.875, 0],
          hipsYaw: 0,
          hipsPitch: 0,
          chestYaw: -26,
          chestPitch: 2,
          headYaw: 4,
          headPitch: 4,
          rearHand: [STRIKE[0] - 0.09, HIT_Y - 0.12, 0.04],
          rearElbow: [0.7, 0.3, 0.2],
          rearRoll: -84,
          leadHand: [0.62, 1.4, -0.14],
          leadFoot: [0.6, 0.09, -0.08],
          rearFoot: [-0.02, 0.18, 0.16],
          rearFootYaw: 14,
          rearFootPitch: 42,
        },
      },
      {
        at: 245,
        pose: {
          hips: [0.45, 0.89, 0],
          hipsYaw: -4,
          hipsPitch: -2,
          chestYaw: -34,
          chestPitch: -4,
          headPitch: 2,
          rearHand: [STRIKE[0] - 0.12, HIT_Y + 0.14, 0.02],
          rearElbow: [0.8, 0.5, 0.2],
          rearRoll: -84,
          leadHand: [0.62, 1.4, -0.14],
          leadFoot: [0.6, 0.09, -0.08],
          rearFoot: [-0.02, 0.18, 0.16],
          rearFootYaw: 14,
          rearFootPitch: 42,
        },
      },
    ],
  },

  /* Rear elbow: a full step in with the forearm folded to the chest. */
  elbow: {
    duration: 500,
    trail: "rearHand",
    keys: [
      {
        at: 75,
        pose: {
          hips: [0.06, 0.82, 0.02],
          hipsYaw: 54,
          chestYaw: 58,
          rearHand: [0.16, 1.32, 0.2],
          rearElbow: [-0.2, 1.1, 0.5],
        },
      },
      {
        at: 180,
        pose: {
          hips: [0.5, 0.84, 0],
          hipsYaw: -8,
          hipsPitch: 8,
          chestYaw: -46,
          chestPitch: 12,
          headYaw: 6,
          rearHand: [0.62, 1.31, -0.15],
          rearElbow: [1.6, 1.42, 0.3],
          rearRoll: 60,
          leadHand: [0.66, 1.36, -0.2],
          leadElbow: [0.5, 0.9, -0.4],
          leadFoot: [0.6, 0.09, -0.08],
          rearFoot: [-0.02, 0.17, 0.16],
          rearFootYaw: 10,
          rearFootPitch: 40,
        },
      },
      {
        at: 235,
        pose: {
          hips: [0.5, 0.84, 0],
          hipsYaw: -16,
          hipsPitch: 8,
          chestYaw: -62,
          chestPitch: 12,
          headYaw: 6,
          rearHand: [0.6, 1.3, -0.22],
          rearElbow: [1.5, 1.38, 0.1],
          rearRoll: 60,
          leadHand: [0.66, 1.36, -0.2],
          leadElbow: [0.5, 0.9, -0.4],
          leadFoot: [0.6, 0.09, -0.08],
          rearFoot: [-0.02, 0.17, 0.16],
          rearFootYaw: 10,
          rearFootPitch: 40,
        },
      },
      {
        at: 370,
        pose: {
          hips: [0.16, 0.845, 0],
          leadFoot: [0.36, 0.13, -0.08],
        },
      },
    ],
  },
};

/** A wrong key: the head snaps back and the guard tightens. */
export const HURT: Move = {
  duration: 340,
  trail: null,
  keys: [
    {
      at: 65,
      pose: {
        hips: [-0.045, 0.84, 0],
        hipsPitch: -3,
        chestPitch: 1,
        chestYaw: 48,
        headPitch: -14,
        headYaw: 34,
        leadHand: [0.32, 1.38, -0.03],
        rearHand: [0.2, 1.31, 0.15],
      },
    },
    { at: 150, pose: { chestPitch: 18, headPitch: 13, headYaw: 10 } },
  ],
};
