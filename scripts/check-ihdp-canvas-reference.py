"""Audit the explicit IHDP canvas models: OLS, logistic MLE, IPW and AIPW.

No app estimator imports, weights, penalties, smoothing, clipping or exclusions.
Uses the imported coding: x1–x6/x14 linear, other baseline inputs 0/1 indicators.
"""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy.special import expit
from reference_audit import observed, factor, relation_ids, coefficients, logistic, ols, compare, read_json, finish

p = argparse.ArgumentParser(description=__doc__)
p.add_argument('export')
p.add_argument('--captures', help='Browser captures from the IHDP walkthrough')
args = p.parse_args()
names = [f'x{i}' for i in range(1, 26)]
d, rows, info = observed(args.export, names + ['treatment', 'y_factual'])
assert not info['excluded_rows_1_based'] and len(rows) == 747
x, a, y = rows[:, :25], rows[:, 25], rows[:, 26]
assert set(np.unique(a)) == {0, 1}
linear = {'x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x14'}
for index, name in enumerate(names):
    if name not in linear:
        assert set(np.unique(x[:, index])) <= {0, 1}
xp = np.column_stack([np.ones(len(a)), x])
xy = np.column_stack([np.ones(len(a)), a, x])
bp, (by, stats) = logistic(xp, a), ols(xy, y)

def fitted(target):
    f = factor(d, target)
    assert f['form']['family'] == ('normal' if target == 'y_factual' else 'bernoulli_logit')
    assert not f['form'].get('omitIntercept')
    assert set(f['conditionalOn']) == set(names + (['treatment'] if target == 'y_factual' else []))
    ids = [f['form']['interceptParameterId']]
    for name in (['treatment'] if target == 'y_factual' else []) + names:
        kind = 'linear' if name in linear else 'indicator'
        ids += relation_ids(d, name, target, kind)
        if kind == 'indicator':
            assert d['dgp']['statisticalModel']['relations'][f'directed:{name}->{target}']['basis']['levels'] == [1]
    return coefficients(d, ids)

ap, ay = fitted('treatment'), fitted('y_factual')
e = expit(xp@bp)
x0, x1 = xy.copy(), xy.copy()
x0[:, 1], x1[:, 1] = 0, 1
m0, m1 = x0@by, x1@by
w1, w0 = a/e, (1-a)/(1-e)
effects = dict(naive=float(y[a == 1].mean()-y[a == 0].mean()),
               outcome_regression=float(np.mean(m1-m0)),
               ipw_ht=float(np.mean(w1*y-w0*y)),
               ipw_hajek=float(w1@y/w1.sum()-w0@y/w0.sum()),
               aipw=float(np.mean(m1-m0+w1*(y-m1)-w0*(y-m0))))
checks = [compare('propensity coefficients', ap, bp), compare('outcome coefficients', ay, by),
          compare('every propensity', expit(xp@ap), e),
          compare('every potential-outcome prediction', np.r_[x0@ay, x1@ay], np.r_[m0, m1]),
          compare('outcome MLE SD', coefficients(d, [factor(d, 'y_factual')['form']['scaleParameterId']])[0], stats['sd_mle'])]
if args.captures:
    captures = read_json(args.captures)
    for stage in ['hajek', 'ht', 'afterUndo', 'afterReload']:
        methods = {r['id']: r['display'] for r in captures[stage]}
        for method in ['naive', 'outcome_regression', 'ipw', 'aipw']:
            key = 'ipw_'+('hajek' if stage == 'hajek' else 'ht') if method == 'ipw' else method
            checks.append(compare(stage+' displayed '+method, float(methods[method]), effects[key]))

# The earlier Berkeley-recipe result used a looser sklearn L-BFGS stopping rule.
# Re-evaluate its recorded coefficients on these same rows; don't call the gap a
# changed statistical objective or silently loosen the app's convergence criterion.
old = json.loads((Path(__file__).resolve().parent.parent/'docs/ihdp-reference.json').read_text())
oldp = np.r_[old['berkeley']['propensity']['intercept'], old['berkeley']['propensity']['coefficients']]
olde = expit(xp@oldp)
old_ht = float(np.mean(a*y/olde-(1-a)*y/(1-olde)))
checks += [compare('stored Berkeley recipe reproduced', old_ht, old['berkeley']['ht_ipw']['effect']),
           compare('stored OLS reference', effects['outcome_regression'], old['ols']['effect'])]
score = lambda b: float(np.max(np.abs(xp.T@(a-expit(xp@b))/len(a))))
loglik = lambda b: float(a@(xp@b)-np.logaddexp(0, xp@b).sum())
finish(info, dict(treated=int(a.sum()), controls=int((1-a).sum()), effects=effects,
                  outcome_columns=['1', 'treatment', *names], outcome_coefficients=by.tolist(), outcome_sd_mle=stats['sd_mle'],
                  propensity_columns=['1', *names], propensity_coefficients=bp.tolist(), propensity_range=[float(e.min()), float(e.max())],
                  weight_sums=[float(w1.sum()), float(w0.sum())],
                  overlap_ess=[float(w1.sum()**2/(w1@w1)), float(w0.sum()**2/(w0@w0))],
                  max_weights=[float(w1.max()), float(w0.max())],
                  solver_comparison=dict(app_mean_score_max=score(ap), reference_mean_score_max=score(bp),
                                         berkeley_mean_score_max=score(oldp), berkeley_ht_ipw=old_ht,
                                         ht_gap=effects['ipw_ht']-old_ht, loglik_improvement=loglik(bp)-loglik(oldp))), checks)
