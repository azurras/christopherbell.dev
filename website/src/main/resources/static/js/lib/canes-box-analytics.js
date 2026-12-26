const DAY_MS = 24 * 60 * 60 * 1000;

/** Validate an http(s) URL without embedded credentials. */
export function safeStoreHttpUrl(raw) {
  const value = String(raw ?? '').trim();
  if (!value) {
    return null;
  }
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
      && !parsed.username
      && !parsed.password
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

function parseIsoDay(isoDate) {
  const parts = String(isoDate || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return null;
  }
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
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
    .filter(row => row && row.price != null && !Number.isNaN(Number(row.price)) && row.status === 'SUCCESS')
    .map(row => ({ ...row, numericPrice: Number(row.price) }))
    .sort((left, right) => left.numericPrice - right.numericPrice
      || String(left.metroName || '').localeCompare(String(right.metroName || '')));

  const cheapest = pricedMetros[0] || null;
  const priciest = pricedMetros.at(-1) || null;
  const spread = cheapest && priciest ? priciest.numericPrice - cheapest.numericPrice : null;
  const median = medianOf(pricedMetros.map(row => row.numericPrice));
  const totalSamples = (latest?.metroPrices || []).reduce((sum, row) => {
    const count = Number(row?.sampleCount || 0);
    if (count > 0) {
      return sum + count;
    }
    return row && row.price != null && row.status === 'SUCCESS' ? sum + 1 : sum;
  }, 0);

  const pricedWeeks = (weeks || [])
    .filter(week => week && week.averagePrice != null && !Number.isNaN(Number(week.averagePrice)));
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
    .filter(row => row && row.price != null && row.status === 'SUCCESS' && !Number.isNaN(Number(row.price)))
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

/** Filter and sort Tracked Stores rows cleanly without mutating input arrays. */
export function sortAndFilterMetroRows(rows, {
  query = '',
  sort = 'metro',
  averagePrice = null,
} = {}) {
  const list = Array.isArray(rows) ? [...rows] : [];
  const needle = String(query ?? '').trim().toLowerCase();
  const filtered = !needle
    ? list
    : list.filter(row => {
      const hay = `${row?.metroName || ''} ${row?.restaurantName || ''} ${row?.address || ''} ${row?.sourceName || ''}`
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
export function buildCanesBoxCsv(history) {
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
  const lines = [header.join(',')];
  for (const week of history?.weeks || []) {
    const rows = Array.isArray(week?.metroPrices) && week.metroPrices.length
      ? week.metroPrices
      : [];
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

/** Compute shared chart geometry and tick values across primary and overlay series. */
export function computeChartScale(seriesList, {
  width = 720,
  height = 260,
  padLeft = 58,
  padRight = 24,
  padTop = 26,
  padBottom = 42,
} = {}) {
  const allPrices = [];
  const allDates = [];
  for (const series of seriesList || []) {
    for (const point of series || []) {
      if (point?.averagePrice != null && !Number.isNaN(Number(point.averagePrice))) {
        allPrices.push(Number(point.averagePrice));
      }
      if (point?.weekStartDate) {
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
  const margin = Math.max(0.25, (rawMax - rawMin) * 0.14);
  const min = Math.max(0, Math.floor((rawMin - margin) * 4) / 4);
  const max = Math.ceil((rawMax + margin) * 4) / 4;
  const span = max - min || 1;
  const plotW = Math.max(1, width - padLeft - padRight);
  const plotH = Math.max(1, height - padTop - padBottom);
  const dateIndex = new Map(uniqueDates.map((date, idx) => [date, idx]));

  const xForDate = (date) => (
    uniqueDates.length === 1
      ? padLeft + plotW / 2
      : padLeft + ((dateIndex.get(date) ?? 0) * plotW) / (uniqueDates.length - 1)
  );
  const yForPrice = (price) => padTop + plotH - ((Number(price) - min) * plotH) / span;
  const ticks = [min, min + span / 3, min + (span * 2) / 3, max].map(value => ({
    value,
    y: yForPrice(value),
  }));
  const maxLabels = 6;
  const step = Math.max(1, Math.ceil(uniqueDates.length / maxLabels));
  const xLabels = uniqueDates
    .filter((_, idx) => idx === 0 || idx === uniqueDates.length - 1 || idx % step === 0)
    .map(date => ({ date, x: xForDate(date) }));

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
    uniqueDates,
    xForDate,
    yForPrice,
    ticks,
    xLabels,
  };
}
