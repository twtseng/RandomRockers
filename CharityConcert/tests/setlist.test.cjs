const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'WebResources', 'cha_setlist.js'), 'utf8'), context);
const calculate = context.CharitySetList.calculate;
const settings = { startTime: '19:30', bandSwitchMins: '2' };
const song = (order, duration = 3.5) => ({
    cha_songid: `song-${order}`, cha_title: `Song ${order}`, cha_playorder: order, cha_durmins: duration
});
const times = result => Array.from(result.rows, row => row.estStartTime);

test('organizer order, not title or retrieval order, determines starts; switch time is only between songs', () => {
    const songs = [song(30, 2), song(10, 3.5), song(20, 4)];
    const result = calculate(songs, settings);
    assert.deepEqual(Array.from(result.rows, row => row.song.cha_playorder), [10, 20, 30]);
    assert.deepEqual(times(result), ['19:30:00', '19:35:30', '19:41:30']);
    assert.equal(result.warnings.length, 0);
    assert.equal(songs[0].cha_playorder, 30, 'Calculation must not reorder the source array.');
});

test('fractional switch minutes, zero values, and midnight rollover are handled in concert-local time', () => {
    const result = calculate([song(1, 0.5), song(2, 0), song(3, 1)],
        { startTime: '23:59', bandSwitchMins: '1.25' });
    assert.deepEqual(times(result), ['23:59:00', '00:00:45 (+1 day)', '00:02:00 (+1 day)']);
    assert.deepEqual(times(calculate([song(1, 0), song(2, 0)], { startTime: '00:00', bandSwitchMins: 0 })),
        ['00:00:00', '00:00:00']);
});

test('fractional minute rounding is applied only to display, not accumulated between songs', () => {
    const result = calculate([song(1, 0.01), song(2, 0.01), song(3, 0.01)],
        { startTime: '00:00', bandSwitchMins: 0 });
    assert.deepEqual(times(result), ['00:00:00', '00:00:01', '00:00:01']);
});

test('missing or duplicate positions suppress estimates rather than inventing performance order', () => {
    for (const songs of [[song(1), song(null)], [song(1), song(1)], [song(0)], [song(1.5)]]) {
        const result = calculate(songs, settings);
        assert.ok(result.rows.every(row => row.estStartTime === null));
        assert.match(result.warnings.join(' '), /distinct positive PlayOrder/);
    }
});

test('missing duration preserves known start times but makes subsequent starts unknown', () => {
    const result = calculate([song(1), song(2, null), song(3)], settings);
    assert.deepEqual(times(result), ['19:30:00', '19:35:30', null]);
    assert.match(result.warnings.join(' '), /Set DurMins for Song 2/);
});

test('bad configuration never silently uses midnight or zero switching time', () => {
    for (const config of [
        { startTime: '', bandSwitchMins: 2 },
        { startTime: '24:00', bandSwitchMins: 2 },
        { startTime: '7:30 PM', bandSwitchMins: 2 },
        { startTime: '19:30', bandSwitchMins: -1 },
        { startTime: '19:30', bandSwitchMins: '' },
        { startTime: '19:30', bandSwitchMins: '1.234' },
        { error: 'Multiple current values.' }
    ]) {
        const result = calculate([song(1), song(2)], config);
        assert.deepEqual(times(result), [null, null]);
        assert.ok(result.warnings.length);
    }
});

test('long schedules show the day offset and invalid durations do not become zero', () => {
    const result = calculate([song(1, 2880), song(2)], { startTime: '19:30', bandSwitchMins: 0 });
    assert.deepEqual(times(result), ['19:30:00', '19:30:00 (+2 days)']);
    for (const value of [-1, '', undefined, 'not a number']) {
        assert.deepEqual(times(calculate([{ ...song(1), cha_durmins: value }, song(2)], settings)), ['19:30:00', null]);
    }
});
