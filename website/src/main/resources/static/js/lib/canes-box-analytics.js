import { safeHttpUrl } from './util.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Canonical display order for U.S. Census regions plus fallback. */
export const REGION_ORDER = ['South', 'Midwest', 'West', 'Northeast', 'Other'];

/** Official U.S. Census Bureau region mapping for all 50 states and DC. */
export const US_CENSUS_REGION_BY_STATE = Object.freeze({
  // South
  AL: 'South', AR: 'South', DC: 'South', DE: 'South', FL: 'South',
  GA: 'South', KY: 'South', LA: 'South', MD: 'South', MS: 'South',
  NC: 'South', OK: 'South', SC: 'South', TN: 'South', TX: 'South',
  VA: 'South', WV: 'South',
  // Midwest
  IA: 'Midwest', IL: 'Midwest', IN: 'Midwest', KS: 'Midwest', MI: 'Midwest',
  MN: 'Midwest', MO: 'Midwest', ND: 'Midwest', NE: 'Midwest', OH: 'Midwest',
  SD: 'Midwest', WI: 'Midwest',
  // West
  AK: 'West', AZ: 'West', CA: 'West', CO: 'West', HI: 'West',
  ID: 'West', MT: 'West', NM: 'West', NV: 'West', OR: 'West',
  UT: 'West', WA: 'West', WY: 'West',
  // Northeast
  CT: 'Northeast', MA: 'Northeast', ME: 'Northeast', NH: 'Northeast',
  NJ: 'Northeast', NY: 'Northeast', PA: 'Northeast', RI: 'Northeast', VT: 'Northeast',
});

/** Resolve the U.S. Census region for one metro row, falling back to Other. */
export function regionForMetro(metroPrice) {
  const code = String(metroPrice?.state ?? '').trim().toUpperCase();
  return US_CENSUS_REGION_BY_STATE[code] || 'Other';
}

function storeCountForVerifiedMetro(metroPrice) {
  const samples = Array.isArray(metroPrice?.storeSamples)
    ? metroPrice.storeSamples.filter(sample => sample && sample.price != null && Number.isFinite(Number(sample.price)))
    : [];
  const reportedCount = Math.max(Number(metroPrice?.sampleCount || 0), samples.length);
  return reportedCount > 0 ? reportedCount : 1;
}

/**
 * Reference index anchors for BLS Food Away From Home CPI (CUSR0000SEFV, 1982-84=100).
 * Used only as a transparent normalized % change benchmark without runtime external calls.
 */
const US_FOOD_CPI_ANCHORS = [
  ['2023-01-01', 347.9],
  ['2023-04-01', 351.8],
  ['2023-07-01', 355.0],
  ['2023-10-01', 358.2],
  ['2024-01-01', 362.0],
  ['2024-04-01', 366.2],
  ['2024-07-01', 369.5],
  ['2024-10-01', 372.4],
  ['2025-01-01', 375.9],
  ['2025-04-01', 379.5],
  ['2025-07-01', 383.1],
  ['2025-10-01', 386.6],
  ['2026-01-01', 390.1],
  ['2026-04-01', 393.7],
];
const CPI_ANNUAL_CONTINUATION_RATE = 0.038;

/** Validate an http(s) URL without embedded credentials. */
export function safeStoreHttpUrl(raw) {
  return safeHttpUrl(raw);
}

/** Return true when a metro row has a finite collected price eligible for verified stats. */
export function isVerifiedMetroPrice(metroPrice) {
  if (!metroPrice || metroPrice.price == null || metroPrice.status !== 'SUCCESS') {
    return false;
  }
  if (!Number.isFinite(Number(metroPrice.price))) {
    return false;
  }
  const quality = String(metroPrice.qualityStatus ?? '').trim();
  return !quality || quality === 'VERIFIED';
}

function parseIsoDay(isoDate) {
  const parts = String(isoDate || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(part => !Number.isFinite(part))) {
    return null;
  }
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
}

/** Normalize a metro name for case- and punctuation-insensitive matching. */
export function normalizeMetroName(name) {
  return String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** Format a USD price or return a readable empty state. */
export function formatUsd(amountInDollars) {
  if (amountInDollars == null || Number.isNaN(Number(amountInDollars))) {
    return 'No data';
  }
  return `$${Number(amountInDollars).toFixed(2)}`;
}

/** Format a signed USD delta, treating sub-half-cent values as flat. */
export function formatSignedUsd(delta) {
  if (delta == null || Number.isNaN(Number(delta))) {
    return '-';
  }
  const value = Number(delta);
  if (Math.abs(value) < 0.005) {
    return '$0.00';
  }
  return `${value > 0 ? '+' : '-'}$${Math.abs(value).toFixed(2)}`;
}

/** Format a signed percentage with one decimal place. */
export function formatSignedPercent(value) {
  if (value == null || !Number.isFinite(Number(value))) {
    return '-';
  }
  const num = Number(value);
  if (Math.abs(num) < 0.005) {
    return '0.0%';
  }
  return `${num > 0 ? '+' : ''}${num.toFixed(1)}%`;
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
  if (closest.distance > maxComparisonDistanceDays(monthsBack) * DAY_MS) {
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

/** Format a YYYY-MM calendar month key as "Mon YYYY" (for example "Dec 2026"). */
export function formatCalendarMonthLabel(monthKey) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(monthKey ?? '').trim());
  if (!match) {
    return String(monthKey ?? '');
  }
  const monthIndex = Number(match[2]) - 1;
  const monthName = MONTH_NAMES[monthIndex];
  if (!monthName) {
    return String(monthKey ?? '');
  }
  return `${monthName} ${match[1]}`;
}

function calendarMonthKeyFromIsoDate(isoDate) {
  const match = /^(\d{4})-(\d{2})-\d{2}/.exec(String(isoDate ?? '').trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return null;
  }
  return {
    key: `${match[1]}-${match[2]}`,
    year,
    month,
    paddedMonth: match[2],
  };
}

/**
 * Calculate monthly year-over-year change by averaging priced weeks per calendar month
 * and comparing the latest calendar month that has a matching (YYYY-1)-MM prior-year month.
 */
export function canesBoxMonthlyYearOverYear(weeks) {
  const monthlyTotals = new Map();
  for (const week of weeks || []) {
    if (week?.averagePrice == null || !Number.isFinite(Number(week.averagePrice))) {
      continue;
    }
    const parsedMonth = calendarMonthKeyFromIsoDate(week.weekStartDate);
    if (!parsedMonth) {
      continue;
    }
    const existing = monthlyTotals.get(parsedMonth.key);
    const price = Number(week.averagePrice);
    if (existing) {
      existing.sum += price;
      existing.count += 1;
    } else {
      monthlyTotals.set(parsedMonth.key, {
        ...parsedMonth,
        sum: price,
        count: 1,
      });
    }
  }
  const orderedMonths = [...monthlyTotals.values()].toSorted((left, right) => right.key.localeCompare(left.key));
  for (const currentMonth of orderedMonths) {
    const priorYearKey = `${currentMonth.year - 1}-${currentMonth.paddedMonth}`;
    const comparisonMonth = monthlyTotals.get(priorYearKey);
    if (!comparisonMonth) {
      continue;
    }
    const currentAverage = currentMonth.sum / currentMonth.count;
    const comparisonAverage = comparisonMonth.sum / comparisonMonth.count;
    if (!Number.isFinite(comparisonAverage) || comparisonAverage <= 0) {
      continue;
    }
    const rawPercent = ((currentAverage - comparisonAverage) / comparisonAverage) * 100;
    const roundedPercent = Math.round(rawPercent * 10) / 10;
    const normalizedPercent = Object.is(roundedPercent, -0) ? 0 : roundedPercent;
    const direction = normalizedPercent > 0 ? 'higher' : normalizedPercent < 0 ? 'lower' : 'flat';
    return {
      percent: normalizedPercent,
      direction,
      latestMonth: currentMonth.key,
      comparisonMonth: comparisonMonth.key,
      latestPrice: Math.round(currentAverage * 100) / 100,
      comparisonPrice: Math.round(comparisonAverage * 100) / 100,
      latestWeekCount: currentMonth.count,
      comparisonWeekCount: comparisonMonth.count,
    };
  }
  return null;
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
    monthlyYearOverYear: canesBoxMonthlyYearOverYear(trendWeeks),
    weeks: trendWeeks,
  };
}

/** Format an ISO date label concisely, adding the short year when a chart crosses calendar years. */
export function formatChartDateLabel(isoDate, spansYears = false) {
  const parts = String(isoDate || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(part => !Number.isFinite(part))) {
    return String(isoDate || '');
  }
  const month = MONTH_NAMES[parts[1] - 1] || String(parts[1]);
  if (spansYears) {
    return `${month} '${String(parts[0]).slice(-2)}`;
  }
  return `${month} ${parts[2]}`;
}

/** Filter weekly snapshots to the selected trailing time range. */
export function filterWeeksByRange(weeks, range = 'all') {
  const list = Array.isArray(weeks) ? weeks : [];
  if (!list.length || range === 'all') {
    return list;
  }
  const days = range === '3m' ? 92 : range === '6m' ? 183 : range === '1y' ? 366 : null;
  if (!days) {
    return list;
  }
  const dated = list
    .map(week => ({ week, ms: parseIsoDay(week?.weekStartDate) }))
    .filter(item => item.ms !== null);
  if (!dated.length) {
    return list;
  }
  const latestMs = Math.max(...dated.map(item => item.ms));
  const cutoff = latestMs - (days * DAY_MS);
  return dated.filter(item => item.ms >= cutoff).map(item => item.week);
}

function medianOf(sortedNumbers) {
  if (!sortedNumbers.length) {
    return null;
  }
  const mid = Math.floor(sortedNumbers.length / 2);
  return sortedNumbers.length % 2 === 1
    ? sortedNumbers[mid]
    : (sortedNumbers[mid - 1] + sortedNumbers[mid]) / 2;
}

function streakFromPricedWeeks(pricedWeeks) {
  if (pricedWeeks.length < 2) {
    return null;
  }
  let direction = null;
  let count = 0;
  for (let i = pricedWeeks.length - 1; i > 0; i -= 1) {
    const curr = Number(pricedWeeks[i].averagePrice);
    const prev = Number(pricedWeeks[i - 1].averagePrice);
    const step = curr > prev ? 'higher' : curr < prev ? 'lower' : 'flat';
    if (direction === null) {
      direction = step;
      count = 1;
    } else if (step === direction) {
      count += 1;
    } else {
      break;
    }
  }
  return { direction, weeks: count };
}

/** Compute market KPIs, all-time bounds, streak, and store sample totals. */
export function canesBoxMarketSummary(latest, weeks) {
  const pricedMetros = (latest?.metroPrices || [])
    .filter(isVerifiedMetroPrice)
    .map(row => ({ ...row, numericPrice: Number(row.price) }))
    .sort((left, right) => left.numericPrice - right.numericPrice
      || String(left.metroName || '').localeCompare(String(right.metroName || '')));

  const cheapest = pricedMetros[0] || null;
  const priciest = pricedMetros.at(-1) || null;
  const spread = cheapest && priciest ? priciest.numericPrice - cheapest.numericPrice : null;
  const median = medianOf(pricedMetros.map(row => row.numericPrice));
  const totalSamples = (latest?.metroPrices || []).reduce((sum, row) => {
    const count = Number(row?.sampleCount || 0);
    if (count > 0 && isVerifiedMetroPrice(row)) {
      return sum + count;
    }
    return isVerifiedMetroPrice(row) ? sum + 1 : sum;
  }, 0);

  const pricedWeeks = (weeks || [])
    .filter(week => week && week.averagePrice != null && Number.isFinite(Number(week.averagePrice)));
  let allTimeLow = null;
  let allTimeHigh = null;
  for (const week of pricedWeeks) {
    const avg = Number(week.averagePrice);
    if (!allTimeLow || avg < allTimeLow.price) {
      allTimeLow = { price: avg, weekStartDate: week.weekStartDate };
    }
    if (!allTimeHigh || avg > allTimeHigh.price) {
      allTimeHigh = { price: avg, weekStartDate: week.weekStartDate };
    }
  }
  return {
    cheapest,
    priciest,
    spread,
    median,
    totalSamples,
    allTimeLow,
    allTimeHigh,
    streak: streakFromPricedWeeks(pricedWeeks),
  };
}

/** Identify recent verified metro price hikes and drops over a trailing window. */
export function canesBoxPriceMovers(weeks, { lookbackWeeks = 4, limit = 5 } = {}) {
  const dated = (weeks || [])
    .filter(week => week?.weekStartDate && parseIsoDay(week.weekStartDate) !== null)
    .sort((a, b) => parseIsoDay(a.weekStartDate) - parseIsoDay(b.weekStartDate));
  if (dated.length < 2) {
    return { windowLabel: '', movers: [], hikes: [], drops: [] };
  }
  const latestWeek = dated.at(-1);
  const latestMs = parseIsoDay(latestWeek.weekStartDate);
  const targetMs = latestMs - (Math.max(1, lookbackWeeks) * 7 * DAY_MS);
  const priorCandidates = dated.slice(0, -1);
  const baselineWeek = priorCandidates
    .map(week => ({ week, distance: Math.abs(parseIsoDay(week.weekStartDate) - targetMs) }))
    .sort((a, b) => a.distance - b.distance || parseIsoDay(b.week.weekStartDate) - parseIsoDay(a.week.weekStartDate))[0].week;

  const baseByMetro = new Map();
  for (const row of baselineWeek.metroPrices || []) {
    if (isVerifiedMetroPrice(row)) {
      baseByMetro.set(normalizeMetroName(row.metroName), Number(row.price));
    }
  }
  const movers = [];
  for (const row of latestWeek.metroPrices || []) {
    if (!isVerifiedMetroPrice(row)) {
      continue;
    }
    const previousPrice = baseByMetro.get(normalizeMetroName(row.metroName));
    if (previousPrice == null || previousPrice <= 0) {
      continue;
    }
    const currentPrice = Number(row.price);
    const delta = Math.round((currentPrice - previousPrice) * 100) / 100;
    if (Math.abs(delta) < 0.005) {
      continue;
    }
    const percent = Math.round(((currentPrice - previousPrice) / previousPrice) * 1000) / 10;
    movers.push({
      metroName: row.metroName,
      currentPrice,
      previousPrice,
      delta,
      percent,
      fromWeek: baselineWeek.weekStartDate,
      toWeek: latestWeek.weekStartDate,
    });
  }
  movers.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.metroName.localeCompare(b.metroName));
  const maxItems = Math.max(1, limit);
  return {
    windowLabel: `${baselineWeek.weekStartDate} to ${latestWeek.weekStartDate}`,
    movers: movers.slice(0, maxItems),
    hikes: movers.filter(item => item.delta > 0).slice(0, maxItems),
    drops: movers.filter(item => item.delta < 0).slice(0, maxItems),
  };
}

/** Rank verified metros with the widest intra-metro store price spreads. */
export function canesBoxIntraMetroSpreads(latest, { limit = 5 } = {}) {
  const rows = [];
  for (const row of latest?.metroPrices || []) {
    if (!isVerifiedMetroPrice(row)) {
      continue;
    }
    const samples = Array.isArray(row.storeSamples)
      ? row.storeSamples.filter(s => s && s.price != null && Number.isFinite(Number(s.price)))
      : [];
    const sampleCount = Math.max(Number(row.sampleCount || 0), samples.length);
    const minPrice = row.minPrice != null && Number.isFinite(Number(row.minPrice))
      ? Number(row.minPrice)
      : samples.length ? Math.min(...samples.map(s => Number(s.price))) : null;
    const maxPrice = row.maxPrice != null && Number.isFinite(Number(row.maxPrice))
      ? Number(row.maxPrice)
      : samples.length ? Math.max(...samples.map(s => Number(s.price))) : null;
    if (sampleCount < 2 || minPrice === null || maxPrice === null || maxPrice - minPrice < 0.005) {
      continue;
    }
    const sortedSamples = [...samples].sort((a, b) => Number(a.price) - Number(b.price));
    rows.push({
      metroName: row.metroName,
      sampleCount,
      minPrice,
      maxPrice,
      spread: Math.round((maxPrice - minPrice) * 100) / 100,
      cheapestStore: sortedSamples[0] || null,
      priciestStore: sortedSamples.at(-1) || null,
    });
  }
  rows.sort((a, b) => b.spread - a.spread || a.metroName.localeCompare(b.metroName));
  return rows.slice(0, Math.max(1, limit));
}

/** Rebase priced weeks to percent change from the first priced week (0.0%). */
export function rebaseWeeksToPercentChange(weeks, baseWeekOverride = null) {
  const priced = (weeks || [])
    .filter(week => week?.weekStartDate && week?.averagePrice != null && Number.isFinite(Number(week.averagePrice)))
    .sort((a, b) => (parseIsoDay(a.weekStartDate) ?? 0) - (parseIsoDay(b.weekStartDate) ?? 0));
  if (!priced.length) {
    return [];
  }
  const basePrice = baseWeekOverride != null && Number.isFinite(Number(baseWeekOverride)) && Number(baseWeekOverride) > 0
    ? Number(baseWeekOverride)
    : Number(priced[0].averagePrice);
  if (!basePrice || basePrice <= 0) {
    return [];
  }
  return priced.map(week => {
    const rawPrice = Number(week.averagePrice);
    const pct = ((rawPrice - basePrice) / basePrice) * 100;
    return {
      ...week,
      rawPrice,
      basePrice,
      averagePrice: Math.round(pct * 100) / 100,
    };
  });
}

function interpolateCpiValue(targetMs) {
  const anchors = US_FOOD_CPI_ANCHORS.map(([date, val]) => ({ ms: parseIsoDay(date), val }));
  if (targetMs <= anchors[0].ms) {
    return anchors[0].val;
  }
  const last = anchors.at(-1);
  if (targetMs >= last.ms) {
    const years = (targetMs - last.ms) / (365.25 * DAY_MS);
    return last.val * Math.pow(1 + CPI_ANNUAL_CONTINUATION_RATE, years);
  }
  for (let i = 1; i < anchors.length; i += 1) {
    const prev = anchors[i - 1];
    const curr = anchors[i];
    if (targetMs <= curr.ms) {
      const ratio = (targetMs - prev.ms) / (curr.ms - prev.ms || 1);
      return prev.val + (curr.val - prev.val) * ratio;
    }
  }
  return last.val;
}

/** Build a 0.0%-rebased BLS US Food Away From Home CPI reference series matching visible weeks. */
export function buildUsFoodCpiSeries(weeks) {
  const priced = (weeks || [])
    .filter(week => week?.weekStartDate
      && parseIsoDay(week.weekStartDate) !== null
      && week?.averagePrice != null
      && Number.isFinite(Number(week.averagePrice)))
    .sort((a, b) => parseIsoDay(a.weekStartDate) - parseIsoDay(b.weekStartDate));
  if (priced.length < 2) {
    return [];
  }
  const baseCpi = interpolateCpiValue(parseIsoDay(priced[0].weekStartDate));
  if (!baseCpi || baseCpi <= 0) {
    return [];
  }
  return priced.map(week => {
    const cpiVal = interpolateCpiValue(parseIsoDay(week.weekStartDate));
    const pct = ((cpiVal - baseCpi) / baseCpi) * 100;
    return {
      weekStartDate: week.weekStartDate,
      averagePrice: Math.round(pct * 100) / 100,
    };
  });
}

/** Compare a visitor's local Box Combo price against the latest verified metros. */
export function compareLocalBoxPrice(rawInput, latest) {
  const cleaned = String(rawInput ?? '').replace(/[$,\s]/g, '').trim();
  if (!cleaned || !/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    return null;
  }
  const price = Number(cleaned);
  if (!Number.isFinite(price) || price <= 0) {
    return null;
  }
  const avg = latest?.averagePrice != null ? Number(latest.averagePrice) : null;
  const pricedMetros = (latest?.metroPrices || [])
    .filter(isVerifiedMetroPrice)
    .map(row => Number(row.price))
    .sort((a, b) => a - b);
  if (!pricedMetros.length) {
    return {
      price,
      deltaAvg: avg !== null ? price - avg : null,
      deltaAvgPct: avg ? ((price - avg) / avg) * 100 : null,
      deltaCheapest: null,
      deltaPriciest: null,
      rank: null,
      totalMetros: 0,
    };
  }
  const cheapest = pricedMetros[0];
  const priciest = pricedMetros.at(-1);
  const cheaperCount = pricedMetros.filter(value => value < price).length;
  return {
    price,
    deltaAvg: avg !== null ? price - avg : null,
    deltaAvgPct: avg ? ((price - avg) / avg) * 100 : null,
    deltaCheapest: price - cheapest,
    deltaPriciest: price - priciest,
    rank: cheaperCount + 1,
    totalMetros: pricedMetros.length,
  };
}

/** Compute unweighted regional averages, store counts, and deltas vs. national average. */
export function canesBoxRegionalBreakdown(latest) {
  const rows = Array.isArray(latest?.metroPrices) ? latest.metroPrices : [];
  const nationalAverage = latest?.averagePrice != null && Number.isFinite(Number(latest.averagePrice))
    ? Number(latest.averagePrice)
    : null;
  const groups = new Map();
  for (const region of REGION_ORDER) {
    groups.set(region, {
      region,
      metroCount: 0,
      verifiedRows: [],
      storeCount: 0,
    });
  }
  for (const row of rows) {
    const region = regionForMetro(row);
    const group = groups.get(region);
    group.metroCount += 1;
    if (isVerifiedMetroPrice(row)) {
      group.verifiedRows.push({ ...row, numericPrice: Number(row.price) });
      group.storeCount += storeCountForVerifiedMetro(row);
    }
  }
  const regions = [];
  for (const region of REGION_ORDER) {
    const group = groups.get(region);
    if (group.metroCount === 0) {
      continue;
    }
    const verifiedRows = group.verifiedRows.toSorted((left, right) => left.numericPrice - right.numericPrice
      || String(left.metroName || '').localeCompare(String(right.metroName || '')));
    const averagePrice = verifiedRows.length
      ? Math.round((verifiedRows.reduce((sum, item) => sum + item.numericPrice, 0) / verifiedRows.length) * 100) / 100
      : null;
    const deltaVsNational = averagePrice !== null && nationalAverage !== null
      ? Math.round((averagePrice - nationalAverage) * 100) / 100
      : null;
    regions.push({
      region,
      averagePrice,
      deltaVsNational,
      metroCount: group.metroCount,
      verifiedMetroCount: verifiedRows.length,
      storeCount: group.storeCount,
      cheapestMetro: verifiedRows[0] || null,
      priciestMetro: verifiedRows.at(-1) || null,
    });
  }
  return { nationalAverage, regions };
}

function selectAdaptiveBucketSize(minPrice, maxPrice) {
  const span = Math.max(0, maxPrice - minPrice);
  let bucketSize = 0.5;
  if (span < 1) {
    bucketSize = 0.25;
  } else if (span > 4) {
    bucketSize = 1.0;
  }
  const candidateSteps = [0.25, 0.5, 1.0, 2.0, 5.0];
  let index = Math.max(0, candidateSteps.indexOf(bucketSize));
  while (index < candidateSteps.length - 1) {
    const step = candidateSteps[index];
    const start = Math.floor((minPrice + 1e-9) / step) * step;
    const end = Math.floor((maxPrice + 1e-9) / step) * step;
    const bucketCount = Math.round((end - start) / step) + 1;
    if (bucketCount <= 16) {
      return step;
    }
    index += 1;
  }
  return candidateSteps.at(-1);
}

/**
 * Flatten verified store samples (or verified metro prices when storeSamples is empty)
 * into adaptive USD price buckets for the distribution histogram.
 */
export function canesBoxPriceDistribution(latest) {
  const rows = Array.isArray(latest?.metroPrices) ? latest.metroPrices : [];
  const observations = [];
  let usedStoreSamples = false;
  let usedMetroFallback = false;

  for (const row of rows) {
    if (!isVerifiedMetroPrice(row)) {
      continue;
    }
    const validSamples = Array.isArray(row.storeSamples)
      ? row.storeSamples.filter(sample => sample && sample.price != null && Number.isFinite(Number(sample.price)))
      : [];
    if (validSamples.length > 0) {
      usedStoreSamples = true;
      for (const sample of validSamples) {
        observations.push(Number(sample.price));
      }
    } else {
      usedMetroFallback = true;
      observations.push(Number(row.price));
    }
  }

  if (!observations.length) {
    return {
      sourceMode: 'none',
      sampleCount: 0,
      minPrice: null,
      maxPrice: null,
      nationalAverage: latest?.averagePrice != null ? Number(latest.averagePrice) : null,
      median: null,
      bucketSize: 0.5,
      buckets: [],
    };
  }

  const sorted = observations.toSorted((left, right) => left - right);
  const minPrice = sorted[0];
  const maxPrice = sorted.at(-1);
  const bucketSize = selectAdaptiveBucketSize(minPrice, maxPrice);
  const start = Math.floor((minPrice + 1e-9) / bucketSize) * bucketSize;
  const end = Math.floor((maxPrice + 1e-9) / bucketSize) * bucketSize;
  const bucketCount = Math.max(1, Math.round((end - start) / bucketSize) + 1);
  const buckets = [];
  for (let i = 0; i < bucketCount; i += 1) {
    const min = Math.round((start + i * bucketSize) * 100) / 100;
    const max = Math.round((min + bucketSize - 0.01) * 100) / 100;
    buckets.push({
      min,
      max,
      upperExclusive: Math.round((min + bucketSize) * 100) / 100,
      label: `${formatUsd(min)}–${formatUsd(max)}`,
      count: 0,
      sharePercent: 0,
    });
  }
  for (const price of sorted) {
    const rawIndex = Math.floor(((price - start) + 1e-9) / bucketSize);
    const clampedIndex = Math.max(0, Math.min(buckets.length - 1, rawIndex));
    buckets[clampedIndex].count += 1;
  }
  for (const bucket of buckets) {
    bucket.sharePercent = Math.round((bucket.count / sorted.length) * 1000) / 10;
  }

  const sourceMode = usedStoreSamples && usedMetroFallback
    ? 'mixed'
    : usedStoreSamples ? 'stores' : 'metros';
  const nationalAverage = latest?.averagePrice != null && Number.isFinite(Number(latest.averagePrice))
    ? Number(latest.averagePrice)
    : Math.round((sorted.reduce((sum, value) => sum + value, 0) / sorted.length) * 100) / 100;

  return {
    sourceMode,
    sampleCount: sorted.length,
    minPrice,
    maxPrice,
    nationalAverage,
    median: medianOf(sorted),
    bucketSize,
    buckets,
  };
}

/** Build a crisp plain-text summary snapshot for clipboard sharing. */
export function buildCanesBoxSummaryText(history, { url = '' } = {}) {
  const latest = history?.latest || null;
  const weeks = Array.isArray(history?.weeks) ? history.weeks : [];
  if (!latest) {
    const suffix = url ? `\n${url}` : '';
    return `Raising Canes Box Index: No weekly price data collected yet.${suffix}`;
  }
  const monthlyYearOverYear = canesBoxMonthlyYearOverYear(weeks);
  const summary = canesBoxMarketSummary(latest, weeks);
  const breakdown = canesBoxRegionalBreakdown(latest);
  const pricedRegions = breakdown.regions
    .filter(region => region.averagePrice !== null)
    .toSorted((left, right) => left.averagePrice - right.averagePrice);
  const yoyText = monthlyYearOverYear
    ? `${formatSignedPercent(monthlyYearOverYear.percent)} (${formatCalendarMonthLabel(monthlyYearOverYear.latestMonth)} vs. ${formatCalendarMonthLabel(monthlyYearOverYear.comparisonMonth)})`
    : 'N/A';
  const extremesText = summary.cheapest && summary.priciest
    ? `${summary.cheapest.metroName} (${formatUsd(summary.cheapest.price)}) to ${summary.priciest.metroName} (${formatUsd(summary.priciest.price)})`
    : 'N/A';
  const spreadText = pricedRegions.length >= 2
    ? `${pricedRegions[0].region} (${formatUsd(pricedRegions[0].averagePrice)}) to ${pricedRegions.at(-1).region} (${formatUsd(pricedRegions.at(-1).averagePrice)}), spread ${formatUsd(pricedRegions.at(-1).averagePrice - pricedRegions[0].averagePrice)}`
    : 'N/A';
  const lines = [
    `Raising Canes Box Index (Week of ${latest.weekStartDate || 'unknown'})`,
    `Latest average: ${formatUsd(latest.averagePrice)} (${latest.verifiedMetroCount ?? 0}/${latest.totalMetroCount ?? 0} verified metros, ${summary.totalSamples} store samples)`,
    `YoY: ${yoyText}`,
    `Range: ${extremesText}`,
    `Regional spread: ${spreadText}`,
  ];
  if (url) {
    lines.push(url);
  }
  return lines.join('\n');
}

/** Filter and sort Tracked Stores rows cleanly without mutating input arrays. */
export function sortAndFilterMetroRows(rows, {
  query = '',
  sort = 'metro',
  averagePrice = null,
  region = '',
} = {}) {
  const list = Array.isArray(rows) ? [...rows] : [];
  const activeRegion = String(region ?? '').trim().toLowerCase();
  const regionFiltered = !activeRegion
    ? list
    : list.filter(row => regionForMetro(row).toLowerCase() === activeRegion);
  const needle = String(query ?? '').trim().toLowerCase();
  const filtered = !needle
    ? regionFiltered
    : regionFiltered.filter(row => {
      const hay = `${row?.metroName || ''} ${row?.restaurantName || ''} ${row?.address || ''} ${row?.sourceName || ''} ${row?.state || ''} ${regionForMetro(row)}`
        .toLowerCase();
      return hay.includes(needle);
    });

  const avg = averagePrice != null && !Number.isNaN(Number(averagePrice)) ? Number(averagePrice) : null;
  const numOrNull = value => (value == null || Number.isNaN(Number(value)) ? null : Number(value));
  const compareNullLast = (a, b, desc = false) => {
    if (a === null && b === null) {
      return 0;
    }
    if (a === null) {
      return 1;
    }
    if (b === null) {
      return -1;
    }
    return desc ? b - a : a - b;
  };

  return filtered.sort((left, right) => {
    if (sort === 'price-asc') {
      return compareNullLast(numOrNull(left.price), numOrNull(right.price), false)
        || String(left.metroName || '').localeCompare(String(right.metroName || ''));
    }
    if (sort === 'price-desc') {
      return compareNullLast(numOrNull(left.price), numOrNull(right.price), true)
        || String(left.metroName || '').localeCompare(String(right.metroName || ''));
    }
    if (sort === 'vs-avg' && avg !== null) {
      const ld = numOrNull(left.price) === null ? null : numOrNull(left.price) - avg;
      const rd = numOrNull(right.price) === null ? null : numOrNull(right.price) - avg;
      return compareNullLast(ld, rd, true)
        || String(left.metroName || '').localeCompare(String(right.metroName || ''));
    }
    if (sort === 'collected') {
      return String(right.collectedOn || right.sourceFetchedOn || '')
        .localeCompare(String(left.collectedOn || left.sourceFetchedOn || ''))
        || String(left.metroName || '').localeCompare(String(right.metroName || ''));
    }
    return String(left.metroName || '').localeCompare(String(right.metroName || ''));
  });
}

/** Escape one CSV cell per RFC 4180 and neutralize spreadsheet formula prefixes. */
export function escapeCsvCell(value) {
  if (value == null) {
    return '';
  }
  const isNumber = typeof value === 'number' && Number.isFinite(value);
  let text = String(value);
  if (!isNumber && /^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** Build a spreadsheet-safe CSV export of weekly metro price history. */
export function buildCanesBoxCsv(history, { region = '', query = '' } = {}) {
  const header = [
    'week_start_date',
    'metro_name',
    'restaurant_name',
    'price_usd',
    'min_price_usd',
    'max_price_usd',
    'sample_count',
    'source_name',
    'collected_on',
  ];
  const hasFilter = Boolean(String(region ?? '').trim() || String(query ?? '').trim());
  const lines = [header.join(',')];
  for (const week of history?.weeks || []) {
    const rawRows = Array.isArray(week?.metroPrices) && week.metroPrices.length
      ? week.metroPrices
      : [];
    const rows = hasFilter
      ? sortAndFilterMetroRows(rawRows, { query, region, sort: 'metro' })
      : rawRows;
    for (const row of rows) {
      lines.push([
        escapeCsvCell(week.weekStartDate),
        escapeCsvCell(row.metroName),
        escapeCsvCell(row.restaurantName || row.address || row.restaurantRef || ''),
        row.price != null ? escapeCsvCell(Number(row.price)) : '',
        row.minPrice != null ? escapeCsvCell(Number(row.minPrice)) : '',
        row.maxPrice != null ? escapeCsvCell(Number(row.maxPrice)) : '',
        escapeCsvCell(Number(row.sampleCount || (row.price != null ? 1 : 0))),
        escapeCsvCell(row.sourceName || ''),
        escapeCsvCell(row.collectedOn || row.sourceFetchedOn || week.collectedOn || ''),
      ].join(','));
    }
  }
  return lines.join('\n');
}

/** Compute time-scaled chart geometry and tick values across primary and overlay series. */
export function computeChartScale(seriesList, {
  width = 720,
  height = 260,
  padLeft = 58,
  padRight = 24,
  padTop = 26,
  padBottom = 42,
  valueMode = 'usd',
} = {}) {
  const allPrices = [];
  const allDates = [];
  for (const series of seriesList || []) {
    for (const point of series || []) {
      if (point?.averagePrice != null && Number.isFinite(Number(point.averagePrice))) {
        allPrices.push(Number(point.averagePrice));
      }
      if (point?.weekStartDate && parseIsoDay(point.weekStartDate) !== null) {
        allDates.push(point.weekStartDate);
      }
    }
  }
  const uniqueDates = [...new Set(allDates)].sort();
  if (!allPrices.length || !uniqueDates.length) {
    return null;
  }
  const rawMin = Math.min(...allPrices);
  const rawMax = Math.max(...allPrices);
  let min;
  let max;
  if (valueMode === 'pct') {
    const margin = Math.max(0.5, (rawMax - rawMin) * 0.16);
    min = Math.floor((rawMin - margin) * 2) / 2;
    max = Math.ceil((rawMax + margin) * 2) / 2;
  } else {
    const margin = Math.max(0.25, (rawMax - rawMin) * 0.14);
    min = rawMin < 0 ? Math.floor((rawMin - margin) * 4) / 4 : Math.max(0, Math.floor((rawMin - margin) * 4) / 4);
    max = Math.ceil((rawMax + margin) * 4) / 4;
  }
  const span = max - min || 1;
  const plotW = Math.max(1, width - padLeft - padRight);
  const plotH = Math.max(1, height - padTop - padBottom);
  const dateMs = uniqueDates.map(date => parseIsoDay(date));
  const minMs = Math.min(...dateMs);
  const maxMs = Math.max(...dateMs);
  const msSpan = maxMs - minMs;
  const spansYears = uniqueDates[0].slice(0, 4) !== uniqueDates.at(-1).slice(0, 4);

  const xForDate = (date) => {
    const ms = parseIsoDay(date);
    if (ms === null || msSpan <= 0) {
      return padLeft + plotW / 2;
    }
    return padLeft + ((ms - minMs) * plotW) / msSpan;
  };
  const yForPrice = (price) => padTop + plotH - ((Number(price) - min) * plotH) / span;
  const ticks = [min, min + span / 3, min + (span * 2) / 3, max].map(value => ({
    value,
    y: yForPrice(value),
  }));

  const minLabelGapPx = 64;
  const xLabels = [];
  for (let i = 0; i < uniqueDates.length; i += 1) {
    const date = uniqueDates[i];
    const x = xForDate(date);
    const isLast = i === uniqueDates.length - 1;
    if (xLabels.length === 0) {
      xLabels.push({ date, x, label: formatChartDateLabel(date, spansYears) });
    } else if (isLast) {
      const prev = xLabels.at(-1);
      if (x - prev.x < minLabelGapPx && xLabels.length > 1) {
        xLabels.pop();
      }
      if (xLabels.length === 0 || x - xLabels.at(-1).x >= minLabelGapPx) {
        xLabels.push({ date, x, label: formatChartDateLabel(date, spansYears) });
      }
    } else if (x - xLabels.at(-1).x >= minLabelGapPx) {
      xLabels.push({ date, x, label: formatChartDateLabel(date, spansYears) });
    }
  }

  return {
    width,
    height,
    padLeft,
    padRight,
    padTop,
    padBottom,
    plotW,
    plotH,
    min,
    max,
    spansYears,
    uniqueDates,
    xForDate,
    yForPrice,
    ticks,
    xLabels,
  };
}
