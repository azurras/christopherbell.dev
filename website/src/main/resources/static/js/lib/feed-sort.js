/** Returns a copied Void feed ordered newest-first by timestamp, never engagement totals. */
export function sortVoidFeedItems(items) {
  const ordered = [...items];
  ordered.sort((a, b) =>
    new Date(b.createdOn || b.lastUpdatedOn) - new Date(a.createdOn || a.lastUpdatedOn));
  return ordered;
}
