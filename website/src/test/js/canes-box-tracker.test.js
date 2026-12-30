import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import {
  bindCanesBoxCurlCopyControl,
  bindCanesBoxShareControl,
  bindCanesBoxSummaryControl,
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
  createLazyHistoryLoader,
  filterWeeksByRange,
  formatCalendarMonthLabel,
  formatChartDateLabel,
  formatCollectedDate,
  formatIndexTrend,
  formatMonthlyYearOverYearContext,
  formatQualityStatus,
  formatUsd,
  isVerifiedMetroPrice,
  preferredZipComparisonPrice,
  rebaseWeeksToPercentChange,
  regionForMetro,
  sortAndFilterMetroRows,
} from '../../main/resources/static/js/canes-box-tracker.js';

test('formatUsd renders prices and empty state labels', () => {
  assert.equal(formatUsd(13.2), '$13.20');
  assert.equal(formatUsd('12.99'), '$12.99');
  assert.equal(formatUsd(null), 'No data');
});

test('canesBoxChartPoints maps priced weeks into SVG coordinates', () => {
  const points = canesBoxChartPoints([
    { weekStartDate: '2026-06-01', averagePrice: 12.95 },
    { weekStartDate: '2026-06-08', averagePrice: 13.25 },
    { weekStartDate: '2026-06-15', averagePrice: null }
  ], 100, 100, 10);

  assert.equal(points.length, 2);
  assert.equal(points[0].x, 10);
  assert.equal(points[1].x, 90);
  assert.equal(points[0].y, 90);
  assert.equal(points[1].y, 10);
});

test('canesBoxChartMarkup renders an empty state without prices', () => {
  assert.match(canesBoxChartMarkup([]), /No weekly prices/);
});

test('a narrow chart keeps all weekly readouts while thinning date labels to fit', () => {
  const weeks = Array.from({ length: 12 }, (_, index) => ({
    weekStartDate: new Date(Date.UTC(2026, 9, 19 + index * 7)).toISOString().slice(0, 10),
    averagePrice: 12 + index / 10,
  }));
  const markup = canesBoxChartMarkup(weeks, 'Weekly price', { width: 334 });

  assert.match(markup, /viewBox="0 0 334 [0-9]+"/);
  const labels = [...markup.matchAll(/class="canes-box-chart-xlabel" x="([0-9.]+)"/g)];
  assert.ok(labels.length >= 2);
  for (let index = 1; index < labels.length; index += 1) {
    assert.ok(Number(labels[index][1]) - Number(labels[index - 1][1]) >= 64);
  }
  assert.equal(markup.match(/class="canes-box-chart-point" tabindex="0"/g).length, weeks.length);
});

test('canesBoxIndexTrend calculates higher and lower percentage movement', () => {
  assert.deepEqual(
    canesBoxIndexTrend([
      { weekStartDate: '2026-06-01', averagePrice: 10 },
      { weekStartDate: '2026-06-08', averagePrice: 11.5 },
    ]),
    { percent: 15, direction: 'higher' }
  );
  assert.deepEqual(
    canesBoxIndexTrend([
      { weekStartDate: '2026-06-01', averagePrice: 12 },
      { weekStartDate: '2026-06-08', averagePrice: 11.4 },
    ]),
    { percent: -5, direction: 'lower' }
  );
});

test('canesBoxPeriodTrend calculates month over month from closest priced week', () => {
  const trend = canesBoxPeriodTrend([
    { weekStartDate: '2026-05-04', averagePrice: 10 },
    { weekStartDate: '2026-05-11', averagePrice: null },
    { weekStartDate: '2026-05-18', averagePrice: 10.5 },
    { weekStartDate: '2026-06-15', averagePrice: 11.55 },
  ], 1);

  assert.deepEqual(trend, {
    percent: 10,
    direction: 'higher',
    latestWeekStartDate: '2026-06-15',
    comparisonWeekStartDate: '2026-05-18',
    latestPrice: 11.55,
    comparisonPrice: 10.5,
  });
});

test('formatPeriodTrendContext identifies the latest priced and comparison weeks', async () => {
  const { formatPeriodTrendContext } = await import('../../main/resources/static/js/canes-box-tracker.js');

  assert.equal(
    formatPeriodTrendContext({
      latestWeekStartDate: '2026-09-21',
      comparisonWeekStartDate: '2026-08-24',
    }),
    'Latest priced week: 2026-09-21. Compared with week of 2026-08-24.',
  );
});

test('canesBoxPeriodTrends calculates month over month and year over year', () => {
  const trends = canesBoxPeriodTrends([
    { weekStartDate: '2025-06-09', averagePrice: 9.5 },
    { weekStartDate: '2026-05-11', averagePrice: 10 },
    { weekStartDate: '2026-06-08', averagePrice: 12 },
  ]);

  assert.equal(trends.monthOverMonth.percent, 20);
  assert.equal(trends.monthOverMonth.comparisonWeekStartDate, '2026-05-11');
  assert.equal(trends.yearOverYear.percent, 26.3);
  assert.equal(trends.yearOverYear.comparisonWeekStartDate, '2025-06-09');
});

test('canesBoxPeriodTrend returns null without enough history for the period', () => {
  assert.equal(canesBoxPeriodTrend([
    { weekStartDate: '2026-06-08', averagePrice: 12 },
  ], 12), null);
  assert.equal(canesBoxPeriodTrend([
    { weekStartDate: '2026-04-14', averagePrice: 10 },
    { weekStartDate: '2026-06-08', averagePrice: 12 },
  ], 12), null);
});

test('formatIndexTrend renders signed percentages and empty states', () => {
  assert.equal(formatIndexTrend({ percent: 3.456, direction: 'higher' }), '+3.5%');
  assert.equal(formatIndexTrend({ percent: -2.111, direction: 'lower' }), '-2.1%');
  assert.equal(formatIndexTrend(null), 'No trend yet');
});

test('formatQualityStatus labels quality states for public readers', () => {
  assert.equal(formatQualityStatus('VERIFIED'), 'Verified');
  assert.equal(formatQualityStatus('PROVISIONAL'), 'Provisional');
  assert.equal(formatQualityStatus('EXCLUDED'), 'Excluded');
  assert.equal(formatQualityStatus(null), '-');
});

test('formatCollectedDate renders stable collection date labels', () => {
  assert.equal(formatCollectedDate('2026-06-08T12:34:56Z'), '2026-06-08');
  assert.equal(formatCollectedDate('2026-06-09T04:30:00Z'), '2026-06-08');
  assert.equal(formatCollectedDate('2026-06-09T05:30:00Z'), '2026-06-09');
  assert.equal(formatCollectedDate('2026-06-08'), '2026-06-08');
  assert.equal(formatCollectedDate(null), '-');
});

test('canesBoxOfficialApiCurl renders a reproducible official menu request for a metro store', () => {
  const curl = canesBoxOfficialApiCurl({ restaurantRef: 'raising-canes-140' });

  assert.match(curl, /https:\/\/gateway\.raisingcanes\.com\/v2\/api\/v1/);
  assert.match(curl, /olo-platform: web/);
  assert.match(curl, /nomnom-platform: web/);
  assert.match(curl, /restaurant\(slug: \$slug\)/);
  assert.match(curl, /"slug":"raising-canes-140"/);
});

test('Cane’s curl copy reports when the clipboard API is unavailable', async () => {
  const button = { textContent: 'Copy curl' };
  const panel = fakeCurlCopyPanel(button);
  const alerts = [];

  bindCanesBoxCurlCopyControl({
    panel,
    clipboard: null,
    showAlertFn: message => alerts.push(message),
  });

  await panel.click();

  assert.deepEqual(alerts, ['Could not copy the official API curl request.']);
  assert.equal(button.textContent, 'Copy curl');
});

test('Cane’s curl copy reports rejected clipboard writes', async () => {
  const button = { textContent: 'Copy curl' };
  const panel = fakeCurlCopyPanel(button);
  const alerts = [];

  bindCanesBoxCurlCopyControl({
    panel,
    clipboard: { writeText: async () => { throw new Error('Permission denied'); } },
    showAlertFn: message => alerts.push(message),
  });

  await panel.click();

  assert.deepEqual(alerts, ['Could not copy the official API curl request.']);
  assert.equal(button.textContent, 'Copy curl');
});

test('Cane’s curl copy confirms success and restores the original button label', async () => {
  const button = { textContent: 'Copy curl' };
  const panel = fakeCurlCopyPanel(button);
  let copiedText = null;
  let resetButton = null;
  let resetDelay = null;

  bindCanesBoxCurlCopyControl({
    panel,
    clipboard: { writeText: async text => { copiedText = text; } },
    showAlertFn: () => assert.fail('Successful copy must not show an alert.'),
    setTimeoutFn: (callback, delay) => {
      resetButton = callback;
      resetDelay = delay;
    },
  });

  await panel.click();

  assert.equal(copiedText, 'curl --get https://gateway.raisingcanes.com/v2/api/v1');
  assert.equal(button.textContent, 'Copied');
  assert.equal(resetDelay, 1600);
  resetButton();
  assert.equal(button.textContent, 'Copy curl');
});

test('canesBoxMetroRowsMarkup renders source and last collection date without quality or status columns', () => {
  const markup = canesBoxMetroRowsMarkup({
    metroPrices: [
      {
        metroName: 'Austin',
        restaurantName: 'Austin Cane\'s',
        price: 12.99,
        sourceName: 'OFFICIAL_API',
        qualityStatus: 'VERIFIED',
        status: 'SUCCESS',
        collectedOn: '2026-06-08T12:34:56Z',
      },
      {
        metroName: 'Houston',
        restaurantName: 'Houston Cane\'s',
        price: 11.49,
        sourceName: 'PUBLIC_MENU',
        qualityStatus: 'PROVISIONAL',
        status: 'SUCCESS',
        sourceFetchedOn: '2026-06-01T09:00:00Z',
      },
      {
        metroName: 'Phoenix',
        restaurantName: 'Phoenix Cane\'s',
        sourceName: 'NONE',
        qualityStatus: 'EXCLUDED',
        status: 'FAILED',
        failureReason: 'HTTP 403',
      },
    ],
  });

  assert.match(markup, /OFFICIAL_API/);
  assert.match(markup, /2026-06-08/);
  assert.match(markup, /2026-06-01/);
  assert.doesNotMatch(markup, /Verified/);
  assert.doesNotMatch(markup, /Provisional/);
  assert.doesNotMatch(markup, /Excluded/);
  assert.doesNotMatch(markup, /HTTP 403/);
});

test('canesBoxMetroTrend returns verified priced weeks for one metro', () => {
  const trend = canesBoxMetroTrend([
    {
      weekStartDate: '2026-06-01',
      metroPrices: [
        { metroName: 'Austin', price: 11.99, status: 'SUCCESS', qualityStatus: 'VERIFIED' },
        { metroName: 'Houston', price: 12.49, status: 'SUCCESS', qualityStatus: 'VERIFIED' },
      ],
    },
    {
      weekStartDate: '2026-06-08',
      metroPrices: [
        { metroName: 'Austin', price: 12.59, status: 'SUCCESS', qualityStatus: 'VERIFIED' },
      ],
    },
    {
      weekStartDate: '2026-06-15',
      metroPrices: [
        { metroName: 'Austin', price: 7.8, status: 'FAILED', qualityStatus: 'EXCLUDED' },
      ],
    },
  ], 'Austin');

  assert.equal(trend.metroName, 'Austin');
  assert.deepEqual(trend.weeks.map(week => week.weekStartDate), ['2026-06-01', '2026-06-08']);
  assert.deepEqual(trend.indexTrend, { percent: 5, direction: 'higher' });
  assert.equal(trend.latest.price, 12.59);
});

test('canesBoxMetroTrendMarkup renders metro-only trend content with monthly YoY and no MoM', () => {
  const markup = canesBoxMetroTrendMarkup({
    metroName: 'Austin',
    latest: {
      weekStartDate: '2026-06-08',
      price: 12.59,
      restaurantName: 'Austin Cane\'s',
      restaurantRef: 'raising-canes-140',
    },
    monthlyYearOverYear: {
      percent: 12.4,
      direction: 'higher',
      latestMonth: '2026-06',
      comparisonMonth: '2025-06',
      latestPrice: 12.59,
      comparisonPrice: 11.20,
    },
    weeks: [
      { weekStartDate: '2026-06-01', averagePrice: 11.99, price: 11.99 },
      { weekStartDate: '2026-06-08', averagePrice: 12.59, price: 12.59 },
    ],
  });

  assert.match(markup, /Austin/);
  assert.match(markup, /Austin Cane&#39;s/);
  assert.match(markup, /\+12\.4%/);
  assert.match(markup, /Jun 2026 vs\. Jun 2025 · monthly/);
  assert.doesNotMatch(markup, /Month over month|MoM/i);
  assert.match(markup, /Weekly Austin Box Combo price/);
  assert.match(markup, /Verify with official API/);
  assert.match(markup, /raising-canes-140/);
});

test('filterWeeksByRange filters trailing windows accurately', () => {
  const weeks = [
    { weekStartDate: '2025-01-06', averagePrice: 11.5 },
    { weekStartDate: '2026-01-05', averagePrice: 12.0 },
    { weekStartDate: '2026-04-06', averagePrice: 12.5 },
    { weekStartDate: '2026-06-08', averagePrice: 13.0 },
  ];
  assert.deepEqual(filterWeeksByRange(weeks, '3m').map(w => w.weekStartDate), ['2026-04-06', '2026-06-08']);
  assert.deepEqual(filterWeeksByRange(weeks, '6m').map(w => w.weekStartDate), ['2026-01-05', '2026-04-06', '2026-06-08']);
  assert.equal(filterWeeksByRange(weeks, 'all').length, 4);
});

test('canesBoxMarketSummary computes cheapest, priciest, spread, median, ATH, ATL, streak, and samples', () => {
  const latest = {
    averagePrice: 13.0,
    metroPrices: [
      { metroName: 'Houston', price: 11.99, status: 'SUCCESS', sampleCount: 3 },
      { metroName: 'Austin', price: 13.00, status: 'SUCCESS', sampleCount: 2 },
      { metroName: 'NYC', price: 15.99, status: 'SUCCESS', sampleCount: 1 },
    ],
  };
  const weeks = [
    { weekStartDate: '2026-05-04', averagePrice: 12.0 },
    { weekStartDate: '2026-05-11', averagePrice: 12.5 },
    { weekStartDate: '2026-05-18', averagePrice: 13.0 },
  ];
  const summary = canesBoxMarketSummary(latest, weeks);
  assert.equal(summary.cheapest.metroName, 'Houston');
  assert.equal(summary.priciest.metroName, 'NYC');
  assert.equal(summary.spread, 4.0);
  assert.equal(summary.median, 13.0);
  assert.equal(summary.totalSamples, 6);
  assert.equal(summary.allTimeLow.price, 12.0);
  assert.equal(summary.allTimeHigh.price, 13.0);
  assert.deepEqual(summary.streak, { direction: 'higher', weeks: 2 });
});

test('compareLocalBoxPrice computes rank and deltas cleanly', () => {
  const latest = {
    averagePrice: 13.0,
    metroPrices: [
      { metroName: 'Houston', price: 11.5, status: 'SUCCESS' },
      { metroName: 'Austin', price: 13.0, status: 'SUCCESS' },
      { metroName: 'NYC', price: 15.5, status: 'SUCCESS' },
    ],
  };
  const result = compareLocalBoxPrice('12.50', latest);
  assert.equal(result.price, 12.5);
  assert.equal(result.rank, 2);
  assert.equal(result.totalMetros, 3);
  assert.equal(result.deltaAvg, -0.5);
  assert.equal(compareLocalBoxPrice('abc', latest), null);
});

test('sortAndFilterMetroRows filters by query and sorts by price and vs-avg', () => {
  const rows = [
    { metroName: 'Austin', restaurantName: 'Main', price: 13.0 },
    { metroName: 'Houston', restaurantName: 'West', price: 11.5 },
    { metroName: 'NYC', restaurantName: 'Times Sq', price: 15.5 },
  ];
  assert.deepEqual(sortAndFilterMetroRows(rows, { query: 'times' }).map(r => r.metroName), ['NYC']);
  assert.deepEqual(sortAndFilterMetroRows(rows, { sort: 'price-asc' }).map(r => r.metroName), ['Houston', 'Austin', 'NYC']);
  assert.deepEqual(sortAndFilterMetroRows(rows, { sort: 'price-desc' }).map(r => r.metroName), ['NYC', 'Austin', 'Houston']);
  assert.deepEqual(sortAndFilterMetroRows(rows, { sort: 'vs-avg', averagePrice: 13.0 }).map(r => r.metroName), ['NYC', 'Austin', 'Houston']);
});

test('buildCanesBoxCsv escapes quotes and neutralizes spreadsheet formula prefixes', () => {
  const csv = buildCanesBoxCsv({
    weeks: [{
      weekStartDate: '2026-06-08',
      metroPrices: [{
        metroName: '=EVIL()',
        restaurantName: 'Store, "One"',
        price: 13.25,
        minPrice: 12.99,
        maxPrice: 13.50,
        sampleCount: 2,
        sourceName: 'OFFICIAL_API',
        collectedOn: '2026-06-08T12:00:00Z',
      }],
    }],
  });
  const lines = csv.split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /'=EVIL\(\)/);
  assert.match(lines[1], /"Store, ""One"""/);
});

test('canesBoxMetroTrendMarkup renders per-store breakdown and collapsible curl safely', () => {
  const markup = canesBoxMetroTrendMarkup({
    metroName: 'Austin',
    latest: {
      weekStartDate: '2026-06-08',
      price: 13.25,
      minPrice: 12.99,
      maxPrice: 13.50,
      sampleCount: 2,
      restaurantName: 'Raising Cane\'s #800',
      restaurantRef: 'raising-canes-800',
      storeSamples: [
        { restaurantRef: 'raising-canes-800', restaurantName: 'Store 800', address: '100 First', price: 12.99, distanceMiles: 1.2, sourceUrl: 'https://order.raisingcanes.com/location/raising-canes-800/menu' },
        { restaurantRef: 'raising-canes-801', restaurantName: 'Store 801', address: '200 Second', price: 13.50, distanceMiles: 2.5, sourceUrl: 'javascript:alert(1)' },
      ],
    },
    periodTrends: {},
    weeks: [
      { weekStartDate: '2026-06-01', averagePrice: 12.99, price: 12.99 },
      { weekStartDate: '2026-06-08', averagePrice: 13.25, price: 13.25 },
    ],
  }, {
    nationalWeeks: [
      { weekStartDate: '2026-06-01', averagePrice: 12.50 },
      { weekStartDate: '2026-06-08', averagePrice: 12.75 },
    ],
  });
  assert.match(markup, /Sampled stores \(2\)/);
  assert.match(markup, /<details class="canes-box-curl-details">/);
  assert.match(markup, /canes-box-chart-baseline/);
  assert.doesNotMatch(markup, /javascript:alert/);
});

test('canesBoxZipResultMarkup renders safe store links and empty state and picks auto-fill price', () => {
  const empty = canesBoxZipResultMarkup({ zipCode: '78701', sampleCount: 0, stores: [] });
  assert.match(empty, /No orderable Raising Cane's stores/);

  const populated = canesBoxZipResultMarkup({
    zipCode: '78701',
    averagePrice: 13.25,
    cached: true,
    stores: [
      { restaurantName: 'Store A', address: '100 Main', distanceMiles: 1.4, price: 12.99, sourceUrl: 'https://order.raisingcanes.com/location/a/menu' },
      { restaurantName: 'Store B', address: '200 Oak', distanceMiles: 2.8, price: 13.50, sourceUrl: 'javascript:alert(1)' },
    ],
  });
  assert.match(populated, /Cached/);
  assert.match(populated, /https:\/\/order\.raisingcanes\.com\/location\/a\/menu/);
  assert.doesNotMatch(populated, /javascript:alert/);
  assert.equal(preferredZipComparisonPrice({ stores: [{ price: 12.99 }], averagePrice: 13.25 }), '12.99');
  assert.equal(preferredZipComparisonPrice({ stores: [], averagePrice: 13.25 }), '13.25');
});

test('isVerifiedMetroPrice rejects provisional, failed, and non-finite values', () => {
  assert.equal(isVerifiedMetroPrice({ status: 'SUCCESS', price: 12.99, qualityStatus: 'VERIFIED' }), true);
  assert.equal(isVerifiedMetroPrice({ status: 'SUCCESS', price: 12.99, qualityStatus: '  ' }), true);
  assert.equal(isVerifiedMetroPrice({ status: 'SUCCESS', price: 12.99, qualityStatus: 'PROVISIONAL' }), false);
  assert.equal(isVerifiedMetroPrice({ status: 'SUCCESS', price: Number.NaN, qualityStatus: 'VERIFIED' }), false);
  assert.equal(isVerifiedMetroPrice({ status: 'FAILED', price: 12.99, qualityStatus: 'VERIFIED' }), false);
});

test('canesBoxPriceMovers and canesBoxIntraMetroSpreads rank changes and store gaps accurately', () => {
  const weeks = [
    {
      weekStartDate: '2026-05-25',
      metroPrices: [
        { metroName: 'Houston', price: 11.5, status: 'SUCCESS', qualityStatus: 'VERIFIED' },
        { metroName: 'Austin', price: 13.0, status: 'SUCCESS', qualityStatus: 'VERIFIED' },
        { metroName: 'Dallas', price: 12.0, status: 'SUCCESS', qualityStatus: 'VERIFIED' },
      ],
    },
    {
      weekStartDate: '2026-06-22',
      metroPrices: [
        { metroName: 'Houston', price: 12.0, minPrice: 11.2, maxPrice: 12.5, sampleCount: 3, status: 'SUCCESS', qualityStatus: 'VERIFIED', storeSamples: [
          { restaurantName: 'Low', price: 11.2 }, { restaurantName: 'High', price: 12.5 },
        ] },
        { metroName: 'Austin', price: 12.75, minPrice: 12.5, maxPrice: 13.0, sampleCount: 2, status: 'SUCCESS', qualityStatus: 'VERIFIED' },
        { metroName: 'Dallas', price: 12.0, status: 'SUCCESS', qualityStatus: 'VERIFIED' },
      ],
    },
  ];
  const movers = canesBoxPriceMovers(weeks);
  assert.equal(movers.movers.length, 2);
  assert.equal(movers.hikes[0].metroName, 'Houston');
  assert.equal(movers.drops[0].metroName, 'Austin');
  const spreads = canesBoxIntraMetroSpreads(weeks[1]);
  assert.equal(spreads.length, 2);
  assert.equal(spreads[0].metroName, 'Houston');
  assert.equal(spreads[0].spread, 1.3);
  assert.equal(spreads[0].cheapestStore.restaurantName, 'Low');
});

test('computeChartScale spaces dates proportionally by UTC ms, formats years, and supports negative pct', () => {
  const scale = computeChartScale([[
    { weekStartDate: '2025-06-23', averagePrice: -2.0 },
    { weekStartDate: '2026-05-18', averagePrice: 0.0 },
    { weekStartDate: '2026-06-22', averagePrice: 3.0 },
  ]], { valueMode: 'pct' });
  assert.equal(scale.spansYears, true);
  assert.ok(scale.min < 0);
  const gap1 = scale.xForDate('2026-05-18') - scale.xForDate('2025-06-23');
  const gap2 = scale.xForDate('2026-06-22') - scale.xForDate('2026-05-18');
  assert.ok(gap1 > gap2 * 5);
  assert.equal(formatChartDateLabel('2025-06-23', true), "Jun '25");
  assert.equal(formatChartDateLabel('2026-06-22', false), 'Jun 22');
});

test('rebaseWeeksToPercentChange, buildUsFoodCpiSeries, and pct chart markup work cleanly', () => {
  const raw = [
    { weekStartDate: '2025-06-23', averagePrice: 12.00 },
    { weekStartDate: '2026-06-22', averagePrice: 12.60 },
  ];
  const pct = rebaseWeeksToPercentChange(raw);
  assert.equal(pct[0].averagePrice, 0);
  assert.equal(pct[1].averagePrice, 5);
  const cpi = buildUsFoodCpiSeries(raw);
  assert.equal(cpi.length, 2);
  assert.equal(cpi[0].averagePrice, 0);
  assert.ok(cpi[1].averagePrice > 0);
  const markup = canesBoxChartMarkup(pct, 'Index', { cpiWeeks: cpi, valueMode: 'pct' });
  assert.match(markup, /canes-box-chart-cpi/);
  assert.match(markup, /CUSR0000SEFV/);
  assert.match(markup, /\+5\.0%/);
});

test('canesBoxMetroTrendMarkup preserves full-history monthly YoY card via summaryTrend', () => {
  const fullTrend = {
    metroName: 'Austin',
    latest: { weekStartDate: '2026-06-22', price: 13.0, restaurantRef: 'rc-1' },
    monthlyYearOverYear: {
      percent: 8.5,
      direction: 'higher',
      latestMonth: '2026-06',
      comparisonMonth: '2025-06',
      latestPrice: 13.0,
      comparisonPrice: 11.98,
    },
    weeks: [
      { weekStartDate: '2025-06-23', averagePrice: 11.98 },
      { weekStartDate: '2026-06-22', averagePrice: 13.0 },
    ],
  };
  const filteredTrend = { ...fullTrend, monthlyYearOverYear: null, weeks: [fullTrend.weeks[1]] };
  const markup = canesBoxMetroTrendMarkup(filteredTrend, { summaryTrend: fullTrend });
  assert.match(markup, /\+8\.5%/);
  assert.doesNotMatch(markup, /No YoY yet/);
  assert.doesNotMatch(markup, /Month over month|MoM/i);

  const nullTrendMarkup = canesBoxMetroTrendMarkup({ ...fullTrend, monthlyYearOverYear: null });
  assert.match(nullTrendMarkup, /No YoY yet/);
});

test('canesBoxShareControl resets to Copy link across rapid double-clicks within 1600ms', async () => {
  const button = fakeShareButton('Copy link');
  const timers = new Map();
  const clearedIds = [];
  let nextTimerId = 0;

  bindCanesBoxShareControl({
    button,
    getUrl: () => 'https://example.test/canes-box-tracker?metro=Austin',
    clipboard: { writeText: async () => {} },
    showAlertFn: () => assert.fail('Successful copy must not show an alert.'),
    setTimeoutFn: (callback, delay) => {
      assert.equal(delay, 1600);
      const id = nextTimerId;
      nextTimerId += 1;
      timers.set(id, callback);
      return id;
    },
    clearTimeoutFn: id => {
      clearedIds.push(id);
      timers.delete(id);
    },
  });

  await button.click();
  assert.equal(button.textContent, 'Copied');
  assert.deepEqual(clearedIds, []);
  assert.equal(timers.size, 1);

  await button.click();
  assert.equal(button.textContent, 'Copied');
  assert.deepEqual(clearedIds, [0]);
  assert.equal(timers.size, 1);

  timers.get(1)();
  assert.equal(button.textContent, 'Copy link');
});

test('canesBoxShareControl keeps active reset timer when a second copy rejects while Copied', async () => {
  const button = fakeShareButton('Copy link');
  const timers = new Map();
  const alerts = [];
  let callCount = 0;
  let clearedCount = 0;

  bindCanesBoxShareControl({
    button,
    getUrl: () => 'https://example.test/canes-box-tracker',
    clipboard: {
      writeText: async () => {
        callCount += 1;
        if (callCount === 2) {
          throw new Error('Clipboard busy');
        }
      },
    },
    showAlertFn: message => alerts.push(message),
    setTimeoutFn: callback => {
      timers.set(1, callback);
      return 1;
    },
    clearTimeoutFn: () => {
      clearedCount += 1;
    },
  });

  await button.click();
  assert.equal(button.textContent, 'Copied');

  await button.click();
  assert.deepEqual(alerts, ['Could not copy the share link.']);
  assert.equal(clearedCount, 0);

  timers.get(1)();
  assert.equal(button.textContent, 'Copy link');
});

test('canesBoxShareControl alerts and keeps Copy link when clipboard API is unavailable', async () => {
  const button = fakeShareButton('Copy link');
  const alerts = [];

  bindCanesBoxShareControl({
    button,
    clipboard: null,
    showAlertFn: message => alerts.push(message),
  });

  await button.click();
  assert.deepEqual(alerts, ['Could not copy the share link.']);
  assert.equal(button.textContent, 'Copy link');
});

test('canesBoxIntraMetroSpreads ignores storeSamples with null or non-finite prices', () => {
  const spreads = canesBoxIntraMetroSpreads({
    metroPrices: [
      {
        metroName: 'Austin',
        price: 12.99,
        sampleCount: 3,
        status: 'SUCCESS',
        qualityStatus: 'VERIFIED',
        storeSamples: [
          { restaurantName: 'Null Price', price: null },
          { restaurantName: 'Bad Price', price: Number.NaN },
          { restaurantName: 'Infinity Price', price: Number.POSITIVE_INFINITY },
          { restaurantName: 'Valid Low', price: 12.50 },
          { restaurantName: 'Valid High', price: 13.25 },
        ],
      },
      {
        metroName: 'Dallas',
        price: 12.00,
        sampleCount: 2,
        status: 'SUCCESS',
        qualityStatus: 'VERIFIED',
        storeSamples: [
          { restaurantName: 'Null Price', price: null },
          { restaurantName: 'Only Real', price: 12.00 },
        ],
      },
    ],
  });

  assert.equal(spreads.length, 1);
  assert.equal(spreads[0].metroName, 'Austin');
  assert.equal(spreads[0].minPrice, 12.50);
  assert.equal(spreads[0].maxPrice, 13.25);
  assert.equal(spreads[0].spread, 0.75);
  assert.equal(spreads[0].cheapestStore.restaurantName, 'Valid Low');
});

test('buildUsFoodCpiSeries skips weeks with non-finite averagePrice values', () => {
  const cpi = buildUsFoodCpiSeries([
    { weekStartDate: '2026-01-05', averagePrice: Number.NaN },
    { weekStartDate: '2026-01-12', averagePrice: Number.POSITIVE_INFINITY },
    { weekStartDate: '2026-01-19', averagePrice: 'not-a-number' },
    { weekStartDate: '2026-01-26', averagePrice: null },
    { weekStartDate: '2026-02-02', averagePrice: 12.00 },
    { weekStartDate: '2026-06-01', averagePrice: 12.50 },
  ]);

  assert.deepEqual(cpi.map(point => point.weekStartDate), ['2026-02-02', '2026-06-01']);
  assert.equal(cpi[0].averagePrice, 0);
  assert.ok(cpi[1].averagePrice > 0);
});

test('computeChartScale enforces strict >= 64px spacing on narrow charts without 36px fallback', () => {
  const narrow = computeChartScale([[
    { weekStartDate: '2026-06-01', averagePrice: 12.00 },
    { weekStartDate: '2026-06-08', averagePrice: 12.25 },
    { weekStartDate: '2026-06-15', averagePrice: 12.50 },
  ]], { width: 122, padLeft: 58, padRight: 24 });

  assert.equal(narrow.plotW, 40);
  assert.equal(narrow.xLabels.length, 1);

  const medium = computeChartScale([[
    { weekStartDate: '2026-06-01', averagePrice: 12.00 },
    { weekStartDate: '2026-06-08', averagePrice: 12.25 },
    { weekStartDate: '2026-06-15', averagePrice: 12.50 },
    { weekStartDate: '2026-06-22', averagePrice: 12.75 },
  ]], { width: 220, padLeft: 58, padRight: 24 });

  for (let i = 1; i < medium.xLabels.length; i += 1) {
    assert.ok(
      medium.xLabels[i].x - medium.xLabels[i - 1].x >= 64,
      `Expected >= 64px gap between labels, got ${medium.xLabels[i].x - medium.xLabels[i - 1].x}`,
    );
  }
});

test('canesBoxMetroRowsMarkup emits data-label attributes and preserves colspan on empty rows', () => {
  const populated = canesBoxMetroRowsMarkup({
    averagePrice: 12.50,
    metroPrices: [{
      metroName: 'Austin',
      restaurantName: 'Austin Store',
      price: 12.99,
      sourceName: 'OFFICIAL_API',
      collectedOn: '2026-06-08T12:00:00Z',
    }],
  });
  assert.match(populated, /data-label="Metro"/);
  assert.match(populated, /data-label="Source">OFFICIAL_API</);
  assert.match(populated, /data-label="Last collected"/);

  const empty = canesBoxMetroRowsMarkup({ metroPrices: [] });
  assert.match(empty, /<td colspan="6">/);
});

test('canes-box-tracker preserves all 29 original public named exports', async () => {
  const trackerModule = await import('../../main/resources/static/js/canes-box-tracker.js');
  const expectedExports = [
    'buildCanesBoxCsv',
    'buildUsFoodCpiSeries',
    'canesBoxChartMarkup',
    'canesBoxChartPoints',
    'canesBoxIndexTrend',
    'canesBoxIntraMetroSpreads',
    'canesBoxMarketSummary',
    'canesBoxMetroRowsMarkup',
    'canesBoxMetroTrend',
    'canesBoxMetroTrendMarkup',
    'canesBoxOfficialApiCurl',
    'canesBoxPeriodTrend',
    'canesBoxPeriodTrends',
    'canesBoxPriceMovers',
    'canesBoxZipResultMarkup',
    'bindCanesBoxCurlCopyControl',
    'compareLocalBoxPrice',
    'computeChartScale',
    'filterWeeksByRange',
    'formatChartDateLabel',
    'formatCollectedDate',
    'formatIndexTrend',
    'formatPeriodTrendContext',
    'formatQualityStatus',
    'formatUsd',
    'isVerifiedMetroPrice',
    'preferredZipComparisonPrice',
    'rebaseWeeksToPercentChange',
    'sortAndFilterMetroRows',
  ];

  assert.equal(expectedExports.length, 29);
  for (const exportName of expectedExports) {
    assert.equal(typeof trackerModule[exportName], 'function', `Missing export ${exportName}`);
  }
});

test('canesBoxChartMarkup emits area wash only for multi-point USD charts and uses r=3.5 dots', () => {
  const twoWeeks = [
    { weekStartDate: '2026-06-01', averagePrice: 12.50 },
    { weekStartDate: '2026-06-08', averagePrice: 12.95 },
  ];
  const usdMarkup = canesBoxChartMarkup(twoWeeks, 'Weekly price', { valueMode: 'usd' });
  assert.match(usdMarkup, /class="canes-box-chart-area"/);
  assert.equal((usdMarkup.match(/class="canes-box-chart-dot"[^>]*r="3\.5"/g) || []).length, 2);

  const singleWeekMarkup = canesBoxChartMarkup([twoWeeks[0]], 'Weekly price', { valueMode: 'usd' });
  assert.doesNotMatch(singleWeekMarkup, /class="canes-box-chart-area"/);

  const pctMarkup = canesBoxChartMarkup(rebaseWeeksToPercentChange(twoWeeks), 'Weekly price', { valueMode: 'pct' });
  assert.doesNotMatch(pctMarkup, /class="canes-box-chart-area"/);
});

test('canesBoxMetroTrendMarkup forwards container width to the SVG chart viewBox', () => {
  const markup = canesBoxMetroTrendMarkup({
    metroName: 'Austin',
    latest: { weekStartDate: '2026-06-08', price: 12.99, restaurantRef: 'rc-140' },
    periodTrends: {},
    weeks: [
      { weekStartDate: '2026-06-01', averagePrice: 12.50, price: 12.50 },
      { weekStartDate: '2026-06-08', averagePrice: 12.99, price: 12.99 },
    ],
  }, { width: 358 });

  assert.match(markup, /viewBox="0 0 358 [0-9]+"/);
});

test('canes-box-tracker preserves all 43 existing named exports and adds export helpers', async () => {
  const trackerModule = await import('../../main/resources/static/js/canes-box-tracker.js');
  const existingExports = [
    'REGION_ORDER',
    'US_CENSUS_REGION_BY_STATE',
    'bindCanesBoxCurlCopyControl',
    'bindCanesBoxShareControl',
    'bindCanesBoxSummaryControl',
    'buildCanesBoxCsv',
    'buildCanesBoxSummaryText',
    'buildUsFoodCpiSeries',
    'canesBoxActiveRegionMarkup',
    'canesBoxChartMarkup',
    'canesBoxChartPoints',
    'canesBoxHistogramMarkup',
    'canesBoxIndexTrend',
    'canesBoxIntraMetroSpreads',
    'canesBoxMarketSummary',
    'canesBoxMetroRowsMarkup',
    'canesBoxMetroTrend',
    'canesBoxMetroTrendMarkup',
    'canesBoxMonthlyYearOverYear',
    'canesBoxOfficialApiCurl',
    'canesBoxPeriodTrend',
    'canesBoxPeriodTrends',
    'canesBoxPriceDistribution',
    'canesBoxPriceMovers',
    'canesBoxRegionalBreakdown',
    'canesBoxRegionalBreakdownMarkup',
    'canesBoxZipResultMarkup',
    'compareLocalBoxPrice',
    'computeChartScale',
    'filterWeeksByRange',
    'formatCalendarMonthLabel',
    'formatChartDateLabel',
    'formatCollectedDate',
    'formatIndexTrend',
    'formatMonthlyYearOverYearContext',
    'formatPeriodTrendContext',
    'formatQualityStatus',
    'formatUsd',
    'isVerifiedMetroPrice',
    'preferredZipComparisonPrice',
    'rebaseWeeksToPercentChange',
    'regionForMetro',
    'sortAndFilterMetroRows',
  ];

  assert.equal(existingExports.length, 43);
  for (const exportName of existingExports) {
    assert.ok(exportName in trackerModule, `Missing export ${exportName}`);
  }
  for (const newExportName of [
    'CANES_INDEX_SERIES_META',
    'buildCanesBoxCitationText',
    'buildCanesBoxHistoricalCsv',
    'buildCanesBoxHistoricalJson',
    'buildPublicationChartSvg',
    'exportSvgToPngBlob',
  ]) {
    assert.ok(newExportName in trackerModule, `Missing new export ${newExportName}`);
  }
});

test('unfiltered buildCanesBoxCsv stays byte-identical to baseline golden output', () => {
  const history = {
    weeks: [{
      weekStartDate: '2026-06-08',
      collectedOn: '2026-06-08T12:00:00Z',
      metroPrices: [
        {
          metroName: 'Austin',
          state: 'TX',
          restaurantName: 'Austin Store, #1',
          price: 12.99,
          minPrice: 12.50,
          maxPrice: 13.49,
          sampleCount: 2,
          sourceName: 'OFFICIAL_API',
          collectedOn: '2026-06-08T12:00:00Z',
        },
        {
          metroName: 'Chicago',
          state: 'IL',
          restaurantName: 'Loop "Main"',
          price: 14.00,
          sampleCount: 1,
          sourceName: 'PUBLIC_MENU',
          sourceFetchedOn: '2026-06-08T09:00:00Z',
        },
      ],
    }],
  };
  const expected = [
    'week_start_date,metro_name,restaurant_name,price_usd,min_price_usd,max_price_usd,sample_count,source_name,collected_on',
    '2026-06-08,Austin,"Austin Store, #1",12.99,12.5,13.49,2,OFFICIAL_API,2026-06-08T12:00:00Z',
    '2026-06-08,Chicago,"Loop ""Main""",14,,,1,PUBLIC_MENU,2026-06-08T09:00:00Z',
  ].join('\n');
  assert.equal(buildCanesBoxCsv(history), expected);
});

test('canes-box-tracker template and CSS lock Quiet regression fixes and remove Bootstrap traps', () => {
  const html = fs.readFileSync('website/src/main/resources/templates/canes-box-tracker.html', 'utf8');
  const css = fs.readFileSync('website/src/main/resources/static/css/tools.css', 'utf8');

  assert.match(html, /data-index-series="raising-canes-box-combo"/);
  assert.match(html, /<link rel="alternate" type="application\/atom\+xml" title="Raising Cane's Box Index" href="https:\/\/www\.christopherbell\.dev\/canes-box-tracker\/feed\.xml" \/>/);
  assert.match(html, /id="canesBoxExportPopover"[\s\S]*?id="canesBoxShareBtn"[\s\S]*?id="canesBoxFeedLink"[^>]*href="\/canes-box-tracker\/feed\.xml"[^>]*>Atom feed \(XML\)<\/a>[\s\S]*?id="canesBoxCopyBadgeBtn"[^>]*>Copy badge Markdown<\/button>[\s\S]*?<\/div>/);
  assert.match(css, /\.canes-box-export-item\s*\{[^}]*display:\s*block;[^}]*text-decoration:\s*none;/s);
  assert.match(html, /role="tablist"[\s\S]*?data-view="overview"[\s\S]*?data-view="regions"[\s\S]*?data-view="markets"[\s\S]*?data-view="data"/);
  assert.match(html, /id="canesMetroDrawer"[^>]*role="dialog"[^>]*aria-modal="true"/);
  assert.match(html, /id="canesZipModal"[^>]*role="dialog"[^>]*aria-modal="true"/);
  assert.match(css, /\.canes-box-metrics strong\.canes-box-index-higher[\s\S]*?color:\s*var\(--cb-danger\)/);
  assert.match(css, /\.canes-box-metrics strong\.canes-box-index-lower[\s\S]*?color:\s*var\(--cb-success\)/);
  assert.match(css, /\.canes-box-metrics strong\.canes-box-index-neutral[\s\S]*?color:\s*var\(--cb-ink\)/);
  assert.match(css, /\.canes-box-chart-dot\s*\{[^}]*opacity:\s*1;[^}]*stroke:\s*var\(--cb-bg\)/s);
  assert.doesNotMatch(css, /\.canes-box-metro-chart svg\s*\{[^}]*min-width:\s*36rem/s);
  assert.doesNotMatch(css, /grid-area:\s*3\s*\/\s*2/);
  assert.doesNotMatch(css, /grid-area:\s*3\s*\/\s*1/);
  assert.match(css, /\.canes-box-toolbar-controls button:hover:not\(\.is-active\)/);
  assert.match(css, /\.canes-box-toolbar-controls button\.is-active\s*\{[^}]*font-weight:\s*500;[^}]*text-decoration:\s*underline 2px var\(--cb-accent\)/s);
  assert.match(css, /body\.canes-box-tracker-page #canesZipLookupBtn[\s\S]*?background-color:\s*var\(--cb-accent-fill\)/);
  assert.match(css, /body\.canes-box-tracker-page \.canes-box-container :is\(\.form-control, \.form-select\):focus/);
});

test('regionForMetro maps U.S. Census regions and falls back to Other', () => {
  assert.equal(regionForMetro({ state: 'TX' }), 'South');
  assert.equal(regionForMetro({ state: 'dc' }), 'South');
  assert.equal(regionForMetro({ state: 'IL' }), 'Midwest');
  assert.equal(regionForMetro({ state: 'CA' }), 'West');
  assert.equal(regionForMetro({ state: 'NY' }), 'Northeast');
  assert.equal(regionForMetro({ state: '' }), 'Other');
  assert.equal(regionForMetro({ state: 'ZZ' }), 'Other');
});

test('canesBoxRegionalBreakdown computes unweighted averages, deltas, and store counts', () => {
  const latest = {
    averagePrice: 13.00,
    metroPrices: [
      { metroName: 'Austin', state: 'TX', price: 12.00, status: 'SUCCESS', qualityStatus: 'VERIFIED', sampleCount: 3 },
      { metroName: 'Houston', state: 'TX', price: 11.00, status: 'SUCCESS', qualityStatus: 'VERIFIED', storeSamples: [{ price: 10.99 }, { price: 11.01 }] },
      { metroName: 'New York', state: 'NY', price: 16.00, status: 'SUCCESS', qualityStatus: 'VERIFIED' },
      { metroName: 'Boston', state: 'MA', price: 15.00, status: 'FAILED', qualityStatus: 'EXCLUDED' },
    ],
  };
  const breakdown = canesBoxRegionalBreakdown(latest);
  const south = breakdown.regions.find(r => r.region === 'South');
  const northeast = breakdown.regions.find(r => r.region === 'Northeast');

  assert.equal(south.averagePrice, 11.50);
  assert.equal(south.deltaVsNational, -1.50);
  assert.equal(south.metroCount, 2);
  assert.equal(south.verifiedMetroCount, 2);
  assert.equal(south.storeCount, 5);
  assert.equal(northeast.averagePrice, 16.00);
  assert.equal(northeast.metroCount, 2);
  assert.equal(northeast.verifiedMetroCount, 1);
  assert.equal(northeast.storeCount, 1);
  assert.equal(breakdown.regions.some(r => r.region === 'Other'), false);

  const markup = canesBoxRegionalBreakdownMarkup(latest, { selectedRegion: 'South' });
  assert.match(markup, /class="canes-box-region-card is-active" data-region="South" aria-pressed="true"/);
  assert.match(canesBoxActiveRegionMarkup('South'), /data-clear-region="true"/);
  assert.equal(canesBoxActiveRegionMarkup(''), '');
});

test('region filter composes with search, sort, and filtered CSV while keeping unfiltered CSV intact', () => {
  const history = {
    latest: {
      weekStartDate: '2026-06-08',
      averagePrice: 13.00,
      metroPrices: [
        { metroName: 'Austin', state: 'TX', restaurantName: 'South Store', price: 12.00 },
        { metroName: 'Dallas', state: 'TX', restaurantName: 'North Store', price: 13.00 },
        { metroName: 'Chicago', state: 'IL', restaurantName: 'Loop Store', price: 14.00 },
      ],
    },
    weeks: [{
      weekStartDate: '2026-06-08',
      metroPrices: [
        { metroName: 'Austin', state: 'TX', restaurantName: 'South Store', price: 12.00 },
        { metroName: 'Dallas', state: 'TX', restaurantName: 'North Store', price: 13.00 },
        { metroName: 'Chicago', state: 'IL', restaurantName: 'Loop Store', price: 14.00 },
      ],
    }],
  };

  assert.deepEqual(
    sortAndFilterMetroRows(history.latest.metroPrices, { region: 'South', query: 'north', sort: 'price-desc' })
      .map(r => r.metroName),
    ['Dallas']);
  assert.equal(buildCanesBoxCsv(history).split('\n').length, 4);
  const filteredCsv = buildCanesBoxCsv(history, { region: 'South', query: 'austin' });
  assert.equal(filteredCsv.split('\n').length, 2);
  assert.match(filteredCsv, /Austin/);
  assert.doesNotMatch(filteredCsv, /Chicago/);
});

test('canesBoxPriceDistribution flattens verified storeSamples, falls back when empty, and adapts buckets', () => {
  const mixed = canesBoxPriceDistribution({
    averagePrice: 12.50,
    metroPrices: [
      {
        metroName: 'Austin',
        price: 12.00,
        status: 'SUCCESS',
        qualityStatus: 'VERIFIED',
        storeSamples: [{ price: 11.75 }, { price: 12.25 }],
      },
      {
        metroName: 'Dallas',
        price: 13.10,
        status: 'SUCCESS',
        qualityStatus: 'VERIFIED',
        storeSamples: [],
      },
      {
        metroName: 'Stale',
        price: 9.00,
        status: 'SUCCESS',
        qualityStatus: 'PROVISIONAL',
        storeSamples: [{ price: 9.00 }],
      },
    ],
  });
  assert.equal(mixed.sourceMode, 'mixed');
  assert.equal(mixed.sampleCount, 3);
  assert.equal(mixed.bucketSize, 0.50);
  assert.equal(mixed.buckets.reduce((sum, b) => sum + b.count, 0), 3);

  const narrow = canesBoxPriceDistribution({
    averagePrice: 12.20,
    metroPrices: [
      { metroName: 'A', price: 12.00, status: 'SUCCESS', qualityStatus: 'VERIFIED' },
      { metroName: 'B', price: 12.60, status: 'SUCCESS', qualityStatus: 'VERIFIED' },
    ],
  });
  assert.equal(narrow.bucketSize, 0.25);

  const wide = canesBoxPriceDistribution({
    averagePrice: 15.00,
    metroPrices: [
      { metroName: 'A', price: 11.00, status: 'SUCCESS', qualityStatus: 'VERIFIED' },
      { metroName: 'B', price: 17.00, status: 'SUCCESS', qualityStatus: 'VERIFIED' },
    ],
  });
  assert.equal(wide.bucketSize, 1.00);

  const huge = canesBoxPriceDistribution({
    averagePrice: 20.00,
    metroPrices: [
      { metroName: 'A', price: 10.00, status: 'SUCCESS', qualityStatus: 'VERIFIED' },
      { metroName: 'B', price: 32.00, status: 'SUCCESS', qualityStatus: 'VERIFIED' },
    ],
  });
  assert.ok(huge.buckets.length <= 16);

  const svg = canesBoxHistogramMarkup(mixed, { width: 358 });
  assert.match(svg, /viewBox="0 0 358 [0-9]+"/);
  assert.match(svg, /class="canes-box-histogram-avg"/);
  assert.match(svg, /Avg \$12\.50/);
  assert.match(svg, /data-readout-target="histogram"/);
});

test('buildCanesBoxSummaryText includes monthly YoY, omits MoM, and handles N/A fallbacks cleanly', () => {
  const minimal = buildCanesBoxSummaryText({
    latest: {
      weekStartDate: '2026-06-08',
      averagePrice: 12.99,
      verifiedMetroCount: 1,
      totalMetroCount: 1,
      metroPrices: [{ metroName: 'Austin', state: 'TX', price: 12.99, status: 'SUCCESS', qualityStatus: 'VERIFIED' }],
    },
    weeks: [{ weekStartDate: '2026-06-08', averagePrice: 12.99 }],
  }, { url: 'https://example.test/canes-box-tracker' });
  assert.match(minimal, /Week of 2026-06-08/);
  assert.match(minimal, /YoY: N\/A/);
  assert.doesNotMatch(minimal, /MoM/i);
  assert.match(minimal, /Regional spread: N\/A/);
  assert.match(minimal, /https:\/\/example\.test\/canes-box-tracker/);

  const rich = buildCanesBoxSummaryText({
    latest: {
      weekStartDate: '2026-06-08',
      averagePrice: 13.50,
      verifiedMetroCount: 2,
      totalMetroCount: 2,
      metroPrices: [
        { metroName: 'Austin', state: 'TX', price: 12.00, status: 'SUCCESS', qualityStatus: 'VERIFIED' },
        { metroName: 'NYC', state: 'NY', price: 15.00, status: 'SUCCESS', qualityStatus: 'VERIFIED' },
      ],
    },
    weeks: [
      { weekStartDate: '2025-06-09', averagePrice: 12.00 },
      { weekStartDate: '2026-05-11', averagePrice: 13.00 },
      { weekStartDate: '2026-06-08', averagePrice: 13.50 },
    ],
  }, { url: 'https://example.test/canes-box-tracker?metro=Austin' });
  assert.match(rich, /Regional spread: South \(\$12\.00\) to Northeast \(\$15\.00\), spread \$3\.00/);
  assert.doesNotMatch(rich, /MoM/i);
  assert.match(rich, /YoY: \+12\.5% \(Jun 2026 vs\. Jun 2025\)/);
});

test('canesBoxMonthlyYearOverYear averages calendar months, matches exact prior year, rolls over, and falls back', () => {
  // Multiple weeks in Dec 2025 and Dec 2026 averaged arithmetically
  const decTrend = canesBoxMonthlyYearOverYear([
    { weekStartDate: '2025-12-01', averagePrice: 11.60 },
    { weekStartDate: '2025-12-15', averagePrice: 12.00 },
    { weekStartDate: '2025-12-22', averagePrice: null },
    { weekStartDate: '2026-12-07', averagePrice: 12.30 },
    { weekStartDate: '2026-12-14', averagePrice: 12.60 },
  ]);
  assert.deepEqual(decTrend, {
    percent: 5.5,
    direction: 'higher',
    latestMonth: '2026-12',
    comparisonMonth: '2025-12',
    latestPrice: 12.45,
    comparisonPrice: 11.80,
    latestWeekCount: 2,
    comparisonWeekCount: 2,
  });
  assert.equal(formatCalendarMonthLabel('2026-12'), 'Dec 2026');
  assert.equal(
    formatMonthlyYearOverYearContext(decTrend),
    'Dec 2026 avg ($12.45) vs. Dec 2025 avg ($11.80) · updates monthly',
  );

  // Rolls forward automatically to Jan 2027 vs Jan 2026 once Jan 2026 exists
  const rolledOver = canesBoxMonthlyYearOverYear([
    { weekStartDate: '2025-12-08', averagePrice: 11.80 },
    { weekStartDate: '2026-01-05', averagePrice: 12.00 },
    { weekStartDate: '2026-12-07', averagePrice: 12.45 },
    { weekStartDate: '2027-01-04', averagePrice: 12.60 },
  ]);
  assert.equal(rolledOver.latestMonth, '2027-01');
  assert.equal(rolledOver.comparisonMonth, '2026-01');
  assert.equal(rolledOver.percent, 5);

  // Falls back cleanly to Dec 2026 vs Dec 2025 when Jan 2027 lacks a Jan 2026 match
  const fallback = canesBoxMonthlyYearOverYear([
    { weekStartDate: '2025-12-08', averagePrice: 11.80 },
    { weekStartDate: '2026-12-07', averagePrice: 12.45 },
    { weekStartDate: '2027-01-04', averagePrice: 12.90 },
  ]);
  assert.equal(fallback.latestMonth, '2026-12');
  assert.equal(fallback.comparisonMonth, '2025-12');

  // Empty / missing prior year / non-positive prior average return null
  assert.equal(canesBoxMonthlyYearOverYear([]), null);
  assert.equal(canesBoxMonthlyYearOverYear([
    { weekStartDate: '2026-05-04', averagePrice: 12.00 },
    { weekStartDate: '2026-06-08', averagePrice: 12.50 },
  ]), null);
  assert.equal(canesBoxMonthlyYearOverYear([
    { weekStartDate: '2025-12-01', averagePrice: 0 },
    { weekStartDate: '2026-12-07', averagePrice: 12.45 },
  ]), null);

  // Metro trend exposes monthlyYearOverYear computed from verified weeks only
  const metroTrend = canesBoxMetroTrend([
    {
      weekStartDate: '2025-12-01',
      metroPrices: [{ metroName: 'Austin', price: 11.50, status: 'SUCCESS', qualityStatus: 'VERIFIED' }],
    },
    {
      weekStartDate: '2026-12-07',
      metroPrices: [{ metroName: 'Austin', price: 12.65, status: 'SUCCESS', qualityStatus: 'VERIFIED' }],
    },
    {
      weekStartDate: '2027-01-04',
      metroPrices: [{ metroName: 'Austin', price: 13.00, status: 'FAILED', qualityStatus: 'EXCLUDED' }],
    },
  ], 'Austin');
  assert.equal(metroTrend.monthlyYearOverYear.latestMonth, '2026-12');
  assert.equal(metroTrend.monthlyYearOverYear.percent, 10);
});

test('canes-box-tracker template and scripts remove all MoM UI elements', () => {
  const html = fs.readFileSync('website/src/main/resources/templates/canes-box-tracker.html', 'utf8');
  const trackerJs = fs.readFileSync('website/src/main/resources/static/js/canes-box-tracker.js', 'utf8');
  const viewsJs = fs.readFileSync('website/src/main/resources/static/js/lib/canes-box-views.js', 'utf8');

  assert.doesNotMatch(html, /canesBoxMonthIndexNumber|canesBoxMonthIndexContext|Month over month|No MoM yet/i);
  assert.match(html, /Needs priced data in the same month one year ago\./);
  assert.doesNotMatch(trackerJs, /canesBoxMonthIndexNumber|canesBoxMonthIndexContext|monthIndexNumber|monthIndexContext|No MoM yet/);
  assert.doesNotMatch(viewsJs, /Month over month|No MoM yet/);
});

test('bindCanesBoxSummaryControl cancels prior timer on rapid clicks and reports errors', async () => {
  const button = fakeShareButton('Copy summary');
  const timers = new Map();
  const clearedIds = [];
  let nextTimerId = 0;
  let copiedText = '';

  bindCanesBoxSummaryControl({
    button,
    getSummary: () => 'Raising Canes Box Index Summary',
    clipboard: { writeText: async text => { copiedText = text; } },
    showAlertFn: () => assert.fail('Successful copy must not show an alert.'),
    setTimeoutFn: callback => {
      const id = nextTimerId;
      nextTimerId += 1;
      timers.set(id, callback);
      return id;
    },
    clearTimeoutFn: id => {
      clearedIds.push(id);
      timers.delete(id);
    },
  });

  await button.click();
  assert.equal(copiedText, 'Raising Canes Box Index Summary');
  assert.equal(button.textContent, 'Copied');
  await button.click();
  assert.deepEqual(clearedIds, [0]);
  timers.get(1)();
  assert.equal(button.textContent, 'Copy summary');

  const failingButton = fakeShareButton('Copy summary');
  const alerts = [];
  bindCanesBoxSummaryControl({
    button: failingButton,
    clipboard: null,
    showAlertFn: message => alerts.push(message),
  });
  await failingButton.click();
  assert.deepEqual(alerts, ['Could not copy the index summary.']);
});

test('createLazyHistoryLoader fetches once, coalesces concurrent callers, and retries after failure', async () => {
  let calls = 0;
  let loaded = false;
  let loadedPayload = null;
  let releaseFirst;
  const loader = createLazyHistoryLoader({
    fetchFullHistory: () => {
      calls += 1;
      if (calls === 1) {
        return new Promise((_resolve, reject) => {
          releaseFirst = () => reject(new Error('network down'));
        });
      }
      return Promise.resolve({ latest: { weekStartDate: '2026-06-08' }, weeks: [] });
    },
    isFullLoaded: () => loaded,
    onLoaded: payload => {
      loaded = true;
      loadedPayload = payload;
    },
  });

  const firstAttempt = loader();
  const concurrentAttempt = loader();
  assert.equal(calls, 1);
  releaseFirst();
  await assert.rejects(firstAttempt, /network down/);
  await assert.rejects(concurrentAttempt, /network down/);
  assert.equal(loaded, false);

  const retryResult = await loader();
  assert.equal(calls, 2);
  assert.equal(loaded, true);
  assert.deepEqual(loadedPayload, retryResult);

  assert.equal(await loader(), null);
  assert.equal(calls, 2);
});

test('api routes expose Canes summary history endpoint', async () => {
  const { API } = await import('../../main/resources/static/js/lib/api.js');
  assert.equal(API.canesBoxTracker.history, '/api/canes-box-tracker/2026-06-04/history');
  assert.equal(API.canesBoxTracker.historySummary, '/api/canes-box-tracker/2026-06-04/history?view=summary');
});

function fakeShareButton(initialLabel) {
  let clickHandler = null;
  return {
    textContent: initialLabel,
    addEventListener(name, handler) {
      if (name === 'click') {
        clickHandler = handler;
      }
    },
    click() {
      return clickHandler?.();
    },
  };
}

function fakeCurlCopyPanel(button) {
  let clickHandler = null;
  return {
    addEventListener(name, handler) {
      if (name === 'click') {
        clickHandler = handler;
      }
    },
    querySelector(selector) {
      assert.equal(selector, '.canes-box-official-curl code');
      return { textContent: 'curl --get https://gateway.raisingcanes.com/v2/api/v1' };
    },
    click() {
      return clickHandler?.({
        target: {
          closest(selector) {
            assert.equal(selector, '.canes-box-copy-curl');
            return button;
          },
        },
      });
    },
  };
}
