const MAX_LOG_LINES = 60;

/** Create a standalone bounded ring buffer that rejects invalid bounds and evicts the oldest entry first. */
export function createActivityRingBuffer(capacity = MAX_LOG_LINES) {
  if (!Number.isInteger(capacity) || capacity <= 0) {
    throw new RangeError(`Activity log capacity must be a positive integer, got ${String(capacity)}`);
  }
  const items = [];
  return {
    capacity,
    push(entry) {
      if (items.length >= capacity) {
        items.shift();
      }
      items.push(entry);
    },
    entries() {
      return [...items];
    },
    size() {
      return items.length;
    },
    clear() {
      items.length = 0;
    },
  };
}

/** Classify a Survive journal line in strict priority order for HUD color coding. */
export function classifySurviveLogLine(line) {
  const text = String(line ?? '').toLowerCase();
  if (/(bites you|hits you|strikes you|raider.*burn|you take \d+ damage|takes \d+ damage from hunger|wake with \d+ damage|costs \d+ hp|claims you|claimed you|ambushes you|starving and lost|fatal|you have died)/.test(text)) {
    return 'combat-in';
  }
  if (/(you strike|you attack|you hit|you defeat|weapon skill|you block|you defend|you hunt|blocks the bite|you land|dealt \d+ damage|impact skillchain|crushing blow|heavy strike|piercing thrust|cleave)/.test(text)) {
    return 'combat-out';
  }
  if (/(you eat|you rest|you sleep|recover|restored|healed|fullness|gained? \d+ health)/.test(text)) {
    return 'heal';
  }
  if (/(party|invited|joined|left the party|trade|offer|counteroffer|gave|gift|received|shared)/.test(text)) {
    return 'party';
  }
  if (/(cast your line|reel in|fish got away|pull in your line|fishing bank|\bbite\b|\bfish\b)/.test(text)) {
    return 'fishing';
  }
  if (/(dawned|dawn broke|nightfall|night \d+:|raiders? |repelled|overran|several nights passed)/.test(text)) {
    return 'phase';
  }
  if (/(gathered|loose stone|you spot a|built a|crafted a|waystation|patrol|assignment|arrived at camp|pack now holds|equipped the|stowed the|discovered)/.test(text)) {
    return 'discovery';
  }
  return 'system';
}

/** Append one message from a local interaction, such as Check or a rejected command. */
export function appendSurviveLogMessage(documentRoot, message) {
  appendLines(documentRoot, [message]);
}

/** Each world revision records one journal line, including lines with identical text. */
export function syncSurviveLog(documentRoot, { events, worldRevision }) {
  const list = documentRoot.getElementById('surviveRecentEvents');
  const previousRevision = list.dataset.worldRevision;
  if (previousRevision !== undefined && worldRevision <= Number(previousRevision)) return;
  const unseenCount = previousRevision === undefined ? events.length : worldRevision - Number(previousRevision);
  const lines = unseenCount > events.length ? ['Some earlier world events are no longer available.'] : [];
  if (unseenCount > 0) lines.push(...events.slice(-unseenCount));
  appendLines(documentRoot, lines, previousRevision === undefined);
  list.dataset.worldRevision = String(worldRevision);
}

function appendLines(documentRoot, lines, initial = false) {
  const list = documentRoot.getElementById('surviveRecentEvents');
  const scrollback = documentRoot.getElementById('surviveLogScrollback');
  const countBadge = documentRoot.getElementById('surviveLogCount');
  const followsLatest = initial || scrollback.scrollHeight - scrollback.clientHeight - scrollback.scrollTop <= 4;
  for (const line of lines) {
    const item = documentRoot.createElement('li');
    item.dataset.kind = classifySurviveLogLine(line);
    item.textContent = String(line ?? '');
    list.appendChild(item);
  }
  while (list.children.length > MAX_LOG_LINES) list.firstElementChild.remove();
  if (countBadge) {
    countBadge.textContent = `${list.children.length} / ${MAX_LOG_LINES}`;
  }
  if (followsLatest) scrollback.scrollTop = scrollback.scrollHeight;
}
