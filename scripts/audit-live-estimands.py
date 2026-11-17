"""Independent population targets, using SciPy quadrature (no app code or saved samples).

D ~ N(0,1); T|D ~ Bernoulli(expit(D)); Y = 70 - 10D + 5T + N(0,25).
No clipping, smoothing, regularization, trimming or data rounding.
Run: python3 scripts/audit-live-estimands.py
"""
import json
import scipy
from scipy.integrate import quad
from scipy.special import expit
from scipy.stats import norm

def integral(f):
    return quad(lambda d: f(d) * norm.pdf(d), -12, 12, epsabs=1e-12, epsrel=1e-12)[0]

p = integral(expit)
treated_d = integral(lambda d: d * expit(d)) / p
control_d = integral(lambda d: d * (1-expit(d))) / (1-p)
q = expit(1)
targets = {
    "scipy_version": scipy.__version__,
    "treated_probability": p,
    "E_D_given_T1": treated_d,
    "crude_contrast": 5 - 10*(treated_d-control_d),
    "ATE": 5,
    "ATT": 5,
    "ATT_when_effect_is_5_plus_2D": 5 + 2*treated_d,
    "do_T1_mean": 75,
    "do_T1_variance": 125,
    "do_T1_second_moment": 75**2 + 125,
    "do_D1_mean": 60 + 5*q,
    "do_D1_variance": 25 + 25*q*(1-q),
    "do_D1_second_moment": (1-q)*(60**2+25) + q*(65**2+25),
    "do_T1_P_Y_le_70": norm.cdf((70-75)/(125**.5)),
    "policy_T_equals_D_nonnegative_mean": 72.5,
}
print(json.dumps(targets, indent=2))
