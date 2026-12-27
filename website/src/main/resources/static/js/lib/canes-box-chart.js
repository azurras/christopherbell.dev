import {
  computeChartScale,
  formatChartDateLabel,
  formatSignedPercent,
  formatSignedUsd,
  formatUsd,
} from './canes-box-analytics.js';
import { sanitize } from './util.js';

/** Build normalized symmetric SVG chart points for weekly price history. */
export function canesBoxChartPoints(weeks, width = 720, height = 260, padding = 34) {
  const pricedWeeks = (weeks || []).filter(week => week.averagePrice != null);
  if (pricedWeeks.length === 0) {
    return [];
  }
  const prices = pricedWeeks.map(week => Number(week.averagePrice));
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const span = max - min || 1;
  return pricedWeeks.map((week, index) => {
    const x = pricedWeeks.length === 1
      ? width / 2
      : padding + (index * (width - padding * 2)) / (pricedWeeks.length - 1);
    const y = height - padding - ((Number(week.averagePrice) - min) * (height - padding * 2)) / span;
    return { ...week, x, y };
  });
}

function linePathFor(points, scale) {
  return points
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${scale.xForDate(point.weekStartDate).toFixed(1)} ${scale.yForPrice(point.averagePrice).toFixed(1)}`)
    .join(' ');
}

function formatPointDetail(point, index, primary, valueMode) {
  if (valueMode === 'pct') {
    const pctText = formatSignedPercent(point.averagePrice);
    const rawText = point.rawPrice != null ? formatUsd(point.rawPrice) : '';
    const baseText = point.basePrice != null ? ` vs ${formatUsd(point.basePrice)} base` : '';
    return `${point.weekStartDate}: ${pctText}${rawText ? ` (${rawText}${baseText})` : ''}`;
  }
  const prev = index > 0 ? Number(primary[index - 1].averagePrice) : null;
  const curr = Number(point.averagePrice);
  const delta = prev !== null ? `${formatSignedUsd(curr - prev)} WoW` : 'First week';
  const metros = point.successfulMetroCount != null && point.totalMetroCount != null
    ? ` · ${point.successfulMetroCount}/${point.totalMetroCount} metros`
    : '';
  return `${point.weekStartDate}: ${formatUsd(curr)} (${delta}${metros})`;
}

/** Render an interactive inline SVG chart with time-scaled axes, gridlines, area wash, and overlays. */
export function canesBoxChartMarkup(weeks, label = 'Weekly average Box Combo price', {
  overlayWeeks = [],
  overlayLabel = 'National avg',
  compareWeeks = [],
  compareLabel = '',
  cpiWeeks = [],
  cpiLabel = 'US Food CPI (ref)',
  primaryLabel = '',
  readoutTarget = 'national',
  valueMode = 'usd',
  width = 720,
} = {}) {
  const primary = (weeks || []).filter(week => week?.averagePrice != null && week?.weekStartDate);
  const overlay = (overlayWeeks || []).filter(week => week?.averagePrice != null && week?.weekStartDate);
  const compare = (compareWeeks || []).filter(week => week?.averagePrice != null && week?.weekStartDate);
  const cpi = (cpiWeeks || []).filter(week => week?.averagePrice != null && week?.weekStartDate);
  if (!primary.length) {
    return '<p class="canes-box-empty">No weekly prices have been collected yet.</p>';
  }
  const scale = computeChartScale([primary, overlay, compare, cpi], {
    valueMode,
    width,
    height: Math.max(208, Math.round(width * 0.43)),
    padLeft: 68,
    padRight: 32,
  });
  if (!scale) {
    return '<p class="canes-box-empty">No weekly prices have been collected yet.</p>';
  }
  const formatTick = value => (valueMode === 'pct' ? formatSignedPercent(value) : formatUsd(value));
  const baselineY = scale.padTop + scale.plotH;
  const gridLines = scale.ticks.map(tick => `
    <g class="canes-box-chart-grid">
      <line x1="${scale.padLeft}" y1="${tick.y.toFixed(1)}" x2="${scale.width - scale.padRight}" y2="${tick.y.toFixed(1)}"></line>
      <text x="${scale.padLeft - 8}" y="${(tick.y + 4).toFixed(1)}">${sanitize(formatTick(tick.value))}</text>
    </g>`).join('');
  const zeroLine = valueMode === 'pct' && scale.min < 0 && scale.max > 0
    ? `<line class="canes-box-chart-zero" x1="${scale.padLeft}" y1="${scale.yForPrice(0).toFixed(1)}" x2="${scale.width - scale.padRight}" y2="${scale.yForPrice(0).toFixed(1)}"></line>`
    : '';
  const xLabels = scale.xLabels.map(item => `
    <text class="canes-box-chart-xlabel" x="${item.x.toFixed(1)}" y="${scale.height - 12}">${sanitize(item.label || formatChartDateLabel(item.date, scale.spansYears))}</text>`).join('');

  const primaryPath = linePathFor(primary, scale);
  const firstX = scale.xForDate(primary[0].weekStartDate).toFixed(1);
  const lastX = scale.xForDate(primary[primary.length - 1].weekStartDate).toFixed(1);
  const areaPath = primary.length > 1 && valueMode !== 'pct'
    ? `${primaryPath} L ${lastX} ${baselineY.toFixed(1)} L ${firstX} ${baselineY.toFixed(1)} Z`
    : '';
  const overlayPath = overlay.length > 1
    ? `<path class="canes-box-chart-baseline" d="${linePathFor(overlay, scale)}"></path>`
    : '';
  const comparePath = compare.length > 1
    ? `<path class="canes-box-chart-compare" d="${linePathFor(compare, scale)}"></path>`
    : '';
  const cpiPath = cpi.length > 1
    ? `<path class="canes-box-chart-cpi" d="${linePathFor(cpi, scale)}"></path>`
    : '';

  const dots = primary.map((point, index) => {
    const cx = scale.xForDate(point.weekStartDate).toFixed(1);
    const cy = scale.yForPrice(point.averagePrice).toFixed(1);
    const detail = formatPointDetail(point, index, primary, valueMode);
    return `
      <g class="canes-box-chart-point" tabindex="0" role="button" aria-label="${sanitize(detail)}" data-readout-target="${sanitize(readoutTarget)}" data-detail="${sanitize(detail)}">
        <circle class="canes-box-chart-hit" cx="${cx}" cy="${cy}" r="14"></circle>
        <circle class="canes-box-chart-dot" cx="${cx}" cy="${cy}" r="3.5"></circle>
      </g>`;
  }).join('');

  const legendItems = [];
  if (primaryLabel || overlay.length || compare.length || cpi.length) {
    legendItems.push(`<span class="canes-box-legend-item"><span class="canes-box-legend-swatch is-primary"></span>${sanitize(primaryLabel || 'Index')}</span>`);
  }
  if (overlay.length > 1) {
    legendItems.push(`<span class="canes-box-legend-item"><span class="canes-box-legend-swatch is-baseline"></span>${sanitize(overlayLabel)}</span>`);
  }
  if (compare.length > 1 && compareLabel) {
    legendItems.push(`<span class="canes-box-legend-item"><span class="canes-box-legend-swatch is-compare"></span>${sanitize(compareLabel)}</span>`);
  }
  if (cpi.length > 1) {
    legendItems.push(`<span class="canes-box-legend-item"><span class="canes-box-legend-swatch is-cpi"></span>${sanitize(cpiLabel)}</span>`);
  }
  const legendMarkup = legendItems.length ? `<div class="canes-box-chart-legend">${legendItems.join('')}</div>` : '';
  const footnote = cpi.length > 1
    ? '<p class="canes-box-chart-footnote">US Food CPI benchmark: BLS Food Away From Home (CUSR0000SEFV), rebased to 0.0% at first visible week.</p>'
    : '';

  return `${legendMarkup}<svg viewBox="0 0 ${scale.width} ${scale.height}" role="img" aria-label="${sanitize(label)}">
    ${gridLines}
    ${zeroLine}
    <line class="canes-box-chart-axis" x1="${scale.padLeft}" y1="${baselineY.toFixed(1)}" x2="${scale.width - scale.padRight}" y2="${baselineY.toFixed(1)}"></line>
    ${areaPath ? `<path class="canes-box-chart-area" d="${areaPath}"></path>` : ''}
    ${overlayPath}
    ${comparePath}
    ${cpiPath}
    ${primary.length > 1 ? `<path class="canes-box-chart-line" d="${primaryPath}"></path>` : ''}
    <g class="canes-box-chart-points">${dots}</g>
    ${xLabels}
  </svg>${footnote}`;
}
