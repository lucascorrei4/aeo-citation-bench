import { classifyAiVisibilityBand, deriveNextAiMove, pickBestProof } from './insights';
import type { AiCitationAudit } from './types';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderMarkdownReport(audit: AiCitationAudit): string {
  const { summary } = audit;
  const bandInfo = classifyAiVisibilityBand({
    citedPct: summary.urlCitedPct,
    top2Pct: summary.consolidatedTop2Pct,
  });
  const bestProof = pickBestProof(audit);
  const nextMove = deriveNextAiMove(audit);

  const lines: string[] = [];
  lines.push(`# AEO Citation Benchmark: ${audit.brandName} (\`${audit.brandId}\`)`);
  lines.push('');
  lines.push(
    `- **Wave:** \`${audit.wave}\` | **Measured:** ${audit.measuredAt.toISOString().slice(0, 10)} | **Visibility Band:** \`${bandInfo.band}\` (badge: \`${bandInfo.badge}\`)`,
  );
  lines.push(`- **Own Domains:** ${audit.ownDomains.join(', ') || 'none configured'}`);
  lines.push('');
  lines.push('## Summary KPIs');
  lines.push('');
  lines.push('| Metric | Value |');
  lines.push('| --- | --- |');
  lines.push(`| Total Prompts | ${summary.totalPrompts} |`);
  lines.push(`| AI Engine Executions | ${summary.aiTotalExec} |`);
  lines.push(`| Brand Mention Rate | ${summary.brandMentionedPct}% (${summary.aiMentionedExec}/${summary.aiTotalExec}) |`);
  lines.push(`| Direct URL Citation Rate | ${summary.urlCitedPct}% (${summary.aiUrlCitedExec}/${summary.aiTotalExec}) |`);
  lines.push(`| Consolidated Top-2 Recommendation | ${summary.consolidatedTop2Pct}% (${summary.aiTop2Exec}/${summary.aiTotalExec}) |`);
  lines.push(`| #1 Answer Rankings | ${summary.aiTop1Exec} |`);
  lines.push(`| Unique Own URLs Cited | ${summary.uniqueOwnCitedUrlsCount} (main: ${summary.mainDomainUniqueUrlsCount}, blog: ${summary.blogUniqueUrlsCount}) |`);
  lines.push(`| Organic SERP Top-10 Prompts | ${summary.serpTop10Count} |`);
  lines.push('');
  lines.push('## Per-Engine Breakdown');
  lines.push('');
  lines.push('| Engine | Execs | #1 Wins | Top-2 % | Mentioned % | URL Cited % | Prompts Top-2 |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');

  for (const row of audit.perEngine) {
    if (row.execTotal === 0) continue;
    lines.push(
      `| \`${row.engine}\` | ${row.execTotal} | ${row.execTop1} | ${row.top2Pct}% | ${row.mentionedPct}% | ${row.urlCitedPct}% | ${row.promptTop2}/${row.promptTotal} |`,
    );
  }

  if (nextMove) {
    lines.push('');
    lines.push('## Next Recommended AEO Move');
    lines.push('');
    lines.push(`- **Signal:** \`${nextMove.kind}\``);
    if (nextMove.weakestEngine && nextMove.strongestEngine) {
      lines.push(
        `- **Focus Engine:** \`${nextMove.weakestEngine}\` (Top-2: ${nextMove.weakestTop2Pct}%, URL Cited: ${nextMove.weakestUrlCitedPct}%) vs Leader \`${nextMove.strongestEngine}\` (Top-2: ${nextMove.strongestTop2Pct}%)`,
      );
    }
    lines.push(
      `- **Citation-to-Recommendation Gap:** ${nextMove.gapPct} percentage points (cited ${nextMove.citationPct}% vs Top-2 ${nextMove.top2Pct}%)`,
    );
  }

  if (bestProof) {
    lines.push('');
    lines.push('## Strongest Verified Proof');
    lines.push('');
    lines.push(`- **Prompt (${bestProof.promptId}):** "${bestProof.prompt}"`);
    lines.push(
      `- **Best Rank:** #${bestProof.bestBrandRank ?? 'N/A'} | **Top-2 Wins:** ${bestProof.top2Wins}/${bestProof.totalAiExecs}`,
    );
    if (bestProof.ownCitedUrls.length > 0) {
      lines.push(`- **Cited URLs:** ${bestProof.ownCitedUrls.join(', ')}`);
    }
  }

  if (summary.topOwnCitedUrls.length > 0) {
    lines.push('');
    lines.push('## Top Cited Own URLs');
    lines.push('');
    lines.push('| URL | Citations | Engines |');
    lines.push('| --- | ---: | --- |');
    for (const u of summary.topOwnCitedUrls.slice(0, 10)) {
      lines.push(`| ${u.url} | ${u.count} | ${u.engines.join(', ')} |`);
    }
  }

  if (audit.topCompetitors.length > 0) {
    lines.push('');
    lines.push('## Top Displacing Competitors (Top-2 Slots)');
    lines.push('');
    lines.push('| Competitor | Top-2 Appearances |');
    lines.push('| --- | ---: |');
    for (const c of audit.topCompetitors) {
      lines.push(`| ${c.name} | ${c.count} |`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

export function renderHtmlReport(audit: AiCitationAudit): string {
  const { summary } = audit;
  const bandInfo = classifyAiVisibilityBand({
    citedPct: summary.urlCitedPct,
    top2Pct: summary.consolidatedTop2Pct,
  });
  const nextMove = deriveNextAiMove(audit);

  const engineRows = audit.perEngine
    .filter((e) => e.execTotal > 0)
    .map(
      (e) => `<tr>
        <td><code>${escapeHtml(e.engine)}</code></td>
        <td>${e.execTotal}</td>
        <td>${e.execTop1}</td>
        <td>${e.top2Pct}%</td>
        <td>${e.mentionedPct}%</td>
        <td>${e.urlCitedPct}%</td>
      </tr>`,
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>AEO Citation Benchmark: ${escapeHtml(audit.brandName)}</title>
  <style>
    body { font-family: Inter, system-ui, sans-serif; max-width: 960px; margin: 40px auto; padding: 0 20px; color: #0f172a; background: #f8fafc; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; margin-bottom: 20px; }
    .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
    .kpi { background: #f1f5f9; border-radius: 8px; padding: 12px; }
    .kpi .val { font-size: 24px; font-weight: 700; }
    .kpi .lbl { font-size: 12px; color: #475569; text-transform: uppercase; }
    table { width: 100%; border-collapse: collapse; }
    th, td { text-align: left; padding: 10px; border-bottom: 1px solid #e2e8f0; font-size: 14px; }
    th { font-size: 12px; text-transform: uppercase; color: #475569; }
    code { background: #f1f5f9; padding: 2px 6px; border-radius: 4px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>AEO Citation Benchmark: ${escapeHtml(audit.brandName)}</h1>
    <p>Wave: <code>${escapeHtml(audit.wave)}</code> | Band: <code>${escapeHtml(bandInfo.band)}</code> | Badge: <code>${escapeHtml(bandInfo.badge)}</code></p>
    <div class="kpis">
      <div class="kpi"><div class="lbl">Brand Mentioned</div><div class="val">${summary.brandMentionedPct}%</div></div>
      <div class="kpi"><div class="lbl">URL Cited</div><div class="val">${summary.urlCitedPct}%</div></div>
      <div class="kpi"><div class="lbl">Top-2 Recommended</div><div class="val">${summary.consolidatedTop2Pct}%</div></div>
      <div class="kpi"><div class="lbl">#1 Rankings</div><div class="val">${summary.aiTop1Exec}</div></div>
    </div>
  </div>
  <div class="card">
    <h2>Per-Engine Matrix</h2>
    <table>
      <thead><tr><th>Engine</th><th>Execs</th><th>#1 Wins</th><th>Top-2 %</th><th>Mentioned %</th><th>URL Cited %</th></tr></thead>
      <tbody>${engineRows}</tbody>
    </table>
  </div>
  ${
    nextMove
      ? `<div class="card"><h2>Next Recommended Move</h2><p><code>${escapeHtml(nextMove.kind)}</code>: Citation-to-recommendation gap is <strong>${nextMove.gapPct} pp</strong> (${nextMove.citationPct}% cited vs ${nextMove.top2Pct}% Top-2). Focus engine: <code>${escapeHtml(nextMove.weakestEngine || 'n/a')}</code>.</p></div>`
      : ''
  }
</body>
</html>`;
}
