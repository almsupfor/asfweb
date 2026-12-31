// What changed in a team's season totals between two fetches of the squad statistics.
// The club's totals only grow when a match is played, so the difference tells who scored and how the goalkeeper did.
// src/data/matchStats.ts ties each difference to a match.

/** @returns {{from: string, to: string, players: object[], keepers: object[]} | null} null when nothing relevant changed */
export function statDelta(before, after, team) {
  if (!before?.updated || !after?.updated || !before.teams?.[team] || !after.teams?.[team]) return null;
  // Older files lack the goalkeepers or the statistics; there is nothing to compare with then.
  if (!before.keepers?.[team] || before.teams[team].some((p) => p.g === undefined)) return null;
  const oldPlayers = new Map(before.teams[team].map((p) => [p.name, p]));
  const players = after.teams[team]
    .map((p) => ({ name: p.name, g: p.g - (oldPlayers.get(p.name)?.g ?? 0), a: p.a - (oldPlayers.get(p.name)?.a ?? 0) }))
    .filter((p) => p.g || p.a);
  const oldKeepers = new Map(before.keepers[team].map((k) => [k.name, k]));
  const keepers = (after.keepers?.[team] ?? [])
    .map((k) => ({ name: k.name, svs: k.svs - (oldKeepers.get(k.name)?.svs ?? 0), ga: k.ga - (oldKeepers.get(k.name)?.ga ?? 0) }))
    .filter((k) => k.svs || k.ga);
  return players.length || keepers.length ? { from: before.updated, to: after.updated, players, keepers } : null;
}
