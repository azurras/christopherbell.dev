import { API } from './lib/api.js';
import { renderAlert } from './lib/status-message.js';
import { fetchJson } from './lib/util.js';
import {
  REGION_ORDER,
  US_CENSUS_REGION_BY_STATE,
  buildCanesBoxCsv,
  buildCanesBoxSummaryText,
  buildUsFoodCpiSeries,
  canesBoxIndexTrend,
  canesBoxIntraMetroSpreads,
  canesBoxMarketSummary,
  canesBoxMetroTrend,
  canesBoxPeriodTrend,
  canesBoxPeriodTrends,
  canesBoxPriceDistribution,
  canesBoxPriceMovers,
  canesBoxRegionalBreakdown,
  compareLocalBoxPrice,
  computeChartScale,
  filterWeeksByRange,
  formatChartDateLabel,
  formatSignedUsd,
  formatUsd,
  isVerifiedMetroPrice,
  normalizeMetroName,
  rebaseWeeksToPercentChange,
  regionForMetro,
  sortAndFilterMetroRows,
} from './lib/canes-box-analytics.js';
import {
  canesBoxChartMarkup,
  canesBoxChartPoints,
  canesBoxHistogramMarkup,
} from './lib/canes-box-chart.js';
import {
  DEFAULT_METRO_READOUT,
  canesBoxActiveRegionMarkup,
  canesBoxMarketSummaryMarkup,
  canesBoxMetroRowsMarkup,
  canesBoxMetroTrendMarkup,
  canesBoxMoversMarkup,
  canesBoxOfficialApiCurl,
  canesBoxRegionalBreakdownMarkup,
  canesBoxSpreadsMarkup,
  canesBoxZipResultMarkup,
  formatCollectedDate,
  formatIndexTrend,
  formatPeriodTrendContext,
  formatQualityStatus,
  preferredZipComparisonPrice,
} from './lib/canes-box-views.js';

export {
  REGION_ORDER,
  US_CENSUS_REGION_BY_STATE,
  buildCanesBoxCsv,
  buildCanesBoxSummaryText,
  buildUsFoodCpiSeries,
  canesBoxActiveRegionMarkup,
  canesBoxChartMarkup,
  canesBoxChartPoints,
  canesBoxHistogramMarkup,
  canesBoxIndexTrend,
  canesBoxIntraMetroSpreads,
  canesBoxMarketSummary,
  canesBoxMetroRowsMarkup,
  canesBoxMetroTrend,
  canesBoxMetroTrendMarkup,
  canesBoxOfficialApiCurl,
  canesBoxPeriodTrend,
  canesBoxPeriodTrends,
  canesBoxPriceDistribution,
  canesBoxPriceMovers,
  canesBoxRegionalBreakdown,
  canesBoxRegionalBreakdownMarkup,
  canesBoxZipResultMarkup,
  compareLocalBoxPrice,
  computeChartScale,
  filterWeeksByRange,
  formatChartDateLabel,
  formatCollectedDate,
  formatIndexTrend,
  formatPeriodTrendContext,
  formatQualityStatus,
  formatUsd,
  isVerifiedMetroPrice,
  preferredZipComparisonPrice,
  rebaseWeeksToPercentChange,
  regionForMetro,
  sortAndFilterMetroRows,
};

const hasDocument = typeof document !== 'undefined';
const DEFAULT_NATIONAL_READOUT = 'Hover or focus a point on the chart for weekly details.';
const DEFAULT_HISTOGRAM_READOUT = 'Hover or focus a bar for bucket details.';
const SHARE_BUTTON_LABEL = 'Copy link';
const SUMMARY_BUTTON_LABEL = 'Copy summary';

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
const chartTooltip = hasDocument ? document.getElementById('canesBoxChartTooltip') : null;
const rangeGroup = hasDocument ? document.querySelector('.canes-box-range-pills') : null;
const modeGroup = hasDocument ? document.querySelector('.canes-box-mode-pills') : null;
const cpiToggleBtn = hasDocument ? document.getElementById('canesBoxCpiToggle') : null;
const insightsEl = hasDocument ? document.getElementById('canesBoxInsights') : null;
const moversEl = hasDocument ? document.getElementById('canesBoxMovers') : null;
const spreadsEl = hasDocument ? document.getElementById('canesBoxSpreads') : null;
const shareBtn = hasDocument ? document.getElementById('canesBoxShareBtn') : null;
const summaryBtn = hasDocument ? document.getElementById('canesBoxSummaryBtn') : null;
const regionalGrid = hasDocument ? document.getElementById('canesBoxRegionalGrid') : null;
const activeRegionBar = hasDocument ? document.getElementById('canesBoxActiveRegionBar') : null;
const histogramEl = hasDocument ? document.getElementById('canesBoxHistogram') : null;
const histogramMeta = hasDocument ? document.getElementById('canesBoxHistogramMeta') : null;
const histogramReadout = hasDocument ? document.getElementById('canesBoxHistogramReadout') : null;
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
let selectedRegion = '';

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

function bindClipboardCopyButton({
  button,
  getText,
  errorMessage,
  clipboard = globalThis.navigator?.clipboard,
  showAlertFn = showAlert,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  baseLabel,
}) {
  if (!button || typeof showAlertFn !== 'function' || typeof setTimeoutFn !== 'function') {
    return false;
  }
  let resetTimerId = null;
  button.addEventListener('click', async () => {
    if (typeof clipboard?.writeText !== 'function') {
      showAlertFn(errorMessage);
      return;
    }
    try {
      await clipboard.writeText(getText());
      if (resetTimerId !== null && resetTimerId !== undefined && typeof clearTimeoutFn === 'function') {
        clearTimeoutFn(resetTimerId);
        resetTimerId = null;
      }
      button.textContent = 'Copied';
      resetTimerId = setTimeoutFn(() => {
        resetTimerId = null;
        button.textContent = baseLabel;
      }, 1600);
    } catch (_) {
      showAlertFn(errorMessage);
    }
  });
  return true;
}

/** Bind share-link copying with a fixed base label and timer cancellation for rapid clicks. */
export function bindCanesBoxShareControl({
  button,
  getUrl = () => (typeof window !== 'undefined' ? window.location.href : ''),
  clipboard = globalThis.navigator?.clipboard,
  showAlertFn = showAlert,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  baseLabel = SHARE_BUTTON_LABEL,
}) {
  return bindClipboardCopyButton({
    button,
    getText: getUrl,
    errorMessage: 'Could not copy the share link.',
    clipboard,
    showAlertFn,
    setTimeoutFn,
    clearTimeoutFn,
    baseLabel,
  });
}

/** Bind summary-snapshot copying with rapid-click timer cancellation. */
export function bindCanesBoxSummaryControl({
  button,
  getSummary = () => buildCanesBoxSummaryText(currentHistory, {
    url: typeof window !== 'undefined' ? window.location.href : '',
  }),
  clipboard = globalThis.navigator?.clipboard,
  showAlertFn = showAlert,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  baseLabel = SUMMARY_BUTTON_LABEL,
}) {
  return bindClipboardCopyButton({
    button,
    getText: getSummary,
    errorMessage: 'Could not copy the index summary.',
    clipboard,
    showAlertFn,
    setTimeoutFn,
    clearTimeoutFn,
    baseLabel,
  });
}

function renderLatest(latest) {
  if (latestPrice) {
    latestPrice.textContent = formatUsd(latest?.averagePrice);
  }
  if (latestWeek) {
    const weekStart = latest?.weekStartDate;
    latestWeek.textContent = weekStart ? `Week of ${weekStart}` : 'No weekly data';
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
  marketSummaryEl.innerHTML = canesBoxMarketSummaryMarkup(latest, weeks);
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
  compareSelect.replaceChildren();
  const noneOption = document.createElement('option');
  noneOption.value = '';
  noneOption.textContent = 'None';
  compareSelect.appendChild(noneOption);
  for (const name of metros) {
    const option = document.createElement('option');
    option.value = name;
    option.textContent = name;
    if (normalizeMetroName(name) === normalizeMetroName(compareMetroName)) {
      option.selected = true;
    }
    compareSelect.appendChild(option);
  }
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
    moversEl.innerHTML = canesBoxMoversMarkup(weeks, { lookbackWeeks: 4, limit: 5 });
  }
  if (spreadsEl) {
    spreadsEl.innerHTML = canesBoxSpreadsMarkup(latest, { limit: 5 });
  }
}

function renderRegionalBreakdown(latest) {
  if (regionalGrid) {
    regionalGrid.innerHTML = canesBoxRegionalBreakdownMarkup(latest, { selectedRegion });
  }
  if (activeRegionBar) {
    activeRegionBar.innerHTML = canesBoxActiveRegionMarkup(selectedRegion);
  }
}

function renderHistogram(latest) {
  if (!histogramEl) {
    return;
  }
  const distribution = canesBoxPriceDistribution(latest);
  histogramEl.innerHTML = canesBoxHistogramMarkup(distribution, {
    width: histogramEl.clientWidth || 720,
    readoutTarget: 'histogram',
  });
  if (histogramMeta) {
    if (!distribution.sampleCount) {
      histogramMeta.textContent = '';
    } else {
      const sourceLabel = distribution.sourceMode === 'stores'
        ? `${distribution.sampleCount} individual stores`
        : distribution.sourceMode === 'mixed'
          ? `${distribution.sampleCount} stores & metro averages`
          : `${distribution.sampleCount} verified metros`;
      histogramMeta.textContent = `${sourceLabel} · ${formatUsd(distribution.bucketSize)} buckets`;
    }
  }
  if (histogramReadout) {
    histogramReadout.textContent = DEFAULT_HISTOGRAM_READOUT;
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
    width: chart.clientWidth || 720,
    primaryLabel: chartMode === 'pct' ? 'Box Index (%)' : '',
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
  const existingMetroChart = metroTrendPanel.querySelector('.canes-box-metro-chart');
  const chartWidth = existingMetroChart?.clientWidth || metroTrendPanel.clientWidth || 720;
  metroTrendPanel.innerHTML = canesBoxMetroTrendMarkup(chartTrend, {
    summaryTrend: fullTrend,
    nationalWeeks: chartNational,
    compareTrend: chartCompare,
    cpiWeeks,
    valueMode: chartMode,
    width: chartWidth,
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
    region: selectedRegion,
  });
}

function toggleRegionFilter(region) {
  const normalized = String(region ?? '').trim();
  selectedRegion = selectedRegion && selectedRegion.toLowerCase() === normalized.toLowerCase()
    ? ''
    : normalized;
  renderRegionalBreakdown(currentHistory.latest);
  renderMetroRows(currentHistory.latest);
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
  renderRegionalBreakdown(currentHistory.latest);
  renderHistogram(currentHistory.latest);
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
  const point = event.target.closest?.('.canes-box-chart-point, .canes-box-histogram-bar');
  if (!point) {
    return;
  }
  const detail = point.getAttribute('data-detail');
  if (!detail) {
    return;
  }
  const targetName = point.getAttribute('data-readout-target');
  const target = targetName === 'metro'
    ? document.getElementById('canesBoxMetroChartReadout')
    : targetName === 'histogram'
      ? histogramReadout
      : chartTooltip;
  if (target) {
    target.textContent = detail;
  }
}

function exportCsv() {
  if (!hasDocument) {
    return;
  }
  const csv = buildCanesBoxCsv(currentHistory, { region: selectedRegion, query: tableQuery });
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

function captureMetroTrendFocusState(panel) {
  const detailsOpen = panel.querySelector('.canes-box-curl-details')?.open === true;
  const activeElement = document.activeElement;
  if (!activeElement || !panel.contains(activeElement)) {
    return { detailsOpen, focusKind: null, focusedPointIndex: -1 };
  }
  const points = Array.from(panel.querySelectorAll('.canes-box-chart-point'));
  const focusedPointIndex = points.indexOf(activeElement);
  if (focusedPointIndex >= 0) {
    return { detailsOpen, focusKind: 'chart-point', focusedPointIndex };
  }
  if (activeElement.matches?.('.canes-box-curl-details summary')) {
    return { detailsOpen, focusKind: 'summary', focusedPointIndex: -1 };
  }
  if (activeElement.matches?.('.canes-box-copy-curl')) {
    return { detailsOpen, focusKind: 'copy-curl', focusedPointIndex: -1 };
  }
  return { detailsOpen, focusKind: null, focusedPointIndex: -1 };
}

function restoreMetroTrendFocusState(panel, focusState) {
  if (focusState.detailsOpen) {
    const details = panel.querySelector('.canes-box-curl-details');
    if (details) {
      details.open = true;
    }
  }
  if (focusState.focusKind === 'chart-point' && focusState.focusedPointIndex >= 0) {
    panel.querySelectorAll('.canes-box-chart-point')[focusState.focusedPointIndex]?.focus({ preventScroll: true });
    return;
  }
  if (focusState.focusKind === 'summary') {
    panel.querySelector('.canes-box-curl-details summary')?.focus({ preventScroll: true });
    return;
  }
  if (focusState.focusKind === 'copy-curl') {
    panel.querySelector('.canes-box-copy-curl')?.focus({ preventScroll: true });
  }
}

// Keep both charts scaled to container width without dropping keyboard focus or open details.
function observeChartWidth() {
  if (typeof ResizeObserver === 'undefined') {
    return;
  }
  if (chart) {
    let previousNationalWidth = chart.clientWidth;
    const nationalObserver = new ResizeObserver(() => {
      if (!chart.clientWidth || chart.clientWidth === previousNationalWidth) {
        return;
      }
      previousNationalWidth = chart.clientWidth;
      const points = Array.from(chart.querySelectorAll('.canes-box-chart-point'));
      const focusedIndex = points.indexOf(document.activeElement);
      renderNationalChart();
      if (focusedIndex >= 0) {
        chart.querySelectorAll('.canes-box-chart-point')[focusedIndex]?.focus({ preventScroll: true });
      }
    });
    nationalObserver.observe(chart);
  }
  if (metroTrendPanel) {
    let previousMetroWidth = metroTrendPanel.clientWidth;
    const metroObserver = new ResizeObserver(() => {
      if (!metroTrendPanel.clientWidth || metroTrendPanel.clientWidth === previousMetroWidth) {
        return;
      }
      previousMetroWidth = metroTrendPanel.clientWidth;
      const focusState = captureMetroTrendFocusState(metroTrendPanel);
      renderMetroTrend();
      restoreMetroTrendFocusState(metroTrendPanel, focusState);
    });
    metroObserver.observe(metroTrendPanel);
  }
  if (histogramEl) {
    let previousHistogramWidth = histogramEl.clientWidth;
    const histogramObserver = new ResizeObserver(() => {
      if (!histogramEl.clientWidth || histogramEl.clientWidth === previousHistogramWidth) {
        return;
      }
      previousHistogramWidth = histogramEl.clientWidth;
      const bars = Array.from(histogramEl.querySelectorAll('.canes-box-histogram-bar'));
      const focusedIndex = bars.indexOf(document.activeElement);
      renderHistogram(currentHistory.latest);
      if (focusedIndex >= 0) {
        histogramEl.querySelectorAll('.canes-box-histogram-bar')[focusedIndex]?.focus({ preventScroll: true });
      }
    });
    histogramObserver.observe(histogramEl);
  }
}

if (hasDocument) {
  observeChartWidth();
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
  bindCanesBoxShareControl({ button: shareBtn });
  bindCanesBoxSummaryControl({ button: summaryBtn });
  regionalGrid?.addEventListener('click', event => {
    const button = event.target.closest?.('.canes-box-region-card');
    if (button) {
      toggleRegionFilter(button.dataset.region || '');
    }
  });
  activeRegionBar?.addEventListener('click', event => {
    if (event.target.closest?.('[data-clear-region]')) {
      toggleRegionFilter('');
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
  histogramEl?.addEventListener('mouseover', updateChartReadout);
  histogramEl?.addEventListener('focusin', updateChartReadout);
  metroTrendPanel?.addEventListener('mouseover', updateChartReadout);
  metroTrendPanel?.addEventListener('focusin', updateChartReadout);
  bindCanesBoxCurlCopyControl({ panel: metroTrendPanel });
}
