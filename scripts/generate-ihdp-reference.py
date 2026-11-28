# /// script
# requires-python = ">=3.11,<3.12"
# dependencies = [
#   "numpy==1.24.4", "scipy==1.10.1", "scikit-learn==1.1.3",
#   "statsmodels==0.14.0", "pandas==2.0.3",
# ]
# ///
"""Independent IHDP calculations; no nudagitty estimator code is imported.

Run: uv run --python 3.11 scripts/generate-ihdp-reference.py
Writes docs/ihdp-reference.json. See docs/ihdp-workshop.md for source specifications.
DoWhy's published outputs are checked using its inspected v0.9.1 algorithms;
this does not run the DoWhy package. Berkeley's homework publishes a recipe,
not an answer: its target below is our independent execution of that recipe.
"""
import hashlib
import io
import json
import platform
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd
import scipy
import sklearn
import statsmodels
import statsmodels.api as sm
from sklearn.linear_model import LogisticRegression
from sklearn.neighbors import NearestNeighbors

SOURCES = {
    "berkeley": {
        "url": "https://raw.githubusercontent.com/ds-102/sp23/7d20794faab1e0de57fec01b8ee86a557855c89a/homeworks/hw4/ihdp.csv",
        "sha256": "2318084d7f2ce3aa517a42b7eef99fc72588d03946b921e5e7b6e0f6028c7b7e",
        "skiprows": 1,
    },
    "cevae": {
        "url": "https://raw.githubusercontent.com/AMLab-Amsterdam/CEVAE/d64c8ed1474dd03524d2a770ccbbd399a3f830bb/datasets/IHDP/csv/ihdp_npci_1.csv",
        "sha256": "2bdc8b94fdf2f669b1d3d49325fd9359d88418566545003867841312a1653411",
        "skiprows": 0,
    },
}


def fetch(source):
    raw = urllib.request.urlopen(source["url"], timeout=30).read()
    assert hashlib.sha256(raw).hexdigest() == source["sha256"], "Dataset changed"
    return np.loadtxt(io.BytesIO(raw), delimiter=",", skiprows=source["skiprows"])


def contrast(treated, control):
    return {"treated": float(treated), "control": float(control),
            "effect": float(treated - control)}


def ipw(a, y, p, normalized):
    w1, w0 = a / p, (1 - a) / (1 - p)
    return {
        **contrast((w1 @ y) / (w1.sum() if normalized else len(y)),
                   (w0 @ y) / (w0.sum() if normalized else len(y))),
        "treated_weight_sum": float(w1.sum()), "control_weight_sum": float(w0.sum()),
    }


def propensity(x, a, penalty, max_iter):
    # No recoding/scaling, pseudocounts, clipping, exclusions or sample splitting.
    model = LogisticRegression(penalty=penalty, C=1, fit_intercept=True,
                               solver="lbfgs", tol=1e-4, max_iter=max_iter,
                               random_state=0).fit(x, a)
    p = model.predict_proba(x)[:, 1]
    return p, {
        "options": model.get_params(), "iterations": int(model.n_iter_[0]),
        "intercept": float(model.intercept_[0]), "coefficients": model.coef_[0].tolist(),
        "min": float(p.min()), "max": float(p.max()), "first_five": p[:5].tolist(),
    }


def gaussian_penalty_audit(data):
    """Reproduce build 4193f02's hidden penalty; these are not desired OLS targets."""
    x = data[:, 5:].copy()
    # The default editor uses linear terms for x1-x6/x14 and indicators for the
    # remaining binary covariates. Linear terms use sample-SD standardization.
    continuous = [0, 1, 2, 3, 4, 5, 13]
    x[:, continuous] = ((x[:, continuous] - x[:, continuous].mean(axis=0))
                        / x[:, continuous].std(axis=0, ddof=1))
    design = sm.add_constant(np.column_stack([data[:, 0], x]))
    y = data[:, 1]
    ridge = np.linalg.solve(design.T @ design + 1e-6 * np.eye(design.shape[1]), design.T @ y)
    return {"unpenalized_ols": float(sm.OLS(y, design).fit().params[1]),
            "previous_hidden_ridge_1e_minus6": float(ridge[1])}


b, c = fetch(SOURCES["berkeley"]), fetch(SOURCES["cevae"])
# Same covariates identify all 747 rows; only use rounding to align the files.
# Estimation below retains each file's original precision and original row order.
lookup = {tuple(row[5:].round(8)): i for i, row in enumerate(c)}
order = [lookup[tuple(row[2:].round(8))] for row in b]
assert len(lookup) == len(set(order)) == 747
mapped = c[order][:, [0, 1, *range(5, 30)]]
assert np.allclose(b, mapped, atol=2e-14, rtol=0)

a, y, x = c[:, 0], c[:, 1], c[:, 5:]
design = sm.add_constant(np.column_stack([a, x]))
ols = sm.OLS(y, design).fit()
design0, design1 = design.copy(), design.copy()
design0[:, 1], design1[:, 1] = 0, 1
p, logistic = propensity(x, a, "l2", 100)
clipped = p.clip(0.05, 0.95)
t, u = y[a == 1], y[a == 0]
i0 = NearestNeighbors(n_neighbors=1, algorithm="ball_tree").fit(p[a == 0, None]).kneighbors(
    p[a == 1, None], return_distance=False)[:, 0]
i1 = NearestNeighbors(n_neighbors=1, algorithm="ball_tree").fit(p[a == 1, None]).kneighbors(
    p[a == 0, None], return_distance=False)[:, 0]
att, atc = float(np.mean(t - u[i0])), float(np.mean(t[i1] - u))
df = pd.DataFrame({"a": a, "y": y, "p": p})
df["stratum"] = (df.p.rank() / len(y) * 50).round(0)
retained = []
for stratum, group in df.groupby("stratum"):
    n1, n0 = int((group.a == 1).sum()), int((group.a == 0).sum())
    if min(n1, n0) > 5:
        retained.append({"stratum": int(stratum), "treated_count": n1, "control_count": n0,
                         **contrast(group.loc[group.a == 1, "y"].mean(),
                                    group.loc[group.a == 0, "y"].mean())})
counts = [s["treated_count"] + s["control_count"] for s in retained]
stratified = contrast(np.average([s["treated"] for s in retained], weights=counts),
                      np.average([s["control"] for s in retained], weights=counts))
ba, by, bx = b[:, 0], b[:, 1], b[:, 2:]
bp, blogistic = propensity(bx, ba, "none", 200)

reference = {
    "scope": "Independent reference calculations, not results from nudagitty or a DoWhy package run",
    "versions": {"python": platform.python_version(), "numpy": np.__version__,
                 "scipy": scipy.__version__, "sklearn": sklearn.__version__,
                 "statsmodels": statsmodels.__version__, "pandas": pd.__version__},
    "sources": SOURCES,
    "row_alignment_max_abs_difference": float(np.max(np.abs(b - mapped))),
    "rows": len(y), "treated_count": len(t), "control_count": len(u),
    "crude": contrast(t.mean(), u.mean()),
    "true_ate_mu1_minus_mu0": float(np.mean(c[:, 4] - c[:, 3])),
    "gaussian_penalty_audit": {
        "note": "Build 4193f02's hidden ridge penalized all design columns, including intercept. Historical diagnostic only, not intended OLS acceptance targets.",
        "full_precision_input": gaussian_penalty_audit(c),
        "four_decimal_input": gaussian_penalty_audit(np.round(c, 4)),
    },
    "ols": {
        **contrast(ols.predict(design1).mean(), ols.predict(design0).mean()),
        "treatment_coefficient": float(ols.params[1]),
        "treatment_se_nonrobust": float(ols.bse[1]),
        "coefficient_order": ["intercept", "treatment", *[f"x{i}" for i in range(1, 26)]],
        "coefficients": ols.params.tolist(),
    },
    "berkeley": {
        "propensity": blogistic,
        "ht_ipw": ipw(ba, by, bp, normalized=False),
        "hajek_ipw_comparison_only": ipw(ba, by, bp, normalized=True),
    },
    "dowhy_specification": {
        "propensity": logistic,
        "ipw": {**ipw(a, y, clipped, normalized=True),
                "clipped_row_count": int((p != clipped).sum())},
        "matching": {"att": att, "atc": atc, "effect": (len(t) * att + len(u) * atc) / len(y)},
        "stratification": {**stratified, "retained_rows": sum(counts), "strata": retained},
    },
}
published = {"crude": 4.021121012430829, "ols": 3.9286717508727156,
             "ipw": 4.028748218389751, "matching": 3.97913882321704,
             "stratification": 3.4550471588628207}
computed = {"crude": reference["crude"]["effect"], "ols": float(ols.params[1]),
            **{key: reference["dowhy_specification"][key]["effect"]
               for key in ("ipw", "matching", "stratification")}}
errors = {key: abs(computed[key] - published[key]) for key in published}
assert max(errors.values()) < 1e-9, errors
reference["dowhy_published_targets"] = published
reference["absolute_error_from_published"] = errors
path = Path(__file__).resolve().parents[1] / "docs/ihdp-reference.json"
path.write_text(json.dumps(reference, indent=2, allow_nan=False) + "\n")
print(f"Wrote {path}; max difference from DoWhy published targets: {max(errors.values()):.3g}")
print(f"Berkeley HT-IPW: {reference['berkeley']['ht_ipw']['effect']:.15g}")
