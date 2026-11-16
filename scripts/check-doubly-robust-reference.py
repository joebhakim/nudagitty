"""Independent OR/IPW(HT)/AIPW references and active canvas-fit audit.
Accepts a workbench export or its carried dataset. No smoothing, clipping,
penalties, trimming, cross-fitting, or sample weights. See --help.
"""
import argparse
import numpy as np
from scipy.special import expit
from reference_audit import observed, factor, relation_ids, coefficients, logistic, ols, compare, method_checks, finish

p = argparse.ArgumentParser(description=__doc__)
p.add_argument('export')
p.add_argument('--captures')
args = p.parse_args()
d, rows, info = observed(args.export, ['severity', 'treatment', 'outcome'])
assert not info['excluded_rows_1_based']
s, a, y = rows.T
assert set(np.unique(a)) == {0, 1}
results, checks = [], []
active = None
if 'dgp' in d and d['scenario'].get('runBindings'):
    relations = d['dgp']['statisticalModel']['relations']
    active = tuple(relations[f'directed:severity->{n}']['basis']['kind'] for n in ['treatment', 'outcome'])
for propensity in ["linear", "quadratic"]:
    for outcome in ["linear", "quadratic"]:
        xp = np.column_stack([np.ones(len(s)), s] + ([s*s] if propensity == "quadratic" else []))
        xy = np.column_stack([np.ones(len(s)), s] + ([s*s] if outcome == "quadratic" else []) + [a])
        bp = logistic(xp, a)
        e = expit(xp @ bp)
        assert ((e > 0) & (e < 1)).all()
        b, stats = ols(xy, y)
        x1, x0 = xy.copy(), xy.copy()
        x1[:, -1], x0[:, -1] = 1, 0
        m1, m0 = x1 @ b, x0 @ b
        refs = dict(outcome_regression=float(np.mean(m1-m0)),
                    ipw=float(np.mean(a*y/e - (1-a)*y/(1-e))),
                    aipw=float(np.mean(m1-m0+a*(y-m1)/e-(1-a)*(y-m0)/(1-e))))
        results.append({
            "propensity_form": propensity, "outcome_form": outcome,
            "propensity_coefficients": bp.tolist(), "outcome_coefficients": b.tolist(),
            "outcome_sd_mle": stats['sd_mle'],
            "propensity_range": [float(e.min()), float(e.max())],
            **refs
        })
        if active == (propensity, outcome):
            fp, fy = factor(d, 'treatment'), factor(d, 'outcome')
            assert fp['form']['family'] == 'bernoulli_logit' and fy['form']['family'] == 'normal'
            assert not fp['form'].get('omitIntercept') and not fy['form'].get('omitIntercept')
            ip = [fp['form']['interceptParameterId']] + relation_ids(d, 'severity', 'treatment', propensity)
            iy = [fy['form']['interceptParameterId']] + relation_ids(d, 'severity', 'outcome', outcome) + relation_ids(d, 'treatment', 'outcome', 'linear')
            ap, ay = coefficients(d, ip), coefficients(d, iy)
            checks += [compare('propensity coefficients', ap, bp), compare('outcome coefficients', ay, b),
                       compare('every propensity', expit(xp@ap), e),
                       compare('every potential-outcome prediction', np.r_[x0@ay, x1@ay], np.r_[m0, m1]),
                       compare('outcome SD', coefficients(d, [fy['form']['scaleParameterId']])[0], stats['sd_mle'])]
            checks += method_checks(args.captures, 'dr', propensity+'_'+outcome, refs)
finish(info, dict(active_forms=active, combinations=results), checks)
