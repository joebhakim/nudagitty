"""Independent OLS audit of a Friedman walkthrough export; see --help."""
import argparse
import numpy as np
from reference_audit import observed, factor, relation_ids, coefficients, ols, compare, read_json, finish

p = argparse.ArgumentParser(description=__doc__)
p.add_argument('export')
p.add_argument('--stage', choices=['initial', 'topology', 'square', 'correct', 'regenerated'], default='correct')
p.add_argument('--captures', help='Optional browser-captures.json for displayed metrics')
args = p.parse_args()
parents = ['X1', 'X2', 'X3', 'X4', 'X6' if args.stage == 'initial' else 'X5']
d, rows, info = observed(args.export, parents + ['Y'])
assert not info['excluded_rows_1_based']
x1, x2, x3, x4, last, y = rows.T
f = factor(d, 'Y')
assert f['form']['family'] == 'normal' and not f['form'].get('omitIntercept')
ids = [f['form']['interceptParameterId']]
if args.stage in ['correct', 'regenerated']:
    x = np.column_stack([np.ones(len(y)), np.sin(np.pi*x1*x2), (x3-.5)**2, x4, last])
    joint, = f['jointTerms']
    assert joint['form'] == 'sine_product' and joint['sourceNodeIds'] == ['X1', 'X2']
    ids += [joint['coefficientParameterId']]
    names = ['1', 'sin(pi*X1*X2)', '(X3-0.5)^2', 'X4', 'X5']
    for source in ['X3', 'X4', 'X5']:
        ids += relation_ids(d, source, 'Y', 'square' if source == 'X3' else 'linear', .5 if source == 'X3' else 0)
else:
    curved = args.stage == 'square'
    x = np.column_stack([np.ones(len(y)), x1, x2, (x3-.5)**2 if curved else x3, x4, last])
    names = ['1'] + [('(X3-0.5)^2' if curved and n == 'X3' else n) for n in parents]
    for source in parents:
        ids += relation_ids(d, source, 'Y', 'square' if curved and source == 'X3' else 'linear', .5 if curved and source == 'X3' else 0)
b, stats = ols(x, y)
app = coefficients(d, ids)
checks = [compare('coefficients', app, b), compare('all fitted means', x@app, x@b),
          compare('MLE residual SD', coefficients(d, [f['form']['scaleParameterId']])[0], stats['sd_mle'])]
_, generator_rows, _ = observed(args.export, ['X1', 'X2', 'X3', 'X4', 'X5', 'Y'])
g1, g2, g3, g4, g5, gy = generator_rows.T
generator_mean = 10*np.sin(np.pi*g1*g2) + 20*(g3-.5)**2 + (30 if args.stage == 'regenerated' else 10)*g4 + 5*g5
residual = gy-generator_mean
generator_stats = dict(rmse=float(np.sqrt(np.mean(residual**2))),
                       r_squared=float(1-np.sum(residual**2)/np.sum((gy-gy.mean())**2)),
                       mean_residual=float(residual.mean()))
if args.captures:
    metrics = read_json(args.captures)['friedman'][args.stage]['metrics'].splitlines()
    for column, reference in [(1, generator_stats), (2, stats)]:
        displayed = {line.split('\t')[0]: float(line.split('\t')[column]) for line in metrics[1:]}
        for label, key in [('RMSE', 'rmse' if column == 1 else 'sd_mle'), ('R²', 'r_squared'), ('Mean residual', 'mean_residual')]:
            checks.append(compare(f'rounded column {column} {label}', displayed[label], reference[key], .005))
finish(info, dict(stage=args.stage, columns=names, reference_coefficients=b.tolist(),
                  app_coefficients=app.tolist(), generator_metrics=generator_stats, **stats), checks)
