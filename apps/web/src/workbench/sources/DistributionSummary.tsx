import { sourceFamilyLabel } from '@nudagitty/core';
import type { DistributionSource } from '@nudagitty/core';
const number = (v: number) => Number(v.toPrecision(5)).toLocaleString();
export function DistributionSummary({ source }: { source: DistributionSource }) {
  return <div className="distribution-summary">
    <strong>{sourceFamilyLabel(source.fit.family)}</strong>
    <p>{source.members.map(m => m.column).join(' · ')} · {source.fit.includedRows} complete rows · {source.fit.excludedRows} excluded</p>
    {source.fit.components.map((c, i) => <div key={i} className="distribution-component">
      <b>{source.fit.components.length > 1 ? `Component ${i + 1} · weight ${number(c.weight)}` : 'Fitted parameters'}</b>
      <p>Mean: {c.mean.map(number).join(', ')}</p>
      <div className="distribution-table-scroll"><table><caption>Covariance · columns in the order above</caption><tbody>{c.covariance.map((row, j) => <tr key={j}>{row.map((v, k) => <td key={k}>{number(v)}</td>)}</tr>)}</tbody></table></div>
    </div>)}
    <p>Log likelihood {number(source.fit.logLikelihood)} · {source.fit.iterations} iterations · {source.fit.converged ? 'converged' : 'not converged'}</p>
    {source.fit.family === 'gaussian_mixture' && <p>Covariance ridge: {source.fit.covarianceRidge ?? 0} · {(source.fit.covarianceRidge ?? 0) === 0 ? 'off' : 'standardized units'}</p>}
    {source.fit.warnings.map(w => <p className="distribution-warning" key={w}>{w}</p>)}
  </div>;
}
