import assert from 'node:assert/strict';
import test from 'node:test';

const wflUi = await import('../../main/resources/static/js/lib/wfl-ui.js')
  .catch(cause => ({ loadFailure: cause }));

test('WFL navigation exposes the canonical Top 10 Liked route', () => {
  assert.ifError(wflUi.loadFailure);

  const navigation = withoutTrailingWhitespace(wflUi.wflSecondaryNavigation('top-liked'));
  assert.match(navigation, /<a class="active" href="\/wfl\/top-liked">Top 10 Liked<\/a>/);
  assert.doesNotMatch(navigation, /Rated|top-rated/);
});

function withoutTrailingWhitespace(value) {
  return value.replace(/[ \t]+$/gm, '');
}

test('WFL address helper preserves list and profile field policies', () => {
  assert.ifError(wflUi.loadFailure);
  const address = {
    street1: '1 Main St',
    street2: 'Suite 2',
    city: 'Austin',
    state: 'TX',
    postalCode: '78701',
  };

  assert.equal(wflUi.restaurantAddressLine(address), '1 Main St, Austin, TX, 78701');
  assert.equal(
    wflUi.restaurantAddressLine(address, true),
    '1 Main St, Suite 2, Austin, TX, 78701',
  );
  assert.equal(wflUi.restaurantAddressLine(), '');
});

test('WFL cuisine and vote summaries preserve display fallbacks', () => {
  assert.ifError(wflUi.loadFailure);

  assert.equal(wflUi.formatCuisine('BARBECUE_tex-mex / vegan|COFFEE'),
    'Barbecue Tex Mex/ Vegan| Coffee');
  assert.equal(wflUi.formatCuisine(null), '');
  assert.deepEqual(wflUi.voteSummary({
    upVotes: '10', downVotes: '2', voteCount: '12', myVote: 'UP',
  }), {
    upVotes: 10,
    downVotes: 2,
    voteCount: 12,
    myVote: 'UP',
    approvalPercentage: 83,
    overall: '83% liked · 10 up · 2 down',
  });
  assert.deepEqual(wflUi.voteSummary({ upVotes: 'bad', voteCount: 0, myVote: 'SIDEWAYS' }), {
    upVotes: 0,
    downVotes: 0,
    voteCount: 0,
    myVote: null,
    approvalPercentage: null,
    overall: 'No votes yet',
  });
  assert.deepEqual(wflUi.voteSummary({
    upVotes: '123456789', downVotes: '123456789', voteCount: '246913578', myVote: 'DOWN',
  }), {
    upVotes: 123456789,
    downVotes: 123456789,
    voteCount: 246913578,
    myVote: 'DOWN',
    approvalPercentage: 50,
    overall: '50% liked · 123456789 up · 123456789 down',
  });
});

function memoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (key) => store.has(key) ? store.get(key) : null,
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: (key) => { store.delete(key); },
  };
}

test('WFL distance helper filters within radius and preserves missing coordinates when unrestricted', () => {
  assert.ifError(wflUi.loadFailure);
  const origin = { latitude: 30.2672, longitude: -97.7431 };
  const closeSpot = { id: 'close', address: { latitude: 30.2750, longitude: -97.7431 } }; // ~0.5 mi
  const midSpot = { id: 'mid', address: { latitude: 30.3050, longitude: -97.7431 } }; // ~2.6 mi
  const farSpot = { id: 'far', address: { latitude: 30.3400, longitude: -97.7431 } }; // ~5.03 mi
  const noCoords = { id: 'nocoords', address: {} };

  assert.equal(wflUi.distanceMilesBetween(origin, {}), null);
  assert.ok(wflUi.distanceMilesBetween(origin, closeSpot.address) < 1);
  assert.ok(wflUi.distanceMilesBetween(origin, midSpot.address) < 3);
  assert.ok(wflUi.distanceMilesBetween(origin, farSpot.address) > 5);

  const withinThree = wflUi.filterRestaurants(
    [closeSpot, midSpot, farSpot, noCoords],
    { origin, maxDistanceMiles: 3 },
  );
  assert.deepEqual(withinThree.map((item) => item.id), ['close', 'mid', 'nocoords']);

  const withinOne = wflUi.filterRestaurants(
    [closeSpot, midSpot, farSpot],
    { origin, maxDistanceMiles: 1 },
  );
  assert.deepEqual(withinOne.map((item) => item.id), ['close']);
});

test('WFL cuisine chip extraction and price tier filtering never drop missing fields on Any', () => {
  assert.ifError(wflUi.loadFailure);
  const sample = [
    { id: 'r1', cuisine: 'mexican;tacos' },
    { id: 'r2', cuisine: 'Japanese / ramen', priceTier: '$$' },
    { id: 'r3', cuisine: 'TEX-MEX|tacos', priceLevel: 1 },
    { id: 'r4', cuisine: 'bbq', price: '$$$' },
  ];

  assert.deepEqual(
    wflUi.extractCuisineChips(sample),
    [
      { value: 'bbq', label: 'Bbq' },
      { value: 'japanese', label: 'Japanese' },
      { value: 'mexican', label: 'Mexican' },
      { value: 'ramen', label: 'Ramen' },
      { value: 'tacos', label: 'Tacos' },
      { value: 'tex mex', label: 'Tex Mex' },
    ],
  );
  assert.equal(wflUi.normalizePriceTier(sample[0]), null);
  assert.equal(wflUi.normalizePriceTier(sample[1]), '$$');
  assert.equal(wflUi.normalizePriceTier(sample[2]), '$');
  assert.equal(wflUi.normalizePriceTier(sample[3]), '$$$');
  assert.equal(wflUi.hasAnyPriceTier([{ id: 'x' }]), false);
  assert.equal(wflUi.hasAnyPriceTier(sample), true);

  // Any price tier keeps all items including r1 with no price metadata.
  assert.deepEqual(
    wflUi.filterRestaurants(sample, { priceTier: '' }).map((item) => item.id),
    ['r1', 'r2', 'r3', 'r4'],
  );
  assert.deepEqual(
    wflUi.filterRestaurants(sample, { priceTier: '$$' }).map((item) => item.id),
    ['r2'],
  );
  assert.deepEqual(
    wflUi.filterRestaurants(sample, { cuisine: 'tacos' }).map((item) => item.id),
    ['r1', 'r3'],
  );
});

test('WFL veto storage handles persistence, corruption, eligibility, and reset', () => {
  assert.ifError(wflUi.loadFailure);
  const storage = memoryStorage();

  assert.deepEqual(wflUi.readVetoedIds(storage), []);
  assert.deepEqual(wflUi.addVetoedId('spot-1', storage), ['spot-1']);
  assert.deepEqual(wflUi.addVetoedId('spot-1', storage), ['spot-1']);
  assert.deepEqual(wflUi.addVetoedId('spot-2', storage), ['spot-1', 'spot-2']);
  assert.equal(wflUi.formatVetoCount(2), '2 vetoed');
  assert.deepEqual(wflUi.clearVetoedIds(storage), []);

  const corruptStorage = memoryStorage({ [wflUi.VETO_STORAGE_KEY]: '{not-json' });
  assert.deepEqual(wflUi.readVetoedIds(corruptStorage), []);
  const nonArrayStorage = memoryStorage({ [wflUi.VETO_STORAGE_KEY]: '{"id":"spot-1"}' });
  assert.deepEqual(wflUi.readVetoedIds(nonArrayStorage), []);
  const throwingStorage = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('quota'); },
    removeItem() { throw new Error('blocked'); },
  };
  assert.deepEqual(wflUi.readVetoedIds(throwingStorage), []);
  assert.deepEqual(wflUi.writeVetoedIds(['spot-9'], throwingStorage), ['spot-9']);
  assert.deepEqual(wflUi.clearVetoedIds(throwingStorage), []);

  assert.equal(wflUi.resolveVetoMode(null), 'solo');
  assert.equal(wflUi.resolveVetoMode({ active: true, canChangeRestaurants: true }), 'host');
  assert.equal(wflUi.resolveVetoMode({ active: true, canChangeRestaurants: false }), 'disabled');
  assert.equal(wflUi.resolveVetoMode({ active: false, canChangeRestaurants: true }), 'disabled');

  const archived = wflUi.filterRestaurants(
    [{ id: 'spot-1', cuisine: 'tacos' }],
    { vetoedIds: ['spot-1'], cuisine: 'bbq', applyClientFilters: false },
  );
  assert.deepEqual(archived.map((item) => item.id), ['spot-1']);
});

test('WFL quick filter markup escapes untrusted cuisines and leaves saved 15/20 mile radii unselected', () => {
  assert.ifError(wflUi.loadFailure);
  const markup = wflUi.quickFilterBarMarkup({
    restaurants: [{ id: 'xss', cuisine: '<img src=x onerror=alert(1)>' }],
    selectedRadiusMiles: 15,
    quickCuisine: '',
    quickPriceTier: '',
  });
  assert.doesNotMatch(markup, /<img src=x/);
  assert.match(markup, /&lt;img Src=x Onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(markup, /data-quick-radius="\d+" aria-pressed="true"/);
  assert.match(markup, /Price unavailable for current picks/);
  assert.match(markup, /data-quick-price="\$\$"[^>]+disabled/);
  assert.match(wflUi.vetoBarMarkup(2), /2 vetoed/);
  assert.match(wflUi.vetoBarMarkup(2), /Reset vetoes/);
  assert.equal(wflUi.vetoBarMarkup(0), '');
});

test('WFL quick filter reset preserves saved radius preferences and falls back to 15 miles', () => {
  assert.ifError(wflUi.loadFailure);

  assert.deepEqual(wflUi.resetQuickFilterState(20), {
    quickCuisine: '',
    quickPriceTier: '',
    selectedRadiusMiles: 20,
  });
  assert.deepEqual(wflUi.resetQuickFilterState('20'), {
    quickCuisine: '',
    quickPriceTier: '',
    selectedRadiusMiles: 20,
  });
  assert.deepEqual(wflUi.resetQuickFilterState(10), {
    quickCuisine: '',
    quickPriceTier: '',
    selectedRadiusMiles: 10,
  });
  for (const invalidRadius of [undefined, null, 2, 99, 'bad']) {
    assert.deepEqual(wflUi.resetQuickFilterState(invalidRadius), {
      quickCuisine: '',
      quickPriceTier: '',
      selectedRadiusMiles: 15,
    });
  }
});
