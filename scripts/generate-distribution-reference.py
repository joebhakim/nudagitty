# /// script
# requires-python = ">=3.11,<3.12"
# dependencies = ["numpy==1.24.4", "scipy==1.10.1", "scikit-learn==1.1.3"]
# ///
"""Independent Old Faithful mixture references; uv run --python 3.11 scripts/generate-distribution-reference.py."""
import json
import re
from pathlib import Path

import numpy as np
import sklearn
from sklearn.mixture import GaussianMixture

root = Path(__file__).resolve().parents[1]
source = (root / "packages/core/src/data/old-faithful.ts").read_text()
rows = np.array([json.loads(re.search(rf"const {name} = (\[.*?\]);", source)[1])
                 for name in ["ERUPTIONS", "WAITING"]]).T
center, scale = rows.mean(axis=0), rows.std(axis=0, ddof=0)
z = (rows - center) / scale
results = {}
for ridge in [0, 0.001]:
    model = GaussianMixture(n_components=2, covariance_type="full", reg_covar=ridge,
                            n_init=10, random_state=1729, max_iter=1000, tol=1e-10).fit(z)
    order = np.argsort(model.means_[:, 0])
    results[str(ridge)] = dict(weights=model.weights_[order].tolist(),
        means=(center + model.means_[order] * scale).tolist(),
        covariances=(model.covariances_[order] * scale[:, None] * scale[None, :]).tolist(),
        logLikelihood=float(model.score(z) * len(z) - len(z) * np.log(scale).sum()),
        converged=bool(model.converged_))
output = dict(generator=f"scikit-learn {sklearn.__version__} GaussianMixture; NumPy {np.__version__}",
    data="All 272 paired R datasets::faithful rows bundled in old-faithful.ts; no exclusions",
    specification="Two full-covariance components; standardize with population SD; n_init=10, seed=1729, max_iter=1000, tol=1e-10; reg_covar explicitly 0 or 0.001 in standardized units; no component-mass cutoff",
    results=results)
target = root / "docs/audits/2026-11-16/distribution-reference.json"
target.write_text(json.dumps(output, indent=2) + "\n")
print(f"Wrote {target.relative_to(root)}")
