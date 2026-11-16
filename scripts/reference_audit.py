"""Small I/O and comparison helpers; no imports from nudagitty's estimators."""
import gzip
import hashlib
import json
import platform
from pathlib import Path

import numpy as np
import scipy
from scipy.optimize import root
from scipy.special import expit


def read_json(path):
    raw = Path(path).read_bytes()
    return json.loads(gzip.decompress(raw) if str(path).endswith('.gz') else raw)


def observed(path, nodes):
    payload = read_json(path)
    document = payload.get('document', payload)
    if 'data' in document:
        # First attachment is the selected table, not the first stored dataset.
        attachments = [next(a for a in document['data']['attachments'] if a['nodeId'] == n) for n in nodes]
        dataset_ids = {a['datasetId'] for a in attachments}
        assert len(dataset_ids) == 1, 'Required observations are not paired in one table'
        dataset_id = attachments[0]['datasetId']
        data = document['data']['datasets'][dataset_id]['data']
        columns = [a['column'] for a in attachments]
    else:
        data, columns, dataset_id = document, nodes, 'supplied table'
    values = np.asarray([[row[data['columns'].index(c)] for c in columns] for row in data['rows']], dtype=float)
    complete = np.isfinite(values).all(axis=1)
    digest = hashlib.sha256(json.dumps(data, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()).hexdigest()
    info = dict(export_file=Path(path).name, dataset=dataset_id, table_sha256=digest, variables=nodes,
                table_rows=len(values), used_rows=int(complete.sum()),
                excluded_rows_1_based=(np.flatnonzero(~complete) + 1).tolist())
    return document, values[complete], info


def points(document):
    result = {}
    for binding in document['scenario']['runBindings']:
        for key, value in binding['point'].items():
            assert key not in result, f'Multiple active suppliers for {key}'
            result[key] = value
    return result


def factor(document, node):
    return next(f for f in document['dgp']['statisticalModel']['factors'].values() if f['nodeId'] == node)


def relation_ids(document, source, target, kind, center=0):
    r = document['dgp']['statisticalModel']['relations'][f'directed:{source}->{target}']
    assert r['basis']['kind'] == kind and r['basis'].get('center', 0) == center
    return r['coefficientParameterIds']


def coefficients(document, ids):
    p = points(document)
    return np.array([p[i][0] for i in ids])


def ols(x, y):
    b, _, rank, _ = np.linalg.lstsq(x, y, rcond=None)
    assert rank == x.shape[1], 'Rank-deficient reference design'
    residual = y - x @ b
    return b, dict(sd_mle=float(np.sqrt(np.mean(residual**2))),
                   r_squared=float(1 - (residual @ residual) / np.sum((y-y.mean())**2)),
                   mean_residual=float(residual.mean()))


def logistic(x, y):
    score = lambda b: x.T @ (y-expit(x @ b)) / len(y)
    jacobian = lambda b: -(x.T * (expit(x @ b)*(1-expit(x @ b)))) @ x / len(y)
    solution = root(score, np.zeros(x.shape[1]), jac=jacobian, tol=1e-11)
    assert np.max(np.abs(score(solution.x))) < 1e-10, solution.message
    return solution.x


def compare(name, actual, reference, tolerance=1e-8):
    a, b = np.asarray(actual), np.asarray(reference)
    assert a.shape == b.shape, name
    error = float(np.max(np.abs(a-b)))
    return dict(quantity=name, max_abs_error=error, tolerance=tolerance,
                passed=bool(np.isfinite(error) and error <= tolerance))


def method_checks(captures, section, stage, references):
    if not captures:
        return []
    methods = {m['id']: m['display'] for m in read_json(captures)[section][stage]['methods']}
    checks = []
    for name, reference in references.items():
        text = methods[name]
        value = float(text.removesuffix(' pp')) / (100 if text.endswith(' pp') else 1)
        checks.append(compare('displayed '+name, value, reference))
    return checks


def finish(info, results, checks):
    print(json.dumps(dict(versions=dict(python=platform.python_version(), numpy=np.__version__, scipy=scipy.__version__),
                          data=info, results=results, checks=checks), indent=2, allow_nan=False))
    raise SystemExit(0 if all(c['passed'] for c in checks) else 1)
