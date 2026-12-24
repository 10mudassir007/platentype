import { STRIKE } from "./poses";

export interface ArenaLayout {
  width: number;
  height: number;
  /** Stage pixel where every strike lands: the caret. */
  strikeX: number;
  strikeY: number;
  /** Pixels per metre at the strike plane. */
  scale: number;
}

/** Head to floor in guard, and from the rear heel to the strike line. */
const FIGURE_HEIGHT = 1.74;
const FIGURE_WIDTH = 1.5;

/** Fits the figure into the space left of the caret. */
export function arenaLayout(
  width: number,
  height: number,
  strikeX: number,
): ArenaLayout {
  const scale = Math.min((height * 0.88) / FIGURE_HEIGHT, strikeX / FIGURE_WIDTH);
  const figure = FIGURE_HEIGHT * scale;
  // Tall, narrow stages centre the figure instead of leaving it at the bottom.
  const floor = Math.min(height * 0.905, height * 0.52 + figure * 0.5);
  return { width, height, strikeX, strikeY: floor - STRIKE[1] * scale, scale };
}
