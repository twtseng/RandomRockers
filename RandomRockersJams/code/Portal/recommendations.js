'use strict';

function participation(players, plays) {
  const stats = new Map(players.map(id => [id, { minutes: 0, lastPlayed: null, songs: 0 }]));
  for (const play of plays) {
    if (!play.endedAt || !Number.isFinite(play.durationMinutes) || play.durationMinutes < 0) continue;
    const ended = new Date(play.endedAt).getTime();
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

function partConflict(left, right, overrides = []) {
  const normalize = value => String(value || '').trim().toLowerCase();
  const a = normalize(left), b = normalize(right);
  const override = overrides.find(item => (normalize(item.a) === a && normalize(item.b) === b) ||
    (normalize(item.a) === b && normalize(item.b) === a));
  if (override) return override.mode === 'deny';
  const kind = name => {
    const drums = /\bdrums?\b|\bdrummer\b/.test(name);
    const vocalOnly = /\b(vocals?|vocalist|voice|singer|singing|sing|choir)\b/.test(name) &&
      !name.replace(/\b(lead|backing|background|harmony|harmonies|vocals?|vocalist|voice|singer|singing|sing|choir)\b|[\d\W_]/g, '');
    const stringed = /\b(guitars?|banjo|mandolin|ukulele|violin|fiddle|cello|harp)\b/.test(name) ||
      (/\bbass\b/.test(name) && !/\b(keys?|keyboards?|synth|piano)\b/.test(name));
    return { drums, instrument: !vocalOnly, strings: !drums && stringed };
  };
  const x = kind(a), y = kind(b);
  return (x.drums && y.instrument) || (y.drums && x.instrument) || (x.strings && y.strings);
}

function parseRoleRules(raw) {
  if (!raw) return [];
  try {
    const rules = JSON.parse(raw);
    if (typeof raw !== 'string' || raw.length > 10000 || !Array.isArray(rules) || rules.length > 100) return null;
    const seen = new Set();
    for (const rule of rules) {
      if (!rule || typeof rule !== 'object' || Object.keys(rule).length !== 3 || typeof rule.a !== 'string' ||
          typeof rule.b !== 'string' || !['allow', 'deny'].includes(rule.mode)) return null;
      const a = rule.a.trim().toLowerCase(), b = rule.b.trim().toLowerCase();
      if (!a || !b || a.length > 100 || b.length > 100 || a === b) return null;
      const pair = JSON.stringify([a, b].sort());
      if (seen.has(pair)) return null;
      seen.add(pair);
    }
    return rules;
  } catch (_) { return null; }
}

function compatibleCoverage(roles, eligible, overrides = []) {
  const ordered = roles.map((role, index) => ({ index, name: role.name,
    players: [...new Set(role.playerIds.filter(id => eligible.has(id)))] }))
    .sort((a, b) => a.players.length - b.players.length).slice(0, 100);
  const assigned = new Map(), current = new Map();
  let best = new Map(), steps = 0, limited = false;
  function visit(position) {
    if (current.size > best.size) best = new Map(current);
    if (best.size === roles.length || current.size + ordered.length - position <= best.size) return;
    if (++steps > 2000) { limited = true; return; }
    if (position === ordered.length) return;
    const role = ordered[position];
    for (const player of role.players) {
      const prior = assigned.get(player) || [];
      if (prior.some(name => partConflict(name, role.name, overrides))) continue;
      assigned.set(player, [...prior, role.name]); current.set(role.index, player);
      visit(position + 1);
      current.delete(role.index);
      if (prior.length) assigned.set(player, prior); else assigned.delete(player);
      if (best.size === roles.length || limited) break;
    }
    if (!limited) visit(position + 1);
  }
  visit(0);
  return { covered: best.size, missing: roles.filter((_, index) => !best.has(index)).map(role => role.name),
    lineup: roles.map((_, index) => best.get(index) ?? null),
    limited: (limited || ordered.length < roles.length) && best.size < roles.length };
}

function rankAttendeeSongs(songs, playerIds, filter = 'all', coverageFilter = 'complete') {
  const selected = new Set(playerIds);
  const ranked = songs.map(song => {
    const knownPlayers = new Set();
    for (const role of song.roles) {
      const players = role.playerIds.filter(id => selected.has(id));
      players.forEach(id => knownPlayers.add(id));
    }
    const coverage = song.overrides === null ? { covered: 0, missing: song.roles.map(role => role.name), limited: true } :
      compatibleCoverage(song.roles, selected, song.overrides);
    return { song, knownCount: knownPlayers.size, ...coverage };
  });
  const result = ranked.filter(item => item.song.roles.length && item.knownCount &&
    (coverageFilter === 'majority' ? item.covered * 2 > item.song.roles.length : !item.missing.length) &&
    (filter !== 'several' || item.knownCount >= 2))
    .sort((a, b) => (coverageFilter === 'majority' ? b.covered * a.song.roles.length - a.covered * b.song.roles.length : 0) ||
      b.knownCount - a.knownCount || String(a.song.title).localeCompare(String(b.song.title), undefined, { sensitivity: 'base', numeric: true }));
  Object.defineProperty(result, 'incomplete', { value: ranked.some(item => item.knownCount && item.limited) });
  return result;
}

function estimatedStarts(start, songs) {
  let time = start == null || start === '' ? NaN : new Date(start).getTime();
  return songs.map(song => {
    const result = Number.isFinite(time) ? new Date(time).toISOString() : null;
    if (!Number.isFinite(song.durationMinutes) || song.durationMinutes < 0) time = NaN;
    else time += song.durationMinutes * 60000;
    return result;
  });
}

if (typeof module !== 'undefined') module.exports = { participation, rankSongs, partConflict, parseRoleRules, compatibleCoverage, rankAttendeeSongs, estimatedStarts };
