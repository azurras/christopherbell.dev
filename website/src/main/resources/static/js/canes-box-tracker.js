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
  canesBoxMonthlyYearOverYear,
  canesBoxPeriodTrend,
  canesBoxPeriodTrends,
  canesBoxPriceDistribution,
  canesBoxPriceMovers,
  canesBoxRegionalBreakdown,
  compareLocalBoxPrice,
  computeChartScale,
  filterWeeksByRange,
  formatCalendarMonthLabel,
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
  CANES_INDEX_SERIES_META,
  buildCanesBoxBadgeMarkdown,
  buildCanesBoxCitationText,
  buildCanesBoxHistoricalCsv,
  buildCanesBoxHistoricalJson,
  buildPublicationChartSvg,
  exportSvgToPngBlob,
} from './lib/canes-box-export.js';
import {
  DEFAULT_METRO_READOUT,
  canesBoxActiveRegionMarkup,
  canesBoxMarketSummaryMarkup,
  canesBoxMetroRowsMarkup,
  canesBoxMetroTrendMarkup,
  canesBoxMoversMarkup,
  canesBoxOfficialApiCurl,
  canesBoxOfficialCurlMarkup,
  canesBoxRegionalBreakdownMarkup,
  canesBoxSpreadsMarkup,
  canesBoxZipResultMarkup,
  formatCollectedDate,
  formatIndexTrend,
  formatMonthlyYearOverYearContext,
  formatPeriodTrendContext,
  formatQualityStatus,
  preferredZipComparisonPrice,
} from './lib/canes-box-views.js';

export {
  CANES_INDEX_SERIES_META,
  REGION_ORDER,
  US_CENSUS_REGION_BY_STATE,
  buildCanesBoxBadgeMarkdown,
  buildCanesBoxCitationText,
  buildCanesBoxCsv,
  buildCanesBoxHistoricalCsv,
  buildCanesBoxHistoricalJson,
  buildCanesBoxSummaryText,
  buildPublicationChartSvg,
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
  canesBoxMonthlyYearOverYear,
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
  exportSvgToPngBlob,
  filterWeeksByRange,
  formatCalendarMonthLabel,
  formatChartDateLabel,
  formatCollectedDate,
  formatIndexTrend,
  formatMonthlyYearOverYearContext,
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
const BADGE_MARKDOWN_BUTTON_LABEL = 'Copy badge Markdown';
const CITATION_BUTTON_LABEL = 'Copy citation';
const ALLOWED_VIEWS = Object.freeze(['overview', 'regions', 'markets', 'data']);
const MAX_JSON_PREVIEW_BYTES = 100 * 1024;
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const latestPrice = hasDocument ? document.getElementById('canesBoxLatestPrice') : null;
const latestWeek = hasDocument ? document.getElementById('canesBoxLatestWeek') : null;
const storeCountEl = hasDocument ? document.getElementById('canesBoxStoreCount') : null;
const metroCount = hasDocument ? document.getElementById('canesBoxMetroCount') : null;
const verifiedCount = hasDocument ? document.getElementById('canesBoxVerifiedCount') : null;
const methodologyVerified = hasDocument ? document.getElementById('canesBoxMethodologyVerified') : null;
const provisionalCount = hasDocument ? document.getElementById('canesBoxProvisionalCount') : null;
const excludedCount = hasDocument ? document.getElementById('canesBoxExcludedCount') : null;
const methodologyWeeks = hasDocument ? document.getElementById('canesBoxMethodologyWeeks') : null;
const methodologyStores = hasDocument ? document.getElementById('canesBoxMethodologyStores') : null;
const seriesMetaEl = hasDocument ? document.getElementById('canesBoxSeriesMeta') : null;
const citationPreview = hasDocument ? document.getElementById('canesBoxCitationPreview') : null;
const copyCitationBtn = hasDocument ? document.getElementById('canesBoxCopyCitationBtn') : null;
const apiCurlPanel = hasDocument ? document.getElementById('canesBoxApiCurlPanel') : null;
const apiJsonDetails = hasDocument ? document.getElementById('canesBoxApiJsonDetails') : null;
const apiJsonPreview = hasDocument ? document.getElementById('canesBoxApiJsonPreview') : null;
const apiJsonNote = hasDocument ? document.getElementById('canesBoxApiJsonNote') : null;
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
const tabListEl = hasDocument ? document.querySelector('.canes-box-tabs') : null;
const tabButtons = hasDocument ? Array.from(document.querySelectorAll('.canes-box-tab[data-view]')) : [];
const tabPanels = hasDocument
  ? Object.fromEntries(ALLOWED_VIEWS.map(view => [view, document.getElementById(`canesPanel${view.charAt(0).toUpperCase()}${view.slice(1)}`)]))
  : {};
const shareBtn = hasDocument ? document.getElementById('canesBoxShareBtn') : null;
const summaryBtn = hasDocument ? document.getElementById('canesBoxSummaryBtn') : null;
const exportMenuBtn = hasDocument ? document.getElementById('canesBoxExportMenuBtn') : null;
const exportPopover = hasDocument ? document.getElementById('canesBoxExportPopover') : null;
const exportStatus = hasDocument ? document.getElementById('canesBoxExportStatus') : null;
const exportPngBtn = hasDocument ? document.getElementById('canesBoxExportPngBtn') : null;
const exportSvgBtn = hasDocument ? document.getElementById('canesBoxExportSvgBtn') : null;
const exportHistCsvBtn = hasDocument ? document.getElementById('canesBoxExportHistCsvBtn') : null;
const exportHistJsonBtn = hasDocument ? document.getElementById('canesBoxExportHistJsonBtn') : null;
const copyBadgeBtn = hasDocument ? document.getElementById('canesBoxCopyBadgeBtn') : null;
const dataStatus = hasDocument ? document.getElementById('canesBoxDataStatus') : null;
const dataLatestCsvBtn = hasDocument ? document.getElementById('canesBoxDataLatestCsvBtn') : null;
const dataHistCsvBtn = hasDocument ? document.getElementById('canesBoxDataHistCsvBtn') : null;
const dataHistJsonBtn = hasDocument ? document.getElementById('canesBoxDataHistJsonBtn') : null;
const dataChartPngBtn = hasDocument ? document.getElementById('canesBoxDataChartPngBtn') : null;
const dataChartSvgBtn = hasDocument ? document.getElementById('canesBoxDataChartSvgBtn') : null;
const regionalGrid = hasDocument ? document.getElementById('canesBoxRegionalGrid') : null;
const activeRegionBar = hasDocument ? document.getElementById('canesBoxActiveRegionBar') : null;
const histogramEl = hasDocument ? document.getElementById('canesBoxHistogram') : null;
const histogramMeta = hasDocument ? document.getElementById('canesBoxHistogramMeta') : null;
const histogramReadout = hasDocument ? document.getElementById('canesBoxHistogramReadout') : null;
const openZipBtn = hasDocument ? document.getElementById('canesBoxOpenZipBtn') : null;
const zipModal = hasDocument ? document.getElementById('canesZipModal') : null;
const zipModalClose = hasDocument ? document.getElementById('canesZipModalClose') : null;
const localPriceInput = hasDocument ? document.getElementById('canesLocalPriceInput') : null;
const localPriceClear = hasDocument ? document.getElementById('canesLocalPriceClear') : null;
const localPriceResult = hasDocument ? document.getElementById('canesLocalPriceResult') : null;
const zipForm = hasDocument ? document.getElementById('canesZipForm') : null;
const zipInput = hasDocument ? document.getElementById('canesZipInput') : null;
const zipLookupBtn = hasDocument ? document.getElementById('canesZipLookupBtn') : null;
const zipStatus = hasDocument ? document.getElementById('canesZipStatus') : null;
const zipStores = hasDocument ? document.getElementById('canesZipStores') : null;
const metroDrawer = hasDocument ? document.getElementById('canesMetroDrawer') : null;
const metroDrawerClose = hasDocument ? document.getElementById('canesMetroDrawerClose') : null;
const metroDrawerRegion = hasDocument ? document.getElementById('canesMetroDrawerRegion') : null;
const metroDrawerTitle = hasDocument ? document.getElementById('canesMetroDrawerTitle') : null;
const metroDrawerMeta = hasDocument ? document.getElementById('canesMetroDrawerMeta') : null;
const metroDrawerAlert = hasDocument ? document.getElementById('canesMetroDrawerAlert') : null;
const metroExportCsvBtn = hasDocument ? document.getElementById('canesMetroExportCsvBtn') : null;
const metroExportPngBtn = hasDocument ? document.getElementById('canesMetroExportPngBtn') : null;
const metroExportSvgBtn = hasDocument ? document.getElementById('canesMetroExportSvgBtn') : null;
const compareSelect = hasDocument ? document.getElementById('canesBoxCompareSelect') : null;
const metroTrendPanel = hasDocument ? document.getElementById('canesBoxMetroTrendPanel') : null;
const metroSearchInput = hasDocument ? document.getElementById('canesBoxMetroSearch') : null;
const metroSortSelect = hasDocument ? document.getElementById('canesBoxMetroSort') : null;
const exportCsvBtn = hasDocument ? document.getElementById('canesBoxExportCsvBtn') : null;
const metroRows = hasDocument ? document.getElementById('canesBoxMetroRows') : null;

let currentHistory = { latest: null, weeks: [] };
let activeView = 'overview';
let selectedMetroName = '';
let apiExampleMetroName = '';
let compareMetroName = '';
let activeRange = 'all';
let chartMode = 'usd';
let showCpiOverlay = false;
let tableQuery = '';
let tableSort = 'metro';
let selectedRegion = '';
let exportStatusTimerId = null;
let dataStatusTimerId = null;
let metroDrawerTrigger = null;
let zipModalTrigger = null;
let historyLoaded = false;
let fullHistoryLoaded = false;

/**
 * Coalesces concurrent full-history fetches and resets after failures so callers can retry.
 */
export function createLazyHistoryLoader({
  fetchFullHistory,
  isFullLoaded = () => false,
  onLoaded = () => {},
}) {
  let inFlight = null;
  return async function loadFullHistoryOnce() {
    if (isFullLoaded()) {
      return null;
    }
    if (inFlight) {
      return inFlight;
    }
    let fetchPromise;
    try {
      fetchPromise = Promise.resolve(fetchFullHistory());
    } catch (syncFailure) {
      return Promise.reject(syncFailure);
    }
    inFlight = fetchPromise
      .then(fullHistory => {
        onLoaded(fullHistory);
        return fullHistory;
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  };
}

const ensureFullHistory = createLazyHistoryLoader({
  fetchFullHistory: () => fetchJson(API.canesBoxTracker.history),
  isFullLoaded: () => fullHistoryLoaded,
  onLoaded: fullHistory => {
    fullHistoryLoaded = true;
    historyLoaded = true;
    currentHistory = fullHistory || { latest: null, weeks: [] };
    renderDataAndApiPanel();
  },
});

function showAlert(message) {
  renderAlert(alertBox, message);
  if (metroDrawer && !metroDrawer.hidden && metroDrawerAlert) {
    renderAlert(metroDrawerAlert, message);
  }
}

function clearDrawerAlert() {
  if (metroDrawerAlert) {
    metroDrawerAlert.textContent = '';
    metroDrawerAlert.classList.add('d-none');
  }
}

function setTransientStatus(element, message, timerRefSetter, existingTimerId) {
  if (!element) {
    return;
  }
  if (existingTimerId !== null && existingTimerId !== undefined) {
    clearTimeout(existingTimerId);
  }
  element.textContent = message;
  const nextTimer = setTimeout(() => {
    element.textContent = '';
    timerRefSetter(null);
  }, 2400);
  timerRefSetter(nextTimer);
}

function setExportFeedback(message) {
  setTransientStatus(exportStatus, message, id => { exportStatusTimerId = id; }, exportStatusTimerId);
}

function setDataFeedback(message) {
  setTransientStatus(dataStatus, message, id => { dataStatusTimerId = id; }, dataStatusTimerId);
}

function currentThemeName() {
  if (!hasDocument) {
    return 'dark';
  }
  return document.documentElement?.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function normalizeView(rawView) {
  const candidate = String(rawView ?? '').trim().toLowerCase();
  return ALLOWED_VIEWS.includes(candidate) ? candidate : 'overview';
}

function syncWorkspaceUrl({ view = activeView, metro = selectedMetroName, includeMetro = true } = {}) {
  if (!hasDocument || typeof window === 'undefined' || !window.history?.replaceState) {
    return;
  }
  const url = new URL(window.location.href);
  if (view && view !== 'overview') {
    url.searchParams.set('view', view);
  } else {
    url.searchParams.delete('view');
  }
  if (includeMetro) {
    if (metro) {
      url.searchParams.set('metro', metro);
    } else {
      url.searchParams.delete('metro');
    }
  }
  window.history.replaceState(null, '', url.toString());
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
  onCopied = null,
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
      if (typeof onCopied === 'function') {
        onCopied();
      }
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
  onCopied = () => setExportFeedback('Link copied.'),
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
    onCopied,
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
  onCopied = () => setExportFeedback('Summary copied.'),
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
    onCopied,
    clipboard,
    showAlertFn,
    setTimeoutFn,
    clearTimeoutFn,
    baseLabel,
  });
}

function triggerFileDownload(blob, filename) {
  if (!hasDocument || typeof URL?.createObjectURL !== 'function') {
    throw new Error('Browser file download API is unavailable.');
  }
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  // Prevent the synthetic download click on document.body from dismissing open popovers.
  link.addEventListener('click', event => event.stopPropagation(), { once: true });
  try {
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    URL.revokeObjectURL(objectUrl);
  }
}

function safeFileSlug(rawName) {
  return String(rawName ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'metro';
}

function renderLatest(latest) {
  const summary = canesBoxMarketSummary(latest, currentHistory.weeks || []);
  if (latestPrice) {
    latestPrice.textContent = formatUsd(latest?.averagePrice);
  }
  if (latestWeek) {
    const weekStart = latest?.weekStartDate;
    latestWeek.textContent = weekStart ? `Week of ${weekStart}` : 'No weekly data';
  }
  const verifiedValue = latest?.verifiedMetroCount ?? '-';
  if (verifiedCount) {
    verifiedCount.textContent = verifiedValue;
  }
  if (methodologyVerified) {
    methodologyVerified.textContent = verifiedValue;
  }
  const storeCountValue = latest ? summary.totalSamples : '-';
  if (storeCountEl) {
    storeCountEl.textContent = storeCountValue;
  }
  if (methodologyStores) {
    methodologyStores.textContent = storeCountValue;
  }
  if (metroCount) {
    metroCount.textContent = latest ? `${latest.successfulMetroCount}/${latest.totalMetroCount}` : '-';
  }
  if (provisionalCount) {
    provisionalCount.textContent = latest?.provisionalMetroCount ?? '-';
  }
  if (excludedCount) {
    excludedCount.textContent = latest?.excludedMetroCount ?? '-';
  }
  if (methodologyWeeks) {
    const weekTotal = Array.isArray(currentHistory.weeks) ? currentHistory.weeks.length : 0;
    methodologyWeeks.textContent = historyLoaded || latest ? String(weekTotal) : '-';
  }
}

function renderMarketSummary(latest, weeks) {
  if (!marketSummaryEl) {
    return;
  }
  marketSummaryEl.innerHTML = canesBoxMarketSummaryMarkup(latest, weeks);
}

function renderIndexMetric(numberElement, contextElement, trend, emptyLabel, emptyContext, formatContextFn = formatPeriodTrendContext) {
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
    ? formatContextFn(trend)
    : emptyContext;
}

function renderIndex(weeks) {
  const monthlyYearOverYear = canesBoxMonthlyYearOverYear(weeks);
  renderIndexMetric(
    yearIndexNumber,
    yearIndexContext,
    monthlyYearOverYear,
    'No YoY yet',
    'Needs priced data in the same month one year ago.',
    formatMonthlyYearOverYearContext);
}

function renderSeriesMetadata() {
  if (!seriesMetaEl) {
    return;
  }
  const entries = [
    ['Series ID', CANES_INDEX_SERIES_META.id],
    ['Item', CANES_INDEX_SERIES_META.itemName],
    ['Currency', `${CANES_INDEX_SERIES_META.currency} (${CANES_INDEX_SERIES_META.taxBasis})`],
    ['Cadence', CANES_INDEX_SERIES_META.cadence],
    ['Regions', CANES_INDEX_SERIES_META.regionScheme],
    ['Benchmark', CANES_INDEX_SERIES_META.benchmarkLabel],
  ];
  const fragment = document.createDocumentFragment();
  for (const [label, value] of entries) {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value;
    fragment.append(dt, dd);
  }
  seriesMetaEl.replaceChildren(fragment);
}

function renderDataAndApiPanel() {
  renderSeriesMetadata();
  const pageUrl = hasDocument && typeof window !== 'undefined' ? window.location.href : '';
  if (citationPreview) {
    citationPreview.textContent = buildCanesBoxCitationText(currentHistory.latest, pageUrl);
  }
  if (apiCurlPanel) {
    const rows = currentHistory.latest?.metroPrices || [];
    const targetRow = rows.find(row => normalizeMetroName(row.metroName) === normalizeMetroName(apiExampleMetroName))
      || rows.find(row => row?.restaurantRef)
      || null;
    apiCurlPanel.innerHTML = targetRow?.restaurantRef
      ? canesBoxOfficialCurlMarkup(targetRow)
      : '';
  }
  if (apiJsonPreview) {
    if (!fullHistoryLoaded) {
      apiJsonPreview.textContent = 'Full historical JSON loads when you expand this preview.';
      if (apiJsonNote) {
        apiJsonNote.textContent = 'Summary view is active for fast initial load. Expand Live JSON preview to fetch the complete /history response.';
      }
      return;
    }
    const fullJson = JSON.stringify(currentHistory, null, 2);
    const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
    if (encoder) {
      const encoded = encoder.encode(fullJson);
      if (encoded.byteLength > MAX_JSON_PREVIEW_BYTES) {
        let cutoff = MAX_JSON_PREVIEW_BYTES;
        // Back up off UTF-8 continuation bytes so slicing never splits a character.
        while (cutoff > 0 && (encoded[cutoff] & 0xC0) === 0x80) {
          cutoff -= 1;
        }
        const decoder = new TextDecoder('utf-8');
        apiJsonPreview.textContent = `${decoder.decode(encoded.subarray(0, cutoff))}\n... (truncated preview)`;
        if (apiJsonNote) {
          apiJsonNote.textContent = `Preview capped at 100 KB (full dataset is ${Math.round(encoded.byteLength / 1024)} KB). Use Full Historical JSON Dataset to download everything.`;
        }
      } else {
        apiJsonPreview.textContent = fullJson;
        if (apiJsonNote) {
          apiJsonNote.textContent = `Showing complete live response (${Math.max(1, Math.round(encoded.byteLength / 1024))} KB).`;
        }
      }
    } else {
      apiJsonPreview.textContent = fullJson.slice(0, MAX_JSON_PREVIEW_BYTES);
    }
  }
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

function updateMetroDrawerHeader(metroName) {
  const latestRows = currentHistory.latest?.metroPrices || [];
  const row = latestRows.find(candidate => normalizeMetroName(candidate.metroName) === normalizeMetroName(metroName)) || null;
  if (metroDrawerTitle) {
    metroDrawerTitle.textContent = row?.metroName || metroName || 'Metro Inspector';
  }
  if (metroDrawerRegion) {
    metroDrawerRegion.textContent = row ? `${regionForMetro(row)} Region` : 'Metro';
  }
  if (metroDrawerMeta) {
    if (!row) {
      metroDrawerMeta.textContent = 'No current sample available.';
      return;
    }
    const nationalAvg = currentHistory.latest?.averagePrice != null ? Number(currentHistory.latest.averagePrice) : null;
    const priceNum = row.price != null && Number.isFinite(Number(row.price)) ? Number(row.price) : null;
    const deltaPart = nationalAvg !== null && priceNum !== null
      ? `${formatSignedUsd(priceNum - nationalAvg)} vs. national avg`
      : 'No national avg';
    metroDrawerMeta.textContent = `${formatUsd(priceNum)} · ${deltaPart}`;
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
    return "Live Raising Cane's lookup is temporarily unavailable.";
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
  zipStatus.textContent = "Checking nearby Raising Cane's prices...";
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
  const safeWidth = histogramEl.clientWidth > 0 ? histogramEl.clientWidth : 540;
  histogramEl.innerHTML = canesBoxHistogramMarkup(distribution, {
    width: safeWidth,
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

function computeNationalSeriesState() {
  const visibleWeeks = filterWeeksByRange(currentHistory.weeks || [], activeRange);
  const series = chartMode === 'pct' ? rebaseWeeksToPercentChange(visibleWeeks) : visibleWeeks;
  const cpiWeeks = chartMode === 'pct' && showCpiOverlay ? buildUsFoodCpiSeries(visibleWeeks) : [];
  return { visibleWeeks, series, cpiWeeks };
}

function renderNationalChart() {
  if (!chart) {
    return;
  }
  const { series, cpiWeeks } = computeNationalSeriesState();
  const safeWidth = chart.clientWidth > 0 ? chart.clientWidth : 720;
  chart.innerHTML = canesBoxChartMarkup(series, 'Weekly average Box Combo price', {
    width: safeWidth,
    primaryLabel: chartMode === 'pct' ? 'Box Index (%)' : '',
    cpiWeeks,
    readoutTarget: 'national',
    valueMode: chartMode,
  });
}

function computeMetroSeriesState(metroName) {
  const allWeeks = currentHistory.weeks || [];
  const visibleWeeks = filterWeeksByRange(allWeeks, activeRange);
  const fullTrend = canesBoxMetroTrend(allWeeks, metroName);
  const visibleTrend = canesBoxMetroTrend(visibleWeeks, metroName);
  const compareRaw = compareMetroName && normalizeMetroName(compareMetroName) !== normalizeMetroName(metroName)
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
  return { fullTrend, chartTrend, chartNational, chartCompare, cpiWeeks };
}

function renderMetroTrend() {
  if (!metroTrendPanel) {
    return;
  }
  if (!selectedMetroName) {
    metroTrendPanel.innerHTML = '<p class="canes-box-empty">Select a metro from the latest samples to see its weekly trend.</p>';
    populateCompareOptions(currentHistory.latest);
    return;
  }
  const { fullTrend, chartTrend, chartNational, chartCompare, cpiWeeks } = computeMetroSeriesState(selectedMetroName);
  const existingMetroChart = metroTrendPanel.querySelector('.canes-box-metro-chart');
  const chartWidth = existingMetroChart?.clientWidth || metroTrendPanel.clientWidth || 480;
  metroTrendPanel.innerHTML = canesBoxMetroTrendMarkup(chartTrend, {
    summaryTrend: fullTrend,
    nationalWeeks: chartNational,
    compareTrend: chartCompare,
    cpiWeeks,
    valueMode: chartMode,
    width: chartWidth,
  });
  populateCompareOptions(currentHistory.latest);
  updateMetroDrawerHeader(selectedMetroName);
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

function buildActiveNationalPublicationSvg() {
  const { visibleWeeks, series, cpiWeeks } = computeNationalSeriesState();
  const yoy = canesBoxMonthlyYearOverYear(currentHistory.weeks || []);
  const latest = currentHistory.latest;
  const rangeLabel = activeRange === 'all' ? 'All weeks' : `Trailing ${activeRange.toUpperCase()}`;
  const modeLabel = chartMode === 'pct' ? '% change from start of window' : 'Weekly pre-tax USD average';
  return buildPublicationChartSvg({
    title: CANES_INDEX_SERIES_META.title,
    subtitle: `${modeLabel} · ${rangeLabel}`,
    weeks: series,
    cpiWeeks,
    primaryLabel: chartMode === 'pct' ? 'Box Index (%)' : 'National avg',
    latestValueText: latest ? formatUsd(latest.averagePrice) : 'No data',
    yoyText: yoy ? `${formatIndexTrend(yoy)} YoY (${formatCalendarMonthLabel(yoy.latestMonth)})` : '',
    weekStartDate: latest?.weekStartDate || visibleWeeks.at(-1)?.weekStartDate || '',
    valueMode: chartMode,
    theme: currentThemeName(),
    width: 1200,
    height: 675,
  });
}

function buildActiveMetroPublicationSvg() {
  const { fullTrend, chartTrend, chartNational, chartCompare, cpiWeeks } = computeMetroSeriesState(selectedMetroName);
  const latestRow = fullTrend.latest || null;
  const yoy = fullTrend.monthlyYearOverYear || null;
  const rangeLabel = activeRange === 'all' ? 'All weeks' : `Trailing ${activeRange.toUpperCase()}`;
  return buildPublicationChartSvg({
    title: `${selectedMetroName} — Box Combo Index`,
    subtitle: `${regionForMetro(latestRow || {})} region · ${rangeLabel}`,
    weeks: chartTrend.weeks,
    overlayWeeks: chartNational,
    overlayLabel: 'National avg',
    compareWeeks: chartCompare?.weeks || [],
    compareLabel: chartCompare?.metroName || '',
    cpiWeeks,
    primaryLabel: selectedMetroName,
    latestValueText: latestRow ? formatUsd(latestRow.price) : 'No data',
    yoyText: yoy ? `${formatIndexTrend(yoy)} YoY (${formatCalendarMonthLabel(yoy.latestMonth)})` : '',
    weekStartDate: latestRow?.weekStartDate || currentHistory.latest?.weekStartDate || '',
    valueMode: chartMode,
    theme: currentThemeName(),
    width: 1200,
    height: 675,
  });
}

function exportLatestCsv(feedbackFn = setDataFeedback) {
  if (!hasDocument) {
    return;
  }
  try {
    const latestHistory = {
      latest: currentHistory.latest,
      weeks: currentHistory.latest ? [currentHistory.latest] : [],
    };
    const csv = buildCanesBoxCsv(latestHistory, { region: selectedRegion, query: tableQuery });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    triggerFileDownload(blob, 'canes-box-index-latest.csv');
    feedbackFn('Latest CSV downloaded.');
  } catch (error) {
    showAlert(error?.message || 'Could not export latest CSV.');
  }
}

async function exportHistoricalCsv(feedbackFn = setExportFeedback, { metroName = '' } = {}) {
  if (!hasDocument) {
    return;
  }
  try {
    if (!fullHistoryLoaded) {
      feedbackFn('Loading full history...');
    }
    await ensureFullHistory();
    const csv = buildCanesBoxHistoricalCsv(currentHistory.weeks || [], { metroName });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const filename = metroName
      ? `canes-box-index-${safeFileSlug(metroName)}.csv`
      : 'canes-box-index-history.csv';
    triggerFileDownload(blob, filename);
    feedbackFn(metroName ? `${metroName} CSV downloaded.` : 'Historical CSV downloaded.');
  } catch (error) {
    showAlert(error?.message || 'Could not export historical CSV.');
  }
}

async function exportHistoricalJson(feedbackFn = setExportFeedback) {
  if (!hasDocument) {
    return;
  }
  try {
    if (!fullHistoryLoaded) {
      feedbackFn('Loading full history...');
    }
    await ensureFullHistory();
    const jsonText = buildCanesBoxHistoricalJson(currentHistory);
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    triggerFileDownload(blob, 'canes-box-index-history.json');
    feedbackFn('Historical JSON downloaded.');
  } catch (error) {
    showAlert(error?.message || 'Could not export historical JSON.');
  }
}

function exportChartSvg(buildSvgFn, filename, feedbackFn) {
  if (!hasDocument) {
    return;
  }
  try {
    const svgMarkup = buildSvgFn();
    const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    triggerFileDownload(blob, filename);
    feedbackFn('SVG downloaded.');
  } catch (error) {
    showAlert(error?.message || 'Could not export chart SVG.');
  }
}

async function exportChartPng(buildSvgFn, filename, feedbackFn) {
  if (!hasDocument) {
    return;
  }
  try {
    const svgMarkup = buildSvgFn();
    const pngBlob = await exportSvgToPngBlob(svgMarkup, 1200, 675, { scale: 2 });
    triggerFileDownload(pngBlob, filename);
    feedbackFn('PNG downloaded.');
  } catch (error) {
    showAlert(error?.message || 'Could not export chart PNG.');
  }
}

function activeTabButton() {
  return tabButtons.find(button => button.dataset.view === activeView) || tabButtons[0] || null;
}

function setActiveView(rawView, { updateUrl = true, focusTab = false } = {}) {
  const nextView = normalizeView(rawView);
  activeView = nextView;
  for (const button of tabButtons) {
    const selected = button.dataset.view === nextView;
    button.classList.toggle('is-active', selected);
    button.setAttribute('aria-selected', String(selected));
    button.setAttribute('tabindex', selected ? '0' : '-1');
    if (selected && focusTab) {
      button.focus();
    }
  }
  for (const viewKey of ALLOWED_VIEWS) {
    const panel = tabPanels[viewKey];
    if (panel) {
      panel.hidden = viewKey !== nextView;
    }
  }
  if (updateUrl) {
    syncWorkspaceUrl({ view: nextView, includeMetro: false });
  }
  if (nextView === 'overview') {
    renderNationalChart();
  } else if (nextView === 'regions') {
    renderHistogram(currentHistory.latest);
  } else if (nextView === 'data') {
    renderDataAndApiPanel();
  }
}

function closeExportPopover({ restoreFocus = false } = {}) {
  if (!exportPopover || !exportMenuBtn || exportPopover.hidden) {
    return;
  }
  exportPopover.hidden = true;
  exportMenuBtn.setAttribute('aria-expanded', 'false');
  if (restoreFocus) {
    exportMenuBtn.focus();
  }
}

function toggleExportPopover() {
  if (!exportPopover || !exportMenuBtn) {
    return;
  }
  const willOpen = exportPopover.hidden;
  exportPopover.hidden = !willOpen;
  exportMenuBtn.setAttribute('aria-expanded', String(willOpen));
  if (willOpen) {
    exportPopover.querySelector('.canes-box-export-item')?.focus();
  }
}

function getFocusableElements(container) {
  if (!container) {
    return [];
  }
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR))
    .filter(element => !element.hidden && element.offsetParent !== null);
}

function trapDialogTabKey(event, dialog) {
  if (event.key !== 'Tab' || !dialog || dialog.hidden) {
    return;
  }
  const focusable = getFocusableElements(dialog);
  if (!focusable.length) {
    return;
  }
  const first = focusable[0];
  const last = focusable.at(-1);
  if (event.shiftKey) {
    if (document.activeElement === first || !dialog.contains(document.activeElement)) {
      event.preventDefault();
      last.focus();
    }
  } else if (document.activeElement === last || !dialog.contains(document.activeElement)) {
    event.preventDefault();
    first.focus();
  }
}

function captureDialogTrigger(explicitTrigger) {
  if (explicitTrigger) {
    return explicitTrigger;
  }
  const active = hasDocument ? document.activeElement : null;
  if (!active || active === document.body || active === document.documentElement) {
    return null;
  }
  return active;
}

function syncSelectedMetroRow(metroName) {
  if (!metroRows) {
    return;
  }
  const normalizedTarget = normalizeMetroName(metroName);
  metroRows.querySelectorAll('tr').forEach(row => {
    const buttonMetro = row.querySelector('.canes-box-metro-button')?.dataset.metro || '';
    const isSelected = Boolean(normalizedTarget) && normalizeMetroName(buttonMetro) === normalizedTarget;
    row.classList.toggle('canes-box-metro-row-selected', isSelected);
  });
}

function openMetroDrawer(metroName, { trigger = null, updateUrl = true } = {}) {
  if (!metroDrawer || !metroName) {
    return;
  }
  closeExportPopover();
  metroDrawerTrigger = captureDialogTrigger(trigger);
  selectedMetroName = metroName;
  if (normalizeMetroName(compareMetroName) === normalizeMetroName(selectedMetroName)) {
    compareMetroName = '';
  }
  clearDrawerAlert();
  metroDrawer.hidden = false;
  if (updateUrl) {
    syncWorkspaceUrl({ view: activeView, metro: selectedMetroName, includeMetro: true });
  }
  renderMetroTrend();
  syncSelectedMetroRow(selectedMetroName);
  metroDrawerClose?.focus();
}

function closeMetroDrawer({ restoreFocus = true } = {}) {
  if (!metroDrawer || metroDrawer.hidden) {
    return;
  }
  metroDrawer.hidden = true;
  clearDrawerAlert();
  selectedMetroName = '';
  syncWorkspaceUrl({ view: activeView, metro: '', includeMetro: true });
  syncSelectedMetroRow('');
  if (restoreFocus) {
    const fallback = activeTabButton();
    const target = metroDrawerTrigger && document.contains(metroDrawerTrigger) ? metroDrawerTrigger : fallback;
    metroDrawerTrigger = null;
    target?.focus();
  }
}

function openZipModal(trigger = null) {
  if (!zipModal) {
    return;
  }
  closeExportPopover();
  zipModalTrigger = captureDialogTrigger(trigger);
  zipModal.hidden = false;
  localPriceInput?.focus();
}

function closeZipModal({ restoreFocus = true } = {}) {
  if (!zipModal || zipModal.hidden) {
    return;
  }
  zipModal.hidden = true;
  if (restoreFocus) {
    const target = zipModalTrigger && document.contains(zipModalTrigger) ? zipModalTrigger : openZipBtn;
    zipModalTrigger = null;
    target?.focus();
  }
}

function toggleRegionFilter(region, { switchToMarkets = false } = {}) {
  const normalized = String(region ?? '').trim();
  selectedRegion = selectedRegion && selectedRegion.toLowerCase() === normalized.toLowerCase()
    ? ''
    : normalized;
  renderRegionalBreakdown(currentHistory.latest);
  renderMetroRows(currentHistory.latest);
  if (switchToMarkets && selectedRegion) {
    setActiveView('markets');
  }
}

function renderHistory(history) {
  currentHistory = history || { latest: null, weeks: [] };
  const weeks = currentHistory.weeks || [];
  const rows = currentHistory.latest?.metroPrices || [];
  if (!apiExampleMetroName) {
    const firstWithRef = rows.find(row => isVerifiedMetroPrice(row) && row?.restaurantRef)
      || rows.find(row => row?.restaurantRef)
      || null;
    apiExampleMetroName = firstWithRef?.metroName || '';
  }

  renderIndex(weeks);
  renderLatest(currentHistory.latest);
  renderMarketSummary(currentHistory.latest, weeks);
  renderInsights(currentHistory.latest, weeks);
  renderRegionalBreakdown(currentHistory.latest);
  renderHistogram(currentHistory.latest);
  renderNationalChart();
  renderMetroRows(currentHistory.latest);
  renderLocalComparison();
  renderDataAndApiPanel();

  if (hasDocument && typeof window !== 'undefined') {
    const requestedMetro = new URLSearchParams(window.location.search).get('metro');
    if (requestedMetro) {
      const matched = rows.find(row => normalizeMetroName(row.metroName) === normalizeMetroName(requestedMetro));
      if (matched?.metroName) {
        openMetroDrawer(matched.metroName, { trigger: null, updateUrl: false });
      }
    }
  }
}

async function loadHistory() {
  try {
    const summaryHistory = await fetchJson(API.canesBoxTracker.historySummary);
    historyLoaded = true;
    renderHistory(summaryHistory);
  } catch (historyFailure) {
    historyLoaded = true;
    showAlert(historyFailure.message || "Raising Cane's Box Index history could not be loaded.");
    renderHistory({ latest: null, weeks: [] });
  }
}

async function loadFullHistoryForPreview() {
  if (fullHistoryLoaded) {
    return;
  }
  if (apiJsonNote) {
    apiJsonNote.textContent = 'Loading full historical JSON...';
  }
  try {
    await ensureFullHistory();
  } catch (historyFailure) {
    const message = historyFailure?.message || 'Full historical JSON could not be loaded.';
    if (apiJsonNote) {
      apiJsonNote.textContent = message;
    }
    showAlert(message);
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
      if (!metroTrendPanel.clientWidth || metroTrendPanel.clientWidth === previousMetroWidth || metroDrawer?.hidden) {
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
  const initialView = typeof window !== 'undefined'
    ? new URLSearchParams(window.location.search).get('view')
    : 'overview';
  renderSeriesMetadata();
  setActiveView(initialView, { updateUrl: false });
  observeChartWidth();
  loadHistory();

  tabListEl?.addEventListener('click', event => {
    const tab = event.target.closest?.('.canes-box-tab[data-view]');
    if (!tab) {
      return;
    }
    setActiveView(tab.dataset.view || 'overview');
  });

  tabListEl?.addEventListener('keydown', event => {
    const currentIndex = tabButtons.indexOf(event.target);
    if (currentIndex < 0) {
      return;
    }
    let nextIndex = -1;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % tabButtons.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + tabButtons.length) % tabButtons.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = tabButtons.length - 1;
    }
    if (nextIndex >= 0) {
      event.preventDefault();
      setActiveView(tabButtons[nextIndex].dataset.view || 'overview', { focusTab: true });
    }
  });

  exportMenuBtn?.addEventListener('click', event => {
    event.stopPropagation();
    toggleExportPopover();
  });

  document.addEventListener('click', event => {
    if (exportPopover && !exportPopover.hidden) {
      const clickedInside = exportPopover.contains(event.target) || exportMenuBtn?.contains(event.target);
      if (!clickedInside) {
        closeExportPopover();
      }
    }
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      if (metroDrawer && !metroDrawer.hidden) {
        event.preventDefault();
        closeMetroDrawer();
        return;
      }
      if (zipModal && !zipModal.hidden) {
        event.preventDefault();
        closeZipModal();
        return;
      }
      if (exportPopover && !exportPopover.hidden) {
        event.preventDefault();
        closeExportPopover({ restoreFocus: true });
      }
      return;
    }
    if (metroDrawer && !metroDrawer.hidden) {
      trapDialogTabKey(event, metroDrawer);
      return;
    }
    if (zipModal && !zipModal.hidden) {
      trapDialogTabKey(event, zipModal);
    }
  });

  openZipBtn?.addEventListener('click', () => openZipModal(openZipBtn));
  zipModalClose?.addEventListener('click', () => closeZipModal());
  metroDrawerClose?.addEventListener('click', () => closeMetroDrawer());

  metroDrawer?.addEventListener('click', event => {
    if (event.target.closest?.('[data-close-dialog="metro"]')) {
      closeMetroDrawer();
    }
  });
  zipModal?.addEventListener('click', event => {
    if (event.target.closest?.('[data-close-dialog="zip"]')) {
      closeZipModal();
    }
  });

  metroRows?.addEventListener('click', event => {
    const button = event.target.closest?.('.canes-box-metro-button');
    if (button) {
      openMetroDrawer(button.dataset.metro || '', { trigger: button });
      return;
    }
    const row = event.target.closest?.('tr');
    const rowButton = row?.querySelector?.('.canes-box-metro-button');
    if (rowButton && !event.target.closest?.('a, button, input, select')) {
      openMetroDrawer(rowButton.dataset.metro || '', { trigger: rowButton });
    }
  });

  marketSummaryEl?.addEventListener('click', event => {
    const button = event.target.closest?.('[data-jump-metro]');
    if (button) {
      openMetroDrawer(button.dataset.jumpMetro || '', { trigger: button });
    }
  });
  insightsEl?.addEventListener('click', event => {
    const button = event.target.closest?.('[data-jump-metro]');
    if (button) {
      openMetroDrawer(button.dataset.jumpMetro || '', { trigger: button });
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
    if (metroDrawer && !metroDrawer.hidden) {
      renderMetroTrend();
    }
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
      if (metroDrawer && !metroDrawer.hidden) {
        renderMetroTrend();
      }
      resetChartReadouts();
      return;
    }
    const cpiBtn = event.target.closest?.('#canesBoxCpiToggle');
    if (cpiBtn) {
      showCpiOverlay = !showCpiOverlay;
      cpiBtn.classList.toggle('is-active', showCpiOverlay);
      cpiBtn.setAttribute('aria-pressed', String(showCpiOverlay));
      renderNationalChart();
      if (metroDrawer && !metroDrawer.hidden) {
        renderMetroTrend();
      }
      resetChartReadouts();
    }
  });

  const activeBadgeMetroName = () => {
    if (selectedMetroName) {
      return selectedMetroName;
    }
    return typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('metro') || ''
      : '';
  };

  bindCanesBoxShareControl({ button: shareBtn });
  bindCanesBoxSummaryControl({ button: summaryBtn });
  bindClipboardCopyButton({
    button: copyBadgeBtn,
    getText: () => buildCanesBoxBadgeMarkdown({ metroName: activeBadgeMetroName() }),
    errorMessage: 'Could not copy the badge Markdown.',
    onCopied: () => {
      const hasMetro = Boolean(activeBadgeMetroName().trim());
      setExportFeedback(hasMetro ? 'Badge Markdown copied.' : 'National badge Markdown copied.');
    },
    baseLabel: BADGE_MARKDOWN_BUTTON_LABEL,
  });
  bindClipboardCopyButton({
    button: copyCitationBtn,
    getText: () => buildCanesBoxCitationText(
      currentHistory.latest,
      typeof window !== 'undefined' ? window.location.href : '',
    ),
    errorMessage: 'Could not copy the citation.',
    onCopied: () => setDataFeedback('Citation copied.'),
    baseLabel: CITATION_BUTTON_LABEL,
  });

  exportPngBtn?.addEventListener('click', () => {
    exportChartPng(buildActiveNationalPublicationSvg, 'canes-box-index.png', setExportFeedback);
  });
  exportSvgBtn?.addEventListener('click', () => {
    exportChartSvg(buildActiveNationalPublicationSvg, 'canes-box-index.svg', setExportFeedback);
  });
  exportHistCsvBtn?.addEventListener('click', () => {
    exportHistoricalCsv(setExportFeedback);
  });
  exportHistJsonBtn?.addEventListener('click', () => {
    exportHistoricalJson(setExportFeedback);
  });

  dataLatestCsvBtn?.addEventListener('click', () => exportLatestCsv(setDataFeedback));
  dataHistCsvBtn?.addEventListener('click', () => exportHistoricalCsv(setDataFeedback));
  dataHistJsonBtn?.addEventListener('click', () => exportHistoricalJson(setDataFeedback));
  dataChartPngBtn?.addEventListener('click', () => {
    exportChartPng(buildActiveNationalPublicationSvg, 'canes-box-index.png', setDataFeedback);
  });
  dataChartSvgBtn?.addEventListener('click', () => {
    exportChartSvg(buildActiveNationalPublicationSvg, 'canes-box-index.svg', setDataFeedback);
  });

  metroExportCsvBtn?.addEventListener('click', () => {
    exportHistoricalCsv(() => clearDrawerAlert(), { metroName: selectedMetroName });
  });
  metroExportPngBtn?.addEventListener('click', () => {
    exportChartPng(
      buildActiveMetroPublicationSvg,
      `canes-box-index-${safeFileSlug(selectedMetroName)}.png`,
      () => clearDrawerAlert(),
    );
  });
  metroExportSvgBtn?.addEventListener('click', () => {
    exportChartSvg(
      buildActiveMetroPublicationSvg,
      `canes-box-index-${safeFileSlug(selectedMetroName)}.svg`,
      () => clearDrawerAlert(),
    );
  });

  regionalGrid?.addEventListener('click', event => {
    const button = event.target.closest?.('.canes-box-region-card');
    if (button) {
      toggleRegionFilter(button.dataset.region || '', { switchToMarkets: true });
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
  exportCsvBtn?.addEventListener('click', () => exportLatestCsv(() => {}));
  chart?.addEventListener('mouseover', updateChartReadout);
  chart?.addEventListener('focusin', updateChartReadout);
  histogramEl?.addEventListener('mouseover', updateChartReadout);
  histogramEl?.addEventListener('focusin', updateChartReadout);
  metroTrendPanel?.addEventListener('mouseover', updateChartReadout);
  metroTrendPanel?.addEventListener('focusin', updateChartReadout);
  bindCanesBoxCurlCopyControl({ panel: metroTrendPanel });
  bindCanesBoxCurlCopyControl({ panel: apiCurlPanel });
  apiJsonDetails?.addEventListener('toggle', () => {
    if (apiJsonDetails.open && !fullHistoryLoaded) {
      loadFullHistoryForPreview();
    }
  });
}
