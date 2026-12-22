'use strict';
const assert = require('node:assert/strict');
const { participation, rankSongs, estimatedStarts } = require('./recommendations');

const plays = [
  { endedAt: '2026-01-01T10:00:00Z', durationMinutes: 5, playerIds: ['a', 'a', 'b'] },
  { endedAt: '2026-01-01T10:10:00Z', durationMinutes: 3, playerIds: ['b'] },
  { endedAt: null, durationMinutes: 9, playerIds: ['c'] }
];
const stats = participation(['a', 'b', 'c'], plays);
assert.deepEqual(stats.get('a'), { minutes: 5, lastPlayed: Date.parse('2026-01-01T10:00:00Z'), songs: 1 });
assert.equal(stats.get('b').minutes, 8);
assert.equal(stats.get('c').songs, 0);

const songs = [
  { title: 'Played', roles: [{ name: 'guitar', playerIds: ['a'] }] },
  { title: 'New', roles: [{ name: 'guitar', playerIds: ['c'] }, { name: 'vocal', playerIds: ['c'] }] },
  { title: 'Uncovered', roles: [{ name: 'drums', playerIds: ['not attending'] }] }
];
const ranked = rankSongs(songs, ['a', 'b', 'c'], plays);
assert.deepEqual(ranked.map(r => r.song.title), ['New', 'Played', 'Uncovered']);
assert.deepEqual(ranked[0].players, ['c']);
assert.deepEqual(ranked[2].uncovered, ['drums']);
const spread = rankSongs([
  { title: 'Two roles', roles: [{ name: 'guitar', playerIds: ['c', 'd'] }, { name: 'vocal', playerIds: ['c', 'd'] }] },
  { title: 'One role', roles: [{ name: 'guitar', playerIds: ['c'] }] }
], ['c', 'd'], []);
assert.equal(spread[0].song.title, 'Two roles');
assert.deepEqual(new Set(spread[0].players), new Set(['c', 'd']));
assert.deepEqual(rankSongs([{ title: 'No roles', roles: [] }], ['c'], [])[0].uncovered, ['No roles defined']);
assert.deepEqual(estimatedStarts('2026-01-01T23:59:00Z', [
  { durationMinutes: 2 }, { durationMinutes: null }, { durationMinutes: 3 }
]), ['2026-01-01T23:59:00.000Z', '2026-01-02T00:01:00.000Z', null]);
console.log('Recommendation and schedule tests passed.');
