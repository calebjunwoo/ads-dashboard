const RANK = { viewer: 1, editor: 2, owner: 3 };

/** Viewers read; editors also sync, change settings and decide on budget changes; owners also manage people. */
export function roleAllows(role, needed) {
  return Boolean(role) && (RANK[role] ?? 0) >= RANK[needed];
}
