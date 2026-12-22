'use strict';

function participation(players, plays) {
  const stats = new Map(players.map(id => [id, { minutes: 0, lastPlayed: null, songs: 0 }]));
  for (const play of plays) {
    if (!play.endedAt || !Number.isFinite(play.durationMinutes) || play.durationMinutes < 0) continue;
    const ended = Date.parse(play.endedAt);
    if (!Number.isFinite(ended)) continue;
    for (const id of new Set(play.playerIds)) {
      const item = stats.get(id);
      if (!item) continue;
      item.minutes += play.durationMinutes;
      item.songs += 1;
      if (item.lastPlayed === null || ended > item.lastPlayed) item.lastPlayed = ended;
    }
  }
  return stats;
}

function comparePlayers(a, b, stats) {
  const x = stats.get(a);
  const y = stats.get(b);
  return (x.songs === 0 ? 0 : 1) - (y.songs === 0 ? 0 : 1) ||
    (x.lastPlayed ?? -Infinity) - (y.lastPlayed ?? -Infinity) ||
    x.minutes - y.minutes;
}

function rankSongs(songs, playerIds, plays) {
  const eligible = new Set(playerIds);
  const stats = participation(playerIds, plays);
  const ranked = songs.map(song => {
    const selected = new Set();
    const uncovered = song.roles.length ? [] : ['No roles defined'];
    for (const role of song.roles) {
      const candidates = [...new Set(role.playerIds)].filter(id => eligible.has(id));
      candidates.sort((a, b) => comparePlayers(a, b, stats) ||
        Number(selected.has(a)) - Number(selected.has(b)) ||
        String(a).localeCompare(String(b)));
      if (candidates.length) selected.add(candidates[0]);
      else uncovered.push(role.name);
    }
    const players = [...selected].sort((a, b) => comparePlayers(a, b, stats));
    return { song, players, uncovered, stats };
  });
  ranked.sort((a, b) => {
    if (a.uncovered.length !== b.uncovered.length) return a.uncovered.length - b.uncovered.length;
    for (let i = 0; i < Math.min(a.players.length, b.players.length); i++) {
      const difference = comparePlayers(a.players[i], b.players[i], stats);
      if (difference) return difference;
    }
    return b.players.length - a.players.length || String(a.song.title).localeCompare(String(b.song.title));
  });
  return ranked;
}

function estimatedStarts(start, songs) {
  let time = Date.parse(start);
  return songs.map(song => {
    const result = Number.isFinite(time) ? new Date(time).toISOString() : null;
    if (!Number.isFinite(song.durationMinutes) || song.durationMinutes < 0) time = NaN;
    else time += song.durationMinutes * 60000;
    return result;
  });
}

if (typeof module !== 'undefined') module.exports = { participation, rankSongs, estimatedStarts };
