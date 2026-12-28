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

/** Render a minimal Quiet SVG price distribution histogram with a national-average marker. */
export function canesBoxHistogramMarkup(distribution, {
  width = 720,
  readoutTarget = 'histogram',
} = {}) {
  const buckets = Array.isArray(distribution?.buckets) ? distribution.buckets : [];
  if (!buckets.length || !distribution?.sampleCount) {
    return '<p class="canes-box-empty">No verified store prices have been collected yet.</p>';
  }
  const safeWidth = Math.max(280, Math.round(Number(width) || 720));
  const height = Math.max(190, Math.min(250, Math.round(safeWidth * 0.34)));
  const padLeft = 44;
  const padRight = 20;
  const padTop = 28;
  const padBottom = 40;
  const plotW = Math.max(1, safeWidth - padLeft - padRight);
  const plotH = Math.max(1, height - padTop - padBottom);
  const baselineY = padTop + plotH;
  const maxCount = Math.max(1, ...buckets.map(bucket => Number(bucket.count || 0)));
  const barStep = plotW / buckets.length;
  const barGap = Math.min(8, Math.max(2, barStep * 0.16));
  const barWidth = Math.max(4, barStep - barGap);
  const rangeMin = buckets[0].min;
  const rangeMax = buckets.at(-1).upperExclusive;
  const rangeSpan = Math.max(0.01, rangeMax - rangeMin);

  const midTick = Math.ceil(maxCount / 2);
  const yTicks = [...new Set([0, midTick, maxCount])].map(value => {
    const y = baselineY - (value / maxCount) * plotH;
    return `
      <g class="canes-box-chart-grid">
        <line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${safeWidth - padRight}" y2="${y.toFixed(1)}"></line>
        <text x="${padLeft - 8}" y="${(y + 4).toFixed(1)}">${sanitize(value)}</text>
      </g>`;
  }).join('');

  const bars = buckets.map((bucket, index) => {
    const count = Number(bucket.count || 0);
    const x = padLeft + index * barStep + barGap / 2;
    const barHeight = count > 0 ? Math.max(3, (count / maxCount) * plotH) : 0;
    const y = baselineY - barHeight;
    const noun = count === 1 ? 'store' : 'stores';
    const detail = `${bucket.label}: ${count} ${noun} (${Number(bucket.sharePercent || 0).toFixed(1)}%)`;
    return `
      <g class="canes-box-histogram-bar" tabindex="0" role="button" aria-label="${sanitize(`${bucket.label}: ${count} ${noun}`)}" data-readout-target="${sanitize(readoutTarget)}" data-detail="${sanitize(detail)}">
        <rect class="canes-box-histogram-hit" x="${x.toFixed(1)}" y="${padTop}" width="${barWidth.toFixed(1)}" height="${plotH.toFixed(1)}"></rect>
        ${count > 0 ? `<rect class="canes-box-histogram-rect" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${barHeight.toFixed(1)}" rx="1"></rect>` : ''}
      </g>`;
  }).join('');

  const minLabelGapPx = 62;
  const xLabels = [];
  for (let i = 0; i < buckets.length; i += 1) {
    const centerX = padLeft + i * barStep + barStep / 2;
    const isLast = i === buckets.length - 1;
    const text = formatUsd(buckets[i].min);
    if (xLabels.length === 0) {
      xLabels.push({ x: centerX, text });
    } else if (isLast) {
      if (centerX - xLabels.at(-1).x < minLabelGapPx && xLabels.length > 1) {
        xLabels.pop();
      }
      if (centerX - xLabels.at(-1).x >= minLabelGapPx) {
        xLabels.push({ x: centerX, text });
      }
    } else if (centerX - xLabels.at(-1).x >= minLabelGapPx) {
      xLabels.push({ x: centerX, text });
    }
  }
  const xLabelMarkup = xLabels.map(label => `
    <text class="canes-box-chart-xlabel" x="${label.x.toFixed(1)}" y="${height - 12}">${sanitize(label.text)}</text>`).join('');

  const avg = distribution.nationalAverage;
  let avgMarkerMarkup = '';
  if (avg != null && Number.isFinite(Number(avg))) {
    const clampedAvg = Math.max(rangeMin, Math.min(rangeMax, Number(avg)));
    const avgX = padLeft + ((clampedAvg - rangeMin) / rangeSpan) * plotW;
    const avgLabelAnchor = avgX > safeWidth - padRight - 72 ? 'end' : 'start';
    const avgLabelX = avgLabelAnchor === 'end' ? avgX - 6 : avgX + 6;
    avgMarkerMarkup = `
      <g class="canes-box-histogram-avg">
        <line x1="${avgX.toFixed(1)}" y1="${padTop - 4}" x2="${avgX.toFixed(1)}" y2="${baselineY.toFixed(1)}"></line>
        <text x="${avgLabelX.toFixed(1)}" y="${padTop - 10}" text-anchor="${avgLabelAnchor}">${sanitize(`Avg ${formatUsd(avg)}`)}</text>
      </g>`;
  }

  return `<svg viewBox="0 0 ${safeWidth} ${height}" role="img" aria-label="Distribution of verified Box Combo store prices">
    ${yTicks}
    <line class="canes-box-chart-axis" x1="${padLeft}" y1="${baselineY.toFixed(1)}" x2="${safeWidth - padRight}" y2="${baselineY.toFixed(1)}"></line>
    ${bars}
    ${avgMarkerMarkup}
    ${xLabelMarkup}
  </svg>`;
}
