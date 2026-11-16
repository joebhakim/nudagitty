"""Independent marginal/OLS audit; MLE SD is sqrt(SSE/n), not sqrt(SSE/(n-p))."""
import argparse
import numpy as np
from reference_audit import observed, factor, relation_ids, coefficients, ols, compare, finish

p = argparse.ArgumentParser(description=__doc__)
p.add_argument('export')
p.add_argument('--stage', choices=['marginal', 'linear', 'quadratic'], default='quadratic')
args = p.parse_args()
nodes = ['mpg'] if args.stage == 'marginal' else ['mpg', 'horsepower', 'weight']
d, rows, info = observed(args.export, nodes)
y = rows[:, 0]
f = factor(d, 'mpg')
assert f['form']['family'] == 'normal' and not f['form'].get('omitIntercept')
ids = [f['form']['interceptParameterId']]
columns, arrays = ['1'], [np.ones(len(y))]
if args.stage != 'marginal':
    hp, weight = rows[:, 1:].T
    columns += ['horsepower', 'weight']
    arrays += [hp, weight]
    ids += relation_ids(d, 'horsepower', 'mpg', 'linear')
    ids += relation_ids(d, 'weight', 'mpg', args.stage)
    if args.stage == 'quadratic':
        columns += ['weight^2']
        arrays += [weight**2]
x = np.column_stack(arrays)
b, stats = ols(x, y)
app = coefficients(d, ids)
checks = [compare('coefficients', app, b), compare('all fitted means', x@app, x@b),
          compare('MLE residual SD', coefficients(d, [f['form']['scaleParameterId']])[0], stats['sd_mle'])]
finish(info, dict(stage=args.stage, columns=columns, reference_coefficients=b.tolist(),
                  app_coefficients=app.tolist(), **stats), checks)
