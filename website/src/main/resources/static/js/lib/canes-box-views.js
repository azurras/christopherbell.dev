import {
  canesBoxIntraMetroSpreads,
  canesBoxMarketSummary,
  canesBoxMonthlyYearOverYear,
  canesBoxPriceMovers,
  canesBoxRegionalBreakdown,
  formatCalendarMonthLabel,
  formatSignedPercent,
  formatSignedUsd,
  formatUsd,
  normalizeMetroName,
  safeStoreHttpUrl,
  sortAndFilterMetroRows,
} from './canes-box-analytics.js';
import { canesBoxChartMarkup } from './canes-box-chart.js';
import { sanitize } from './util.js';

export const DEFAULT_METRO_READOUT = 'Hover or focus a point for weekly details.';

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

/** Format the explanatory week range beneath an index percentage card. */
export function formatPeriodTrendContext(trend) {
  if (!trend) {
    return '';
  }
  return `Latest priced week: ${trend.latestWeekStartDate}. Compared with week of ${trend.comparisonWeekStartDate}.`;
}

/** Format the monthly calendar-month comparison context beneath the YoY metric. */
export function formatMonthlyYearOverYearContext(trend) {
  if (!trend) {
    return '';
  }
  const latestLabel = formatCalendarMonthLabel(trend.latestMonth);
  const comparisonLabel = formatCalendarMonthLabel(trend.comparisonMonth);
  return `${latestLabel} avg (${formatUsd(trend.latestPrice)}) vs. ${comparisonLabel} avg (${formatUsd(trend.comparisonPrice)}) · updates monthly`;
}

/** Return the semantic CSS class for a price trend direction. */
export function trendClass(trend) {
  return trend?.direction === 'higher'
    ? 'canes-box-index-higher'
    : trend?.direction === 'lower'
      ? 'canes-box-index-lower'
      : 'canes-box-index-neutral';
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

/** Build collapsible official API verification curl markup for one tracked store. */
export function canesBoxOfficialCurlMarkup(row) {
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

function storeSampleListItemsMarkup(samples) {
  return samples.map(sample => {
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
}

function canesBoxStoreSamplesMarkup(latest) {
  const samples = Array.isArray(latest?.storeSamples) ? latest.storeSamples : [];
  if (!samples.length) {
    return '';
  }
  return `
    <div class="canes-box-samples">
      <p class="profile-label">Sampled stores (${sanitize(samples.length)})</p>
      <ul class="canes-box-sample-list">${storeSampleListItemsMarkup(samples)}</ul>
    </div>
  `;
}

/** Render the market KPI summary cards above the main chart. */
export function canesBoxMarketSummaryMarkup(latest, weeks) {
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
  return `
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

/** Render recent verified metro price movers list markup. */
export function canesBoxMoversMarkup(weeks, options = { lookbackWeeks: 4, limit: 5 }) {
  const result = canesBoxPriceMovers(weeks, options);
  if (!result.movers.length) {
    return '<p class="canes-box-empty">No verified metro price changes yet.</p>';
  }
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
  return `<ul class="canes-box-insight-list">${items}</ul>`;
}

/** Render widest intra-metro multi-store price gaps markup. */
export function canesBoxSpreadsMarkup(latest, options = { limit: 5 }) {
  const spreads = canesBoxIntraMetroSpreads(latest, options);
  if (!spreads.length) {
    return '<p class="canes-box-empty">No multi-store price gaps recorded yet.</p>';
  }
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
  return `<ul class="canes-box-insight-list">${items}</ul>`;
}

/** Render a focused metro trend panel using full history for monthly YoY and visible weeks for chart. */
export function canesBoxMetroTrendMarkup(trend, {
  summaryTrend = null,
  nationalWeeks = [],
  compareTrend = null,
  cpiWeeks = [],
  valueMode = 'usd',
  width = 720,
} = {}) {
  const cardTrend = summaryTrend || trend;
  if (!trend?.metroName && !cardTrend?.metroName) {
    return '<p class="canes-box-empty">Select a metro from the latest samples to see its weekly trend.</p>';
  }
  const metroName = trend?.metroName || cardTrend.metroName;
  if (!trend?.weeks?.length && !cardTrend?.weeks?.length) {
    return `<p class="canes-box-empty">No verified trend data is available for ${sanitize(metroName)} yet.</p>`;
  }
  const yearTrend = cardTrend && Object.hasOwn(cardTrend, 'monthlyYearOverYear')
    ? cardTrend.monthlyYearOverYear
    : canesBoxMonthlyYearOverYear(cardTrend?.weeks || trend?.weeks || []);
  const yearSub = yearTrend?.latestMonth && yearTrend?.comparisonMonth
    ? `<span class="canes-box-kpi-sub">${sanitize(`${formatCalendarMonthLabel(yearTrend.latestMonth)} vs. ${formatCalendarMonthLabel(yearTrend.comparisonMonth)} · monthly`)}</span>`
    : '';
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
    width,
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
        <p class="profile-label">Year over year</p>
        <strong class="${trendClass(yearTrend)}">${sanitize(yearTrend ? formatIndexTrend(yearTrend) : 'No YoY yet')}</strong>
        ${yearSub}
      </div>
    </div>
    <p class="canes-box-metro-trend-store">${sanitize((latest?.restaurantName || latest?.address || latest?.restaurantRef || '') + sampleRange)}</p>
    <div id="canesBoxMetroChartReadout" class="canes-box-chart-readout" aria-live="polite">${sanitize(DEFAULT_METRO_READOUT)}</div>
    <div class="canes-box-chart canes-box-metro-chart">${chartMarkup}</div>
    ${canesBoxStoreSamplesMarkup(latest)}
    ${canesBoxOfficialCurlMarkup(latest)}
  `;
}

/** Render the clickable Quiet U.S. Census regional breakdown grid. */
export function canesBoxRegionalBreakdownMarkup(latest, { selectedRegion = '' } = {}) {
  const { regions } = canesBoxRegionalBreakdown(latest);
  if (!regions.length) {
    return '<p class="canes-box-empty">No regional breakdown available yet.</p>';
  }
  const activeKey = String(selectedRegion ?? '').trim().toLowerCase();
  return regions.map(item => {
    const isActive = Boolean(activeKey) && item.region.toLowerCase() === activeKey;
    const deltaClass = item.deltaVsNational == null || Math.abs(item.deltaVsNational) < 0.005
      ? 'canes-box-index-neutral'
      : item.deltaVsNational > 0 ? 'canes-box-index-higher' : 'canes-box-index-lower';
    const deltaText = item.deltaVsNational != null
      ? `${formatSignedUsd(item.deltaVsNational)} vs avg`
      : 'No verified average';
    const metroWord = item.metroCount === 1 ? 'metro' : 'metros';
    const storeWord = item.storeCount === 1 ? 'store' : 'stores';
    return `
      <button type="button" class="canes-box-region-card${isActive ? ' is-active' : ''}" data-region="${sanitize(item.region)}" aria-pressed="${isActive ? 'true' : 'false'}">
        <span class="profile-label">${sanitize(item.region)}</span>
        <strong class="canes-box-region-price">${sanitize(formatUsd(item.averagePrice))}</strong>
        <span class="canes-box-region-delta ${deltaClass}">${sanitize(deltaText)}</span>
        <span class="canes-box-kpi-sub">${sanitize(`${item.verifiedMetroCount}/${item.metroCount} ${metroWord} · ${item.storeCount} ${storeWord}`)}</span>
      </button>`;
  }).join('');
}

/** Render the active region filter pill and clear button for Tracked Stores. */
export function canesBoxActiveRegionMarkup(selectedRegion) {
  const region = String(selectedRegion ?? '').trim();
  if (!region) {
    return '';
  }
  return `
    <span class="canes-box-filter-pill">
      <span>Region: <strong>${sanitize(region)}</strong></span>
      <button type="button" class="canes-box-filter-clear" data-clear-region="true" aria-label="Clear region filter">Clear</button>
    </span>`;
}

/** Build latest per-metro table rows for the public tracker page. */
export function canesBoxMetroRowsMarkup(latest, selectedMetro = '', {
  query = '',
  sort = 'metro',
  region = '',
} = {}) {
  const sourceRows = latest?.metroPrices || [];
  if (sourceRows.length === 0) {
    return '<tr><td colspan="6">No metro samples have been collected yet.</td></tr>';
  }
  const avg = latest?.averagePrice != null ? Number(latest.averagePrice) : null;
  const rows = sortAndFilterMetroRows(sourceRows, { query, sort, averagePrice: avg, region });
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
      <td data-label="Metro" class="canes-box-cell-metro">
        <button type="button" class="canes-box-metro-button" data-metro="${sanitize(row.metroName)}">
          ${sanitize(row.metroName)}
        </button>
        ${sampleSub}
      </td>
      <td data-label="Store">${sanitize(row.restaurantName || row.address || row.restaurantRef)}</td>
      <td data-label="Price">
        <span class="canes-box-price-cell">
          <span>${sanitize(formatUsd(row.price))}</span>
          ${priceNum !== null ? `<span class="canes-box-rank-bar" aria-hidden="true"><span style="width:${pct}%"></span></span>` : ''}
        </span>
      </td>
      <td data-label="vs. Avg" class="${deltaClass}">${sanitize(delta != null ? formatSignedUsd(delta) : '-')}</td>
      <td data-label="Source">${sanitize(row.sourceName || '-')}</td>
      <td data-label="Last collected">${sanitize(formatCollectedDate(row.collectedOn || row.sourceFetchedOn))}</td>
    </tr>
  `;
  }).join('');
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
  return `
    <div class="canes-box-samples canes-box-zip-results">
      <p class="profile-label">ZIP ${sanitize(result?.zipCode || '')} · ${sanitize(summary)}</p>
      <ul class="canes-box-sample-list">${storeSampleListItemsMarkup(stores)}</ul>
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
