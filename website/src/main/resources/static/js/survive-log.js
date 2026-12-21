const MAX_LOG_LINES = 60;

/** Classify a Survive journal line for Final Fantasy XI color coding. */
export function classifySurviveLogLine(line) {
  const text = String(line ?? '').toLowerCase();
  if (/(bites you|hits you|strikes you|raider.*burn|you take \d+ damage|takes \d+ damage from hunger|wake with \d+ damage|costs \d+ hp|claims you|claimed you)/.test(text)) {
    return 'combat-in';
  }
  if (/(you strike|you attack|you hit|you defeat|weapon skill|you block|you defend|you hunt|blocks the bite|you land)/.test(text)) {
    return 'combat-out';
  }
  if (/(you eat|you rest|you sleep|recover|restored|healed|fullness|health)/.test(text)) {
    return 'heal';
  }
  if (/(party|invited|joined|left the party|trade|offer|counteroffer|gave|gift|received|shared)/.test(text)) {
    return 'party';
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
  const followsLatest = initial || scrollback.scrollHeight - scrollback.clientHeight - scrollback.scrollTop <= 4;
  for (const line of lines) {
    const item = documentRoot.createElement('li');
    item.dataset.kind = classifySurviveLogLine(line);
    item.textContent = line;
    list.appendChild(item);
  }
  while (list.children.length > MAX_LOG_LINES) list.firstElementChild.remove();
  if (followsLatest) scrollback.scrollTop = scrollback.scrollHeight;
}
