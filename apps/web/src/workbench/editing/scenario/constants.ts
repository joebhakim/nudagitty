export const EMPIRICAL_DRAW_MIN = 80;

export const EMPIRICAL_DRAW_DEFAULT = 320;

export const EMPIRICAL_DRAW_MAX = 50000;

export const EMPIRICAL_DRAW_STEP = 80;

export function clampDrawCount(value: number): number {
  if (!Number.isFinite(value)) return EMPIRICAL_DRAW_DEFAULT;
  const stepped = Math.round(value / EMPIRICAL_DRAW_STEP) * EMPIRICAL_DRAW_STEP;
  return Math.min(EMPIRICAL_DRAW_MAX, Math.max(EMPIRICAL_DRAW_MIN, stepped));
}
