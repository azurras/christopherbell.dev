import assert from 'node:assert/strict';
import test from 'node:test';
import { disposeSurviveOnPageHide, formatWorldCalendar, mountSurvive, renderSurviveState } from '../../main/resources/static/js/survive.js';
import { classifySurviveLogLine, createActivityRingBuffer } from '../../main/resources/static/js/survive-log.js';

const snapshot = {
  name: '<img src=x onerror=alert(1)>', health: 8, strength: 3, stamina: 11,
  experience: 1, experienceToNextLevel: 2, wood: 4, food: 1, inventoryCapacity: 10,
  enemyHealth: 0, status: 'EXPLORING', revision: 7, worldRevision: 10,
  shelters: 1, boats: 0, survivors: ['Alice', 'Bob'], events: ['Earlier', '<script>bad</script>'],
  actions: ['GATHER', 'HUNT', 'EAT', 'REST'], message: 'You gathered one wood.',
  survivorId: 'alice-public-id', recipients: [{ survivorId: 'bob-public-id', name: '<Bob>' }],
  phase: 'DUSK', day: 3, secondsToNextPhase: 125, hunger: 6, stone: 2, weapon: 'SPEAR', weaponDurability: 9,
  enemy: null, bedsInUse: 1, beds: 2, guarding: false,
};

test('back/forward cache preserves mounted controls and final navigation releases them', () => {
  let disposalCount = 0;
  const mounted = { dispose() { disposalCount++; } };
  disposeSurviveOnPageHide(mounted, { persisted: true });
  assert.equal(disposalCount, 0);
  disposeSurviveOnPageHide(mounted, { persisted: false });
  assert.equal(disposalCount, 1);
});

function documentFixture() {
  const elements = new Map();
  let buttons = [];
  function element(id = '') {
    return {
      id, textContent: '', hidden: false, disabled: false, value: 'Chris', children: [],
      listeners: new Map(), dataset: {}, attributes: new Map(), focus() {}, contains() { return false; },
      setAttribute(name, value) { this.attributes.set(name, String(value)); },
      getAttribute(name) { return this.attributes.get(name) ?? null; },
      appendChild(child) { child.parent = this; this.children.push(child); return child; },
      append(...children) { for (const child of children) { this.appendChild(child); } },
      closest() {
        for (let candidate = this; candidate; candidate = candidate.parent) {
          if (candidate.dataset.action) {
            return candidate;
          }
        }
        return null;
      },
      set innerHTML(_) { throw new Error('Untrusted content must never use innerHTML'); },
      addEventListener(name, handler) { this.listeners.set(name, handler); },
      removeEventListener(name) { this.listeners.delete(name); },
      replaceChildren(...children) {
        for (const child of children) {
          child.parent = this;
        }
        this.children = children;
      },
      querySelector() { return element(); },
      querySelectorAll(selector) {
        if (id === 'surviveActionBar' && selector === '[data-action]') {
          return buttons;
        }
        return [];
      },
    };
  }
  buttons = ['GATHER', 'GATHER_STONE', 'BUILD_BOAT', 'HUNT', 'ATTACK', 'DEFEND', 'FLEE', 'WAKE'].map(action => {
    const button = element();
    button.dataset.action = action;
    button.closest = () => button;
    return button;
  });
  const getElementById = id => {
    if (!elements.has(id)) {
      elements.set(id, element(id));
    }
    return elements.get(id);
  };
  return {
    hidden: false, buttons,
    getElementById,
    addEventListener() {},
    removeEventListener() {},
    querySelectorAll() { return buttons; },
    createElement() { return element(); },
    createElementNS() { return element(); },
  };
}

test('giving targets a public identity, retains the selected recipient and uses text nodes', async () => {
  const documentRoot = documentFixture();
  const requests = [];
  const mounted = mountSurvive(documentRoot, async (url, options) => {
    requests.push({ url, options });
    return snapshot;
  });
  try {
    await new Promise(resolve => setImmediate(resolve));
    const recipient = documentRoot.getElementById('surviveRecipient');
    assert.equal(recipient.children[1].value, 'bob-public-id');
    assert.match(recipient.children[1].textContent, /<Bob>/);
    recipient.value = 'bob-public-id';
    documentRoot.getElementById('surviveGiftResource').value = 'WOOD';
    documentRoot.getElementById('surviveGiftQuantity').value = '2';
    renderSurviveState(documentRoot, snapshot);
    assert.equal(recipient.value, 'bob-public-id');
    assert.equal(documentRoot.getElementById('surviveGiftQuantity').value, '2');
    documentRoot.getElementById('surviveGift').listeners.get('submit')({ preventDefault() {} });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests[1].url, '/api/survive/v1/gifts');
    assert.deepEqual(JSON.parse(requests[1].options.body), {
      recipientId: 'bob-public-id', resource: 'WOOD', quantity: 2, revision: 7,
    });
    renderSurviveState(documentRoot, { ...snapshot, recipients: [] });
    assert.equal(documentRoot.getElementById('surviveGive').disabled, true);
  } finally { mounted.dispose(); }
});

test('background reads preserve gift input editing and unchanged recipient options', async () => {
  const documentRoot = documentFixture();
  let completeRead;
  let reads = 0;
  const mounted = mountSurvive(documentRoot, async () => {
    if (++reads === 1) {
      return snapshot;
    }
    return new Promise(resolve => { completeRead = resolve; });
  });
  try {
    await new Promise(resolve => setImmediate(resolve));
    const recipient = documentRoot.getElementById('surviveRecipient');
    const option = recipient.children[0];
    const amount = documentRoot.getElementById('surviveGiftQuantity');
    amount.value = '3';
    mounted.refresh();
    assert.equal(amount.disabled, false);
    assert.equal(recipient.disabled, false);
    assert.equal(documentRoot.getElementById('surviveGive').disabled, true);
    completeRead(snapshot);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(amount.value, '3');
    assert.equal(recipient.children[0], option);
  } finally { mounted.dispose(); }
});

test('a departing selected survivor never silently retargets the gift', () => {
  const documentRoot = documentFixture();
  renderSurviveState(documentRoot, snapshot);
  documentRoot.getElementById('surviveRecipient').value = 'bob-public-id';
  documentRoot.getElementById('surviveGiftQuantity').value = '2';
  documentRoot.getElementById('surviveGiftResource').value = 'FOOD';
  const remainingCamp = { ...snapshot, recipients: [{ survivorId: 'charlie-public-id', name: 'Charlie' }] };
  renderSurviveState(documentRoot, remainingCamp);
  assert.equal(documentRoot.getElementById('surviveRecipient').value, '');
  assert.equal(documentRoot.getElementById('surviveGive').disabled, true);
  renderSurviveState(documentRoot, remainingCamp);
  assert.equal(documentRoot.getElementById('surviveRecipient').value, '');
  assert.equal(documentRoot.getElementById('surviveGiftQuantity').value, '2');
  assert.equal(documentRoot.getElementById('surviveGiftResource').value, 'FOOD');
});

test('renders survivor and shared camp using text nodes and server allowed actions', () => {
  const documentRoot = documentFixture();
  renderSurviveState(documentRoot, snapshot);
  assert.equal(documentRoot.getElementById('survivePlayerName').textContent, snapshot.name);
  assert.equal(documentRoot.getElementById('surviveHealth').value, 8);
  assert.equal(documentRoot.getElementById('surviveInventoryCount').textContent, '7 / 10');
  assert.equal(documentRoot.getElementById('surviveShelters').textContent, '1');
  assert.equal(documentRoot.getElementById('surviveRecentEvents').children.at(-1).textContent, '<script>bad</script>');
  assert.equal(documentRoot.buttons.find(button => button.dataset.action === 'BUILD_BOAT').disabled, true);
  assert.equal(documentRoot.buttons.find(button => button.dataset.action === 'GATHER').disabled, false);
  assert.equal(documentRoot.buttons.find(button => button.dataset.action === 'ATTACK').hidden, true);
  renderSurviveState(documentRoot, { ...snapshot, status: 'COMBAT', enemy: 'WOLF', enemyHealth: 8, actions: ['ATTACK'] });
  assert.equal(documentRoot.getElementById('surviveEnemy').hidden, false);
  assert.equal(documentRoot.getElementById('surviveEnemyName').textContent, 'Grey wolf');
  assert.equal(documentRoot.getElementById('surviveEnemyHealth').textContent, '8 health · 0 TP');
  assert.equal(documentRoot.getElementById('surviveScene').textContent, 'A wolf circles you');
  assert.equal(documentRoot.buttons.find(button => button.dataset.action === 'ATTACK').disabled, false);
  renderSurviveState(documentRoot, { ...snapshot, status: 'DEAD', actions: [] });
  assert.ok(documentRoot.buttons.every(button => button.disabled));
});

test('shows only confirmed accepted party vitals and clears them when the party ends', () => {
  const documentRoot = documentFixture();
  const party = { state: 'MEMBER', name: '<b>Guard</b>', vitals: { health: 7, maxHealth: 10, tacticalPoints: 50 } };
  const row = documentRoot.getElementById('surviveHudPartner');
  renderSurviveState(documentRoot, { ...snapshot, party });
  assert.equal(row.hidden, false);
  assert.equal(documentRoot.getElementById('surviveHudPartnerName').textContent, '<b>Guard</b>');
  assert.equal(documentRoot.getElementById('surviveHudPartnerHealth').textContent, 'HP 7/10');
  assert.equal(documentRoot.getElementById('surviveHudPartnerTp').textContent, 'TP 50');
  for (const nextParty of [{ ...party, state: 'INCOMING' }, { ...party, vitals: undefined }, null]) {
    renderSurviveState(documentRoot, { ...snapshot, party: nextParty });
    assert.equal(row.hidden, true);
    assert.equal(documentRoot.getElementById('surviveHudPartnerName').textContent, '');
    assert.equal(documentRoot.getElementById('surviveHudPartnerHealth').textContent, '');
    assert.equal(documentRoot.getElementById('surviveHudPartnerTp').textContent, '');
  }
});

test('serializes actions with the server revision and reconciles failure without replay', async () => {
  const documentRoot = documentFixture();
  const requests = [];
  let rejectAction;
  const requestJson = async (url, options) => {
    requests.push({ url, options });
    if (options.method === 'POST') {
      return new Promise((_, reject) => { rejectAction = reject; });
    }
    return snapshot;
  };
  const mounted = mountSurvive(documentRoot, requestJson);
  try {
    await new Promise(resolve => setImmediate(resolve));
    const gather = documentRoot.buttons[0];
    const click = documentRoot.getElementById('surviveActionBar').listeners.get('click');
    click({ target: gather });
    click({ target: gather });
    assert.equal(requests.filter(request => request.options.method === 'POST').length, 1);
    assert.deepEqual(JSON.parse(requests[1].options.body), { action: 'GATHER', revision: 7 });
    assert.equal(documentRoot.getElementById('surviveActionBar').getAttribute('aria-busy'), 'true');
    rejectAction(new Error('Lost response'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests.length, 3);
    assert.equal(requests[2].url, '/api/survive/v1/game');
    assert.equal(documentRoot.getElementById('surviveError').hidden, true);
    assert.match(documentRoot.getElementById('surviveRecentEvents').children.at(-1).textContent, /Lost response/);
    assert.equal(gather.disabled, false);
  } finally { mounted.dispose(); }
});

test('no survivor shows join form and joining sends only the chosen name', async () => {
  const documentRoot = documentFixture();
  const requests = [];
  const mounted = mountSurvive(documentRoot, async (url, options) => {
    requests.push({ url, options });
    return options.method === 'POST' ? snapshot : {};
  });
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(documentRoot.getElementById('surviveJoin').hidden, false);
    assert.equal(documentRoot.getElementById('surviveGame').hidden, true);
    documentRoot.getElementById('surviveName').value = ' Alice ';
    documentRoot.getElementById('surviveJoin').listeners.get('submit')({ preventDefault() {} });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(JSON.parse(requests[1].options.body), { name: 'Alice' });
    assert.equal(documentRoot.getElementById('surviveJoin').hidden, true);
  } finally { mounted.dispose(); }
});


test('saved live survivors show durable ownership and only terminal characters can restart', () => {
  const documentRoot = documentFixture();
  renderSurviveState(documentRoot, { ...snapshot, saved: true });
  assert.match(documentRoot.getElementById('surviveSaveStatus').textContent, /Saved to your account/);
  assert.equal(documentRoot.getElementById('surviveRestart').disabled, true);
  renderSurviveState(documentRoot, { ...snapshot, saved: true, status: 'DEAD', actions: [] });
  assert.equal(documentRoot.getElementById('surviveRestart').disabled, false);
  renderSurviveState(documentRoot, { ...snapshot, saved: false });
  assert.match(documentRoot.getElementById('surviveSaveStatus').textContent, /Temporary guest/);
  assert.equal(documentRoot.getElementById('surviveRestart').disabled, false);
});

test('shows the shared clock, hunger, weapon and beds from the server snapshot', () => {
  const documentRoot = documentFixture();
  renderSurviveState(documentRoot, snapshot);
  assert.equal(documentRoot.getElementById('surviveClock').dataset.phase, 'DUSK');
  assert.equal(documentRoot.getElementById('surviveCalendar').textContent, '01/03/1000 · 21:55');
  assert.equal(documentRoot.getElementById('surviveHungerText').textContent, '6 / 10');
  assert.equal(documentRoot.getElementById('surviveHungerWarning').hidden, true);
  assert.equal(documentRoot.getElementById('surviveWeapon').textContent, 'Spear · 9 uses left');
  assert.equal(documentRoot.getElementById('surviveBeds').textContent, '1 / 2');
  renderSurviveState(documentRoot, { ...snapshot, hunger: 3, weapon: null, weaponDurability: 0, guarding: true });
  assert.equal(documentRoot.getElementById('surviveHungerWarning').hidden, false);
  assert.equal(documentRoot.getElementById('surviveWeapon').textContent, 'Bare hands');
  assert.equal(documentRoot.getElementById('surviveStatus').textContent, 'On guard');
});

test('a sleeping survivor sees only the wake control', () => {
  const documentRoot = documentFixture();
  renderSurviveState(documentRoot, { ...snapshot, status: 'SLEEPING', actions: ['WAKE'] });
  const shown = documentRoot.buttons.filter(button => !button.hidden).map(button => button.dataset.action);
  assert.deepEqual(shown, ['WAKE']);
  assert.equal(documentRoot.getElementById('surviveStatus').textContent, 'Asleep');
  renderSurviveState(documentRoot, snapshot);
  assert.equal(documentRoot.buttons.find(button => button.dataset.action === 'WAKE').hidden, true);
  assert.equal(documentRoot.buttons.find(button => button.dataset.action === 'GATHER_STONE').hidden, true);
  assert.equal(documentRoot.buttons.find(button => button.dataset.action === 'GATHER').hidden, false);
});

test('the action bar shows menus while exploring and only situation moves otherwise', () => {
  const documentRoot = documentFixture();
  const menus = documentRoot.getElementById('surviveMenus');
  const startOver = documentRoot.getElementById('surviveStartOver');
  renderSurviveState(documentRoot, snapshot);
  assert.equal(menus.hidden, false);
  assert.equal(startOver.hidden, true);
  renderSurviveState(documentRoot, { ...snapshot, status: 'COMBAT', enemy: 'HOG', enemyHealth: 5, actions: ['ATTACK', 'DEFEND', 'FLEE'] });
  assert.equal(menus.hidden, true);
  const shown = documentRoot.buttons.filter(button => !button.hidden).map(button => button.dataset.action);
  assert.deepEqual(shown, ['ATTACK', 'DEFEND', 'FLEE']);
  renderSurviveState(documentRoot, { ...snapshot, status: 'DEAD', health: 0, actions: [] });
  assert.equal(menus.hidden, true);
  assert.equal(startOver.hidden, false);
  renderSurviveState(documentRoot, { ...snapshot, status: 'ESCAPED', actions: [] }, true);
  assert.equal(startOver.hidden, false);
  assert.equal(startOver.disabled, true);
});

test('a pending request marks the action bar busy without disabling the focused move', () => {
  const documentRoot = documentFixture();
  renderSurviveState(documentRoot, snapshot, true);
  assert.equal(documentRoot.getElementById('surviveActionBar').getAttribute('aria-busy'), 'true');
  assert.equal(documentRoot.buttons.find(button => button.dataset.action === 'GATHER').disabled, false);
  renderSurviveState(documentRoot, snapshot, false);
  assert.equal(documentRoot.getElementById('surviveActionBar').getAttribute('aria-busy'), 'false');
});

test('world calendar crosses midnight and rolls into a new month', () => {
  assert.equal(formatWorldCalendar(1, 'DAY', 840).label, '01/01/1000 · 06:00');
  assert.equal(formatWorldCalendar(1, 'DUSK', 1).label, '01/01/1000 · 23:59');
  assert.equal(formatWorldCalendar(1, 'NIGHT', 360).label, '01/02/1000 · 00:00');
  assert.equal(formatWorldCalendar(31, 'NIGHT', 359).label, '02/01/1000 · 00:01');
});

function sceneHotspot(documentRoot, action) {
  const scene = documentRoot.getElementById('surviveCampScene');
  const descendants = node => node.children.flatMap(child => [child, ...descendants(child)]);
  return descendants(scene).find(node => node.dataset.action === action);
}

test('clicking an allowed scene hotspot sends that action once with the current revision', async () => {
  const documentRoot = documentFixture();
  const requests = [];
  let finishAction;
  const mounted = mountSurvive(documentRoot, async (url, options) => {
    requests.push({ url, options });
    if (options.method === 'POST') {
      return new Promise(resolve => { finishAction = resolve; });
    }
    return snapshot;
  });
  try {
    await new Promise(resolve => setImmediate(resolve));
    const sceneClick = documentRoot.getElementById('surviveCampScene').listeners.get('click');
    const trees = sceneHotspot(documentRoot, 'GATHER');
    assert.match(trees.getAttribute('class'), /is-available/);
    sceneClick({ target: trees });
    sceneClick({ target: trees });
    const posts = requests.filter(request => request.options.method === 'POST');
    assert.equal(posts.length, 1);
    assert.deepEqual(JSON.parse(posts[0].options.body), { action: 'GATHER', revision: 7 });
    finishAction(snapshot);
  } finally { mounted.dispose(); }
});

test('scene hotspots the server does not allow send nothing', async () => {
  const documentRoot = documentFixture();
  const requests = [];
  const mounted = mountSurvive(documentRoot, async (url, options) => {
    requests.push({ url, options });
    return snapshot;
  });
  try {
    await new Promise(resolve => setImmediate(resolve));
    const sceneClick = documentRoot.getElementById('surviveCampScene').listeners.get('click');
    const boats = sceneHotspot(documentRoot, 'ESCAPE');
    assert.doesNotMatch(boats.getAttribute('class'), /is-available/);
    sceneClick({ target: boats });
    sceneClick({ target: documentRoot.getElementById('surviveCampScene') });
    assert.equal(requests.filter(request => request.options.method === 'POST').length, 0);
  } finally { mounted.dispose(); }
  assert.equal(documentRoot.getElementById('surviveCampScene').listeners.has('click'), false);
});

test('the status menu shows equipment and the chat log keeps all available world events in order', () => {
  const documentRoot = documentFixture();
  const events = ['First', 'Second', 'Third', 'Fourth', '<b>Newest</b>'];
  renderSurviveState(documentRoot, { ...snapshot, events });
  const recent = documentRoot.getElementById('surviveRecentEvents').children.map(item => item.textContent);
  assert.deepEqual(recent, events);
  assert.equal(documentRoot.getElementById('surviveInventoryCount').textContent, '7 / 10');
  assert.equal(documentRoot.getElementById('surviveWeapon').textContent, 'Spear · 9 uses left');
  assert.equal(documentRoot.getElementById('surviveCampSummary').textContent, '1 shelter · 0 boats · 2 survivors');
});

test('Items sorts named stacks, retains selection after a refresh, and uses food once', async () => {
  const documentRoot = documentFixture();
  const requests = [];
  let state = { ...snapshot, packedWeapons: [{ id: 'club-one', name: 'club', damageBonus: 1, durability: 6 }] };
  const mounted = mountSurvive(documentRoot, async (url, options) => {
    requests.push({ url, options });
    if (options.method === 'POST') state = { ...state, food: 0, actions: [], revision: 8 };
    return state;
  });
  try {
    await new Promise(resolve => setImmediate(resolve));
    const list = documentRoot.getElementById('surviveItemList');
    const names = () => list.children.map(item => item.textContent);
    assert.deepEqual(names(), ['Food ×1', 'Wood ×4', 'Stone ×2', 'Club ×1']);
    list.value = 'food';
    list.listeners.get('change')();
    assert.match(documentRoot.getElementById('surviveItemDetail').textContent, /2 HP.*5 fullness/);
    assert.equal(documentRoot.getElementById('surviveSelectedItem').textContent, 'Food');
    documentRoot.getElementById('surviveItemSort').listeners.get('click')();
    assert.deepEqual(names(), ['Club ×1', 'Food ×1', 'Stone ×2', 'Wood ×4']);
    assert.equal(list.value, 'food');
    state = { ...state, food: 2 };
    mounted.refresh();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(list.value, 'food');
    assert.ok(names().includes('Food ×2'));
    documentRoot.getElementById('surviveItemUse').listeners.get('click')();
    await new Promise(resolve => setImmediate(resolve));
    const mutations = requests.filter(request => request.options.method === 'POST');
    assert.equal(mutations.length, 1);
    assert.deepEqual(JSON.parse(mutations[0].options.body), { action: 'EAT', revision: 7 });
    assert.equal(documentRoot.getElementById('surviveItemUse').disabled, true);
  } finally { mounted.dispose(); }
});

test('the game view toggle switches the layout without sending a game command', async () => {
  const documentRoot = documentFixture();
  let requests = 0;
  const mounted = mountSurvive(documentRoot, async () => {
    requests++;
    return snapshot;
  });
  try {
    await new Promise(resolve => setImmediate(resolve));
    const shell = documentRoot.getElementById('survivePlayShell');
    const toggle = documentRoot.getElementById('surviveGameViewToggle');
    toggle.listeners.get('click')();
    assert.equal(shell.dataset.windowed, 'true');
    assert.equal(toggle.textContent, 'Fill browser window');
    toggle.listeners.get('click')();
    assert.equal(shell.dataset.windowed, 'false');
    assert.equal(toggle.textContent, 'Show page view');
    assert.equal(requests, 1);
  } finally { mounted.dispose(); }
});

test('the world log appends repeated outcomes once per world revision and preserves scrollback', () => {
  const documentRoot = documentFixture();
  const list = documentRoot.getElementById('surviveRecentEvents');
  const scrollback = documentRoot.getElementById('surviveLogScrollback');
  scrollback.clientHeight = 50;
  scrollback.scrollHeight = 200;
  scrollback.scrollTop = 0;
  const first = { ...snapshot, worldRevision: 10, events: ['A raid began.', 'Miss.'] };
  renderSurviveState(documentRoot, first);
  assert.equal(scrollback.scrollTop, 200);
  const originalLine = list.children[0];
  scrollback.scrollTop = 25;
  const next = { ...first, worldRevision: 11, events: [...first.events, 'Miss.'] };
  renderSurviveState(documentRoot, next);
  renderSurviveState(documentRoot, next);
  assert.equal(scrollback.scrollTop, 25);
  assert.equal(list.children[0], originalLine);
  assert.deepEqual(list.children.map(line => line.textContent), next.events);
});

test('rendering never opens or closes the side panel sections', () => {
  const documentRoot = documentFixture();
  const camp = documentRoot.getElementById('surviveSectionCamp');
  camp.open = true;
  renderSurviveState(documentRoot, snapshot);
  renderSurviveState(documentRoot, { ...snapshot, worldRevision: 11, events: [...snapshot.events, 'Later'] });
  assert.equal(camp.open, true);
});

test('shows enemy attention for either fighter and clears it when the fight ends', () => {
  const documentRoot = documentFixture();
  const row = documentRoot.getElementById('surviveHudEnemyAttention');
  renderSurviveState(documentRoot, { ...snapshot, enemyAttention: { name: '<b>Guard</b>', self: false } });
  assert.equal(row.hidden, false);
  assert.equal(row.textContent, 'Enemy attention · <b>Guard</b>');
  renderSurviveState(documentRoot, { ...snapshot, enemyAttention: { name: 'Scout', self: true } });
  assert.equal(row.textContent, 'Enemy attention · You');
  renderSurviveState(documentRoot, snapshot);
  assert.equal(row.hidden, true);
  assert.equal(row.textContent, '');
});

test('classifySurviveLogLine maps FFXI chat categories and renderSurviveState updates HP/TP gauges', () => {
  assert.equal(classifySurviveLogLine('You strike the wild hog for 3 damage.'), 'combat-out');
  assert.equal(classifySurviveLogLine('The grey wolf bites you for 2 damage.'), 'combat-in');
  assert.equal(classifySurviveLogLine('You eat food and recover 2 health.'), 'heal');
  assert.equal(classifySurviveLogLine('Bob joined your party.'), 'party');
  assert.equal(classifySurviveLogLine('You cast your line. Wait for a bite.'), 'fishing');
  assert.equal(classifySurviveLogLine('Night 2: a raider approaches camp.'), 'phase');
  assert.equal(classifySurviveLogLine('You gathered one piece of wood.'), 'discovery');
  assert.equal(classifySurviveLogLine('You spot a wild hog with 5 health.'), 'discovery');
  assert.equal(classifySurviveLogLine('A chill wind blows across the ridge.'), 'system');
  // Precedence: incoming damage wins over discovery or fishing words.
  assert.equal(classifySurviveLogLine('A wolf ambushes you while you gathered wood!'), 'combat-in');

  assert.throws(() => createActivityRingBuffer(0), RangeError);
  assert.throws(() => createActivityRingBuffer(-5), RangeError);
  assert.throws(() => createActivityRingBuffer(2.5), RangeError);
  const buffer = createActivityRingBuffer(3);
  buffer.push('one');
  buffer.push('two');
  buffer.push('three');
  buffer.push('four');
  assert.deepEqual(buffer.entries(), ['two', 'three', 'four']);
  assert.equal(buffer.size(), 3);
  buffer.clear();
  assert.equal(buffer.size(), 0);

  const documentRoot = documentFixture();
  for (const id of ['surviveHudHealthBar', 'surviveHudTpBar', 'surviveHudPartnerHealthBar', 'surviveHudPartnerTpBar']) {
    documentRoot.getElementById(id).style = {};
  }
  renderSurviveState(documentRoot, {
    ...snapshot, health: 2, tacticalPoints: 120,
    party: { state: 'MEMBER', name: 'Bob', vitals: { health: 6, maxHealth: 10, tacticalPoints: 45 } },
    events: ['You strike the wild hog for 3 damage.', 'The grey wolf bites you for 2 damage.'],
    worldRevision: 10,
  });
  assert.equal(documentRoot.getElementById('surviveHudHealthBar').style.width, '20%');
  assert.equal(documentRoot.getElementById('surviveHudHealthBar').dataset.level, 'low');
  assert.equal(documentRoot.getElementById('surviveHudTpBar').style.width, '100%');
  assert.equal(documentRoot.getElementById('surviveHudTpBar').dataset.ready, 'true');
  assert.equal(documentRoot.getElementById('surviveHudPartnerHealthBar').style.width, '60%');
  assert.equal(documentRoot.getElementById('surviveHudPartnerHealthBar').dataset.level, 'mid');
  assert.equal(documentRoot.getElementById('surviveHudPartnerTpBar').style.width, '45%');
  assert.equal(documentRoot.getElementById('surviveHudPartnerTpBar').dataset.ready, 'false');
  assert.deepEqual(documentRoot.getElementById('surviveRecentEvents').children.map(item => item.dataset.kind),
    ['combat-out', 'combat-in']);
  assert.equal(documentRoot.getElementById('surviveLogCount').textContent, '2 / 60');
  renderSurviveState(documentRoot, { ...snapshot, health: 10, tacticalPoints: 0, party: null });
  assert.equal(documentRoot.getElementById('surviveHudPartnerHealthBar').style.width, '0%');
  assert.equal(documentRoot.getElementById('surviveHudPartnerHealthBar').dataset.level, undefined);
});

test('renderSurviveState renders player stats and leaderboard safely with empty state', () => {
  const documentRoot = documentFixture();
  renderSurviveState(documentRoot, {
    ...snapshot,
    stats: { discoveries: 3, harvests: 7, victories: 2, fishCaught: 1 },
    leaderboard: [
      {
        rank: 1,
        survivorId: 'alice-public-id',
        name: '<img src=x onerror=alert(1)>',
        status: 'EXPLORING',
        strength: 4,
        discoveries: 3,
        harvests: 7,
        victories: 2,
        fishCaught: 1,
        totalScore: 28,
        self: true,
      },
    ],
  });
  assert.equal(documentRoot.getElementById('surviveStatsLine').textContent,
    'Discoveries 3 · Harvests 7 · Victories 2 · Fish 1');
  assert.equal(documentRoot.getElementById('surviveLeaderboardEmpty').hidden, true);
  assert.equal(documentRoot.getElementById('surviveLeaderboard').children.length, 1);
  assert.equal(documentRoot.getElementById('surviveLeaderboard').children[0].dataset.self, 'true');
  assert.match(documentRoot.getElementById('surviveLeaderboard').children[0].children[1].textContent, /<img/);

  renderSurviveState(documentRoot, { ...snapshot, leaderboard: [] });
  assert.equal(documentRoot.getElementById('surviveLeaderboardEmpty').hidden, false);
  assert.equal(documentRoot.getElementById('surviveLeaderboard').children.length, 0);
});
