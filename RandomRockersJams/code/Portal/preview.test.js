'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createServer } = require('./preview-server');

test('preview tabs load changes from another tab without resetting local data', async () => {
  const storage = new Map(), storageKey = 'random-rockers-local-preview-v1';
  const script = fs.readFileSync(path.join(__dirname, 'preview-data.js'), 'utf8');
  function load() {
    const listeners = {};
    const window = { location: { href: 'http://127.0.0.1:4173/', origin: 'http://127.0.0.1:4173' },
      addEventListener(name, callback) { listeners[name] = callback; } };
    vm.runInNewContext(script, { window, URL, Response,
      localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
      document: { addEventListener() {} } });
    return { window, listeners };
  }
  const first = load(), second = load();
  const response = await first.window.fetch('/_api/rr_jamcommands', { method: 'POST',
    body: JSON.stringify({ rr_action: 'addSong', rr_payload: JSON.stringify({ title: 'From another tab', artist: 'Example', roles: '' }) }) });
  assert.equal(response.status, 201);
  second.listeners.storage({ key: storageKey, newValue: storage.get(storageKey) });
  const result = await second.window.fetch('/_api/serverlogics/jam-live-read?table=rr_jamsongs');
  const songs = JSON.parse((await result.json()).data).value;
  assert.ok(songs.some(song => song.rr_name === 'From another tab'));
  assert.ok(songs.some(song => song.rr_name === 'Open Road'));
});

test('participant directory migration, access and removal preserve preview history', async () => {
  const storage = new Map(), storageKey = 'random-rockers-local-preview-v1';
  const script = fs.readFileSync(path.join(__dirname, 'preview-data.js'), 'utf8');
  function load() {
    const window = { location: { href: 'http://127.0.0.1:4173/', origin: 'http://127.0.0.1:4173' } };
    vm.runInNewContext(script, { window, URL, Response,
      localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
      document: { addEventListener() {} } });
    return window;
  }
  let window = load();
  let saved = JSON.parse(storage.get(storageKey));
  assert.equal(saved.previewPeople.filter(person => person.id.startsWith('preview-person-')).length, 20);
  saved.previewPeople.find(person => person.id === 'preview-person-1').name = 'Custom name';
  storage.set(storageKey, JSON.stringify(saved)); window = load();
  assert.equal(JSON.parse(storage.get(storageKey)).previewPeople.find(person => person.id === 'preview-person-1').name, 'Custom name');
  const command = async (action, payload) => {
    const response = await window.fetch('/_api/rr_jamcommands', { method: 'POST', body: JSON.stringify({ rr_action: action, rr_payload: JSON.stringify(payload) }) });
    if (!response.ok) return { status: response.status, error: (await response.json()).error.message };
    const result = await window.fetch('/_api/rr_jamcommands(' + response.headers.get('entityid') + ')');
    return { status: response.status, result: JSON.parse((await result.json()).rr_result) };
  };
  const jamId = 'preview-jam';
  const search = await command('searchParticipants', { jamId, search: '' });
  assert.equal(search.result.people.length, 20); assert.equal(search.result.more, true);
  assert.ok(!search.result.people.some(person => person.id === 'preview-user'));
  assert.equal((await window.fetch('/_api/serverlogics/jam-live-read?table=previewPeople')).status, 404);
  assert.equal((await command('addParticipants', { jamId, contactIds: ['preview-person-1'] })).status, 201);
  assert.match((await command('addParticipants', { jamId, contactIds: ['preview-person-1'] })).error, /already a participant/);
  assert.equal((await command('removeParticipant', { participantId: 'preview-p1' })).status, 400);
  const assignSam = { slotId: 'preview-slot-0-1', contactId: 'preview-sam' };
  assert.match((await command('assignParticipant', assignSam)).error, /marked Going/);
  assert.equal((await command('setParticipantStatus', { participantId: 'preview-p3', status: 'Going' })).status, 201);
  assert.equal((await command('assignParticipant', assignSam)).status, 201);
  assert.equal((await command('assignParticipant', assignSam)).status, 201);
  saved = JSON.parse(storage.get(storageKey));
  const samVolunteer = saved.rr_jamvolunteers.filter(item => item._rr_contactid_value === 'preview-sam' && item._rr_slotid_value === 'preview-slot-0-1');
  assert.equal(samVolunteer.length, 1);
  assert.equal(saved.rr_jamslots.find(item => item.rr_jamslotid === 'preview-slot-0-1')._rr_selectedvolunteerid_value, samVolunteer[0].rr_jamvolunteerid);
  assert.equal((await command('setParticipantStatus', { participantId: 'preview-p3', status: 'DroppedOut' })).status, 201);
  saved = JSON.parse(storage.get(storageKey));
  assert.equal(saved.rr_jamslots.find(item => item.rr_jamslotid === 'preview-slot-0-1')._rr_selectedvolunteerid_value, null);
  assert.ok(saved.rr_jamvolunteers.some(item => item.rr_jamvolunteerid === samVolunteer[0].rr_jamvolunteerid));
  saved = JSON.parse(storage.get(storageKey));
  assert.equal(saved.rr_jamparticipants.find(person => person._rr_contactid_value === 'preview-person-1').rr_participationstatus, 'Going');
  saved.rr_jamslots.find(slot => slot.rr_jamslotid === 'preview-slot-0-3')._rr_selectedvolunteerid_value = 'preview-volunteer-alex';
  saved.rr_jamplaies.push({ rr_jamplayid: 'history', _rr_jamid_value: jamId, rr_endedat: '2027-01-01' });
  saved.rr_jamplayplayers.push({ _rr_playid_value: 'history', _rr_contactid_value: 'preview-alex' });
  storage.set(storageKey, JSON.stringify(saved)); window = load();
  assert.equal((await command('removeParticipant', { participantId: 'preview-p2' })).status, 201);
  saved = JSON.parse(storage.get(storageKey));
  assert.ok(!saved.rr_jamparticipants.some(person => person.rr_jamparticipantid === 'preview-p2'));
  assert.ok(!saved.rr_jamvolunteers.some(person => person.rr_jamvolunteerid === 'preview-volunteer-alex'));
  assert.equal(saved.rr_jamslots.find(slot => slot.rr_jamslotid === 'preview-slot-0-3')._rr_selectedvolunteerid_value, null);
  assert.ok(saved.rr_jamplayplayers.some(person => person._rr_contactid_value === 'preview-alex'));
  assert.ok(saved.previewMessages.some(message => message.author === 'Alex'));
  saved.previewPeople.find(person => person.id === 'preview-user').roles = [];
  storage.set(storageKey, JSON.stringify(saved)); window = load();
  assert.equal(window.jamPreviewFeatures.canEdit, false);
  assert.equal((await command('searchParticipants', { jamId, search: '' })).status, 400);
  assert.equal((await command('addSong', { title: 'Denied' })).status, 400);
  assert.equal((await window.fetch('/_api/serverlogics/jam-live-read?table=rr_jams')).status, 200);
  saved.previewPeople.find(person => person.id === 'preview-user').roles = ['Jam participants'];
  storage.set(storageKey, JSON.stringify(saved)); window = load();
  assert.equal(window.jamPreviewFeatures.canEdit, true);
  assert.equal((await command('searchParticipants', { jamId, search: 'Custom name' })).result.people.length, 1);
});

test('local preview serves the current portal without Power Pages template directives', async t => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  for (const route of ['/', '/jam-edit/?jamId=preview-jam', '/all-songs/']) {
    const response = await fetch(origin + route);
    const body = await response.text();
    assert.equal(response.status, 200);
    assert.match(body, /LOCAL PREVIEW/);
    assert.match(body, /Random Rockers/);
    assert.match(body, /<img src="\/__brand\.svg" alt="">/);
    assert.match(body, /background-color: #0b3041/);
    assert.match(body, /color: #f4f9fc/);
    assert.match(body, /<div class="page-heading">\s*<h1 id="jam-page-title">[^<]+<\/h1>\s*<span id="jam-message" class="page-status" role="status" hidden>Page status: Loading jams\.\.\.<\/span>\s*<\/div>/);
    assert.match(body, /data-contact="preview-user"/);
    assert.match(body, /function renderSuggestions/);
    assert.doesNotMatch(body, /{%|{{/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  assert.equal((await fetch(origin + '/__preview.js')).status, 200);
  const logo = await fetch(origin + '/__brand.svg');
  assert.equal(logo.status, 200);
  assert.match(logo.headers.get('content-type'), /image\/svg\+xml/);
  const svg = await logo.text();
  assert.match(svg, /viewBox="69 0 226 64"/);
  assert.doesNotMatch(svg, /<(?:g|path|circle|rect)\b/);
  const embedded = /data:image\/png;base64,([^" ]+)/.exec(svg);
  assert.ok(embedded);
  assert.equal(Buffer.from(embedded[1], 'base64')[25], 6);
  assert.equal((await fetch(origin + '/unknown')).status, 404);
  assert.equal((await fetch(origin + '/', { method: 'POST' })).status, 405);
});

test('sample upcoming and past jams are added once without replacing existing preview data', async () => {
  const storage = new Map(), script = fs.readFileSync(path.join(__dirname, 'preview-data.js'), 'utf8');
  const storageKey = 'random-rockers-local-preview-v1';
  function load() {
    const window = { location: { href: 'http://127.0.0.1:4173/', origin: 'http://127.0.0.1:4173' } };
    vm.runInNewContext(script, {
      window, URL, Response,
      localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
      document: { addEventListener() {} }
    });
    return window;
  }
  load();
  const existing = JSON.parse(storage.get(storageKey));
  assert.equal(existing.rr_jams.filter(jam => jam.rr_description === 'Sample jam for the local preview.').length, 6);
  existing.rr_jams = [{ rr_jamid: 'my-jam', rr_name: 'My jam' }, {
    rr_jamid: 'preview-sample-upcoming-1', rr_name: 'Already mine'
  }];
  existing.rr_jamparticipants = [{ rr_jamparticipantid: 'my-participant', _rr_jamid_value: 'my-jam' }];
  existing.previewNotes['preview-suggestion-1'] = 'My saved note';
  delete existing.previewSampleJamsV1;
  storage.set(storageKey, JSON.stringify(existing));

  let window = load();
  const rows = async table => JSON.parse((await (await window.fetch('/_api/serverlogics/jam-live-read?table=' + table)).json()).data).value;
  const jams = await rows('rr_jams');
  assert.equal(jams.find(jam => jam.rr_jamid === 'my-jam').rr_name, 'My jam');
  assert.equal(jams.find(jam => jam.rr_jamid === 'preview-sample-upcoming-1').rr_name, 'Already mine');
  const added = jams.filter(jam => jam.rr_description === 'Sample jam for the local preview.');
  assert.equal(added.filter(jam => jam.rr_jamstatus === 'Planned' && Date.parse(jam.rr_plannedstart) > Date.now()).length, 2);
  assert.equal(added.filter(jam => jam.rr_jamstatus === 'Ended' && Date.parse(jam.rr_plannedstart) < Date.now() && jam.rr_startedat).length, 3);
  assert.ok((await rows('rr_jamparticipants')).some(person => person.rr_jamparticipantid === 'my-participant'));
  assert.equal(window.jamPreviewFeatures.getNote('preview-jam', 'preview-suggestion-1'), 'My saved note');
  const saved = JSON.parse(storage.get(storageKey));
  saved.rr_jams.find(jam => jam.rr_jamid === 'preview-sample-past-1').rr_name = 'Edited sample';
  storage.set(storageKey, JSON.stringify(saved));
  window = load();
  assert.equal((await rows('rr_jams')).length, jams.length);
  assert.equal((await rows('rr_jams')).find(jam => jam.rr_jamid === 'preview-sample-past-1').rr_name, 'Edited sample');
});

test('preview interactions use sample data only and survive a reload', async () => {
  const storage = new Map();
  const script = fs.readFileSync(path.join(__dirname, 'preview-data.js'), 'utf8');
  function load() {
    const window = { location: { href: 'http://127.0.0.1:4173/', origin: 'http://127.0.0.1:4173' } };
    const context = {
      window, URL, Response,
      localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
      document: { addEventListener() {} }
    };
    vm.runInNewContext(script, context);
    return window.fetch;
  }
  let fetchPreview = load();
  const rows = async table => {
    const envelope = await (await fetchPreview('/_api/serverlogics/jam-live-read?table=' + table)).json();
    return JSON.parse(envelope.data).value;
  };
  assert.equal((await rows('rr_jamsongs')).length, 3);
  const command = async (action, payload) => fetchPreview('/_api/rr_jamcommands', {
    method: 'POST', body: JSON.stringify({ rr_action: action, rr_payload: JSON.stringify(payload) })
  });
  assert.equal((await command('volunteer', { slotId: 'preview-slot-0-1' })).status, 201);
  assert.equal((await command('startJam', { jamId: 'preview-jam' })).status, 201);
  assert.equal((await command('editSong', {
    songId: 'preview-song-1', link: 'https://example.com/video', durationMinutes: '4.5',
    expectedLink: '', expectedDurationMinutes: 4.25
  })).status, 201);
  assert.equal((await command('saveNote', {
    jamId: 'preview-jam', suggestionId: 'preview-suggestion-1',
    note: 'Shared sample note', expectedNote: 'Try a quieter intro.'
  })).status, 201);
  assert.equal((await command('postMessage', {
    jamId: 'preview-jam', suggestionId: 'preview-suggestion-1', message: 'Sample message'
  })).status, 201);
  fetchPreview = load();
  assert.ok((await rows('rr_jamvolunteers')).some(row => row._rr_slotid_value === 'preview-slot-0-1'));
  assert.ok((await rows('rr_jams'))[0].rr_startedat);
  assert.equal((await rows('rr_jamsongs'))[0].rr_durmins, 4.5);
  assert.equal((await rows('rr_jamsuggestions'))[0].rr_notes, 'Shared sample note');
  assert.ok((await rows('rr_jammessages')).some(message => message.rr_message === 'Sample message' &&
    message._rr_suggestionid_value === 'preview-suggestion-1'));
  assert.equal((await fetchPreview('https://example.invalid/')).status, 403);
  assert.equal((await command('not-simulated', {})).status, 400);
});

test('removed songs persist and restore without losing song data', async () => {
  const storage = new Map(), script = fs.readFileSync(path.join(__dirname, 'preview-data.js'), 'utf8');
  function load() {
    const window = { location: { href: 'http://127.0.0.1:4173/', origin: 'http://127.0.0.1:4173' } };
    vm.runInNewContext(script, {
      window, URL, Response,
      localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
      document: { addEventListener() {} }
    });
    return window;
  }
  let window = load();
  const command = (action, payload) => window.fetch('/_api/rr_jamcommands', {
    method: 'POST', body: JSON.stringify({ rr_action: action, rr_payload: JSON.stringify(payload) })
  });
  const rows = async table => JSON.parse((await (await window.fetch('/_api/serverlogics/jam-live-read?table=' + table)).json()).data).value;
  const payload = { suggestionId: 'preview-suggestion-1', removed: true, reason: 'Too hard to learn' };
  assert.equal((await command('setSongRemoved', payload)).status, 201);
  window = load();
  assert.equal((await rows('rr_jamsuggestions'))[0].rr_isremoved, true);
  assert.equal((await rows('rr_jamsuggestions'))[0].rr_removalreason, 'Too hard to learn');
  assert.equal((await rows('rr_jamsuggestions'))[0].rr_notes, 'Try a quieter intro.');
  assert.equal((await command('withdraw', { slotId: 'preview-slot-0-0' })).status, 400);
  assert.equal((await command('volunteer', { slotId: 'preview-slot-0-1' })).status, 400);
  assert.equal((await command('startSong', { suggestionId: payload.suggestionId })).status, 400);
  assert.equal((await command('setSongRemoved', { ...payload, removed: false })).status, 201);
  const restored = (await rows('rr_jamsuggestions')).find(item => item.rr_jamsuggestionid === payload.suggestionId);
  assert.equal(restored.rr_isremoved, false);
  assert.equal(restored.rr_removalreason, null);
  assert.equal(restored.rr_playorder, 4);
  assert.equal(restored.rr_notes, 'Try a quieter intro.');
  assert.ok((await rows('rr_jamvolunteers')).some(item => item._rr_slotid_value === 'preview-slot-0-0'));
  assert.equal((await command('volunteer', { slotId: 'preview-slot-0-1' })).status, 201);
  assert.equal((await command('startJam', { jamId: 'preview-jam' })).status, 201);
  assert.equal((await command('startSong', { suggestionId: payload.suggestionId })).status, 201);
  assert.equal((await command('setSongRemoved', payload)).status, 400);
});

test('jam descriptions, edits, and cancellation persist in the preview', async () => {
  const storage = new Map(), script = fs.readFileSync(path.join(__dirname, 'preview-data.js'), 'utf8');
  function load() {
    const window = { location: { href: 'http://127.0.0.1:4173/', origin: 'http://127.0.0.1:4173' } };
    vm.runInNewContext(script, {
      window, URL, Response,
      localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
      document: { addEventListener() {} }
    });
    return window;
  }
  let window = load();
  const command = (action, payload) => window.fetch('/_api/rr_jamcommands', {
    method: 'POST', body: JSON.stringify({ rr_action: action, rr_payload: JSON.stringify(payload) })
  });
  const rows = async table => JSON.parse((await (await window.fetch('/_api/serverlogics/jam-live-read?table=' + table)).json()).data).value;
  assert.equal((await command('createJam', { name: 'New jam', plannedStart: '2027-01-10T12:00:00Z', description: 'Bring gear' })).status, 201);
  const jam = (await rows('rr_jams')).find(item => item.rr_name === 'New jam');
  assert.equal(jam.rr_description, 'Bring gear');
  const edit = { jamId: jam.rr_jamid, plannedStart: '2027-01-11T12:00:00Z', description: 'New place',
    expectedPlannedStart: jam.rr_plannedstart, expectedDescription: 'Bring gear' };
  assert.equal((await command('editJamDetails', edit)).status, 201);
  assert.equal((await command('editJamDetails', edit)).status, 400);
  assert.equal((await command('cancelJam', { jamId: jam.rr_jamid })).status, 201);
  assert.equal((await command('startJam', { jamId: jam.rr_jamid })).status, 400);
  window = load();
  const saved = (await rows('rr_jams')).find(item => item.rr_jamid === jam.rr_jamid);
  assert.equal(saved.rr_description, 'New place');
  assert.equal(saved.rr_plannedstart, '2027-01-11T12:00:00.000Z');
  assert.equal(saved.rr_jamstatus, 'Cancelled');
});

test('preview notes and chat enforce participation and persist in browser storage', async () => {
  const storage = new Map(), script = fs.readFileSync(path.join(__dirname, 'preview-data.js'), 'utf8');
  function load() {
    const window = { location: { href: 'http://127.0.0.1:4173/', origin: 'http://127.0.0.1:4173' } };
    vm.runInNewContext(script, {
      window, URL, Response,
      localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
      document: { addEventListener() {} }
    });
    return window;
  }
  let window = load();
  const features = () => window.jamPreviewFeatures;
  const jam = 'preview-jam', song = 'preview-suggestion-1';
  const rolesResponse = await (await window.fetch('/_api/serverlogics/jam-live-read?table=rr_jamsongroles')).json();
  const roles = JSON.parse(rolesResponse.data).value;
  assert.ok(roles.some(role => role.rr_role === 'Saxophone'));
  assert.ok(roles.some(role => role.rr_role === 'Percussion'));
  features().saveNote(jam, song, 'New notes', features().getNote(jam, song));
  features().postMessage(jam, null, 'General message');
  features().postMessage(jam, song, 'Song message');
  window = load();
  assert.equal(features().getNote(jam, song), 'New notes');
  assert.ok(features().getMessages(jam).some(message => message.text === 'General message' && !message.suggestionId));
  assert.ok(features().getMessages(jam).some(message => message.text === 'Song message' && message.suggestionId === song));
  const command = async (action, payload) => window.fetch('/_api/rr_jamcommands', {
    method: 'POST', body: JSON.stringify({ rr_action: action, rr_payload: JSON.stringify(payload) })
  });
  const changeStatus = status => command('setParticipationStatus', { jamId: jam, status });
  assert.equal((await changeStatus('Tentative')).status, 400);
  assert.equal((await command('setJamAdmin', { participantId: 'preview-p1', isAdmin: false })).status, 400);
  assert.equal((await command('setJamAdmin', { participantId: 'preview-p2', isAdmin: true })).status, 201);
  assert.equal((await command('setJamAdmin', { participantId: 'preview-p1', isAdmin: false })).status, 201);
  assert.equal((await changeStatus('Tentative')).status, 201);
  assert.throws(() => features().saveNote(jam, song, 'Blocked', 'New notes'), /Only Going participants/);
  features().postMessage(jam, null, 'Tentative can chat');
  assert.equal((await changeStatus('DroppedOut')).status, 201);
  assert.throws(() => features().postMessage(jam, song, 'Blocked'), /Only jam participants/);
  assert.throws(() => features().getNote('other-jam', song), /not in this jam/);
});

test('preview records and edits plays and makes a new jam creator an administrator', async () => {
  const storage = new Map(), script = fs.readFileSync(path.join(__dirname, 'preview-data.js'), 'utf8');
  function load() {
    const window = { location: { href: 'http://127.0.0.1:4173/', origin: 'http://127.0.0.1:4173' } };
    vm.runInNewContext(script, {
      window, URL, Response,
      localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
      document: { addEventListener() {} }
    });
    return window;
  }
  let window = load();
  const command = (action, payload) => window.fetch('/_api/rr_jamcommands', {
    method: 'POST', body: JSON.stringify({ rr_action: action, rr_payload: JSON.stringify(payload) })
  });
  const rows = async table => {
    const envelope = await (await window.fetch('/_api/serverlogics/jam-live-read?table=' + table)).json();
    return JSON.parse(envelope.data).value;
  };
  assert.equal((await command('createJam', { name: 'Another jam', plannedStart: '2027-01-10T12:00:00Z' })).status, 201);
  const jam = (await rows('rr_jams')).find(item => item.rr_name === 'Another jam');
  const creator = (await rows('rr_jamparticipants')).find(item => item._rr_jamid_value === jam.rr_jamid);
  assert.equal(creator.rr_isjamadmin, true);
  assert.equal(creator.rr_participationstatus, 'Going');
  assert.equal(creator._rr_contactid_value, 'preview-user');
  assert.equal((await command('setParticipationStatus', { jamId: jam.rr_jamid, status: 'Tentative' })).status, 400);
  assert.equal((await rows('rr_jamparticipants')).find(item => item.rr_jamparticipantid === 'preview-p1').rr_participationstatus, 'Going');
  assert.equal((await command('startJam', { jamId: 'preview-jam' })).status, 201);
  assert.equal((await command('assign', { slotId: 'preview-slot-0-0', volunteerId: 'preview-volunteer' })).status, 201);
  const before = Date.now();
  assert.equal((await command('startSong', { suggestionId: 'preview-suggestion-1' })).status, 201);
  assert.equal((await command('startSong', { suggestionId: 'preview-suggestion-2' })).status, 400);
  assert.equal((await rows('rr_jamplaies')).filter(play => !play.rr_endedat).length, 1);
  const live = (await rows('rr_jamplaies'))[0];
  assert.equal(live._rr_suggestionid_value, 'preview-suggestion-1');
  assert.ok(Date.parse(live.rr_startedat) >= before && Date.parse(live.rr_startedat) <= Date.now());
  assert.equal((await command('endJam', { jamId: 'preview-jam' })).status, 400);
  assert.equal((await command('endSong', { playId: live.rr_jamplayid })).status, 201);
  const finished = (await rows('rr_jamplaies'))[0];
  const payload = {
    playId: finished.rr_jamplayid, startedAt: '2027-01-09T03:00:00.000Z', durationMinutes: '3.5',
    expectedStartedAt: finished.rr_startedat, expectedEndedAt: finished.rr_endedat,
    expectedDurationMinutes: finished.rr_durationmins, expectedPlayerIds: ['preview-user'], playerIds: ['preview-alex']
  };
  assert.equal((await command('editPlay', payload)).status, 201);
  assert.equal((await command('editPlay', payload)).status, 400);
  assert.equal((await command('endJam', { jamId: 'preview-jam' })).status, 201);
  assert.equal((await command('startSong', { suggestionId: 'preview-suggestion-1' })).status, 400);
  window = load();
  assert.equal((await rows('rr_jams')).find(item => item.rr_jamid === 'preview-jam').rr_jamstatus, 'Ended');
  const edited = (await rows('rr_jamplaies'))[0];
  assert.equal(edited.rr_endedat, '2027-01-09T03:03:30.000Z');
  assert.equal(edited.rr_durationmins, 3.5);
  assert.equal((await rows('rr_jamplayplayers'))[0]._rr_contactid_value, 'preview-alex');
});
