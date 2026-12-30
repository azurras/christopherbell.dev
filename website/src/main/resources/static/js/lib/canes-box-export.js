import {
  canesBoxMonthlyYearOverYear,
  computeChartScale,
  escapeCsvCell,
  formatChartDateLabel,
  formatSignedPercent,
  formatUsd,
  normalizeMetroName,
  regionForMetro,
} from './canes-box-analytics.js';

/** Frozen metadata describing the flagship Raising Cane's Box Index series. */
export const CANES_INDEX_SERIES_META = Object.freeze({
  id: 'raising-canes-box-combo',
  title: "Raising Cane's Box Index",
  shortTitle: 'Box Index',
  itemName: 'Box Combo',
  currency: 'USD',
  taxBasis: 'pre-tax',
  cadence: 'weekly',
  regionScheme: 'U.S. Census Regions',
  benchmarkLabel: 'BLS Food Away From Home CPI (CUSR0000SEFV)',
  sourcePath: 'christopherbell.dev/canes-box-tracker',
  apiHistoryPath: '/api/canes-box-tracker/2026-06-04/history',
  apiNearbyZipPath: '/api/canes-box-tracker/2026-06-04/nearby/zip/{zipCode}',
});

const DISPLAY_FONT_FAMILY = "Georgia, 'Times New Roman', serif";
const UI_FONT_FAMILY = "'Segoe UI', system-ui, -apple-system, sans-serif";
const HISTORICAL_CSV_HEADER = Object.freeze([
  'week_start_date',
  'national_average_usd',
  'national_verified_metros',
  'national_total_metros',
  'metro_name',
  'state',
  'region',
  'restaurant_name',
  'restaurant_ref',
  'price_usd',
  'min_price_usd',
  'max_price_usd',
  'sample_count',
  'quality_status',
  'source_name',
  'collected_on',
]);

const PUBLICATION_THEMES = Object.freeze({
  dark: Object.freeze({
    bg: '#1c211f',
    surface: '#222825',
    ink: '#edeadf',
    inkSecondary: '#b5b8ad',
    border: '#444a43',
    borderStrong: '#797e73',
    accent: '#e58c6f',
    accentSoft: 'rgba(229, 140, 111, 0.14)',
    warning: '#d7a95f',
    dotStroke: '#1c211f',
  }),
  light: Object.freeze({
    bg: '#f8f7f1',
    surface: '#fbfaf5',
    ink: '#272b25',
    inkSecondary: '#686b60',
    border: '#d9d9ce',
    borderStrong: '#97988c',
    accent: '#ae442c',
    accentSoft: 'rgba(174, 68, 44, 0.10)',
    warning: '#8f641c',
    dotStroke: '#f8f7f1',
  }),
});

/** Escape XML special characters for safe SVG text nodes and attributes. */
export function escapeXmlText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function resolvePublicationTheme(themeName) {
  return themeName === 'light' ? PUBLICATION_THEMES.light : PUBLICATION_THEMES.dark;
}

function pricedPointsFrom(series) {
  if (!Array.isArray(series)) {
    return [];
  }
  return series.filter(point => point?.weekStartDate && point?.averagePrice != null
    && Number.isFinite(Number(point.averagePrice)));
}

function svgLinePathFor(points, scale) {
  return points
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${scale.xForDate(point.weekStartDate).toFixed(1)} ${scale.yForPrice(point.averagePrice).toFixed(1)}`)
    .join(' ');
}

function buildLegendItemsMarkup(items, palette, startX, baselineY) {
  let cursorX = startX;
  const parts = [];
  for (const item of items) {
    const dashAttr = item.dasharray ? ` stroke-dasharray="${item.dasharray}"` : '';
    parts.push(
      `<line x1="${cursorX}" y1="${baselineY - 4}" x2="${cursorX + 20}" y2="${baselineY - 4}" stroke="${item.color}" stroke-width="2.5"${dashAttr} />`,
      `<text x="${cursorX + 28}" y="${baselineY}" fill="${palette.inkSecondary}" font-family="${UI_FONT_FAMILY}" font-size="14">${escapeXmlText(item.label)}</text>`,
    );
    cursorX += 46 + Math.max(70, item.label.length * 8.2);
  }
  return parts.join('\n  ');
}

/**
 * Build a standalone theme-aware publication SVG (default 1200x675) with embedded
 * system fonts, zero external fetches, XML-escaped text, and subtle attribution.
 */
export function buildPublicationChartSvg({
  title = CANES_INDEX_SERIES_META.title,
  subtitle = 'Weekly pre-tax Box Combo prices',
  weeks = [],
  overlayWeeks = [],
  overlayLabel = 'National avg',
  compareWeeks = [],
  compareLabel = '',
  cpiWeeks = [],
  cpiLabel = 'US Food CPI (ref)',
  primaryLabel = '',
  latestValueText = '',
  yoyText = '',
  weekStartDate = '',
  valueMode = 'usd',
  theme = 'dark',
  width = 1200,
  height = 675,
  seriesMeta = CANES_INDEX_SERIES_META,
} = {}) {
  const safeWidth = Math.max(480, Math.round(Number(width) || 1200));
  const safeHeight = Math.max(320, Math.round(Number(height) || 675));
  const palette = resolvePublicationTheme(theme);
  const padOuter = 56;
  const plotLeft = padOuter + 56;
  const plotRight = safeWidth - padOuter;
  const plotTop = 186;
  const plotBottom = safeHeight - 98;
  const plotWidth = Math.max(120, plotRight - plotLeft);
  const plotHeight = Math.max(120, plotBottom - plotTop);

  const primaryPoints = pricedPointsFrom(weeks);
  const overlayPoints = pricedPointsFrom(overlayWeeks);
  const comparePoints = pricedPointsFrom(compareWeeks);
  const cpiPoints = pricedPointsFrom(cpiWeeks);

  const resolvedWeek = weekStartDate
    || primaryPoints.at(-1)?.weekStartDate
    || '';
  const footerText = resolvedWeek
    ? `Source: ${seriesMeta.sourcePath} · Weekly pre-tax ${seriesMeta.itemName} index · Week of ${resolvedWeek}`
    : `Source: ${seriesMeta.sourcePath} · Weekly pre-tax ${seriesMeta.itemName} index · No weekly data`;

  const displayLatest = latestValueText
    || (primaryPoints.length
      ? (valueMode === 'pct'
        ? formatSignedPercent(primaryPoints.at(-1).averagePrice)
        : formatUsd(primaryPoints.at(-1).averagePrice))
      : 'No data');

  const headerMarkup = [
    `<rect x="0" y="0" width="${safeWidth}" height="${safeHeight}" fill="${palette.bg}" />`,
    `<line x1="${padOuter}" y1="36" x2="${safeWidth - padOuter}" y2="36" stroke="${palette.accent}" stroke-width="2" />`,
    `<text x="${padOuter}" y="82" fill="${palette.ink}" font-family="${DISPLAY_FONT_FAMILY}" font-size="38" font-weight="400" letter-spacing="-0.8">${escapeXmlText(title)}</text>`,
    `<text x="${padOuter}" y="112" fill="${palette.inkSecondary}" font-family="${UI_FONT_FAMILY}" font-size="16">${escapeXmlText(subtitle)}</text>`,
    `<text x="${safeWidth - padOuter}" y="84" text-anchor="end" fill="${palette.ink}" font-family="${DISPLAY_FONT_FAMILY}" font-size="40" font-weight="400">${escapeXmlText(displayLatest)}</text>`,
    yoyText
      ? `<text x="${safeWidth - padOuter}" y="112" text-anchor="end" fill="${palette.accent}" font-family="${UI_FONT_FAMILY}" font-size="15" font-weight="500">${escapeXmlText(yoyText)}</text>`
      : '',
    `<line x1="${padOuter}" y1="134" x2="${safeWidth - padOuter}" y2="134" stroke="${palette.border}" stroke-width="1" />`,
  ].filter(Boolean).join('\n  ');

  const footerMarkup = [
    `<line x1="${padOuter}" y1="${safeHeight - 62}" x2="${safeWidth - padOuter}" y2="${safeHeight - 62}" stroke="${palette.border}" stroke-width="1" />`,
    `<text x="${padOuter}" y="${safeHeight - 34}" fill="${palette.inkSecondary}" font-family="${UI_FONT_FAMILY}" font-size="13">${escapeXmlText(footerText)}</text>`,
    cpiPoints.length > 1
      ? `<text x="${safeWidth - padOuter}" y="${safeHeight - 34}" text-anchor="end" fill="${palette.inkSecondary}" font-family="${UI_FONT_FAMILY}" font-size="12">${escapeXmlText('CPI: BLS CUSR0000SEFV, rebased 0.0%')}</text>`
      : '',
  ].filter(Boolean).join('\n  ');

  if (!primaryPoints.length) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${safeWidth}" height="${safeHeight}" viewBox="0 0 ${safeWidth} ${safeHeight}" role="img" aria-label="${escapeXmlText(title)}">
  ${headerMarkup}
  <rect x="${padOuter}" y="${plotTop}" width="${safeWidth - padOuter * 2}" height="${plotHeight}" fill="${palette.surface}" stroke="${palette.border}" stroke-width="1" />
  <text x="${safeWidth / 2}" y="${plotTop + plotHeight / 2 + 6}" text-anchor="middle" fill="${palette.inkSecondary}" font-family="${UI_FONT_FAMILY}" font-size="18">${escapeXmlText('No weekly prices have been collected yet.')}</text>
  ${footerMarkup}
</svg>`;
  }

  const scale = computeChartScale([primaryPoints, overlayPoints, comparePoints, cpiPoints], {
    valueMode,
    width: plotWidth + 112,
    height: plotHeight + 68,
    padLeft: 80,
    padRight: 32,
    padTop: 20,
    padBottom: 48,
  });
  // Shift computed scale directly into the outer SVG coordinate system.
  const chartOffsetX = plotLeft - 80;
  const chartOffsetY = plotTop - 20;
  const shiftedScale = {
    xForDate: date => scale.xForDate(date) + chartOffsetX,
    yForPrice: value => scale.yForPrice(value) + chartOffsetY,
  };
  const axisBottomY = scale.padTop + scale.plotH + chartOffsetY;
  const formatTick = value => (valueMode === 'pct' ? formatSignedPercent(value) : formatUsd(value));

  const gridMarkup = scale.ticks.map(tick => {
    const tickY = tick.y + chartOffsetY;
    return [
      `<line x1="${plotLeft}" y1="${tickY.toFixed(1)}" x2="${plotRight}" y2="${tickY.toFixed(1)}" stroke="${palette.border}" stroke-width="1" />`,
      `<text x="${plotLeft - 14}" y="${(tickY + 5).toFixed(1)}" text-anchor="end" fill="${palette.inkSecondary}" font-family="${UI_FONT_FAMILY}" font-size="14">${escapeXmlText(formatTick(tick.value))}</text>`,
    ].join('\n  ');
  }).join('\n  ');

  const zeroLineMarkup = valueMode === 'pct' && scale.min < 0 && scale.max > 0
    ? `<line x1="${plotLeft}" y1="${shiftedScale.yForPrice(0).toFixed(1)}" x2="${plotRight}" y2="${shiftedScale.yForPrice(0).toFixed(1)}" stroke="${palette.borderStrong}" stroke-width="1.25" stroke-dasharray="4 4" />`
    : '';

  const xLabelsMarkup = scale.xLabels.map(item => {
    const labelX = item.x + chartOffsetX;
    const text = item.label || formatChartDateLabel(item.date, scale.spansYears);
    return `<text x="${labelX.toFixed(1)}" y="${(axisBottomY + 28).toFixed(1)}" text-anchor="middle" fill="${palette.inkSecondary}" font-family="${UI_FONT_FAMILY}" font-size="14">${escapeXmlText(text)}</text>`;
  }).join('\n  ');

  const primaryPath = svgLinePathFor(primaryPoints, shiftedScale);
  const firstX = shiftedScale.xForDate(primaryPoints[0].weekStartDate).toFixed(1);
  const lastX = shiftedScale.xForDate(primaryPoints.at(-1).weekStartDate).toFixed(1);
  const areaMarkup = primaryPoints.length > 1 && valueMode !== 'pct'
    ? `<path d="${primaryPath} L ${lastX} ${axisBottomY.toFixed(1)} L ${firstX} ${axisBottomY.toFixed(1)} Z" fill="${palette.accentSoft}" />`
    : '';
  const overlayMarkup = overlayPoints.length > 1
    ? `<path d="${svgLinePathFor(overlayPoints, shiftedScale)}" fill="none" stroke="${palette.inkSecondary}" stroke-width="2" stroke-dasharray="6 5" />`
    : '';
  const compareMarkup = comparePoints.length > 1
    ? `<path d="${svgLinePathFor(comparePoints, shiftedScale)}" fill="none" stroke="${palette.warning}" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" />`
    : '';
  const cpiMarkup = cpiPoints.length > 1
    ? `<path d="${svgLinePathFor(cpiPoints, shiftedScale)}" fill="none" stroke="${palette.inkSecondary}" stroke-width="2" stroke-dasharray="2 5" />`
    : '';
  const primaryLineMarkup = primaryPoints.length > 1
    ? `<path d="${primaryPath}" fill="none" stroke="${palette.ink}" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round" />`
    : '';

  const dotsMarkup = primaryPoints.map((point, index) => {
    const cx = shiftedScale.xForDate(point.weekStartDate).toFixed(1);
    const cy = shiftedScale.yForPrice(point.averagePrice).toFixed(1);
    const isLast = index === primaryPoints.length - 1;
    return `<circle cx="${cx}" cy="${cy}" r="${isLast ? 5.5 : 3.75}" fill="${isLast ? palette.accent : palette.ink}" stroke="${palette.dotStroke}" stroke-width="2" />`;
  }).join('\n  ');

  const legendItems = [{
    label: primaryLabel || (valueMode === 'pct' ? 'Box Index (%)' : seriesMeta.shortTitle),
    color: palette.ink,
    dasharray: '',
  }];
  if (overlayPoints.length > 1) {
    legendItems.push({ label: overlayLabel, color: palette.inkSecondary, dasharray: '6 5' });
  }
  if (comparePoints.length > 1 && compareLabel) {
    legendItems.push({ label: compareLabel, color: palette.warning, dasharray: '' });
  }
  if (cpiPoints.length > 1) {
    legendItems.push({ label: cpiLabel, color: palette.inkSecondary, dasharray: '2 5' });
  }
  const legendMarkup = buildLegendItemsMarkup(legendItems, palette, padOuter, 162);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${safeWidth}" height="${safeHeight}" viewBox="0 0 ${safeWidth} ${safeHeight}" role="img" aria-label="${escapeXmlText(title)}">
  ${headerMarkup}
  ${legendMarkup}
  ${gridMarkup}
  ${zeroLineMarkup}
  <line x1="${plotLeft}" y1="${axisBottomY.toFixed(1)}" x2="${plotRight}" y2="${axisBottomY.toFixed(1)}" stroke="${palette.borderStrong}" stroke-width="1" />
  ${areaMarkup}
  ${overlayMarkup}
  ${compareMarkup}
  ${cpiMarkup}
  ${primaryLineMarkup}
  ${dotsMarkup}
  ${xLabelsMarkup}
  ${footerMarkup}
</svg>`;
}

function loadImageFromObjectUrl(objectUrl, createImage) {
  return new Promise((resolve, reject) => {
    const image = createImage();
    image.onload = () => resolve(image);
    image.onerror = event => reject(new Error('Could not decode SVG markup into an image.', { cause: event }));
    image.src = objectUrl;
  });
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(blob => {
        if (!blob) {
          reject(new Error('Canvas PNG export returned an empty blob.'));
          return;
        }
        resolve(blob);
      }, 'image/png');
    } catch (error) {
      reject(new Error('Canvas PNG export failed (possible taint or security restriction).', { cause: error }));
    }
  });
}

/**
 * Render standalone SVG markup to a 2x HiDPI PNG Blob via HTML5 canvas.
 * Always revokes the temporary object URL in finally.
 */
export async function exportSvgToPngBlob(svgMarkup, width = 1200, height = 675, {
  scale = 2,
  BlobClass = globalThis.Blob,
  createObjectURL = url => globalThis.URL.createObjectURL(url),
  revokeObjectURL = url => globalThis.URL.revokeObjectURL(url),
  createImage = () => new globalThis.Image(),
  createCanvas = () => globalThis.document.createElement('canvas'),
} = {}) {
  if (typeof svgMarkup !== 'string' || !svgMarkup.includes('<svg')) {
    throw new Error('SVG markup must be a non-empty string containing an <svg> element.');
  }
  if (/<foreignObject\b|<script\b|\b(?:xlink:)?href\s*=|@import\b|\burl\s*\(/i.test(svgMarkup)) {
    throw new Error('SVG markup contains disallowed canvas-unsafe elements.');
  }
  const safeWidth = Number(width);
  const safeHeight = Number(height);
  const safeScale = Number(scale);
  if (!Number.isFinite(safeWidth) || safeWidth <= 0 || !Number.isFinite(safeHeight) || safeHeight <= 0) {
    throw new RangeError('PNG export width and height must be positive finite numbers.');
  }
  if (!Number.isFinite(safeScale) || safeScale <= 0) {
    throw new RangeError('PNG export scale must be a positive finite number.');
  }
  if (typeof BlobClass !== 'function') {
    throw new Error('Blob constructor is unavailable for PNG export.');
  }

  const svgBlob = new BlobClass([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  let objectUrl = '';
  try {
    objectUrl = createObjectURL(svgBlob);
    if (!objectUrl) {
      throw new Error('Could not create an object URL for the SVG image.');
    }
    const image = await loadImageFromObjectUrl(objectUrl, createImage);
    const canvas = createCanvas();
    const targetWidth = Math.round(safeWidth * safeScale);
    const targetHeight = Math.round(safeHeight * safeScale);
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Could not acquire a 2D canvas context for PNG export.');
    }
    context.drawImage(image, 0, 0, targetWidth, targetHeight);
    return await canvasToPngBlob(canvas);
  } finally {
    if (objectUrl) {
      revokeObjectURL(objectUrl);
    }
  }
}

function normalizedMetroRowsForExport(week, metroFilterKey) {
  const rows = Array.isArray(week?.metroPrices) ? week.metroPrices : [];
  if (!metroFilterKey) {
    return rows;
  }
  return rows.filter(row => normalizeMetroName(row?.metroName) === metroFilterKey);
}

/**
 * Build a full historical weekly CSV (16 columns, RFC 4180 + formula-safe).
 * Supports filtering to one metro via `{ metroName }`.
 */
export function buildCanesBoxHistoricalCsv(weeks, { metroName = '' } = {}) {
  const safeWeeks = Array.isArray(weeks) ? weeks : [];
  const metroFilterKey = String(metroName ?? '').trim() ? normalizeMetroName(metroName) : '';
  const lines = [HISTORICAL_CSV_HEADER.join(',')];

  for (const week of safeWeeks) {
    const matchedRows = normalizedMetroRowsForExport(week, metroFilterKey);
    const nationalAvg = week?.averagePrice != null && Number.isFinite(Number(week.averagePrice))
      ? Number(week.averagePrice)
      : '';
    const nationalVerified = week?.verifiedMetroCount != null && Number.isFinite(Number(week.verifiedMetroCount))
      ? Number(week.verifiedMetroCount)
      : '';
    const nationalTotal = week?.totalMetroCount != null && Number.isFinite(Number(week.totalMetroCount))
      ? Number(week.totalMetroCount)
      : '';

    for (const row of matchedRows) {
      const sampleCount = Number(row?.sampleCount || (row?.price != null ? 1 : 0));
      lines.push([
        escapeCsvCell(week?.weekStartDate ?? ''),
        escapeCsvCell(nationalAvg),
        escapeCsvCell(nationalVerified),
        escapeCsvCell(nationalTotal),
        escapeCsvCell(row?.metroName ?? ''),
        escapeCsvCell(row?.state ?? ''),
        escapeCsvCell(regionForMetro(row)),
        escapeCsvCell(row?.restaurantName || row?.address || row?.restaurantRef || ''),
        escapeCsvCell(row?.restaurantRef ?? ''),
        row?.price != null && Number.isFinite(Number(row.price)) ? escapeCsvCell(Number(row.price)) : '',
        row?.minPrice != null && Number.isFinite(Number(row.minPrice)) ? escapeCsvCell(Number(row.minPrice)) : '',
        row?.maxPrice != null && Number.isFinite(Number(row.maxPrice)) ? escapeCsvCell(Number(row.maxPrice)) : '',
        escapeCsvCell(sampleCount),
        escapeCsvCell(row?.qualityStatus ?? ''),
        escapeCsvCell(row?.sourceName ?? ''),
        escapeCsvCell(row?.collectedOn || row?.sourceFetchedOn || week?.collectedOn || ''),
      ].join(','));
    }
  }
  return lines.join('\n');
}

function filterWeekForMetro(week, metroFilterKey) {
  if (!metroFilterKey) {
    return week;
  }
  const matchedRows = normalizedMetroRowsForExport(week, metroFilterKey);
  return {
    ...week,
    metroPrices: matchedRows,
  };
}

/** Build a pretty-printed structured JSON dataset for historical index exports. */
export function buildCanesBoxHistoricalJson(history, {
  metroName = '',
  generatedAt = new Date().toISOString(),
} = {}) {
  const safeHistory = history && typeof history === 'object' ? history : { latest: null, weeks: [] };
  const rawWeeks = Array.isArray(safeHistory.weeks) ? safeHistory.weeks : [];
  const trimmedMetro = String(metroName ?? '').trim();
  const metroFilterKey = trimmedMetro ? normalizeMetroName(trimmedMetro) : '';

  const filteredWeeks = metroFilterKey
    ? rawWeeks
      .map(week => filterWeekForMetro(week, metroFilterKey))
      .filter(week => week.metroPrices.length > 0)
    : rawWeeks;

  const filteredLatest = safeHistory.latest
    ? (metroFilterKey
      ? (() => {
        const scopedLatest = filterWeekForMetro(safeHistory.latest, metroFilterKey);
        return scopedLatest.metroPrices.length > 0 ? scopedLatest : null;
      })()
      : safeHistory.latest)
    : null;

  const yoyInputWeeks = metroFilterKey
    ? filteredWeeks
      .filter(week => week.metroPrices[0]?.price != null && Number.isFinite(Number(week.metroPrices[0].price)))
      .map(week => ({ weekStartDate: week.weekStartDate, averagePrice: Number(week.metroPrices[0].price) }))
    : rawWeeks;
  const monthlyYearOverYear = canesBoxMonthlyYearOverYear(yoyInputWeeks);
  const latestScopedRow = metroFilterKey ? filteredLatest?.metroPrices?.[0] ?? null : null;
  const dataset = {
    schemaVersion: '1.0',
    generatedAt,
    series: CANES_INDEX_SERIES_META,
    filters: {
      metroName: trimmedMetro || null,
    },
    summary: {
      weekCount: filteredWeeks.length,
      latestWeekStartDate: filteredLatest?.weekStartDate ?? null,
      latestAveragePrice: metroFilterKey
        ? (latestScopedRow?.price ?? null)
        : (filteredLatest?.averagePrice ?? null),
      verifiedMetroCount: metroFilterKey
        ? (latestScopedRow ? (latestScopedRow.qualityStatus === 'VERIFIED' ? 1 : 0) : null)
        : (filteredLatest?.verifiedMetroCount ?? null),
      totalMetroCount: metroFilterKey
        ? (latestScopedRow ? 1 : null)
        : (filteredLatest?.totalMetroCount ?? null),
      monthlyYearOverYear,
    },
    latest: filteredLatest,
    weeks: filteredWeeks,
  };
  return JSON.stringify(dataset, null, 2);
}

/** Build a scholarly plain-text citation for the current Box Index snapshot. */
export function buildCanesBoxCitationText(latest, url = '') {
  const trimmedUrl = String(url ?? '').trim();
  const urlSuffix = trimmedUrl ? ` ${trimmedUrl}` : '';
  if (!latest) {
    return `${CANES_INDEX_SERIES_META.title} (No weekly data yet). Weekly ${CANES_INDEX_SERIES_META.taxBasis} ${CANES_INDEX_SERIES_META.itemName} price index. christopherbell.dev.${urlSuffix}`;
  }
  const weekDate = latest.weekStartDate || 'unknown';
  const verifiedCount = latest.verifiedMetroCount ?? 0;
  const averageLabel = formatUsd(latest.averagePrice);
  return `${CANES_INDEX_SERIES_META.title} (Week of ${weekDate}). Weekly ${CANES_INDEX_SERIES_META.taxBasis} ${CANES_INDEX_SERIES_META.itemName} price index (${verifiedCount} verified metros, avg ${averageLabel}). christopherbell.dev.${urlSuffix}`;
}

const DEFAULT_PUBLIC_ORIGIN = 'https://www.christopherbell.dev';

function normalizePublicOrigin(rawOrigin) {
  const trimmed = String(rawOrigin ?? '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+$/i.test(trimmed)) {
    return DEFAULT_PUBLIC_ORIGIN;
  }
  return trimmed;
}

function sanitizeBadgeMetroLabel(rawMetro) {
  return String(rawMetro ?? '')
    .replace(/[\u0000-\u001F\u007F-\u009F]+/g, ' ')
    .trim()
    .replace(/\s{2,}/g, ' ');
}

function escapeMarkdownAltText(text) {
  return String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

/**
 * Build linked Markdown for the embeddable Raising Cane's Box Index SVG badge.
 * Strips control characters, encodes `?metro=`, and escapes backslashes and brackets in alt text.
 */
export function buildCanesBoxBadgeMarkdown({
  metroName = '',
  origin = DEFAULT_PUBLIC_ORIGIN,
} = {}) {
  const baseOrigin = normalizePublicOrigin(origin);
  const cleanMetro = sanitizeBadgeMetroLabel(metroName);
  if (!cleanMetro) {
    return `[![${CANES_INDEX_SERIES_META.title}](${baseOrigin}/canes-box-tracker/badge.svg)](${baseOrigin}/canes-box-tracker)`;
  }
  const encodedMetro = encodeURIComponent(cleanMetro);
  const escapedAlt = escapeMarkdownAltText(cleanMetro);
  return `[![${CANES_INDEX_SERIES_META.title} · ${escapedAlt}](${baseOrigin}/canes-box-tracker/badge.svg?metro=${encodedMetro})](${baseOrigin}/canes-box-tracker?metro=${encodedMetro})`;
}
