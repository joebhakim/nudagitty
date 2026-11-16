"""Independent cell-count and unpenalized logistic audit of severity/recovery."""
import argparse
import numpy as np
from scipy.special import expit
from reference_audit import observed, factor, relation_ids, coefficients, points, logistic, compare, method_checks, finish

p = argparse.ArgumentParser(description=__doc__)
p.add_argument('export')
p.add_argument('--stage', choices=['crude', 'adjusted', 'canvas', 'marginal'], default='canvas')
p.add_argument('--captures')
args = p.parse_args()
d, rows, info = observed(args.export, ['severity', 'treatment', 'recovery'])
assert not info['excluded_rows_1_based'] and set(np.unique(rows)) <= {0, 1}
s, a, y = rows.T
cells, means = [], {}
for level in [0, 1]:
    for arm in [0, 1]:
        group = y[(s == level) & (a == arm)]
        assert len(group)
        means[level, arm] = group.mean()
        cells.append(dict(severity=level, treatment=arm, n=len(group), recovered=int(group.sum()), mean=float(group.mean())))
crude = float(y[a == 1].mean()-y[a == 0].mean())
standardized = [float(sum(np.mean(s == level)*means[level, arm] for level in [0, 1])) for arm in [0, 1]]
adjust = args.stage != 'crude'
xp = np.column_stack([np.ones(len(y))] + ([s] if adjust else []))
xy = np.column_stack([xp, a])
bp, by = logistic(xp, a), logistic(xy, y)
e = expit(xp@bp)
x1, x0 = xy.copy(), xy.copy()
x1[:, -1], x0[:, -1] = 1, 0
m1, m0 = expit(x1@by), expit(x0@by)
refs = dict(naive=crude, outcome_regression=float(np.mean(m1-m0)),
            ipw=float(np.sum(a*y/e)/np.sum(a/e) - np.sum((1-a)*y/(1-e))/np.sum((1-a)/(1-e))),
            aipw=float(np.mean(m1-m0+a*(y-m1)/e-(1-a)*(y-m0)/(1-e))))
if adjust:
    refs['stratified'] = standardized[1]-standardized[0]
checks = method_checks(args.captures, 'severity', 'canvas' if args.stage == 'marginal' else args.stage, refs)
if args.stage in ['canvas', 'marginal']:
    for target, design, reference in [('treatment', xp, bp), ('recovery', xy, by)]:
        f = factor(d, target)
        assert f['form']['family'] == 'bernoulli_logit' and not f['form'].get('omitIntercept')
        ids = [f['form']['interceptParameterId']] + relation_ids(d, 'severity', target, 'indicator')
        if target == 'recovery':
            ids += relation_ids(d, 'treatment', target, 'indicator')
        app = coefficients(d, ids)
        checks += [compare(target+' coefficients', app, reference),
                   compare(target+' probabilities, every row', expit(design@app), expit(design@reference))]
    if args.stage == 'marginal':
        expressions = factor(d, 'severity')['distribution']['probabilities']
        prob_id = expressions[0]['parameterId']
        assert all(e['parameterId'] == prob_id for e in expressions)
        checks.append(compare('severity category probabilities', points(d)[prob_id], [np.mean(s == level) for level in [0, 1]]))
finish(info, dict(cells=cells, standardized_arm_means=standardized, effects=refs,
                  propensity_coefficients=bp.tolist(), outcome_coefficients=by.tolist()), checks)
