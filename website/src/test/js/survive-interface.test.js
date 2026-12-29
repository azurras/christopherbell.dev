import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('the island places the main menu, commands, and log inside the viewport', () => {
  const template = readFileSync(new URL('../../main/resources/templates/survive.html', import.meta.url), 'utf8');
  const viewport = template.slice(template.indexOf('class="survive-world-viewport"'), template.indexOf('id="surviveWorldHelp"'));
  for (const id of ['surviveMainMenu', 'surviveCommandButton', 'surviveWorldActions', 'surviveRecentEvents', 'surviveLogCount', 'surviveMinimapCoords', 'surviveWorldVitals', 'surviveCalendar', 'surviveMapPlayer']) {
    assert.ok(viewport.includes(`id="${id}"`), `${id} belongs inside the viewport`);
  }
  assert.doesNotMatch(template, /<aside\b|data-destination|data-walk|surviveSectionJournal|surviveWorldDirections/);
  assert.doesNotMatch(template, /surviveWorldNotice|surviveWorldNumbers|id="surviveMessage"/);
});

test('the Main Menu groups its categories and gives each a separate panel', () => {
  const template = readFileSync(new URL('../../main/resources/templates/survive.html', import.meta.url), 'utf8');
  const menu = template.slice(template.indexOf('id="surviveMainMenu"'), template.indexOf('id="surviveWorldHelp"'));
  assert.equal([...menu.matchAll(/<details name="survive-main-category"/g)].length, 8);
  assert.equal([...menu.matchAll(/<div class="survive-main-menu-panel">/g)].length, 8);
  assert.equal([...menu.matchAll(/<button type="button" data-menu-back>Back<\/button>/g)].length, 8);
  assert.ok(menu.includes('id="surviveSectionLeaderboard"'));
  assert.match(menu, /id="surviveEquipment"[\s\S]*?<h2>Equipment<\/h2>[\s\S]*?<details>\s*<summary>Main/);
});

test('the in-game guide explains timed fishing, fullness and weapon swaps', () => {
  const template = readFileSync(new URL('../../main/resources/templates/survive.html', import.meta.url), 'utf8');
  const guide = template.slice(template.indexOf('id="surviveSectionGuide"'), template.indexOf('id="surviveGameViewToggle"'));
  assert.match(guide, /Cast line.*Reel in/);
  assert.match(guide, /Five minutes of awake, active play/);
  assert.match(guide, /Equipment → Main to swap weapons/);
  assert.match(guide, /choose Engage to start automatic attacks/);
});

test('the template exposes a Thymeleaf-versioned Survive asset sample on body', () => {
  const template = readFileSync(new URL('../../main/resources/templates/survive.html', import.meta.url), 'utf8');
  assert.match(template, /<body\b[^>]*data-survive-asset-sample="\/images\/survive\/foliage-atlas\.png"/);
  assert.match(template, /<body\b[^>]*th:attr="data-survive-asset-sample=@\{\/images\/survive\/foliage-atlas\.png\}"/);
});
