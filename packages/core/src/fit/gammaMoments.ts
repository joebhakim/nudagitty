/** Unit-mean Gamma multiplier matched to residual SD / fitted mean, without shape bounds. */
export function gammaMultiplierMoments(mean: number, residualSd: number): { shape: number; scale: number } | null {
  if (!(mean > 0) || !(residualSd > 0) || !Number.isFinite(mean) || !Number.isFinite(residualSd)) return null;
  const shape = (mean / residualSd) ** 2;
  const scale = 1 / shape;
  return shape > 0 && scale > 0 && Number.isFinite(shape) && Number.isFinite(scale) ? { shape, scale } : null;
}
