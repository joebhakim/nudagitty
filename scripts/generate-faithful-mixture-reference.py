"""Independent test fixture. Requires numpy and scikit-learn (generated with 1.8.0)."""
import json
import re
from pathlib import Path
import numpy as np
import sklearn
from sklearn.mixture import GaussianMixture

root = Path(__file__).resolve().parents[1]
source = (root / 'packages/core/src/data/old-faithful.ts').read_text()
x = np.array([json.loads(re.search(r'const ' + name + r' = (\[.*?\]);', source).group(1))
              for name in ['ERUPTIONS', 'WAITING']]).T
scale, center = x.std(0), x.mean(0)
z = (x - center) / scale
model = GaussianMixture(2, covariance_type='full', random_state=1729, n_init=10,
                        max_iter=400, tol=1e-8, reg_covar=1e-6).fit(z)
order = np.argsort(model.means_[:, 0])
reference = {
    'generator': f'scikit-learn {sklearn.__version__} GaussianMixture; standardized columns; random_state=1729, n_init=10, tol=1e-8, reg_covar=1e-6',
    'weights': model.weights_[order].tolist(),
    'means': (model.means_[order] * scale + center).tolist(),
    'covariances': (model.covariances_[order] * scale[:, None] * scale[None, :]).tolist(),
    'logLikelihood': float(model.score(z) * len(x) - len(x) * np.log(scale).sum()),
}
(root / 'packages/core/src/data/faithful-mixture-reference.json').write_text(json.dumps(reference, indent=2) + '\n')
