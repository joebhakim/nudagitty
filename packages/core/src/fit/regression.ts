import { fitGlm } from "./glm";
import { sigmoid } from "../stats/links";
export interface LinearModelFit {
  intercept: number;
  coefs: number[];
  residualSd: number;
}

export interface LinearModelOptions {
  /** Keep false when an authored offset fixes the origin and no intercept is estimated. */
  centerPredictors?: boolean;
}

function solveLinear(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) if (Math.abs(m[r]![col]!) > Math.abs(m[pivot]![col]!)) pivot = r;
    if (Math.abs(m[pivot]![col]!) < 1e-12) return null;
    [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const f = m[r]![col]! / m[col]![col]!;
      for (let c = col; c <= n; c += 1) m[r]![c]! -= f * m[col]![c]!;
    }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}


// Fit y on the selected predictors (z-scored internally), holding a per-row authored offset fixed.
// Continuous outcomes use OLS; binary outcomes use logistic IRLS. Results return to the raw X scale.
export function fitLinearModel(
  y: number[],
  X: number[][],
  offset: number[],
  fitIntercept: boolean,
  isBinary: boolean,
  options: LinearModelOptions = {}
): LinearModelFit | null {
  const n = y.length; const p = X[0]?.length ?? 0;
  if (n < p + 2) return null;
  const mean = new Array(p).fill(0); const sd = new Array(p).fill(1);
  for (let j = 0; j < p; j += 1) {
    if (options.centerPredictors !== false) {
      let s = 0; for (let i = 0; i < n; i += 1) s += X[i]![j]!;
      mean[j] = s / n;
    }
    let v = 0; for (let i = 0; i < n; i += 1) { const d = X[i]![j]! - mean[j]; v += d * d; }
    sd[j] = Math.sqrt(v / Math.max(1, n)) || 1;
  }
  const z = X.map((row) => row.map((x, j) => (x - mean[j]!) / sd[j]!));
  const cols = (fitIntercept ? 1 : 0) + p;
  const design = z.map((row) => (fitIntercept ? [1, ...row] : [...row]));

  let beta: number[];
  if (!isBinary) {
    const xtx = Array.from({ length: cols }, () => new Array(cols).fill(0));
    const xty = new Array(cols).fill(0);
    for (let i = 0; i < n; i += 1) {
      const row = design[i]!; const yi = y[i]! - offset[i]!;
      for (let a = 0; a < cols; a += 1) { xty[a]! += row[a]! * yi; for (let b = 0; b < cols; b += 1) xtx[a]![b]! += row[a]! * row[b]!; }
    }
    const solution = solveLinear(xtx, xty);
    if (!solution) return null;
    beta = solution;
  } else {
    const fit = fitGlm(design, y, y.map(() => 1), "bernoulli", offset);
    if (!fit.ok) return null;
    beta = fit.coefficients;
  }

  const interceptZ = fitIntercept ? beta[0]! : 0;
  const coefZ = fitIntercept ? beta.slice(1) : beta;
  const coefs = coefZ.map((value, j) => value / sd[j]!);
  let intercept = interceptZ;
  for (let j = 0; j < p; j += 1) intercept -= coefZ[j]! * mean[j]! / sd[j]!;
  let ss = 0;
  for (let i = 0; i < n; i += 1) {
    let pred = offset[i]! + (fitIntercept ? intercept : 0);
    for (let j = 0; j < p; j += 1) pred += coefs[j]! * X[i]![j]!;
    const residual = y[i]! - (isBinary ? sigmoid(pred) : pred); ss += residual * residual;
  }
  const residualSd = Math.sqrt(ss / Math.max(1, n - cols));
  return { intercept, coefs, residualSd };
}
