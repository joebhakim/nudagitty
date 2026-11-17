#!/usr/bin/env python3
"""Independent, unregularized EM reference. Uses no application mathematics."""
import hashlib
import json
import math
from pathlib import Path
import re
import sys

root = Path(__file__).resolve().parents[1]
source = (root / "packages/core/src/data/old-faithful.ts").read_text()
x = json.loads(re.search(r"const ERUPTIONS = (\[.*?\]);", source).group(1))


def expectation(parameters):
    responsibilities, likelihood = [], 0.0
    for value in x:
        logs = [math.log(w) - math.log(sd) - math.log(2 * math.pi) / 2
                - ((value - mu) / sd) ** 2 / 2 for w, mu, sd in parameters]
        maximum = max(logs)
        log_density = maximum + math.log(sum(math.exp(v - maximum) for v in logs))
        likelihood += log_density
        responsibilities.append([math.exp(v - log_density) for v in logs])
    return responsibilities, likelihood


def maximization(responsibilities):
    parameters = []
    for k in range(2):
        mass = sum(r[k] for r in responsibilities)
        mu = sum(r[k] * value for r, value in zip(responsibilities, x)) / mass
        variance = sum(r[k] * (value - mu) ** 2 for r, value in zip(responsibilities, x)) / mass
        parameters.append([mass / len(x), mu, math.sqrt(variance)])
    return parameters


parameters = [[.5, 2., 1.], [.5, 4.5, 1.]]
iterations = []
previous = None
for iteration in range(100):
    r, ll = expectation(parameters)
    change = None if previous is None else ll - previous
    iterations.append(dict(iteration=iteration, parameters=parameters, logLikelihood=ll,
                           change=change, masses=[sum(v[k] for v in r) for k in range(2)], responsibilities=r))
    if change is not None and abs(change) < 1e-10:
        break
    previous, parameters = ll, maximization(r)

metadata = dict(python=sys.version.split()[0], rows=len(x), units="minutes", covarianceRidge=0,
                varianceDivisor="sum of responsibilities", convergence="absolute total log likelihood change < 1e-10",
                dataSha256=hashlib.sha256(json.dumps(x, separators=(",", ":")).encode()).hexdigest())
destination = root / "packages/core/src/data/faithful-em-reference.json"
destination.write_text('{"metadata": ' + json.dumps(metadata) + ',\n"iterations": [\n' +
                       ',\n'.join(json.dumps(row, separators=(',', ':')) for row in iterations) + '\n]}\n')
print("iteration,weight1,mean1,sd1,mean2,sd2,log_likelihood")
for row in iterations:
    a, b = row["parameters"]
    print(','.join(map(str, [row["iteration"], *a, b[1], b[2], row["logLikelihood"]])))
