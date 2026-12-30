import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CANES_INDEX_SERIES_META,
  buildCanesBoxBadgeMarkdown,
  buildCanesBoxCitationText,
  buildCanesBoxHistoricalCsv,
  buildCanesBoxHistoricalJson,
  buildPublicationChartSvg,
  escapeXmlText,
  exportSvgToPngBlob,
} from '../../main/resources/static/js/lib/canes-box-export.js';

const SAMPLE_WEEKS = [
  {
    weekStartDate: '2025-12-08',
    averagePrice: 12.00,
    verifiedMetroCount: 2,
    totalMetroCount: 2,
    collectedOn: '2025-12-08T12:00:00Z',
    metroPrices: [
      {
        metroName: 'Austin',
        state: 'TX',
        restaurantName: 'Austin South',
        restaurantRef: 'rc-140',
        price: 11.50,
        minPrice: 11.25,
        maxPrice: 11.75,
        sampleCount: 2,
        qualityStatus: 'VERIFIED',
        sourceName: 'OFFICIAL_API',
        collectedOn: '2025-12-08T12:00:00Z',
      },
      {
        metroName: 'Chicago',
        state: 'IL',
        restaurantName: 'Loop',
        restaurantRef: 'rc-200',
        price: 12.50,
        sampleCount: 1,
        qualityStatus: 'VERIFIED',
        sourceName: 'OFFICIAL_API',
        collectedOn: '2025-12-08T12:00:00Z',
      },
    ],
  },
  {
    weekStartDate: '2026-12-14',
    averagePrice: 12.60,
    verifiedMetroCount: 2,
    totalMetroCount: 2,
    collectedOn: '2026-12-14T12:00:00Z',
    metroPrices: [
      {
        metroName: 'Austin',
        state: 'TX',
        restaurantName: 'Austin South',
        restaurantRef: 'rc-140',
        price: 12.10,
        minPrice: 11.99,
        maxPrice: 12.25,
        sampleCount: 3,
        qualityStatus: 'VERIFIED',
        sourceName: 'OFFICIAL_API',
        collectedOn: '2026-12-14T12:00:00Z',
      },
      {
        metroName: 'Chicago',
        state: 'IL',
        restaurantName: 'Loop',
        restaurantRef: 'rc-200',
        price: 13.10,
        sampleCount: 1,
        qualityStatus: 'VERIFIED',
        sourceName: 'OFFICIAL_API',
        collectedOn: '2026-12-14T12:00:00Z',
      },
    ],
  },
];

test('CANES_INDEX_SERIES_META exposes all 12 frozen flagship series fields', () => {
  assert.equal(Object.isFrozen(CANES_INDEX_SERIES_META), true);
  assert.deepEqual(Object.keys(CANES_INDEX_SERIES_META).toSorted(), [
    'apiHistoryPath',
    'apiNearbyZipPath',
    'benchmarkLabel',
    'cadence',
    'currency',
    'id',
    'itemName',
    'regionScheme',
    'shortTitle',
    'sourcePath',
    'taxBasis',
    'title',
  ]);
  assert.equal(CANES_INDEX_SERIES_META.id, 'raising-canes-box-combo');
  assert.equal(CANES_INDEX_SERIES_META.sourcePath, 'christopherbell.dev/canes-box-tracker');
});

test('escapeXmlText escapes XML special characters cleanly', () => {
  assert.equal(
    escapeXmlText('<Austin & "Co"> \'#1\''),
    '&lt;Austin &amp; &quot;Co&quot;&gt; &apos;#1&apos;',
  );
});

test('buildPublicationChartSvg renders dark and light themes with footer and zero unsafe constructs', () => {
  const darkSvg = buildPublicationChartSvg({
    title: "Raising Cane's Box Index <Test>",
    subtitle: 'Weekly "pre-tax" series',
    weeks: SAMPLE_WEEKS,
    yoyText: '+5.0% YoY',
    weekStartDate: '2026-12-14',
    theme: 'dark',
  });
  assert.match(darkSvg, /width="1200" height="675" viewBox="0 0 1200 675"/);
  assert.match(darkSvg, /fill="#1c211f"/);
  assert.match(darkSvg, /Raising Cane&apos;s Box Index &lt;Test&gt;/);
  assert.match(darkSvg, /Weekly &quot;pre-tax&quot; series/);
  assert.match(darkSvg, /Source: christopherbell\.dev\/canes-box-tracker · Weekly pre-tax Box Combo index · Week of 2026-12-14/);
  assert.doesNotMatch(darkSvg, /<foreignObject|<script|\bhref=|\bxlink:href=|@import|\burl\(/i);

  const lightSvg = buildPublicationChartSvg({
    weeks: SAMPLE_WEEKS,
    weekStartDate: '2026-12-14',
    theme: 'light',
    valueMode: 'pct',
    cpiWeeks: [
      { weekStartDate: '2025-12-08', averagePrice: 0 },
      { weekStartDate: '2026-12-14', averagePrice: 3.8 },
    ],
  });
  assert.match(lightSvg, /fill="#f8f7f1"/);
  assert.match(lightSvg, /CPI: BLS CUSR0000SEFV, rebased 0\.0%/);
  assert.doesNotMatch(lightSvg, /<foreignObject|<script|\bhref=|\bxlink:href=|@import|\burl\(/i);
});

test('buildPublicationChartSvg renders an accessible empty-state SVG when weeks are empty', () => {
  const emptySvg = buildPublicationChartSvg({ weeks: [], theme: 'dark' });
  assert.match(emptySvg, /No weekly prices have been collected yet\./);
  assert.match(emptySvg, /No weekly data/);
});

test('exportSvgToPngBlob renders at 2x dimensions and revokes object URL on success and failure', async () => {
  const validSvg = buildPublicationChartSvg({ weeks: SAMPLE_WEEKS, theme: 'light' });
  const revokedUrls = [];
  let canvasWidth = 0;
  let canvasHeight = 0;
  const fakePngBlob = { type: 'image/png', size: 1024 };

  const result = await exportSvgToPngBlob(validSvg, 1200, 675, {
    scale: 2,
    createObjectURL: () => 'blob:fake-svg-url',
    revokeObjectURL: url => revokedUrls.push(url),
    createImage: () => {
      const image = { onload: null, onerror: null };
      Object.defineProperty(image, 'src', {
        set() {
          queueMicrotask(() => image.onload?.());
        },
      });
      return image;
    },
    createCanvas: () => ({
      get width() { return canvasWidth; },
      set width(value) { canvasWidth = value; },
      get height() { return canvasHeight; },
      set height(value) { canvasHeight = value; },
      getContext: () => ({ drawImage() {} }),
      toBlob: callback => callback(fakePngBlob),
    }),
  });

  assert.equal(result, fakePngBlob);
  assert.equal(canvasWidth, 2400);
  assert.equal(canvasHeight, 1350);
  assert.deepEqual(revokedUrls, ['blob:fake-svg-url']);

  const failedRevocations = [];
  await assert.rejects(
    () => exportSvgToPngBlob(validSvg, 1200, 675, {
      createObjectURL: () => 'blob:fail-url',
      revokeObjectURL: url => failedRevocations.push(url),
      createImage: () => {
        const image = { onload: null, onerror: null };
        Object.defineProperty(image, 'src', {
          set() {
            queueMicrotask(() => image.onerror?.(new Error('decode error')));
          },
        });
        return image;
      },
      createCanvas: () => ({ getContext: () => ({ drawImage() {} }), toBlob() {} }),
    }),
    /Could not decode SVG markup/,
  );
  assert.deepEqual(failedRevocations, ['blob:fail-url']);

  const taintRevocations = [];
  await assert.rejects(
    () => exportSvgToPngBlob(validSvg, 1200, 675, {
      createObjectURL: () => 'blob:taint-url',
      revokeObjectURL: url => taintRevocations.push(url),
      createImage: () => {
        const image = { onload: null, onerror: null };
        Object.defineProperty(image, 'src', {
          set() {
            queueMicrotask(() => image.onload?.());
          },
        });
        return image;
      },
      createCanvas: () => ({
        width: 0,
        height: 0,
        getContext: () => ({ drawImage() {} }),
        toBlob: () => { throw new Error('Tainted canvases may not be exported'); },
      }),
    }),
    /Canvas PNG export failed/,
  );
  assert.deepEqual(taintRevocations, ['blob:taint-url']);

  await assert.rejects(() => exportSvgToPngBlob('<svg><foreignObject></foreignObject></svg>'), /disallowed/);
  await assert.rejects(() => exportSvgToPngBlob('<svg><image href="https://example.test/x.png"/></svg>'), /disallowed/);
  await assert.rejects(() => exportSvgToPngBlob('<svg><style>@import url("x");</style></svg>'), /disallowed/);
  await assert.rejects(() => exportSvgToPngBlob(''), /non-empty/);
});

test('buildCanesBoxHistoricalCsv enforces 16 columns, RFC 4180 quoting, formula safety, and metro filtering', () => {
  const dirtyWeeks = [{
    weekStartDate: '2026-12-14',
    averagePrice: 12.60,
    verifiedMetroCount: 2,
    totalMetroCount: 2,
    metroPrices: [
      {
        metroName: '=EVIL()',
        state: 'TX',
        restaurantName: 'Store, "Prime"',
        restaurantRef: '@ref',
        price: 12.10,
        minPrice: 11.99,
        maxPrice: 12.25,
        sampleCount: 3,
        qualityStatus: 'VERIFIED',
        sourceName: '+OFFICIAL',
        collectedOn: '-2026-12-14',
      },
      {
        metroName: 'Austin',
        state: 'TX',
        restaurantName: 'South',
        restaurantRef: 'rc-140',
        price: 12.10,
        sampleCount: 1,
        qualityStatus: 'VERIFIED',
        sourceName: 'OFFICIAL_API',
        collectedOn: '2026-12-14T12:00:00Z',
      },
    ],
  }];

  const allCsv = buildCanesBoxHistoricalCsv(dirtyWeeks);
  const lines = allCsv.split('\n');
  assert.equal(
    lines[0],
    'week_start_date,national_average_usd,national_verified_metros,national_total_metros,metro_name,state,region,restaurant_name,restaurant_ref,price_usd,min_price_usd,max_price_usd,sample_count,quality_status,source_name,collected_on',
  );
  assert.equal(lines.length, 3);
  assert.match(lines[1], /'=EVIL\(\)/);
  assert.match(lines[1], /"Store, ""Prime"""/);
  assert.match(lines[1], /'@ref/);
  assert.match(lines[1], /'\+OFFICIAL/);
  assert.match(lines[1], /'-2026-12-14/);

  const metroCsv = buildCanesBoxHistoricalCsv(SAMPLE_WEEKS, { metroName: 'Austin' });
  const metroLines = metroCsv.split('\n');
  assert.equal(metroLines.length, 3);
  assert.match(metroLines[1], /,Austin,TX,South,/);
  assert.doesNotMatch(metroCsv, /Chicago/);
});

test('buildCanesBoxHistoricalJson outputs structured schema with deterministic timestamp and filter support', () => {
  const jsonText = buildCanesBoxHistoricalJson(
    { latest: SAMPLE_WEEKS[1], weeks: SAMPLE_WEEKS },
    { metroName: 'Austin', generatedAt: '2026-12-28T00:00:00.000Z' },
  );
  const parsed = JSON.parse(jsonText);
  assert.equal(parsed.schemaVersion, '1.0');
  assert.equal(parsed.generatedAt, '2026-12-28T00:00:00.000Z');
  assert.equal(parsed.series.id, 'raising-canes-box-combo');
  assert.deepEqual(parsed.filters, { metroName: 'Austin' });
  assert.equal(parsed.summary.weekCount, 2);
  assert.equal(parsed.summary.latestWeekStartDate, '2026-12-14');
  assert.equal(parsed.summary.latestAveragePrice, 12.10);
  assert.equal(parsed.summary.verifiedMetroCount, 1);
  assert.equal(parsed.summary.totalMetroCount, 1);
  assert.equal(parsed.summary.monthlyYearOverYear.percent, 5.2);
  assert.equal(parsed.latest.metroPrices.length, 1);
  assert.equal(parsed.latest.metroPrices[0].metroName, 'Austin');
  assert.equal(parsed.weeks.every(week => week.metroPrices.length === 1), true);
});

test('buildCanesBoxBadgeMarkdown encodes metros, strips controls, escapes brackets, and guards origin', () => {
  assert.equal(
    buildCanesBoxBadgeMarkdown(),
    "[![Raising Cane's Box Index](https://www.christopherbell.dev/canes-box-tracker/badge.svg)](https://www.christopherbell.dev/canes-box-tracker)",
  );
  assert.equal(
    buildCanesBoxBadgeMarkdown({ metroName: 'Dallas-Fort Worth & More' }),
    "[![Raising Cane's Box Index · Dallas-Fort Worth & More](https://www.christopherbell.dev/canes-box-tracker/badge.svg?metro=Dallas-Fort%20Worth%20%26%20More)](https://www.christopherbell.dev/canes-box-tracker?metro=Dallas-Fort%20Worth%20%26%20More)",
  );
  assert.equal(
    buildCanesBoxBadgeMarkdown({
      metroName: 'Austin\r\n\\[test]\\\u0007',
      origin: 'https://preview.example.test///',
    }),
    "[![Raising Cane's Box Index · Austin \\\\\\[test\\]\\\\](https://preview.example.test/canes-box-tracker/badge.svg?metro=Austin%20%5C%5Btest%5D%5C)](https://preview.example.test/canes-box-tracker?metro=Austin%20%5C%5Btest%5D%5C)",
  );
  assert.equal(
    buildCanesBoxBadgeMarkdown({ metroName: '   ', origin: 'javascript:alert(1)' }),
    "[![Raising Cane's Box Index](https://www.christopherbell.dev/canes-box-tracker/badge.svg)](https://www.christopherbell.dev/canes-box-tracker)",
  );
});

test('buildCanesBoxCitationText formats populated and empty citations cleanly', () => {
  assert.equal(
    buildCanesBoxCitationText(
      { weekStartDate: '2026-12-14', verifiedMetroCount: 28, averagePrice: 12.60 },
      'https://christopherbell.dev/canes-box-tracker',
    ),
    "Raising Cane's Box Index (Week of 2026-12-14). Weekly pre-tax Box Combo price index (28 verified metros, avg $12.60). christopherbell.dev. https://christopherbell.dev/canes-box-tracker",
  );
  assert.equal(
    buildCanesBoxCitationText(null, ''),
    "Raising Cane's Box Index (No weekly data yet). Weekly pre-tax Box Combo price index. christopherbell.dev.",
  );
});
