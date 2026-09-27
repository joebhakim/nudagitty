
/** Nearest positive-semidefinite correlation matrix (Higham 2002), lightweight fixed-iteration form. */
export function nearestCorrelation(M: number[][], iterations = 30): number[][] {
  const d = M.length;
  let Y = M.map((row) => row.slice());
  let dS = Array.from({ length: d }, () => new Array<number>(d).fill(0));
  for (let it = 0; it < iterations; it += 1) {
    const R = Y.map((row, i) => row.map((v, j) => v - dS[i]![j]!));   // R = Y − ΔS
    const X = projectToPSD(R);                                        // nearest PSD (clip negative eigenvalues)
    dS = X.map((row, i) => row.map((v, j) => v - R[i]![j]!));         // ΔS = X − R
    Y = X.map((row, i) => row.map((v, j) => (i === j ? 1 : v)));      // unit diagonal
  }
  // clamp off-diagonals into (−1, 1) so downstream partial correlations stay finite
  return Y.map((row, i) => row.map((v, j) => (i === j ? 1 : Math.max(-0.999, Math.min(0.999, v)))));
}


/** Clip negative eigenvalues to zero (Jacobi eigendecomposition — fine for the small d a joint block has). */
function projectToPSD(A: number[][]): number[][] {
  const { values, vectors } = jacobiEigen(A);
  const d = A.length;
  const out = Array.from({ length: d }, () => new Array<number>(d).fill(0));
  for (let i = 0; i < d; i += 1) {
    for (let j = 0; j < d; j += 1) {
      let s = 0;
      for (let k = 0; k < d; k += 1) s += vectors[i]![k]! * Math.max(0, values[k]!) * vectors[j]![k]!;
      out[i]![j] = s;
    }
  }
  return out;
}


/** Symmetric-matrix eigendecomposition by cyclic Jacobi rotations. d is small (a joint block), so this is ample. */
function jacobiEigen(A: number[][]): { values: number[]; vectors: number[][] } {
  const d = A.length;
  const a = A.map((row) => row.slice());
  const v: number[][] = Array.from({ length: d }, (_, i) => Array.from({ length: d }, (_, j): number => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep += 1) {
    let off = 0;
    for (let p = 0; p < d; p += 1) for (let q = p + 1; q < d; q += 1) off += a[p]![q]! * a[p]![q]!;
    if (off < 1e-14) break;
    for (let p = 0; p < d; p += 1) {
      for (let q = p + 1; q < d; q += 1) {
        if (Math.abs(a[p]![q]!) < 1e-15) continue;
        const theta = (a[q]![q]! - a[p]![p]!) / (2 * a[p]![q]!);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < d; k += 1) {
          const akp = a[k]![p]!, akq = a[k]![q]!;
          a[k]![p] = c * akp - s * akq;
          a[k]![q] = s * akp + c * akq;
        }
        for (let k = 0; k < d; k += 1) {
          const apk = a[p]![k]!, aqk = a[q]![k]!;
          a[p]![k] = c * apk - s * aqk;
          a[q]![k] = s * apk + c * aqk;
        }
        for (let k = 0; k < d; k += 1) {
          const vkp = v[k]![p]!, vkq = v[k]![q]!;
          v[k]![p] = c * vkp - s * vkq;
          v[k]![q] = s * vkp + c * vkq;
        }
      }
    }
  }
  return { values: a.map((row, i) => row[i]!), vectors: v };
}
