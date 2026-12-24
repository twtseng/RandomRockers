'use strict';
const assert = require('node:assert/strict');
const { participation, rankSongs, partConflict, parseRoleRules, compatibleCoverage, rankAttendeeSongs, estimatedStarts } = require('./recommendations');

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
const attendeeSongs = [
  { title: 'Partial', roles: [{ name: 'Guitar', playerIds: ['a', 'b', 'a'] }, { name: 'Drums', playerIds: ['outside'] }] },
  { title: 'Covered', roles: [{ name: 'Guitar', playerIds: ['a'] }, { name: 'Voice', playerIds: ['a'] }] },
  { title: 'Unknown', roles: [{ name: 'Keys', playerIds: ['outside'] }] },
  { title: 'No parts', roles: [] }
];
assert.deepEqual(rankAttendeeSongs(attendeeSongs, ['a', 'b']).map(item => [item.song.title, item.knownCount, item.covered, item.missing]), [
  ['Covered', 1, 2, []]
]);
assert.deepEqual(rankAttendeeSongs(attendeeSongs, ['a', 'b'], 'all').map(item => item.song.title), ['Covered']);
assert.deepEqual(rankAttendeeSongs(attendeeSongs, ['a', 'b'], 'several').map(item => item.song.title), []);
assert.deepEqual(rankAttendeeSongs(attendeeSongs, [], 'any'), []);
assert.equal(partConflict('Bass', 'Lead Guitar'), true);
assert.equal(partConflict('Guitar', 'Mandolin'), true);
assert.equal(partConflict('Drums', 'Keys'), true);
assert.equal(partConflict('Drums', 'Percussion'), true);
assert.equal(partConflict('Drums', 'Backing Vocal'), false);
assert.equal(partConflict('Guitar', 'Keys'), false);
assert.equal(partConflict('Bass', 'Keys'), false);
assert.equal(partConflict('Keyboard Bass', 'Guitar'), false);
assert.equal(partConflict('Guitar', 'Bass', [{ a: 'bass', b: 'GUITAR', mode: 'allow' }]), false);
assert.equal(partConflict('Guitar', 'Keys', [{ a: 'Keys', b: 'Guitar', mode: 'deny' }]), true);
assert.deepEqual(parseRoleRules(''), []);
assert.equal(parseRoleRules('[{"a":"Guitar","b":"Bass","mode":"allow"},{"a":"BASS","b":"Guitar","mode":"deny"}]'), null);
assert.equal(parseRoleRules('bad json'), null);
const parts = [
  { name: 'Guitar', playerIds: ['a', 'b'] }, { name: 'Bass', playerIds: ['a'] },
  { name: 'Drums', playerIds: ['b', 'c'] }, { name: 'Vocal', playerIds: ['a'] }
];
assert.equal(compatibleCoverage(parts, new Set(['a', 'b'])).covered, 3);
assert.equal(compatibleCoverage(parts, new Set(['a', 'b', 'c'])).covered, 4);
assert.equal(compatibleCoverage(parts, new Set(['a', 'b']), [{ a: 'Guitar', b: 'Bass', mode: 'allow' }]).covered, 4);
const conflictSong = { title: 'Conflict', roles: [
  { name: 'Bass', playerIds: ['a'] }, { name: 'Lead Guitar', playerIds: ['a', 'b'] }
] };
assert.deepEqual(rankAttendeeSongs([conflictSong], ['a']), []);
assert.deepEqual(rankAttendeeSongs([conflictSong], ['a'], 'any'), []);
assert.deepEqual(rankAttendeeSongs([conflictSong], ['a', 'b'])[0].lineup, ['a', 'b']);
assert.deepEqual(rankAttendeeSongs([{ ...conflictSong, overrides: [{ a: 'Bass', b: 'Lead Guitar', mode: 'allow' }] }], ['a'])[0].lineup, ['a', 'a']);
const switching = { title: 'Switching', roles: [
  { name: 'Guitar', playerIds: ['a'] }, { name: 'Keys', playerIds: ['a'] }, { name: 'Vocal', playerIds: ['a'] }
] };
assert.deepEqual(rankAttendeeSongs([switching], ['a'])[0].lineup, ['a', 'a', 'a']);
assert.deepEqual(compatibleCoverage([
  { name: 'Bass', playerIds: ['a'] }, { name: 'Keys', playerIds: ['a'] }
], new Set(['a'])).lineup, ['a', 'a']);
assert.deepEqual(compatibleCoverage([
  { name: 'Drums', playerIds: ['a'] }, { name: 'Backing Vocal', playerIds: ['a'] }
], new Set(['a'])).lineup, ['a', 'a']);
assert.deepEqual(rankAttendeeSongs([{ ...switching, overrides: [{ a: 'Guitar', b: 'Keys', mode: 'deny' }] }], ['a']), []);
const partialConflict = { title: 'Partial conflict', roles: [
  { name: 'Bass', playerIds: ['a'] }, { name: 'Lead Guitar', playerIds: ['a'] }, { name: 'Drums', playerIds: ['b'] }
] };
const halfCovered = { ...conflictSong, roles: conflictSong.roles.map(role => ({ ...role, playerIds: ['a'] })) };
const partialResults = rankAttendeeSongs([partialConflict, halfCovered, attendeeSongs[1]], ['a', 'b'], 'all', 'majority');
assert.deepEqual(partialResults.map(item => item.song.title), ['Covered', 'Partial conflict']);
assert.equal(partialResults[1].covered, 2);
assert.equal(partialResults[1].missing.length, 1);
assert.notEqual(partialResults[1].lineup[0], partialResults[1].lineup[1]);
assert.deepEqual(rankAttendeeSongs([partialConflict], ['a', 'b'], 'all'), []);
assert.deepEqual(rankAttendeeSongs([partialConflict], ['a', 'b'], 'several', 'majority').map(item => item.song.title), ['Partial conflict']);
assert.equal(rankAttendeeSongs([{ ...partialConflict, overrides: [{ a: 'Bass', b: 'Lead Guitar', mode: 'allow' }] }], ['a', 'b'], 'all', 'majority')[0].covered, 3);
assert.equal(rankAttendeeSongs([{ ...partialConflict, overrides: null }], ['a', 'b'], 'all', 'majority').length, 0);
const invalid = rankAttendeeSongs([{ ...switching, overrides: null }], ['a']);
assert.equal(invalid.length, 0);
assert.equal(invalid.incomplete, true);
const backtracking = compatibleCoverage([
  { name: 'Guitar', playerIds: ['a', 'b'] }, { name: 'Bass', playerIds: ['a', 'c'] },
  { name: 'Lead Guitar', playerIds: ['a', 'c'] }
], new Set(['a', 'b', 'c']));
assert.deepEqual(backtracking.lineup, ['b', 'a', 'c']);
const difficult = Array.from({ length: 100 }, (_, index) => ({ name: 'Guitar ' + index, playerIds: ['a', 'b', 'c'] }));
const bounded = compatibleCoverage(difficult, new Set(['a', 'b', 'c']));
assert.equal(bounded.limited, true);
assert.equal(bounded.covered, 3);
const uncertain = rankAttendeeSongs([{ title: 'Many parts', roles: difficult }], ['a', 'b', 'c'], 'all');
assert.equal(uncertain.length, 0);
assert.equal(uncertain.incomplete, true);
const limitedMajority = [
  ...Array.from({ length: 60 }, (_, index) => ({ name: 'Vocal ' + index, playerIds: ['a', 'b', 'c'] })),
  ...Array.from({ length: 40 }, (_, index) => ({ name: 'Guitar ' + index, playerIds: ['a', 'b', 'c'] }))
];
const partialUncertain = rankAttendeeSongs([{ title: 'Large lineup', roles: limitedMajority }], ['a', 'b', 'c'], 'all', 'majority');
assert.equal(partialUncertain.incomplete, true);
assert.equal(partialUncertain.length, 1);
assert.ok(partialUncertain[0].covered > limitedMajority.length / 2);
assert.equal(partialUncertain[0].limited, true);
assert.deepEqual(estimatedStarts('2026-01-01T23:59:00Z', [
  { durationMinutes: 2 }, { durationMinutes: null }, { durationMinutes: 3 }
]), ['2026-01-01T23:59:00.000Z', '2026-01-02T00:01:00.000Z', null]);
console.log('Recommendation and schedule tests passed.');
