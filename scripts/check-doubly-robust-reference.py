"""Independent reference: python check-doubly-robust-reference.py exported-document.json.
Requires NumPy and SciPy; accepts a workbench export or its carried dataset.
No smoothing, clipping, penalties, trimming, cross-fitting, or sample weights.
"""
import json
import sys
import numpy as np
import scipy
from scipy.optimize import root
from scipy.special import expit

payload = json.load(open(sys.argv[1]))
document = payload.get("document", payload)
data = next(iter(document["data"]["datasets"].values()))["data"] if "data" in document else document
rows = np.asarray(data["rows"], dtype=float)
s, a, y = (rows[:, data["columns"].index(name)] for name in ["severity", "treatment", "outcome"])
assert np.isfinite(rows).all()
results = []
for propensity in ["linear", "quadratic"]:
    for outcome in ["linear", "quadratic"]:
        xp = np.column_stack([np.ones(len(s)), s] + ([s*s] if propensity == "quadratic" else []))
        xy = np.column_stack([np.ones(len(s)), s] + ([s*s] if outcome == "quadratic" else []) + [a])
        score = lambda b: xp.T @ (a - expit(xp @ b)) / len(a)
        jacobian = lambda b: -(xp.T * (expit(xp @ b) * (1 - expit(xp @ b)))) @ xp / len(a)
        solution = root(score, np.zeros(xp.shape[1]), jac=jacobian, tol=1e-11)
        assert np.linalg.norm(score(solution.x)) < 1e-10
        e = expit(xp @ solution.x)
        b = np.linalg.lstsq(xy, y, rcond=None)[0]
        x1, x0 = xy.copy(), xy.copy()
        x1[:, -1], x0[:, -1] = 1, 0
        m1, m0 = x1 @ b, x0 @ b
        results.append({
            "propensity_form": propensity, "outcome_form": outcome,
            "propensity_coefficients": solution.x.tolist(), "outcome_coefficients": b.tolist(),
            "outcome_sd_mle": float(np.sqrt(np.mean((y - xy @ b)**2))),
            "propensity_range": [float(e.min()), float(e.max())],
            "outcome_regression": float(np.mean(m1 - m0)),
            "ipw_horvitz_thompson": float(np.mean(a*y/e - (1-a)*y/(1-e))),
            "aipw": float(np.mean(m1 - m0 + a*(y-m1)/e - (1-a)*(y-m0)/(1-e)))
        })
print(json.dumps({"numpy": np.__version__, "scipy": scipy.__version__, "rows": len(y), "results": results}, indent=2))
