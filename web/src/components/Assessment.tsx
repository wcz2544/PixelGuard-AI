import type { VlmJudgeResult } from '../../../src/contracts.js';
import type { MarketingAssessment } from '../../../src/shared/marketing.js';
import { defectLabels, dimensionKeys, dimensions } from '../../../src/shared/metrics.js';
import { Verdict } from './ui.js';

export function Assessment({ judge, marketing, marketingRequested = false }: {
  judge: VlmJudgeResult; marketing?: MarketingAssessment; marketingRequested?: boolean;
}) {
  return <section className="panel assessment-panel">
    <header className="section-head"><h2>五维评分与证据</h2><Verdict value={judge.verdict} /></header>
    <div className="assessment-body">
      <div className="score-list">{dimensionKeys.map((key) => {
        const score = judge.scores?.[key];
        const tone = score !== undefined && score <= 2 ? 'score-low' : score === 3 ? 'score-mid' : 'score-high';
        return <div key={key}><span>{dimensions[key]}</span>
          <span className="score-track" role="progressbar" aria-label={dimensions[key]}
            aria-valuenow={score} aria-valuemin={0} aria-valuemax={5}><span className={tone}
            style={{ width: (score ?? 0) * 20 + '%' }} /></span>
          <strong className={score !== undefined && score <= 2 ? 'score-num-low' : undefined}>{score ?? '—'}</strong></div>;
      })}</div>
      <p className="judge-summary">{judge.summary ?? '暂无有效评分。'}</p>
      {judge.defects.length > 0 && <ul className="evidence">{judge.defects.map(({ type, evidence }, index) =>
        <li key={type + index}><b>{defectLabels[type]}</b><span>{evidence}</span></li>)}</ul>}
      {marketingRequested && !marketing && <p className="marketing muted">未获得有效的营销辅助评分，五维画质判定不受影响。</p>}
      {marketing && <details className="marketing"><summary>营销表现辅助评估（不改变五维画质判定） · {marketing.score}/5</summary>
        <p>{marketing.rationale}</p>{marketing.suggestion && <p>改进建议 · {marketing.suggestion}</p>}
        <small className="muted">评分规则 · {marketing.rubricVersion}</small>
      </details>}
    </div>
  </section>;
}
