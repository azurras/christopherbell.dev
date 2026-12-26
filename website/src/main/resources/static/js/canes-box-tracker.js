import { API } from './lib/api.js';
import { renderAlert } from './lib/status-message.js';
import { fetchJson, sanitize } from './lib/util.js';
import {
  buildCanesBoxCsv,
  buildUsFoodCpiSeries,
  canesBoxIntraMetroSpreads,
  canesBoxMarketSummary,
  canesBoxPriceMovers,
  compareLocalBoxPrice,
  computeChartScale,
  filterWeeksByRange,
  formatChartDateLabel,
  isVerifiedMetroPrice,
  rebaseWeeksToPercentChange,
  safeStoreHttpUrl,
  sortAndFilterMetroRows,
} from './lib/canes-box-analytics.js';

export {
  buildCanesBoxCsv,
  buildUsFoodCpiSeries,
  canesBoxIntraMetroSpreads,
  canesBoxMarketSummary,
  canesBoxPriceMovers,
  compareLocalBoxPrice,
  computeChartScale,
  filterWeeksByRange,
  formatChartDateLabel,
  isVerifiedMetroPrice,
  rebaseWeeksToPercentChange,
  sortAndFilterMetroRows,
};

const hasDocument = typeof document !== 'undefined';
const DAY_IN_MS = 24 * 60 * 60 * 1000;
const CENTRAL_DATE_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const CANES_OFFICIAL_GRAPHQL_URL = 'https://gateway.raisingcanes.com/v2/api/v1';
const CANES_OFFICIAL_HEADERS = [
  ['Accept', 'application/json'],
  ['Content-Type', 'application/json'],
  ['Origin', 'https://order.raisingcanes.com'],
  ['Referer', 'https://order.raisingcanes.com/'],
  ['User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Safari/537.36'],
  ['olo-platform', 'web'],
  ['nomnom-platform', 'web'],
  ['platform', 'web'],
  ['app-version', 'prod'],
];

const latestPrice = hasDocument ? document.getElementById('canesBoxLatestPrice') : null;
const latestWeek = hasDocument ? document.getElementById('canesBoxLatestWeek') : null;
const metroCount = hasDocument ? document.getElementById('canesBoxMetroCount') : null;
const verifiedCount = hasDocument ? document.getElementById('canesBoxVerifiedCount') : null;
const provisionalCount = hasDocument ? document.getElementById('canesBoxProvisionalCount') : null;
const excludedCount = hasDocument ? document.getElementById('canesBoxExcludedCount') : null;
const monthIndexNumber = hasDocument ? document.getElementById('canesBoxMonthIndexNumber') : null;
const monthIndexContext = hasDocument ? document.getElementById('canesBoxMonthIndexContext') : null;
const yearIndexNumber = hasDocument ? document.getElementById('canesBoxYearIndexNumber') : null;
const yearIndexContext = hasDocument ? document.getElementById('canesBoxYearIndexContext') : null;
const marketSummaryEl = hasDocument ? document.getElementById('canesBoxMarketSummary') : null;
const alertBox = hasDocument ? document.getElementById('canesBoxAlert') : null;
const chart = hasDocument ? document.getElementById('canesBoxChart') : null;
const DEFAULT_NATIONAL_READOUT = 'Hover or focus a point on the chart for weekly details.';
const DEFAULT_METRO_READOUT = 'Hover or focus a point for weekly details.';
const chartTooltip = hasDocument ? document.getElementById('canesBoxChartTooltip') : null;
const rangeGroup = hasDocument ? document.querySelector('.canes-box-range-pills') : null;
const modeGroup = hasDocument ? document.querySelector('.canes-box-mode-pills') : null;
const cpiToggleBtn = hasDocument ? document.getElementById('canesBoxCpiToggle') : null;
const insightsEl = hasDocument ? document.getElementById('canesBoxInsights') : null;
const moversEl = hasDocument ? document.getElementById('canesBoxMovers') : null;
const spreadsEl = hasDocument ? document.getElementById('canesBoxSpreads') : null;
const shareBtn = hasDocument ? document.getElementById('canesBoxShareBtn') : null;
const localPriceInput = hasDocument ? document.getElementById('canesLocalPriceInput') : null;
const localPriceClear = hasDocument ? document.getElementById('canesLocalPriceClear') : null;
const localPriceResult = hasDocument ? document.getElementById('canesLocalPriceResult') : null;
const zipForm = hasDocument ? document.getElementById('canesZipForm') : null;
const zipInput = hasDocument ? document.getElementById('canesZipInput') : null;
const zipLookupBtn = hasDocument ? document.getElementById('canesZipLookupBtn') : null;
const zipStatus = hasDocument ? document.getElementById('canesZipStatus') : null;
const zipStores = hasDocument ? document.getElementById('canesZipStores') : null;
const compareSelect = hasDocument ? document.getElementById('canesBoxCompareSelect') : null;
const metroTrendPanel = hasDocument ? document.getElementById('canesBoxMetroTrendPanel') : null;
const metroSearchInput = hasDocument ? document.getElementById('canesBoxMetroSearch') : null;
const metroSortSelect = hasDocument ? document.getElementById('canesBoxMetroSort') : null;
const exportCsvBtn = hasDocument ? document.getElementById('canesBoxExportCsvBtn') : null;
const metroRows = hasDocument ? document.getElementById('canesBoxMetroRows') : null;

let currentHistory = { latest: null, weeks: [] };
let selectedMetroName = '';
let compareMetroName = '';
let activeRange = 'all';
let chartMode = 'usd';
let showCpiOverlay = false;
let tableQuery = '';
let tableSort = 'metro';

/** Format a USD price or return a readable empty state. */
export function formatUsd(amountInDollars) {
  if (amountInDollars == null || Number.isNaN(Number(amountInDollars))) {
    return 'No data';
  }
  return `$${Number(amountInDollars).toFixed(2)}`;
}

function formatSignedUsd(delta) {
  if (delta == null || Number.isNaN(Number(delta))) {
    return '-';
  }
  const value = Number(delta);
  if (Math.abs(value) < 0.005) {
    return '$0.00';
  }
  return `${value > 0 ? '+' : '-'}$${Math.abs(value).toFixed(2)}`;
}

/** Calculate percent movement between the latest two priced weekly averages. */
export function canesBoxIndexTrend(weeks) {
  const pricedWeeks = (weeks || []).filter(week => week.averagePrice != null);
  if (pricedWeeks.length < 2) {
    return null;
  }
  const previous = Number(pricedWeeks[pricedWeeks.length - 2].averagePrice);
  const latest = Number(pricedWeeks[pricedWeeks.length - 1].averagePrice);
  if (!previous || Number.isNaN(previous) || Number.isNaN(latest)) {
    return null;
  }
  const percent = ((latest - previous) / previous) * 100;
  return {
    percent: Math.round(percent * 10) / 10,
    direction: percent > 0 ? 'higher' : percent < 0 ? 'lower' : 'flat',
  };
}

function parsedWeekDate(weekStartDate) {
  const parts = String(weekStartDate || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return null;
  }
  return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
}

function targetDateMonthsBefore(date, monthsBack) {
  const target = new Date(date.getTime());
  target.setUTCMonth(target.getUTCMonth() - monthsBack);
  return target;
}

function pricedWeeksByDate(weeks) {
  return (weeks || [])
    .map(week => ({ ...week, priceDate: parsedWeekDate(week.weekStartDate) }))
    .filter(week => week.averagePrice != null && week.priceDate)
    .sort((left, right) => left.priceDate - right.priceDate);
}

function maxComparisonDistanceDays(monthsBack) {
  return monthsBack >= 12 ? 35 : 10;
}

/** Calculate percent movement from latest priced week to the closest historical period week. */
export function canesBoxPeriodTrend(weeks, monthsBack) {
  const pricedWeeks = pricedWeeksByDate(weeks);
  if (pricedWeeks.length < 2) {
    return null;
  }
  const latest = pricedWeeks[pricedWeeks.length - 1];
  const targetDate = targetDateMonthsBefore(latest.priceDate, monthsBack);
  const candidates = pricedWeeks.filter(week => week.priceDate < latest.priceDate);
  if (!candidates.length) {
    return null;
  }
  const closest = candidates
    .map(week => ({ week, distance: Math.abs(week.priceDate - targetDate) }))
    .sort((left, right) => left.distance - right.distance || right.week.priceDate - left.week.priceDate)[0];
  if (closest.distance > maxComparisonDistanceDays(monthsBack) * DAY_IN_MS) {
    return null;
  }
  const comparison = closest.week;
  const previous = Number(comparison.averagePrice);
  const current = Number(latest.averagePrice);
  if (!previous || Number.isNaN(previous) || Number.isNaN(current)) {
    return null;
  }
  const percent = ((current - previous) / previous) * 100;
  return {
    percent: Math.round(percent * 10) / 10,
    direction: percent > 0 ? 'higher' : percent < 0 ? 'lower' : 'flat',
    latestWeekStartDate: latest.weekStartDate,
    comparisonWeekStartDate: comparison.weekStartDate,
    latestPrice: current,
    comparisonPrice: previous,
  };
}

/** Calculate both public index periods from weekly history. */
export function canesBoxPeriodTrends(weeks) {
  return {
    monthOverMonth: canesBoxPeriodTrend(weeks, 1),
    yearOverYear: canesBoxPeriodTrend(weeks, 12),
  };
}

/** Format the visible index percentage. */
export function formatIndexTrend(trend) {
  if (!trend) {
    return 'No trend yet';
  }
  if (trend.percent > 0) {
    return `+${trend.percent.toFixed(1)}%`;
  }
  return `${trend.percent.toFixed(1)}%`;
}

/** Format source quality for public table rows. */
export function formatQualityStatus(status) {
  if (!status) {
    return '-';
  }
  const normalized = String(status).toLowerCase();
  return `${normalized.charAt(0).toUpperCase()}${normalized.slice(1)}`;
}

/** Format the latest collection timestamp as a stable date-only label. */
export function formatCollectedDate(collectedOn) {
  if (!collectedOn) {
    return '-';
  }
  const text = String(collectedOn);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return text;
  }
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) {
    return '-';
  }
  const parts = CENTRAL_DATE_FORMATTER.formatToParts(date)
    .reduce((result, part) => ({ ...result, [part.type]: part.value }), {});
  if (!parts.year || !parts.month || !parts.day) {
    return '-';
  }
  return `${parts.year}-${parts.month}-${parts.day}`;
}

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

function formatSignedPercent(value) {
  if (value == null || !Number.isFinite(Number(value))) {
    return '-';
  }
  const num = Number(value);
  if (Math.abs(num) < 0.005) {
    return '0.0%';
  }
  return `${num > 0 ? '+' : ''}${num.toFixed(1)}%`;
}

/** Render an interactive inline SVG chart with time-scaled axes, gridlines, area fill, and overlays. */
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
} = {}) {
  const primary = (weeks || []).filter(week => week?.averagePrice != null && week?.weekStartDate);
  const overlay = (overlayWeeks || []).filter(week => week?.averagePrice != null && week?.weekStartDate);
  const compare = (compareWeeks || []).filter(week => week?.averagePrice != null && week?.weekStartDate);
  const cpi = (cpiWeeks || []).filter(week => week?.averagePrice != null && week?.weekStartDate);
  if (!primary.length) {
    return '<p class="canes-box-empty">No weekly prices have been collected yet.</p>';
  }
  const scale = computeChartScale([primary, overlay, compare, cpi], { valueMode });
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
    let detail;
    if (valueMode === 'pct') {
      const pctText = formatSignedPercent(point.averagePrice);
      const rawText = point.rawPrice != null ? formatUsd(point.rawPrice) : '';
      const baseText = point.basePrice != null ? ` vs ${formatUsd(point.basePrice)} base` : '';
      detail = `${point.weekStartDate}: ${pctText}${rawText ? ` (${rawText}${baseText})` : ''}`;
    } else {
      const prev = index > 0 ? Number(primary[index - 1].averagePrice) : null;
      const curr = Number(point.averagePrice);
      const delta = prev !== null ? `${formatSignedUsd(curr - prev)} WoW` : 'First week';
      const metros = point.successfulMetroCount != null && point.totalMetroCount != null
        ? ` · ${point.successfulMetroCount}/${point.totalMetroCount} metros`
        : '';
      detail = `${point.weekStartDate}: ${formatUsd(curr)} (${delta}${metros})`;
    }
    return `
      <g class="canes-box-chart-point" tabindex="0" role="button" aria-label="${sanitize(detail)}" data-readout-target="${sanitize(readoutTarget)}" data-detail="${sanitize(detail)}">
        <circle class="canes-box-chart-hit" cx="${cx}" cy="${cy}" r="14"></circle>
        <circle class="canes-box-chart-dot" cx="${cx}" cy="${cy}" r="4.5"></circle>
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

function showAlert(message) {
  renderAlert(alertBox, message);
}

/** Bind official curl copying and report Clipboard API failures in the page alert region. */
export function bindCanesBoxCurlCopyControl({
  panel,
  clipboard = globalThis.navigator?.clipboard,
  showAlertFn = showAlert,
  setTimeoutFn = setTimeout,
}) {
  if (!panel || typeof showAlertFn !== 'function' || typeof setTimeoutFn !== 'function') {
    return false;
  }
  panel.addEventListener('click', async event => {
    const button = event.target.closest?.('.canes-box-copy-curl');
    if (!button) {
      return;
    }
    const code = panel.querySelector('.canes-box-official-curl code')?.textContent;
    if (!code) {
      return;
    }
    if (typeof clipboard?.writeText !== 'function') {
      showAlertFn('Could not copy the official API curl request.');
      return;
    }
    const originalText = button.textContent;
    try {
      await clipboard.writeText(code);
      button.textContent = 'Copied';
      setTimeoutFn(() => {
        button.textContent = originalText;
      }, 1600);
    } catch (_) {
      showAlertFn('Could not copy the official API curl request.');
    }
  });
  return true;
}

function renderLatest(latest) {
  if (latestPrice) {
    latestPrice.textContent = formatUsd(latest?.averagePrice);
  }
  if (latestWeek) {
    latestWeek.textContent = latest?.weekStartDate || '-';
  }
  if (metroCount) {
    metroCount.textContent = latest ? `${latest.successfulMetroCount}/${latest.totalMetroCount}` : '-';
  }
  if (verifiedCount) {
    verifiedCount.textContent = latest?.verifiedMetroCount ?? '-';
  }
  if (provisionalCount) {
    provisionalCount.textContent = latest?.provisionalMetroCount ?? '-';
  }
  if (excludedCount) {
    excludedCount.textContent = latest?.excludedMetroCount ?? '-';
  }
}

function renderMarketSummary(latest, weeks) {
  if (!marketSummaryEl) {
    return;
  }
  const summary = canesBoxMarketSummary(latest, weeks);
  const cheapBtn = summary.cheapest
    ? `<button type="button" class="canes-box-metro-button" data-jump-metro="${sanitize(summary.cheapest.metroName)}">${sanitize(summary.cheapest.metroName)}</button><span class="canes-box-kpi-sub">${sanitize(formatUsd(summary.cheapest.price))}</span>`
    : '<span class="canes-box-kpi-sub">No data</span>';
  const highBtn = summary.priciest
    ? `<button type="button" class="canes-box-metro-button" data-jump-metro="${sanitize(summary.priciest.metroName)}">${sanitize(summary.priciest.metroName)}</button><span class="canes-box-kpi-sub">${sanitize(formatUsd(summary.priciest.price))}</span>`
    : '<span class="canes-box-kpi-sub">No data</span>';
  const rangeText = summary.allTimeLow && summary.allTimeHigh
    ? `${formatUsd(summary.allTimeLow.price)}–${formatUsd(summary.allTimeHigh.price)}`
    : '-';
  const streakText = summary.streak
    ? `${summary.streak.weeks}w ${summary.streak.direction}`
    : '-';
  marketSummaryEl.innerHTML = `
    <div class="canes-box-kpi-card">
      <p class="profile-label">Cheapest</p>
      ${cheapBtn}
    </div>
    <div class="canes-box-kpi-card">
      <p class="profile-label">Priciest</p>
      ${highBtn}
    </div>
    <div class="canes-box-kpi-card">
      <p class="profile-label">Spread / Median</p>
      <strong>${sanitize(summary.spread != null ? formatUsd(summary.spread) : '-')}</strong>
      <span class="canes-box-kpi-sub">Median ${sanitize(summary.median != null ? formatUsd(summary.median) : '-')}</span>
    </div>
    <div class="canes-box-kpi-card">
      <p class="profile-label">All-time range</p>
      <strong>${sanitize(rangeText)}</strong>
      <span class="canes-box-kpi-sub">Streak: ${sanitize(streakText)} · ${sanitize(summary.totalSamples)} samples</span>
    </div>
  `;
}

function renderIndex(weeks) {
  const trends = canesBoxPeriodTrends(weeks);
  renderIndexMetric(
    monthIndexNumber,
    monthIndexContext,
    trends.monthOverMonth,
    'No MoM yet',
    'Needs a priced week near one month ago.');
  renderIndexMetric(
    yearIndexNumber,
    yearIndexContext,
    trends.yearOverYear,
    'No YoY yet',
    'Needs a priced week near one year ago.');
}

function renderIndexMetric(numberElement, contextElement, trend, emptyLabel, emptyContext) {
  if (!numberElement || !contextElement) {
    return;
  }
  numberElement.textContent = trend ? formatIndexTrend(trend) : emptyLabel;
  numberElement.classList.remove('canes-box-index-higher', 'canes-box-index-lower', 'canes-box-index-neutral');
  numberElement.classList.add(trend?.direction === 'higher'
    ? 'canes-box-index-higher'
    : trend?.direction === 'lower'
      ? 'canes-box-index-lower'
      : 'canes-box-index-neutral');
  contextElement.textContent = trend
    ? formatPeriodTrendContext(trend)
    : emptyContext;
}

export function formatPeriodTrendContext(trend) {
  if (!trend) {
    return '';
  }
  return `Latest priced week: ${trend.latestWeekStartDate}. Compared with week of ${trend.comparisonWeekStartDate}.`;
}

function normalizeMetroName(metroName) {
  return String(metroName ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function shellSingleQuote(shellArgument) {
  return "'" + String(shellArgument).replace(/'/g, "'\"'\"'") + "'";
}

function officialRestaurantQuery() {
  return 'query Restaurant($slug: String) { restaurant(slug: $slug) { id slug menu { categories { products { name cost } } } } }';
}

/** Build a reproducible official Cane's menu API request for the selected store. */
export function canesBoxOfficialApiCurl(row) {
  const slug = row?.restaurantRef;
  if (!slug) {
    return '';
  }
  const payload = JSON.stringify({
    query: officialRestaurantQuery(),
    variables: { slug },
    operationName: 'Restaurant',
  });
  return [
    `curl ${shellSingleQuote(CANES_OFFICIAL_GRAPHQL_URL)} \\`,
    ...CANES_OFFICIAL_HEADERS.map(([name, value]) => `  -H ${shellSingleQuote(`${name}: ${value}`)} \\`),
    `  --data-raw ${shellSingleQuote(payload)}`,
  ].join('\n');
}

function canesBoxOfficialCurlMarkup(row) {
  const curl = canesBoxOfficialApiCurl(row);
  if (!curl) {
    return '';
  }
  return `
    <details class="canes-box-curl-details">
      <summary>Verify with official API</summary>
      <section class="canes-box-official-curl" aria-label="Official API verification request">
        <div class="canes-box-official-curl-header">
          <div>
            <p class="profile-label">Official API</p>
            <h3>Verify with official API</h3>
          </div>
          <button type="button" class="btn btn-outline-secondary btn-sm canes-box-copy-curl">Copy curl</button>
        </div>
        <p>Fetch the official menu for the selected tracked store and check the Box Combo cost.</p>
        <pre><code>${sanitize(curl)}</code></pre>
      </section>
    </details>
  `;
}

function canesBoxStoreSamplesMarkup(latest) {
  const samples = Array.isArray(latest?.storeSamples) ? latest.storeSamples : [];
  if (!samples.length) {
    return '';
  }
  const rows = samples.map(sample => {
    const safeUrl = safeStoreHttpUrl(sample.sourceUrl);
    const nameHtml = safeUrl
      ? `<a href="${sanitize(safeUrl)}" target="_blank" rel="noopener noreferrer">${sanitize(sample.restaurantName || sample.restaurantRef || 'Store')}</a>`
      : sanitize(sample.restaurantName || sample.restaurantRef || 'Store');
    const dist = sample.distanceMiles != null && Number.isFinite(Number(sample.distanceMiles))
      ? `${Number(sample.distanceMiles).toFixed(1)} mi`
      : '';
    return `
      <li class="canes-box-sample-item">
        <div>
          <strong>${nameHtml}</strong>
          <span class="canes-box-kpi-sub">${sanitize([sample.address, dist].filter(Boolean).join(' · '))}</span>
        </div>
        <span class="canes-box-sample-price">${sanitize(formatUsd(sample.price))}</span>
      </li>`;
  }).join('');
  return `
    <div class="canes-box-samples">
      <p class="profile-label">Sampled stores (${sanitize(samples.length)})</p>
      <ul class="canes-box-sample-list">${rows}</ul>
    </div>
  `;
}

/** Build verified week-by-week trend data for one metro. */
export function canesBoxMetroTrend(weeks, metroName) {
  const requested = normalizeMetroName(metroName);
  const trendWeeks = (weeks || [])
    .map(week => {
      const row = (week.metroPrices || []).find(candidate =>
        normalizeMetroName(candidate.metroName) === requested);
      if (!isVerifiedMetroPrice(row)) {
        return null;
      }
      return {
        ...row,
        weekStartDate: week.weekStartDate,
        collectedOn: row.collectedOn || week.collectedOn,
        averagePrice: row.price,
      };
    })
    .filter(Boolean);
  return {
    metroName,
    latest: trendWeeks.length ? trendWeeks[trendWeeks.length - 1] : null,
    indexTrend: canesBoxIndexTrend(trendWeeks),
    periodTrends: canesBoxPeriodTrends(trendWeeks),
    weeks: trendWeeks,
  };
}

/** Render a focused metro trend panel using full history for MoM/YoY cards and visible weeks for chart. */
export function canesBoxMetroTrendMarkup(trend, {
  summaryTrend = null,
  nationalWeeks = [],
  compareTrend = null,
  cpiWeeks = [],
  valueMode = 'usd',
} = {}) {
  const cardTrend = summaryTrend || trend;
  if (!trend?.metroName && !cardTrend?.metroName) {
    return '<p class="canes-box-empty">Select a metro from the latest samples to see its weekly trend.</p>';
  }
  const metroName = trend?.metroName || cardTrend.metroName;
  if (!trend?.weeks?.length && !cardTrend?.weeks?.length) {
    return `<p class="canes-box-empty">No verified trend data is available for ${sanitize(metroName)} yet.</p>`;
  }
  const monthTrend = cardTrend?.periodTrends?.monthOverMonth;
  const yearTrend = cardTrend?.periodTrends?.yearOverYear;
  const latest = cardTrend?.latest || trend?.latest;
  const sampleRange = Number(latest?.sampleCount || 0) > 1 && latest?.minPrice != null && latest?.maxPrice != null
    ? ` (${latest.sampleCount} stores: ${formatUsd(latest.minPrice)}–${formatUsd(latest.maxPrice)})`
    : '';
  const chartMarkup = canesBoxChartMarkup(trend?.weeks || [], `Weekly ${metroName} Box Combo price`, {
    primaryLabel: metroName,
    overlayWeeks: nationalWeeks,
    overlayLabel: 'National avg',
    compareWeeks: compareTrend?.weeks || [],
    compareLabel: compareTrend?.metroName || '',
    cpiWeeks,
    readoutTarget: 'metro',
    valueMode,
  });
  return `
    <div class="canes-box-metro-trend-summary">
      <div>
        <p class="profile-label">Metro</p>
        <strong>${sanitize(metroName)}</strong>
      </div>
      <div>
        <p class="profile-label">Latest price</p>
        <strong>${sanitize(formatUsd(latest?.price))}</strong>
      </div>
      <div>
        <p class="profile-label">Latest week</p>
        <strong>${sanitize(latest?.weekStartDate || '-')}</strong>
      </div>
      <div>
        <p class="profile-label">Month over month</p>
        <strong class="${trendClass(monthTrend)}">${sanitize(monthTrend ? formatIndexTrend(monthTrend) : 'No MoM yet')}</strong>
      </div>
      <div>
        <p class="profile-label">Year over year</p>
        <strong class="${trendClass(yearTrend)}">${sanitize(yearTrend ? formatIndexTrend(yearTrend) : 'No YoY yet')}</strong>
      </div>
    </div>
    <p class="canes-box-metro-trend-store">${sanitize((latest?.restaurantName || latest?.address || latest?.restaurantRef || '') + sampleRange)}</p>
    <div id="canesBoxMetroChartReadout" class="canes-box-chart-readout" aria-live="polite">${sanitize(DEFAULT_METRO_READOUT)}</div>
    <div class="canes-box-chart canes-box-metro-chart">${chartMarkup}</div>
    ${canesBoxStoreSamplesMarkup(latest)}
    ${canesBoxOfficialCurlMarkup(latest)}
  `;
}

function trendClass(trend) {
  return trend?.direction === 'higher'
    ? 'canes-box-index-higher'
    : trend?.direction === 'lower'
      ? 'canes-box-index-lower'
      : 'canes-box-index-neutral';
}

/** Build latest per-metro table rows for the public tracker page. */
export function canesBoxMetroRowsMarkup(latest, selectedMetro = '', {
  query = '',
  sort = 'metro',
} = {}) {
  const sourceRows = latest?.metroPrices || [];
  if (sourceRows.length === 0) {
    return '<tr><td colspan="6">No metro samples have been collected yet.</td></tr>';
  }
  const avg = latest?.averagePrice != null ? Number(latest.averagePrice) : null;
  const rows = sortAndFilterMetroRows(sourceRows, { query, sort, averagePrice: avg });
  if (rows.length === 0) {
    return '<tr><td colspan="6">No metros matched your filter.</td></tr>';
  }
  const numericPrices = sourceRows
    .filter(row => row?.price != null && !Number.isNaN(Number(row.price)))
    .map(row => Number(row.price));
  const minP = numericPrices.length ? Math.min(...numericPrices) : 0;
  const maxP = numericPrices.length ? Math.max(...numericPrices) : 0;
  const span = maxP - minP || 1;

  return rows.map(row => {
    const priceNum = row.price != null && !Number.isNaN(Number(row.price)) ? Number(row.price) : null;
    const delta = avg !== null && priceNum !== null ? priceNum - avg : null;
    const deltaClass = delta == null || Math.abs(delta) < 0.005
      ? 'canes-box-index-neutral'
      : delta > 0 ? 'canes-box-index-higher' : 'canes-box-index-lower';
    const pct = priceNum !== null ? Math.max(8, Math.round(((priceNum - minP) / span) * 100)) : 0;
    const sampleSub = Number(row.sampleCount || 0) > 1 && row.minPrice != null && row.maxPrice != null
      ? `<span class="canes-box-sample-sub">${sanitize(row.sampleCount)} stores · ${sanitize(formatUsd(row.minPrice))}–${sanitize(formatUsd(row.maxPrice))}</span>`
      : '';
    return `
    <tr class="${normalizeMetroName(row.metroName) === normalizeMetroName(selectedMetro) ? 'canes-box-metro-row-selected' : ''}">
      <td>
        <button type="button" class="canes-box-metro-button" data-metro="${sanitize(row.metroName)}">
          ${sanitize(row.metroName)}
        </button>
        ${sampleSub}
      </td>
      <td>${sanitize(row.restaurantName || row.address || row.restaurantRef)}</td>
      <td>
        <span class="canes-box-price-cell">
          <span>${sanitize(formatUsd(row.price))}</span>
          ${priceNum !== null ? `<span class="canes-box-rank-bar" aria-hidden="true"><span style="width:${pct}%"></span></span>` : ''}
        </span>
      </td>
      <td class="${deltaClass}">${sanitize(delta != null ? formatSignedUsd(delta) : '-')}</td>
      <td>${sanitize(row.sourceName || '-')}</td>
      <td>${sanitize(formatCollectedDate(row.collectedOn || row.sourceFetchedOn))}</td>
    </tr>
  `;
  }).join('');
}

function syncMetroUrlParam(metroName) {
  if (!hasDocument || typeof window === 'undefined' || !window.history?.replaceState) {
    return;
  }
  const url = new URL(window.location.href);
  if (metroName) {
    url.searchParams.set('metro', metroName);
  } else {
    url.searchParams.delete('metro');
  }
  window.history.replaceState(null, '', url.toString());
}

function populateCompareOptions(latest) {
  if (!compareSelect) {
    return;
  }
  const metros = (latest?.metroPrices || [])
    .map(row => row?.metroName)
    .filter(name => name && normalizeMetroName(name) !== normalizeMetroName(selectedMetroName))
    .sort((a, b) => a.localeCompare(b));
  const options = ['<option value="">None</option>']
    .concat(metros.map(name => `<option value="${sanitize(name)}"${normalizeMetroName(name) === normalizeMetroName(compareMetroName) ? ' selected' : ''}>${sanitize(name)}</option>`));
  compareSelect.innerHTML = options.join('');
}

/** Render live nearby Raising Cane's store prices returned for a ZIP code. */
export function canesBoxZipResultMarkup(result) {
  const stores = Array.isArray(result?.stores) ? result.stores : [];
  if (!stores.length) {
    return '<p class="canes-box-empty">No orderable Raising Cane\'s stores were found near this ZIP code.</p>';
  }
  const cacheLabel = result?.cached ? ' · Cached' : '';
  const summary = result?.averagePrice != null
    ? `Avg ${formatUsd(result.averagePrice)} across ${stores.length} ${stores.length === 1 ? 'store' : 'stores'}${cacheLabel}`
    : `${stores.length} ${stores.length === 1 ? 'store' : 'stores'}${cacheLabel}`;
  const items = stores.map(store => {
    const safeUrl = safeStoreHttpUrl(store.sourceUrl);
    const nameHtml = safeUrl
      ? `<a href="${sanitize(safeUrl)}" target="_blank" rel="noopener noreferrer">${sanitize(store.restaurantName || store.restaurantRef || 'Store')}</a>`
      : sanitize(store.restaurantName || store.restaurantRef || 'Store');
    const dist = store.distanceMiles != null && Number.isFinite(Number(store.distanceMiles))
      ? `${Number(store.distanceMiles).toFixed(1)} mi`
      : '';
    return `
      <li class="canes-box-sample-item">
        <div>
          <strong>${nameHtml}</strong>
          <span class="canes-box-kpi-sub">${sanitize([store.address, dist].filter(Boolean).join(' · '))}</span>
        </div>
        <span class="canes-box-sample-price">${sanitize(formatUsd(store.price))}</span>
      </li>`;
  }).join('');
  return `
    <div class="canes-box-samples canes-box-zip-results">
      <p class="profile-label">ZIP ${sanitize(result?.zipCode || '')} · ${sanitize(summary)}</p>
      <ul class="canes-box-sample-list">${items}</ul>
    </div>
  `;
}

/** Pick the nearest returned store price (or average) for calculator auto-fill. */
export function preferredZipComparisonPrice(result) {
  const firstPrice = result?.stores?.[0]?.price;
  if (firstPrice != null && Number.isFinite(Number(firstPrice))) {
    return Number(firstPrice).toFixed(2);
  }
  if (result?.averagePrice != null && Number.isFinite(Number(result.averagePrice))) {
    return Number(result.averagePrice).toFixed(2);
  }
  return '';
}

function zipLookupErrorMessage(error) {
  if (error?.status === 400) {
    return 'Enter a valid 5-digit US ZIP code (or ZIP+4).';
  }
  if (error?.status === 404) {
    return 'No coordinates were found for that ZIP code.';
  }
  if (error?.status === 429) {
    return 'Too many ZIP lookups. Please wait a minute and try again.';
  }
  if (error?.status === 503) {
    return 'Live Raising Cane\'s lookup is temporarily unavailable.';
  }
  return error?.message || 'Live ZIP lookup failed.';
}

async function handleZipLookup(event) {
  event.preventDefault();
  if (!zipInput || !zipStatus || !zipStores) {
    return;
  }
  const raw = String(zipInput.value || '').trim();
  if (!/^\d{5}(-\d{4})?$/.test(raw)) {
    zipStatus.textContent = 'Enter a valid 5-digit US ZIP code (or ZIP+4).';
    zipStores.innerHTML = '';
    return;
  }
  zipStatus.textContent = 'Checking nearby Raising Cane\'s prices...';
  zipStores.innerHTML = '';
  if (zipLookupBtn) {
    zipLookupBtn.disabled = true;
  }
  try {
    const result = await fetchJson(API.canesBoxTracker.nearbyByZip(raw));
    zipStores.innerHTML = canesBoxZipResultMarkup(result);
    const fillPrice = preferredZipComparisonPrice(result);
    if (fillPrice && localPriceInput) {
      localPriceInput.value = fillPrice;
      renderLocalComparison();
      zipStatus.textContent = `Loaded live prices near ${result.zipCode}. Compared with nearest store (${formatUsd(fillPrice)}).`;
    } else {
      zipStatus.textContent = `Checked ${result.zipCode}.`;
    }
  } catch (error) {
    zipStatus.textContent = zipLookupErrorMessage(error);
    zipStores.innerHTML = '';
  } finally {
    if (zipLookupBtn) {
      zipLookupBtn.disabled = false;
    }
  }
}

function renderLocalComparison() {
  if (!localPriceResult || !localPriceInput) {
    return;
  }
  const raw = localPriceInput.value;
  if (!String(raw || '').trim()) {
    localPriceResult.textContent = 'Enter your local pre-tax Box Combo price to compare against the latest index.';
    return;
  }
  const comparison = compareLocalBoxPrice(raw, currentHistory.latest);
  if (!comparison) {
    localPriceResult.textContent = 'Enter a valid dollar amount (for example 13.49).';
    return;
  }
  const parts = [`Your price: ${formatUsd(comparison.price)}.`];
  if (comparison.deltaAvg != null) {
    const pct = comparison.deltaAvgPct != null ? ` (${comparison.deltaAvgPct > 0 ? '+' : ''}${comparison.deltaAvgPct.toFixed(1)}%)` : '';
    parts.push(`${formatSignedUsd(comparison.deltaAvg)}${pct} vs. national average.`);
  }
  if (comparison.rank != null && comparison.totalMetros > 0) {
    parts.push(`Ranks #${comparison.rank} cheapest of ${comparison.totalMetros} metros.`);
  }
  if (comparison.deltaCheapest != null && comparison.deltaPriciest != null) {
    parts.push(`${formatSignedUsd(comparison.deltaCheapest)} vs. cheapest · ${formatSignedUsd(comparison.deltaPriciest)} vs. priciest.`);
  }
  localPriceResult.textContent = parts.join(' ');
}

function resetChartReadouts() {
  if (chartTooltip) {
    chartTooltip.textContent = DEFAULT_NATIONAL_READOUT;
  }
  const metroReadout = hasDocument ? document.getElementById('canesBoxMetroChartReadout') : null;
  if (metroReadout) {
    metroReadout.textContent = DEFAULT_METRO_READOUT;
  }
}

function renderInsights(latest, weeks) {
  if (moversEl) {
    const result = canesBoxPriceMovers(weeks, { lookbackWeeks: 4, limit: 5 });
    if (!result.movers.length) {
      moversEl.innerHTML = '<p class="canes-box-empty">No verified metro price changes yet.</p>';
    } else {
      const items = result.movers.map(item => {
        const cls = item.delta > 0 ? 'canes-box-index-higher' : 'canes-box-index-lower';
        return `
          <li class="canes-box-insight-item">
            <div>
              <button type="button" class="canes-box-metro-button" data-jump-metro="${sanitize(item.metroName)}">${sanitize(item.metroName)}</button>
              <span class="canes-box-kpi-sub">${sanitize(`${formatUsd(item.previousPrice)} → ${formatUsd(item.currentPrice)} · ${result.windowLabel}`)}</span>
            </div>
            <span class="canes-box-sample-price ${cls}">${sanitize(`${formatSignedUsd(item.delta)} (${formatSignedPercent(item.percent)})`)}</span>
          </li>`;
      }).join('');
      moversEl.innerHTML = `<ul class="canes-box-insight-list">${items}</ul>`;
    }
  }
  if (spreadsEl) {
    const spreads = canesBoxIntraMetroSpreads(latest, { limit: 5 });
    if (!spreads.length) {
      spreadsEl.innerHTML = '<p class="canes-box-empty">No multi-store price gaps recorded yet.</p>';
    } else {
      const items = spreads.map(item => {
        const detail = item.cheapestStore && item.priciestStore
          ? `${item.sampleCount} stores · ${formatUsd(item.minPrice)} (${item.cheapestStore.restaurantName || item.cheapestStore.restaurantRef}) to ${formatUsd(item.maxPrice)} (${item.priciestStore.restaurantName || item.priciestStore.restaurantRef})`
          : `${item.sampleCount} stores · ${formatUsd(item.minPrice)}–${formatUsd(item.maxPrice)}`;
        return `
          <li class="canes-box-insight-item">
            <div>
              <button type="button" class="canes-box-metro-button" data-jump-metro="${sanitize(item.metroName)}">${sanitize(item.metroName)}</button>
              <span class="canes-box-kpi-sub">${sanitize(detail)}</span>
            </div>
            <span class="canes-box-sample-price">${sanitize(`${formatUsd(item.spread)} gap`)}</span>
          </li>`;
      }).join('');
      spreadsEl.innerHTML = `<ul class="canes-box-insight-list">${items}</ul>`;
    }
  }
}

function renderNationalChart() {
  if (!chart) {
    return;
  }
  const visibleWeeks = filterWeeksByRange(currentHistory.weeks || [], activeRange);
  const series = chartMode === 'pct' ? rebaseWeeksToPercentChange(visibleWeeks) : visibleWeeks;
  const cpiWeeks = chartMode === 'pct' && showCpiOverlay ? buildUsFoodCpiSeries(visibleWeeks) : [];
  chart.innerHTML = canesBoxChartMarkup(series, 'Weekly average Box Combo price', {
    primaryLabel: chartMode === 'pct' ? 'Box Index (%)' : 'National avg',
    cpiWeeks,
    readoutTarget: 'national',
    valueMode: chartMode,
  });
}

function renderMetroTrend() {
  if (!metroTrendPanel) {
    return;
  }
  const allWeeks = currentHistory.weeks || [];
  const visibleWeeks = filterWeeksByRange(allWeeks, activeRange);
  const fullTrend = canesBoxMetroTrend(allWeeks, selectedMetroName);
  const visibleTrend = canesBoxMetroTrend(visibleWeeks, selectedMetroName);
  const compareRaw = compareMetroName && normalizeMetroName(compareMetroName) !== normalizeMetroName(selectedMetroName)
    ? canesBoxMetroTrend(visibleWeeks, compareMetroName)
    : null;
  const chartTrend = chartMode === 'pct'
    ? { ...visibleTrend, weeks: rebaseWeeksToPercentChange(visibleTrend.weeks) }
    : visibleTrend;
  const chartNational = chartMode === 'pct' ? rebaseWeeksToPercentChange(visibleWeeks) : visibleWeeks;
  const chartCompare = compareRaw && chartMode === 'pct'
    ? { ...compareRaw, weeks: rebaseWeeksToPercentChange(compareRaw.weeks) }
    : compareRaw;
  const cpiWeeks = chartMode === 'pct' && showCpiOverlay ? buildUsFoodCpiSeries(visibleTrend.weeks) : [];
  metroTrendPanel.innerHTML = canesBoxMetroTrendMarkup(chartTrend, {
    summaryTrend: fullTrend,
    nationalWeeks: chartNational,
    compareTrend: chartCompare,
    cpiWeeks,
    valueMode: chartMode,
  });
  populateCompareOptions(currentHistory.latest);
}

function renderMetroRows(latest) {
  if (!metroRows) {
    return;
  }
  metroRows.innerHTML = canesBoxMetroRowsMarkup(latest, selectedMetroName, {
    query: tableQuery,
    sort: tableSort,
  });
}

function selectMetro(name, { updateUrl = true } = {}) {
  selectedMetroName = name || '';
  if (normalizeMetroName(compareMetroName) === normalizeMetroName(selectedMetroName)) {
    compareMetroName = '';
  }
  if (updateUrl) {
    syncMetroUrlParam(selectedMetroName);
  }
  renderMetroTrend();
  renderMetroRows(currentHistory.latest);
}

function renderHistory(history) {
  currentHistory = history || { latest: null, weeks: [] };
  const weeks = currentHistory.weeks || [];
  renderIndex(weeks);
  renderLatest(currentHistory.latest);
  renderMarketSummary(currentHistory.latest, weeks);
  renderInsights(currentHistory.latest, weeks);
  if (!selectedMetroName) {
    const requested = hasDocument && typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('metro')
      : '';
    const rows = currentHistory.latest?.metroPrices || [];
    const matched = requested
      ? rows.find(row => normalizeMetroName(row.metroName) === normalizeMetroName(requested))
      : null;
    const firstVerified = rows.find(isVerifiedMetroPrice) || rows[0] || null;
    selectedMetroName = matched?.metroName || firstVerified?.metroName || '';
  }
  renderNationalChart();
  renderMetroTrend();
  renderMetroRows(currentHistory.latest);
  renderLocalComparison();
}

async function loadHistory() {
  try {
    const history = await fetchJson(API.canesBoxTracker.history);
    renderHistory(history);
  } catch (historyFailure) {
    showAlert(historyFailure.message || 'Raising Canes Box Index history could not be loaded.');
    renderHistory({ latest: null, weeks: [] });
  }
}

function updateChartReadout(event) {
  const point = event.target.closest?.('.canes-box-chart-point');
  if (!point) {
    return;
  }
  const detail = point.getAttribute('data-detail');
  if (!detail) {
    return;
  }
  const target = point.getAttribute('data-readout-target') === 'metro'
    ? document.getElementById('canesBoxMetroChartReadout')
    : chartTooltip;
  if (target) {
    target.textContent = detail;
  }
}

function exportCsv() {
  if (!hasDocument) {
    return;
  }
  const csv = buildCanesBoxCsv(currentHistory);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'canes-box-index.csv';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

if (hasDocument) {
  loadHistory();
  metroRows?.addEventListener('click', event => {
    const button = event.target.closest?.('.canes-box-metro-button');
    if (button) {
      selectMetro(button.dataset.metro || '');
    }
  });
  marketSummaryEl?.addEventListener('click', event => {
    const button = event.target.closest?.('[data-jump-metro]');
    if (button) {
      selectMetro(button.dataset.jumpMetro || '');
      metroTrendPanel?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }
  });
  insightsEl?.addEventListener('click', event => {
    const button = event.target.closest?.('[data-jump-metro]');
    if (button) {
      selectMetro(button.dataset.jumpMetro || '');
      metroTrendPanel?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }
  });
  rangeGroup?.addEventListener('click', event => {
    const button = event.target.closest?.('.canes-box-range-btn');
    if (!button) {
      return;
    }
    activeRange = button.dataset.range || 'all';
    rangeGroup.querySelectorAll('.canes-box-range-btn').forEach(pill => {
      const selected = pill === button;
      pill.classList.toggle('is-active', selected);
      pill.setAttribute('aria-pressed', String(selected));
    });
    renderNationalChart();
    renderMetroTrend();
    resetChartReadouts();
  });
  modeGroup?.addEventListener('click', event => {
    const modeBtn = event.target.closest?.('.canes-box-mode-btn');
    if (modeBtn) {
      chartMode = modeBtn.dataset.mode === 'pct' ? 'pct' : 'usd';
      modeGroup.querySelectorAll('.canes-box-mode-btn').forEach(pill => {
        const selected = pill === modeBtn;
        pill.classList.toggle('is-active', selected);
        pill.setAttribute('aria-pressed', String(selected));
      });
      if (cpiToggleBtn) {
        cpiToggleBtn.classList.toggle('d-none', chartMode !== 'pct');
      }
      renderNationalChart();
      renderMetroTrend();
      resetChartReadouts();
      return;
    }
    const cpiBtn = event.target.closest?.('#canesBoxCpiToggle');
    if (cpiBtn) {
      showCpiOverlay = !showCpiOverlay;
      cpiBtn.classList.toggle('is-active', showCpiOverlay);
      cpiBtn.setAttribute('aria-pressed', String(showCpiOverlay));
      renderNationalChart();
      renderMetroTrend();
      resetChartReadouts();
    }
  });
  shareBtn?.addEventListener('click', async () => {
    const url = window.location.href;
    if (typeof navigator?.clipboard?.writeText !== 'function') {
      showAlert('Could not copy the share link.');
      return;
    }
    const original = shareBtn.textContent;
    try {
      await navigator.clipboard.writeText(url);
      shareBtn.textContent = 'Copied';
      setTimeout(() => {
        shareBtn.textContent = original;
      }, 1600);
    } catch (_) {
      showAlert('Could not copy the share link.');
    }
  });
  compareSelect?.addEventListener('change', () => {
    compareMetroName = compareSelect.value || '';
    renderMetroTrend();
  });
  metroSearchInput?.addEventListener('input', () => {
    tableQuery = metroSearchInput.value || '';
    renderMetroRows(currentHistory.latest);
  });
  metroSortSelect?.addEventListener('change', () => {
    tableSort = metroSortSelect.value || 'metro';
    renderMetroRows(currentHistory.latest);
  });
  localPriceInput?.addEventListener('input', renderLocalComparison);
  localPriceClear?.addEventListener('click', () => {
    if (localPriceInput) {
      localPriceInput.value = '';
    }
    renderLocalComparison();
  });
  zipForm?.addEventListener('submit', handleZipLookup);
  exportCsvBtn?.addEventListener('click', exportCsv);
  chart?.addEventListener('mouseover', updateChartReadout);
  chart?.addEventListener('focusin', updateChartReadout);
  metroTrendPanel?.addEventListener('mouseover', updateChartReadout);
  metroTrendPanel?.addEventListener('focusin', updateChartReadout);
  bindCanesBoxCurlCopyControl({ panel: metroTrendPanel });
}
