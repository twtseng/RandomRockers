'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, 'portal.html'), 'utf8');
const recommendations = fs.readFileSync(path.join(__dirname, 'recommendations.js'), 'utf8');
const script = [...html.matchAll(/<script>\s*([\s\S]*?)\s*<\/script>/g)][1][1];
const ids = {
  jam: 'jam-1',
  contact: 'contact-1',
  role: 'role-1'
};

function render(pathname, search = '', overrides = {}, commandOptions = {}) {
  const created = [];
  const requests = [];
  const intervals = [];
  function element(tag) {
    const item = {
      tag, tagName: tag.toUpperCase(), children: [], attrs: {}, listeners: {}, value: '', checked: false,
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; },
      setAttribute(name, value) { this.attrs[name] = value; },
      removeAttribute(name) { delete this.attrs[name]; },
      addEventListener(name, callback) { this.listeners[name] = callback; },
      focus() { this.focused = true; },
      showModal() { this.open = true; },
      close() { this.open = false; if (this.listeners.close) this.listeners.close(); },
      remove() {
        const root = elements['jam-app'];
        root.children = root.children.filter(child => child !== this);
      }
    };
    created.push(item);
    return item;
  }
  const elements = {
    'jam-page-title': { textContent: '' },
    'jam-app': { dataset: { contact: ids.contact, globalAdmin: commandOptions.globalAdmin ? 'true' : 'false', webRoles: commandOptions.webRoles ?? 'Jam participants' }, children: [], append(...items) { this.children.push(...items); } },
    'jam-message': { textContent: '' },
    'jam-content': { children: [], replaceChildren(...items) { this.children = items; }, append(...items) { this.children.push(...items); } }
  };
  const rows = {
    rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Weekly jam', rr_plannedstart: '2026-12-24T05:25:00Z' }],
    rr_jamparticipants: [{
      rr_jamparticipantid: 'participant-1', rr_playername: 'Player One', rr_isjamadmin: false,
      _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact
    }],
    rr_jamsongs: [{ rr_jamsongid: 'song-1', rr_name: 'Test song', rr_artist: 'Test artist' }],
    rr_jamsongroles: [{ rr_jamsongroleid: ids.role, rr_role: 'Guitar', _rr_songid_value: 'song-1' }],
    rr_jamknowledges: [{ _rr_contactid_value: ids.contact, _rr_songroleid_value: ids.role }],
    rr_jamsuggestions: [], rr_jammessages: [], rr_jamslots: [], rr_jamvolunteers: [], rr_jamplaies: [], rr_jamplayplayers: []
  };
  Object.assign(rows, overrides);
  const media = {
    matches: Boolean(commandOptions.mobile),
    addEventListener(name, callback) { this.listener = callback; },
    setMatches(value) { this.matches = value; if (this.listener) this.listener(); }
  };
  const context = {
    document: {
      readyState: 'complete',
      getElementById: id => elements[id],
      querySelector: selector => selector === 'dialog[open]' ? elements['jam-app'].children.find(child => child.tag === 'dialog' && child.open) || null :
        commandOptions.headerNav && selector === '.rr-header-nav' ? {} : null,
      createElement: element,
      createTextNode: text => ({ textContent: text })
    },
    window: {
      location: { pathname, search },
      matchMedia: () => media,
      jamPreviewFeatures: commandOptions.previewFeatures,
      shell: { getTokenDeferred: () => ({
        done(callback) { callback('test-csrf'); return this; },
        fail() { return this; }
      }) }
    },
    Date, setTimeout, clearTimeout, clearInterval,
    setInterval: (callback, delay) => { intervals.push({ callback, delay }); return intervals.length; },
    fetch: async (url, options = {}) => {
      if (options.method === 'POST') {
        requests.push(JSON.parse(options.body));
        if (!commandOptions.commandSucceeds) return { ok: false, status: 400, json: async () => ({}) };
        if (commandOptions.onCommand) commandOptions.onCommand(requests.at(-1), rows);
        return { ok: true, headers: { get: () => 'command-1' } };
      }
      if (url.startsWith('/_api/rr_jamcommands('))
        return { ok: true, json: async () => ({ rr_result: JSON.stringify(commandOptions.commandResult?.(requests.at(-1)) || { saved: true }) }) };
      const table = new URL(url, 'https://example.test').searchParams.get('table');
      if (commandOptions.onRead) await commandOptions.onRead(table);
      return {
        ok: true,
        json: async () => ({ success: true, data: JSON.stringify({ value: rows[table] || [] }) })
      };
    }
  };
  vm.runInNewContext(recommendations, context);
  vm.runInNewContext(script, context);
  return new Promise(resolve => setTimeout(() => resolve({ elements, created, requests, media, intervals, rows, document: context.document }), 30));
}

function descendants(items) {
  return items.flatMap(item => [item, ...descendants(item.children || [])]);
}
function click(node) { return node.listeners.click({ preventDefault() {} }); }

test('automatic refresh picks up other users changes without interrupting editing', async () => {
  const { elements, intervals, rows, document } = await render('/', '', {}, { globalAdmin: true });
  const poll = intervals.find(interval => interval.delay === 30000);
  assert.ok(poll);
  rows.rr_jams[0].rr_name = 'Changed by another user';
  await poll.callback();
  assert.ok(descendants(elements['jam-content'].children).some(node => node.textContent === 'Changed by another user'));
  click(descendants(elements['jam-content'].children).find(node => node.textContent === 'Add jam'));
  const dialog = elements['jam-app'].children[0];
  const name = descendants(dialog.children).find(node => node.attrs?.['aria-label'] === 'Jam name'); name.value = 'Draft';
  rows.rr_jams[0].rr_name = 'Another update';
  await poll.callback();
  assert.equal(name.value, 'Draft');
  assert.ok(!descendants(elements['jam-content'].children).some(node => node.textContent === 'Another update'));
  dialog.close();
  document.hidden = true; await poll.callback();
  assert.ok(!descendants(elements['jam-content'].children).some(node => node.textContent === 'Another update'));
  document.hidden = false; document.activeElement = { tagName: 'INPUT' }; await poll.callback();
  assert.ok(!descendants(elements['jam-content'].children).some(node => node.textContent === 'Another update'));
  document.activeElement = null; await poll.callback();
  assert.ok(descendants(elements['jam-content'].children).some(node => node.textContent === 'Another update'));
});

test('a refresh already in flight does not replace a newly focused edit', async () => {
  let hold = false, release;
  const gate = new Promise(resolve => { release = resolve; });
  const { elements, intervals, rows, document } = await render('/', '', {}, {
    onRead: async table => { if (hold && table === 'rr_jams') await gate; }
  });

  hold = true; rows.rr_jams[0].rr_name = 'Later update';
  const poll = intervals.find(interval => interval.delay === 30000);
  const pending = poll.callback();
  await new Promise(resolve => setTimeout(resolve, 0));
  document.activeElement = { tagName: 'INPUT' }; release();
  await pending;
  assert.ok(!descendants(elements['jam-content'].children).some(node => node.textContent === 'Later update'));
  document.activeElement = null; await poll.callback();
  assert.ok(descendants(elements['jam-content'].children).some(node => node.textContent === 'Later update'));
});

test('automatic refresh retries an initial read failure', async () => {
  let failing = true;
  const { elements, intervals } = await render('/', '', {}, {
    onRead: async table => { if (failing && table === 'rr_jams') throw new Error('offline'); }
  });
  assert.match(elements['jam-message'].textContent, /Could not load/);
  failing = false;
  await intervals.find(interval => interval.delay === 30000).callback();
  assert.equal(elements['jam-message'].textContent, 'Page status: Ready.');
  assert.ok(descendants(elements['jam-content'].children).some(node => node.textContent === 'Weekly jam'));
});

test('jam admins select eligible performers inline and failed changes are restored', async () => {
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamparticipants: [
      { rr_jamparticipantid: 'p1', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact },
      { rr_jamparticipantid: 'p2', rr_participationstatus: 'Going', _rr_jamid_value: ids.jam, _rr_contactid_value: 'going' },
      { rr_jamparticipantid: 'p3', rr_participationstatus: 'Tentative', _rr_jamid_value: ids.jam, _rr_contactid_value: 'tentative' }
    ],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
    rr_jamslots: [{ rr_jamslotid: 'slot', _rr_suggestionid_value: 's1', rr_role: 'Guitar' }],
    rr_jamvolunteers: [
      { rr_jamvolunteerid: 'v1', rr_playername: 'Going player', _rr_slotid_value: 'slot', _rr_contactid_value: 'going' },
      { rr_jamvolunteerid: 'v2', rr_playername: 'Tentative player', _rr_slotid_value: 'slot', _rr_contactid_value: 'tentative' }
    ]
  });
  const pick = descendants(elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Select performer for Test song: Guitar');
  assert.deepEqual(pick.children.filter(item => item.tag === 'optgroup').map(group => group.attrs.label), ['Volunteers', 'Other participants']);
  assert.deepEqual(pick.children[1].children.map(option => option.textContent), ['Going player']);
  assert.deepEqual(pick.children[2].children.map(option => option.value), ['participant:' + ids.contact]);
  pick.value = 'v1'; await pick.listeners.change();
  assert.equal(requests[0].rr_action, 'assign');
  assert.deepEqual(JSON.parse(requests[0].rr_payload), { slotId: 'slot', volunteerId: 'v1' });
  assert.equal(pick.value, '');
  assert.equal(pick.disabled, false);
});

test('jam admins can choose any Going participant for a role even without volunteers', async () => {
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamparticipants: [
      { rr_jamparticipantid: 'p1', rr_playername: 'Player One', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact },
      { rr_jamparticipantid: 'p2', rr_playername: 'Alex', _rr_jamid_value: ids.jam, _rr_contactid_value: 'alex' },
      { rr_jamparticipantid: 'p3', rr_playername: 'Sam', rr_participationstatus: 'Tentative', _rr_jamid_value: ids.jam, _rr_contactid_value: 'sam' },
      { rr_jamparticipantid: 'p4', rr_playername: 'Former', rr_participationstatus: 'DroppedOut', _rr_jamid_value: ids.jam, _rr_contactid_value: 'former' }
    ],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
    rr_jamslots: [{ rr_jamslotid: 'slot', _rr_suggestionid_value: 's1', rr_role: 'Guitar' }]
  }, { commandSucceeds: true });
  const pick = descendants(elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Select performer for Test song: Guitar');
  assert.equal(pick.disabled, false);
  assert.deepEqual(pick.children.filter(item => item.tag === 'optgroup').map(group => group.attrs.label), ['Volunteers', 'Other participants']);
  assert.deepEqual(pick.children[1].children.map(option => option.textContent), ['No Going volunteers']);
  assert.deepEqual(pick.children[2].children.map(option => option.textContent), ['Alex', 'Player One']);
  pick.value = 'participant:alex'; await pick.listeners.change();
  assert.equal(requests[0].rr_action, 'assignParticipant');
  assert.deepEqual(JSON.parse(requests[0].rr_payload), { slotId: 'slot', contactId: 'alex' });
  assert.equal(elements['jam-app'].children.length, 0);
});

test('jam admins can change another participant attendance and failed saves retain the dialog', async () => {
  const rows = { rr_jamparticipants: [
    { rr_jamparticipantid: 'p1', rr_playername: 'You', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact },
    { rr_jamparticipantid: 'p2', rr_playername: 'Alex', rr_participationstatus: 'Tentative', _rr_jamid_value: ids.jam, _rr_contactid_value: 'alex' }
  ] };
  let state = await render('/jam-edit/', '?jamId=jam-1', rows, { commandSucceeds: true, onCommand(request, data) {
    if (request.rr_action === 'setParticipantStatus') data.rr_jamparticipants[1].rr_participationstatus = JSON.parse(request.rr_payload).status;
  } });
  let nodes = descendants(state.elements['jam-content'].children);
  assert.ok(!nodes.some(node => node.attrs?.['aria-label'] === 'Change participation status for You'));
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Change participation status for Alex'));
  let dialog = state.elements['jam-app'].children[0]; nodes = descendants(dialog.children);
  const choices = nodes.find(node => node.attrs?.['aria-label'] === 'Participation status for Alex');
  assert.equal(choices.value, 'Tentative'); choices.value = 'Going';
  await click(nodes.find(node => node.textContent === 'Save status'));
  assert.deepEqual(JSON.parse(state.requests[0].rr_payload), { participantId: 'p2', status: 'Going' });
  assert.equal(dialog.open, false);
  assert.equal(rows.rr_jamparticipants[1].rr_participationstatus, 'Going');
  state = await render('/jam-edit/', '?jamId=jam-1', rows);
  click(descendants(state.elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Change participation status for Alex'));
  dialog = state.elements['jam-app'].children[0]; nodes = descendants(dialog.children);
  nodes.find(node => node.attrs?.['aria-label'] === 'Participation status for Alex').value = 'DroppedOut';
  await click(nodes.find(node => node.textContent === 'Save status'));
  assert.equal(dialog.open, true);
  assert.ok(nodes.some(node => /Request failed/.test(node.textContent || '')));
  const nonAdmin = await render('/jam-edit/', '?jamId=jam-1', { rr_jamparticipants: [
    { rr_playername: 'You', _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact },
    { rr_playername: 'Alex', _rr_jamid_value: ids.jam, _rr_contactid_value: 'alex' }
  ] });
  assert.ok(!descendants(nonAdmin.elements['jam-content'].children).some(node => node.attrs?.['aria-label'] === 'Change participation status for Alex'));
});

test('signed-in viewers can read but cannot edit even if they are a jam admin', async () => {
  const rows = {
    rr_jamparticipants: [{ rr_jamparticipantid: 'p1', rr_playername: 'Player One', rr_isjamadmin: true,
      _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1', rr_notes: 'Visible note' }],
    rr_jamslots: [{ rr_jamslotid: 'slot', _rr_suggestionid_value: 's1', rr_role: 'Guitar' }],
    rr_jammessages: [{ _rr_jamid_value: ids.jam, rr_playername: 'Alex', rr_message: 'Visible message', createdon: '2026-01-01' }]
  };
  const detail = await render('/jam-edit/', '?jamId=jam-1', rows, { webRoles: '' });
  const nodes = descendants(detail.elements['jam-content'].children);
  assert.ok(nodes.some(node => node.textContent === 'Visible note'));
  assert.ok(nodes.some(node => node.textContent === 'Visible message'));
  assert.equal(nodes.find(node => node.attrs?.['aria-label'] === 'Participation status').disabled, true);
  assert.equal(nodes.find(node => node.attrs?.['aria-label'] === 'Test song: Guitar').disabled, true);
  assert.ok(!nodes.some(node => ['Add participant', 'Remove admin', 'Edit details', 'Send', 'Add song'].includes(node.textContent)));
  const library = await render('/all-songs/', '', {}, { webRoles: '' });
  const libraryNodes = descendants(library.elements['jam-content'].children);
  assert.ok(libraryNodes.some(node => node.textContent === 'Test song'));
  assert.equal(libraryNodes.find(node => node.attrs?.['aria-label'] === 'Test song: Guitar').disabled, true);
  assert.ok(!libraryNodes.some(node => node.textContent === 'Add song' || node.textContent === 'Edit details'));
});

test('jam admins select participants across searches and existing participants cannot be selected', async () => {
  const rows = { rr_jamparticipants: [
    { rr_jamparticipantid: 'p1', rr_playername: 'Player One', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact },
    { rr_jamparticipantid: 'p2', rr_playername: 'Alex', rr_participationstatus: 'DroppedOut', _rr_jamid_value: ids.jam, _rr_contactid_value: 'alex' }
  ] };
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', rows, {
    commandSucceeds: true,
    commandResult(request) {
      if (request.rr_action !== 'searchParticipants') return { added: 2 };
      const search = JSON.parse(request.rr_payload).search;
      return search ? { people: [{ id: 'bob', name: 'Bob' }], more: false } :
        { people: [{ id: 'alex', name: 'Alex' }, { id: 'avery', name: 'Avery' }], more: true };
    }
  });
  click(descendants(elements['jam-content'].children).find(node => node.textContent === 'Add participant'));
  const dialog = elements['jam-app'].children[0];
  await new Promise(resolve => setTimeout(resolve, 10));
  let controls = descendants(dialog.children);
  assert.equal(controls.find(node => node.attrs?.['aria-label'] === 'Select Alex').disabled, true);
  assert.ok(controls.some(node => /Refine the search/.test(node.textContent || '')));
  const first = controls.find(node => node.attrs?.['aria-label'] === 'Select Avery');
  first.checked = true; first.listeners.change();
  const search = controls.find(node => node.attrs?.['aria-label'] === 'Search participants by name');
  search.value = 'Bob'; search.listeners.input();
  await new Promise(resolve => setTimeout(resolve, 230));
  controls = descendants(dialog.children);
  assert.ok(controls.some(node => node.textContent === 'Avery'));
  const second = controls.find(node => node.attrs?.['aria-label'] === 'Select Bob');
  second.checked = true; second.listeners.change();
  controls = descendants(dialog.children);
  assert.ok(controls.some(node => node.textContent === '2 participants selected'));
  await click(controls.find(node => node.tag === 'button' && node.textContent === 'Add participants'));
  assert.deepEqual(JSON.parse(requests.at(-1).rr_payload), { jamId: ids.jam, contactIds: ['avery', 'bob'] });
  assert.equal(dialog.open, false);
});

test('admin removal confirms cleanup and failed saves leave the dialog open', async () => {
  const rows = { rr_jamparticipants: [
    { rr_jamparticipantid: 'p1', rr_playername: 'Player One', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact },
    { rr_jamparticipantid: 'p2', rr_playername: 'Alex', _rr_jamid_value: ids.jam, _rr_contactid_value: 'alex' }
  ] };
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', rows);
  click(descendants(elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Remove participant Alex'));
  const dialog = elements['jam-app'].children[0], controls = descendants(dialog.children);
  assert.ok(controls.some(node => /sign-ups will be removed.*play records and messages will be kept/i.test(node.textContent || '')));
  await click(controls.find(node => node.tag === 'button' && node.textContent === 'Remove participant'));
  assert.equal(requests.at(-1).rr_action, 'removeParticipant');
  assert.equal(dialog.open, true);
});

test('jam list links to its separate detail page and the All songs page', async () => {
  const { elements, created } = await render('/jam-preview/');
  const nodes = descendants(elements['jam-content'].children);
  assert.ok(nodes.some(node => node.tag === 'a' && node.href === '/jam-edit/?jamId=' + ids.jam));
  assert.ok(nodes.some(node => node.tag === 'a' && node.href === '/all-songs/'));
  assert.ok(nodes.some(node => node.tag === 'a' && node.href === '/'));
  assert.ok(created.some(node => node.textContent === 'Weekly jam'));
});

test('site home renders the jam list and the UI has mobile-sized controls', async () => {
  const { elements, created } = await render('/');
  const nodes = descendants(elements['jam-content'].children);
  assert.ok(nodes.some(node => node.tag === 'a' && node.href === '/jam-edit/?jamId=' + ids.jam));
  assert.ok(created.some(node => node.textContent === 'Weekly jam'));
  assert.match(html, /@media \(max-width: 600px\)/);
  assert.match(html, /min-height: 2\.75rem/);
  assert.match(html, /flex-basis: 100%; width: 100%/);
});

test('jam list groups running, upcoming and finished jams in order', async () => {
  const { elements } = await render('/', '', { rr_jams: [
    { rr_jamid: 'later', rr_name: 'Later', rr_plannedstart: '2027-03-01T00:00:00Z' },
    { rr_jamid: 'running', rr_name: 'Running', rr_plannedstart: '2026-01-01T00:00:00Z', rr_startedat: '2026-01-01T00:00:00Z' },
    { rr_jamid: 'ended', rr_name: 'Ended', rr_plannedstart: '2026-02-01T00:00:00Z', rr_startedat: '2026-02-01T00:00:00Z', rr_jamstatus: 'Ended' },
    { rr_jamid: 'cancelled', rr_name: 'Cancelled', rr_plannedstart: '2027-04-01T00:00:00Z', rr_jamstatus: 'Cancelled' },
    { rr_jamid: 'soon', rr_name: 'Soon', rr_plannedstart: '2027-01-01T00:00:00Z' },
    { rr_jamid: 'undated', rr_name: 'Undated' }
  ] });
  const groups = descendants(elements['jam-content'].children).filter(node => node.className === 'jam-list-group');
  assert.deepEqual(groups.map(group => group.children[0].textContent), ['Running Jams', 'Upcoming Jams', 'Past Jams']);
  const titles = group => descendants(group.children).filter(node => node.tag === 'a').map(node => node.textContent);
  assert.deepEqual(titles(groups[0]), ['Running']);
  assert.deepEqual(titles(groups[1]), ['Soon', 'Later', 'Undated']);
  assert.deepEqual(titles(groups[2]), ['Cancelled', 'Ended']);
  for (const group of groups)
    assert.equal(descendants(group.children).find(node => node.attrs?.role === 'region').attrs['aria-label'], group.children[0].textContent);
});

test('empty jam groups show upcoming and past sections without a running section', async () => {
  const { elements } = await render('/', '', { rr_jams: [] });
  const groups = descendants(elements['jam-content'].children).filter(node => node.className === 'jam-list-group');
  assert.deepEqual(groups.map(group => group.children[0].textContent), ['Upcoming Jams', 'Past Jams']);
  assert.deepEqual(groups.map(group => group.children[1].textContent), ['No upcoming jams.', 'No past jams.']);
});

test('jam table headers sort each group independently and reverse their sort', async () => {
  const participants = [
    ...Array.from({ length: 10 }, (_, i) => ({ _rr_jamid_value: 'early', _rr_contactid_value: 'e' + i })),
    ...Array.from({ length: 2 }, (_, i) => ({
      _rr_jamid_value: 'late', _rr_contactid_value: i === 0 ? ids.contact : 'l' + i, rr_isjamadmin: i === 0
    })),
    { _rr_jamid_value: 'late', rr_participationstatus: 'Tentative' }
  ];
  const { elements } = await render('/', '', {
    rr_jams: [
      { rr_jamid: 'early', rr_name: 'Zulu', rr_plannedstart: '2027-01-01T00:00:00Z' },
      { rr_jamid: 'late', rr_name: 'Alpha', rr_plannedstart: '2027-02-01T00:00:00Z' },
      { rr_jamid: 'missing', rr_name: 'Middle' },
      { rr_jamid: 'old', rr_name: 'Old', rr_plannedstart: '2025-01-01T00:00:00Z', rr_jamstatus: 'Ended' },
      { rr_jamid: 'new', rr_name: 'New', rr_plannedstart: '2026-01-01T00:00:00Z', rr_jamstatus: 'Cancelled' },
      { rr_jamid: 'no-date', rr_name: 'No date', rr_jamstatus: 'Ended' }
    ],
    rr_jamparticipants: participants
  });
  const groups = descendants(elements['jam-content'].children).filter(node => node.className === 'jam-list-group');
  const table = group => descendants(group.children).find(node => node.tag === 'table');
  const headers = group => table(group).children[0].children[0].children;
  const names = group => table(group).children[1].children.map(row => row.children[0].children[0].textContent);
  const sortBy = (group, column) => click(headers(group).find(th => th.children[0].textContent === column).children[0]);
  const [upcoming, past] = groups;
  assert.deepEqual(names(upcoming), ['Zulu', 'Alpha', 'Middle']);
  assert.deepEqual(names(past), ['New', 'Old', 'No date']);
  assert.equal(headers(upcoming)[1].attrs['aria-sort'], 'ascending');
  assert.equal(headers(past)[1].attrs['aria-sort'], 'descending');
  sortBy(upcoming, 'Date');
  assert.deepEqual(names(upcoming), ['Alpha', 'Zulu', 'Middle']);
  assert.equal(headers(upcoming)[1].attrs['aria-sort'], 'descending');
  sortBy(upcoming, 'Going');
  assert.deepEqual(names(upcoming), ['Middle', 'Alpha', 'Zulu']);
  sortBy(upcoming, 'Going');
  assert.deepEqual(names(upcoming), ['Zulu', 'Alpha', 'Middle']);
  sortBy(upcoming, 'Tentative');
  assert.deepEqual(names(upcoming), ['Zulu', 'Middle', 'Alpha']);
  sortBy(upcoming, 'Jam');
  assert.deepEqual(names(upcoming), ['Alpha', 'Middle', 'Zulu']);
  sortBy(upcoming, 'Jam');
  assert.deepEqual(names(upcoming), ['Zulu', 'Middle', 'Alpha']);
  sortBy(upcoming, 'Manage');
  assert.deepEqual(names(upcoming), ['Zulu', 'Middle', 'Alpha']);
  sortBy(upcoming, 'Manage');
  assert.deepEqual(names(upcoming), ['Alpha', 'Zulu', 'Middle']);
  assert.deepEqual(names(past), ['New', 'Old', 'No date']);
  sortBy(past, 'Status');
  assert.deepEqual(names(past), ['New', 'Old', 'No date']);
  sortBy(past, 'Status');
  assert.deepEqual(names(past), ['Old', 'No date', 'New']);
  sortBy(past, 'Date');
  assert.deepEqual(names(past), ['Old', 'New', 'No date']);
  assert.equal(headers(past)[1].attrs['aria-sort'], 'ascending');
});

test('jam visibility checkboxes independently show and hide groups and survive a refresh', async () => {
  const { elements } = await render('/', '', { rr_jams: [
    { rr_jamid: 'running', rr_name: 'Running', rr_startedat: '2026-01-01T00:00:00Z' },
    { rr_jamid: 'upcoming', rr_name: 'Upcoming', rr_plannedstart: '2027-01-01T00:00:00Z' },
    { rr_jamid: 'past', rr_name: 'Past', rr_jamstatus: 'Ended' }
  ] }, {
    globalAdmin: true, commandSucceeds: true,
    onCommand(request, rows) {
      if (request.rr_action === 'cancelJam') rows.rr_jams.find(jam => jam.rr_jamid === 'upcoming').rr_jamstatus = 'Cancelled';
    }
  });
  const nodes = () => descendants(elements['jam-content'].children);
  const filters = () => nodes().find(node => node.className === 'jam-filters');
  const groups = () => nodes().filter(node => node.className === 'jam-list-group');
  const labels = filters().children.filter(node => node.tag === 'label');
  assert.deepEqual(labels.map(label => label.children[1].textContent), ['Currently Running Jams', 'Upcoming Jams', 'Past Jams']);
  const checks = labels.map(label => label.children[0]);
  assert.ok(checks.every(check => check.type === 'checkbox' && check.checked));
  assert.deepEqual(groups().map(group => group.hidden), [false, false, false]);
  for (let i = 0; i < checks.length; i++) {
    checks[i].checked = false;
    checks[i].listeners.change();
    assert.equal(groups()[i].hidden, true);
  }
  checks[1].checked = true;
  checks[1].listeners.change();
  assert.deepEqual(groups().map(group => group.hidden), [true, false, true]);
  click(nodes().find(node => node.attrs?.['aria-label'] === 'Cancel jam Upcoming'));
  const dialog = elements['jam-app'].children.find(node => node.tag === 'dialog');
  await descendants(dialog.children).find(node => node.textContent === 'Confirm cancellation').listeners.click();
  assert.deepEqual(groups().map(group => group.hidden), [true, false, true]);
  assert.deepEqual(filters().children.filter(node => node.tag === 'label').map(label => label.children[0].checked), [false, true, false]);
});

test('the page does not duplicate navigation when it is present in the header', async () => {
  for (const [pathname, search] of [['/', ''], ['/jam-edit/', '?jamId=jam-1'], ['/all-songs/', '']]) {
    const { elements } = await render(pathname, search, {}, { headerNav: true });
    assert.ok(!descendants(elements['jam-content'].children).some(node => node.className === 'jam-nav'));
  }
});

test('Add jam opens a dialog and creates a jam with validated details', async () => {
  const { elements, requests } = await render('/', '', {}, {
    globalAdmin: true,
    commandSucceeds: true,
    onCommand(request, rows) {
      if (request.rr_action === 'createJam') {
        const payload = JSON.parse(request.rr_payload);
        rows.rr_jams.push({ rr_jamid: 'new-jam', rr_name: payload.name, rr_plannedstart: payload.plannedStart, rr_description: payload.description });
      }
    }
  });
  let nodes = descendants(elements['jam-content'].children);
  assert.ok(!nodes.some(node => node.attrs?.['aria-label'] === 'Jam name'));
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Add jam'));
  const dialog = elements['jam-app'].children.find(node => node.tag === 'dialog');
  assert.equal(dialog.open, true);
  const controls = descendants(dialog.children);
  const name = controls.find(node => node.attrs?.['aria-label'] === 'Jam name');
  const start = controls.find(node => node.attrs?.['aria-label'] === 'Planned start');
  const description = controls.find(node => node.attrs?.['aria-label'] === 'Description');
  const create = controls.find(node => node.textContent === 'Create jam');
  await create.listeners.click();
  assert.equal(requests.length, 0);
  assert.match(controls.find(node => node.attrs?.role === 'status').textContent, /Enter a jam name/);
  name.value = '  New jam  ';
  start.value = '2027-01-09T18:00';
  description.value = 'Bring instruments.';
  await create.listeners.click();
  assert.equal(requests[0].rr_action, 'createJam');
  assert.deepEqual(JSON.parse(requests[0].rr_payload), {
    name: 'New jam', plannedStart: new Date(start.value).toISOString(), description: 'Bring instruments.'
  });
  assert.equal(dialog.open, false);
  nodes = descendants(elements['jam-content'].children);
  assert.ok(nodes.some(node => node.textContent === 'New jam'));
  const nonAdmin = await render('/');
  assert.ok(!descendants(nonAdmin.elements['jam-content'].children).some(node => node.textContent === 'Add jam'));
});

test('jam table places Add jam beside its heading and allows a jam admin to edit and cancel', async () => {
  const { elements, requests } = await render('/', '', {
    rr_jamparticipants: [{ rr_playername: 'Player One', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
    rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Weekly jam', rr_plannedstart: '2026-12-24T05:25:00.000Z', rr_description: 'Old details' }]
  }, {
    commandSucceeds: true,
    onCommand(request, rows) {
      const payload = JSON.parse(request.rr_payload), jam = rows.rr_jams[0];
      if (request.rr_action === 'editJamDetails') { jam.rr_plannedstart = payload.plannedStart; jam.rr_description = payload.description; }
      if (request.rr_action === 'cancelJam') jam.rr_jamstatus = 'Cancelled';
    }
  });
  let nodes = descendants(elements['jam-content'].children);
  const table = nodes.find(node => node.className === 'jam-list-table');
  assert.deepEqual(table.children[0].children[0].children.map(node => node.children[0].textContent), ['Jam', 'Date', 'Status', 'Going', 'Tentative', 'Manage']);
  assert.ok(!nodes.some(node => node.textContent === 'Add jam'));
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Edit jam details for Weekly jam'));
  let dialog = elements['jam-app'].children.find(node => node.tag === 'dialog');
  let controls = descendants(dialog.children);
  const date = controls.find(node => node.attrs?.['aria-label'] === 'Planned start');
  const description = controls.find(node => node.attrs?.['aria-label'] === 'Description');
  assert.equal(description.value, 'Old details');
  date.value = '2027-01-10T18:00'; description.value = 'New details';
  await controls.find(node => node.textContent === 'Save details').listeners.click();
  assert.deepEqual(JSON.parse(requests[0].rr_payload), {
    jamId: ids.jam, plannedStart: new Date(date.value).toISOString(), description: 'New details',
    expectedPlannedStart: '2026-12-24T05:25:00.000Z', expectedDescription: 'Old details'
  });
  nodes = descendants(elements['jam-content'].children);
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Cancel jam Weekly jam'));
  dialog = elements['jam-app'].children.find(node => node.tag === 'dialog');
  controls = descendants(dialog.children);
  assert.equal(requests.length, 1);
  await controls.find(node => node.textContent === 'Confirm cancellation').listeners.click();
  assert.equal(requests[1].rr_action, 'cancelJam');
  nodes = descendants(elements['jam-content'].children);
  assert.ok(nodes.some(node => node.textContent === 'Cancelled'));
  assert.ok(!nodes.some(node => node.textContent === 'Cancel jam'));

  const admin = await render('/', '', {}, { globalAdmin: true });
  const heading = descendants(admin.elements['jam-content'].children).find(node => node.className === 'section-heading');
  assert.deepEqual(heading.children.map(node => node.textContent), ['Jams', 'Add jam']);
  const guest = await render('/');
  assert.ok(!descendants(guest.elements['jam-content'].children).some(node => node.textContent === 'Cancel jam'));
});

test('cancelled jam details show the description and cannot start', async () => {
  const { elements } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Weekly jam', rr_description: 'Bring your guitar', rr_jamstatus: 'Cancelled' }],
    rr_jamparticipants: [{ rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }]
  });
  const nodes = descendants(elements['jam-content'].children);
  assert.ok(nodes.some(node => node.textContent === 'Bring your guitar'));
  assert.ok(nodes.some(node => node.textContent === 'Jam cancelled.'));
  assert.ok(!nodes.some(node => node.textContent === 'Start jam' || node.textContent === 'Cancel jam'));
});

test('a failed jam creation keeps the dialog and entered details', async () => {
  const { elements } = await render('/', '', {}, { globalAdmin: true });
  click(descendants(elements['jam-content'].children).find(node => node.textContent === 'Add jam'));
  const dialog = elements['jam-app'].children.find(node => node.tag === 'dialog');
  const controls = descendants(dialog.children);
  const name = controls.find(node => node.attrs?.['aria-label'] === 'Jam name');
  const start = controls.find(node => node.attrs?.['aria-label'] === 'Planned start');
  const create = controls.find(node => node.textContent === 'Create jam');
  name.value = 'New jam'; start.value = '2027-01-09T18:00';
  await create.listeners.click();
  assert.equal(dialog.open, true);
  assert.equal(name.value, 'New jam');
  assert.equal(create.disabled, false);
  assert.match(controls.find(node => node.attrs?.role === 'status').textContent, /Request failed/);
});

test('jam detail presents participation status and lists participants', async () => {
  const { elements, created } = await render('/jam-edit/', '?jamId=jam-1');
  const nodes = descendants(elements['jam-content'].children);
  const participation = nodes.find(node => node.tag === 'select' && node.attrs['aria-label'] === 'Participation status');
  assert.ok(participation);
  assert.equal(participation.value, 'Going');
  assert.deepEqual(participation.children.map(option => option.value), ['', 'Going', 'Tentative', 'DroppedOut']);
  assert.ok(created.some(node => node.textContent === 'Player One'));
});

test('participant sidebar shows status counts and named participants', async () => {
  const { elements } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamparticipants: [
      { rr_playername: 'Going player', rr_isjamadmin: true, rr_participationstatus: 'Going', _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact },
      { rr_playername: 'Maybe player', rr_participationstatus: 'Tentative', _rr_jamid_value: ids.jam, _rr_contactid_value: 'other' },
      { rr_playername: 'Former player', rr_participationstatus: 'DroppedOut', _rr_jamid_value: ids.jam, _rr_contactid_value: 'former' }
    ]
  });
  const nodes = descendants(elements['jam-content'].children);
  const layout = nodes.find(node => node.className === 'jam-layout');
  assert.deepEqual(layout.children.map(node => node.className), ['jam-main', 'jam-sidebar']);
  const sidebar = descendants(layout.children[1].children);
  const summary = sidebar.find(node => node.className === 'participant-summary');
  assert.deepEqual(summary.children.map(item => item.children.map(child => child.textContent)), [
    ['1', 'Going'], ['1', 'Tentative'], ['1', 'Dropped out']
  ]);
  assert.ok(sidebar.some(node => node.textContent === 'Going player'));
  assert.ok(sidebar.some(node => node.textContent === 'Jam admin' && node.className === 'participant-badge'));
  assert.ok(sidebar.some(node => node.textContent === 'Former player'));
  assert.ok(!sidebar.some(node => node.className === 'participant-avatar'));
  assert.match(html, /@media \(max-width: 900px\)/);
});

test('participant status and actions share a wrapping row below the name', async () => {
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamparticipants: [
      { rr_jamparticipantid: 'p1', rr_playername: 'Player One', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact },
      { rr_jamparticipantid: 'p2', rr_playername: 'Cameron Reed', _rr_jamid_value: ids.jam, _rr_contactid_value: 'other' }
    ]
  }, { globalAdmin: true, commandSucceeds: true });
  const row = descendants(elements['jam-content'].children).find(node => node.className === 'participant' &&
    descendants(node.children).some(child => child.textContent === 'Cameron Reed'));
  assert.deepEqual(row.children.map(child => child.className), ['participant-info']);
  const [heading, details] = row.children[0].children;
  assert.equal(heading.children[0].textContent, 'Cameron Reed');
  assert.deepEqual(details.children.map(child => [child.tag, child.textContent]), [['a', 'Going'], ['a', 'Make admin'], ['a', 'Remove']]);
  assert.match(html, /\.participant-details\s*\{[^}]*display:\s*flex;[^}]*flex-wrap:\s*wrap/);
  await click(details.children[1]);
  assert.deepEqual(JSON.parse(requests[0].rr_payload), { participantId: 'p2', isAdmin: true });
});

test('own removal links are hidden and other admins can be managed', async () => {
  const first = { rr_jamparticipantid: 'p1', rr_playername: 'Player One', rr_isjamadmin: true, rr_participationstatus: 'Going', _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact };
  const other = { rr_jamparticipantid: 'p2', rr_playername: 'Other Player', rr_isjamadmin: false, rr_participationstatus: 'Going', _rr_jamid_value: ids.jam, _rr_contactid_value: 'other' };
  let state = await render('/jam-edit/', '?jamId=jam-1', { rr_jamparticipants: [first, other] });
  let nodes = descendants(state.elements['jam-content'].children);
  assert.equal(nodes.find(node => node.attrs?.['aria-label'] === 'Participation status').disabled, true);
  assert.ok(!nodes.some(node => node.attrs?.['aria-label'] === 'Remove admin from Player One' || node.attrs?.['aria-label'] === 'Remove participant Player One'));

  const secondAdmin = { ...other, rr_isjamadmin: true };
  state = await render('/jam-edit/', '?jamId=jam-1', { rr_jamparticipants: [{ ...first }, secondAdmin] }, {
    globalAdmin: true, commandSucceeds: true,
    onCommand(request, rows) {
      if (request.rr_action === 'setJamAdmin') rows.rr_jamparticipants[1].rr_isjamadmin = false;
    }
  });
  nodes = descendants(state.elements['jam-content'].children);
  assert.ok(!nodes.some(node => node.attrs?.['aria-label'] === 'Remove admin from Player One' || node.attrs?.['aria-label'] === 'Remove participant Player One'));
  const remove = nodes.find(node => node.attrs?.['aria-label'] === 'Remove admin from Other Player');
  assert.equal(remove.tag, 'a');
  assert.equal(remove.attrs['aria-disabled'], undefined);
  await click(remove);
  assert.deepEqual(JSON.parse(state.requests[0].rr_payload), { participantId: 'p2', isAdmin: false });
  nodes = descendants(state.elements['jam-content'].children);
  assert.equal(nodes.find(node => node.attrs?.['aria-label'] === 'Participation status').disabled, true);
  assert.equal(nodes.filter(node => node.className === 'participant-badge').length, 1);
});

test('last remaining admin cannot be demoted', async () => {
  const other = { rr_jamparticipantid: 'p2', rr_playername: 'Other Player', rr_isjamadmin: true, rr_participationstatus: 'Going', _rr_jamid_value: ids.jam, _rr_contactid_value: 'other' };
  const state = await render('/jam-edit/', '?jamId=jam-1', { rr_jamparticipants: [other] }, { globalAdmin: true });
  const nodes = descendants(state.elements['jam-content'].children);
  const blocked = nodes.find(node => node.attrs?.['aria-label'] === 'Remove admin from Other Player');
  assert.equal(blocked.attrs['aria-disabled'], 'true');
  assert.match(blocked.title, /another Going/);
  await click(blocked);
  assert.equal(state.requests.length, 0);
});

test('self detection uses contact identity and preserves the Make admin action', async () => {
  const { elements } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamparticipants: [
      { rr_jamparticipantid: 'p1', rr_playername: 'You', _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact.toUpperCase() },
      { rr_jamparticipantid: 'p2', rr_playername: 'Another player', _rr_jamid_value: ids.jam, _rr_contactid_value: 'other' }
    ]
  }, { globalAdmin: true });
  const nodes = descendants(elements['jam-content'].children);
  assert.ok(nodes.some(node => node.attrs?.['aria-label'] === 'Make admin: You'));
  assert.ok(!nodes.some(node => node.attrs?.['aria-label'] === 'Remove participant You'));
  assert.ok(nodes.some(node => node.attrs?.['aria-label'] === 'Remove participant Another player'));
});

test('only Going participants can be promoted to jam admin', async () => {
  const { elements } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamparticipants: [
      { rr_playername: 'Player One', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact },
      { rr_playername: 'Maybe Player', rr_participationstatus: 'Tentative', _rr_jamid_value: ids.jam, _rr_contactid_value: 'other' }
    ]
  }, { globalAdmin: true });
  const link = descendants(elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Make admin: Maybe Player');
  assert.equal(link.attrs['aria-disabled'], 'true');
  assert.match(link.title, /Only Going/);
});

test('small screens use accessible tabs while desktop shows both jam panels', async () => {
  const { elements, media } = await render('/jam-edit/', '?jamId=jam-1', {}, { mobile: true });
  const nodes = descendants(elements['jam-content'].children);
  const tabs = nodes.find(node => node.className === 'jam-tabs');
  const songs = nodes.find(node => node.id === 'jam-songs-panel');
  const participants = nodes.find(node => node.id === 'jam-participants-panel');
  const songsTab = nodes.find(node => node.id === 'jam-songs-tab');
  const participantsTab = nodes.find(node => node.id === 'jam-participants-tab');
  assert.equal(tabs.hidden, false);
  assert.equal(songs.hidden, false);
  assert.equal(participants.hidden, true);
  assert.equal(songs.attrs.role, 'tabpanel');
  assert.equal(songsTab.attrs['aria-selected'], 'true');
  click(participantsTab);
  assert.equal(songs.hidden, true);
  assert.equal(participants.hidden, false);
  assert.equal(participantsTab.attrs['aria-selected'], 'true');
  let prevented = false;
  participantsTab.listeners.keydown({ key: 'ArrowLeft', preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(songsTab.focused, true);
  assert.equal(songs.hidden, false);
  media.setMatches(false);
  assert.equal(tabs.hidden, true);
  assert.equal(songs.hidden, false);
  assert.equal(participants.hidden, false);
  assert.equal(songs.attrs.role, undefined);
  media.setMatches(true);
  assert.equal(tabs.hidden, false);
  assert.equal(participants.hidden, true);
});

test('suggested next songs appear only after the jam starts', async () => {
  for (const started of [false, true]) {
    const { elements } = await render('/jam-edit/', '?jamId=jam-1', {
      rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Weekly jam', rr_startedat: started ? '2026-12-24T05:30:00Z' : null }]
    });
    const nodes = descendants(elements['jam-content'].children);
    assert.equal(nodes.some(node => node.textContent === 'Suggested next songs'), started);
  }
});

test('Tentative and DroppedOut signups remain visible but only Going players are selectable', async () => {
  const participants = [
    { rr_jamparticipantid: 'p1', rr_playername: 'Going player', rr_isjamadmin: true, rr_participationstatus: 'Going', _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact },
    { rr_jamparticipantid: 'p2', rr_playername: 'Tentative player', rr_participationstatus: 'Tentative', _rr_jamid_value: ids.jam, _rr_contactid_value: 'contact-2' },
    { rr_jamparticipantid: 'p3', rr_playername: 'Dropped player', rr_participationstatus: 'DroppedOut', _rr_jamid_value: ids.jam, _rr_contactid_value: 'contact-3' }
  ];
  const { elements } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamparticipants: participants,
    rr_jamsuggestions: [{ rr_jamsuggestionid: 'suggestion-1', rr_name: 'Test song', rr_playorder: 1, _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
    rr_jamslots: [{ rr_jamslotid: 'slot-1', rr_role: 'Guitar', _rr_suggestionid_value: 'suggestion-1' }],
    rr_jamvolunteers: [
      { rr_jamvolunteerid: 'v1', rr_playername: 'Going player', _rr_contactid_value: ids.contact, _rr_slotid_value: 'slot-1' },
      { rr_jamvolunteerid: 'v2', rr_playername: 'Tentative player', _rr_contactid_value: 'contact-2', _rr_slotid_value: 'slot-1' },
      { rr_jamvolunteerid: 'v3', rr_playername: 'Dropped player', _rr_contactid_value: 'contact-3', _rr_slotid_value: 'slot-1' }
    ]
  });
  const nodes = descendants(elements['jam-content'].children);
  assert.equal(elements['jam-message'].textContent, 'Page status: Ready.');
  assert.ok(nodes.some(node => node.textContent === 'Dropped out'));
  assert.ok(nodes.some(node => node.textContent === 'Dropped player (dropped out)' && node.className === 'inactive'),
    JSON.stringify(nodes.map(node => [node.tag, node.textContent, node.className])));
  assert.ok(nodes.some(node => node.textContent === 'Tentative player (tentative)' && node.className === 'tentative'));
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
  const dialogNodes = descendants(elements['jam-app'].children);
  const performer = dialogNodes.find(node => node.tag === 'select' && node.attrs['aria-label'] === 'Select performer for Guitar');
  assert.deepEqual(performer.children.filter(item => item.tag === 'optgroup').map(group => group.attrs.label), ['Volunteers', 'Other participants']);
  assert.deepEqual(performer.children[1].children.map(option => option.textContent), ['Going player']);
});

test('jam set list uses the shared table and preserves custom and duplicate role sign-ups', async () => {
  const { elements } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamparticipants: [{
      rr_jamparticipantid: 'p1', rr_playername: 'Player One', rr_isjamadmin: true,
      rr_participationstatus: 'Going', _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact
    }],
    rr_jamsongs: [
      { rr_jamsongid: 'song-1', rr_name: 'First song', rr_artist: 'Artist' },
      { rr_jamsongid: 'song-2', rr_name: 'Second song' }
    ],
    rr_jamsuggestions: [
      { rr_jamsuggestionid: 's1', rr_playorder: 1, _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' },
      { rr_jamsuggestionid: 's2', rr_playorder: 2, _rr_jamid_value: ids.jam, _rr_songid_value: 'song-2' }
    ],
    rr_jamslots: [
      { rr_jamslotid: 'vocal-1', rr_role: 'Vocal', _rr_suggestionid_value: 's1', _rr_selectedvolunteerid_value: 'vol-1' },
      { rr_jamslotid: 'vocal-2', rr_role: 'vocal', _rr_suggestionid_value: 's1' },
      { rr_jamslotid: 'custom', rr_role: 'Saxophone', _rr_suggestionid_value: 's1' },
      { rr_jamslotid: 'bass', rr_role: 'Bass', _rr_suggestionid_value: 's2' }
    ],
    rr_jamvolunteers: [{ rr_jamvolunteerid: 'vol-1', rr_playername: 'Player One', _rr_contactid_value: ids.contact, _rr_slotid_value: 'vocal-1' }]
  });
  const nodes = descendants(elements['jam-content'].children);
  const table = nodes.find(node => node.tag === 'table' && node.className === 'library-table');
  const headings = table.children.find(node => node.tag === 'thead').children[0].children.map(node => node.textContent);
  assert.deepEqual(headings, ['Song', 'Artist', 'Vocal', 'Rhythm Guitar', 'Lead Guitar', 'Bass', 'Keys', 'Drums', 'Other', 'Notes', 'Chat', 'Details']);
  const songs = table.children.find(node => node.tag === 'tbody').children;
  assert.equal(songs.length, 2);
  const first = descendants(songs[0].children);
  assert.equal(first.find(node => node.attrs?.['aria-label'] === 'First song: Vocal 1').checked, true);
  assert.equal(first.find(node => node.attrs?.['aria-label'] === 'First song: vocal 2').checked, false);
  assert.ok(first.some(node => node.attrs?.['aria-label'] === 'First song: Saxophone'));
  assert.ok(first.some(node => node.textContent === 'Saxophone'));
  assert.ok(first.some(node => node.textContent === 'Player One (selected)' && node.className === 'selected'));
  click(first.find(node => node.attrs?.['aria-label'] === 'Edit details for First song'));
  const controls = descendants(elements['jam-app'].children);
  assert.ok(controls.some(node => node.textContent === 'Jam management'));
  assert.ok(controls.some(node => node.textContent === 'Add part'));
  assert.ok(controls.some(node => node.textContent === 'Move down'));
  assert.ok(controls.some(node => node.textContent === 'Remove role' && node.disabled));
  assert.ok(descendants(songs[1].children).some(node => node.attrs?.['aria-label'] === 'Second song: Bass'));
});

test('jam admins can remove and restore songs without deleting their sign-ups', async () => {
  const setup = {
    rr_jamparticipants: [
      { rr_playername: 'Player One', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact },
      { rr_playername: 'Maybe Player', rr_participationstatus: 'Tentative', _rr_jamid_value: ids.jam, _rr_contactid_value: 'other' }
    ],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', rr_playorder: 1, rr_notes: 'Original song notes', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
    rr_jamslots: [
      { rr_jamslotid: 'slot-1', rr_role: 'Vocal', _rr_suggestionid_value: 's1' },
      { rr_jamslotid: 'slot-2', rr_role: 'Saxophone', _rr_suggestionid_value: 's1' }
    ],
    rr_jamvolunteers: [
      { rr_jamvolunteerid: 'v1', rr_playername: 'Player One', _rr_contactid_value: ids.contact, _rr_slotid_value: 'slot-1' },
      { rr_jamvolunteerid: 'v2', rr_playername: 'Maybe Player', _rr_contactid_value: 'other', _rr_slotid_value: 'slot-2' }
    ]
  };
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', setup, {
    commandSucceeds: true,
    onCommand(request, rows) {
      if (request.rr_action === 'setSongRemoved') {
        const payload = JSON.parse(request.rr_payload);
        const suggestion = rows.rr_jamsuggestions.find(item => item.rr_jamsuggestionid === payload.suggestionId);
        suggestion.rr_isremoved = payload.removed;
        suggestion.rr_removalreason = payload.removed ? payload.reason : null;
      }
    }
  });
  const nodes = () => descendants(elements['jam-content'].children);
  click(nodes().find(node => node.attrs?.['aria-label'] === 'Remove Test song'));
  const dialog = elements['jam-app'].children.find(node => node.tag === 'dialog');
  const controls = descendants(dialog.children);
  controls.find(node => node.attrs?.['aria-label'] === 'Reason for removal (optional)').value = 'No quorum';
  await controls.find(node => node.textContent === 'Remove song').listeners.click();
  assert.deepEqual(JSON.parse(requests[0].rr_payload), { suggestionId: 's1', removed: true, reason: 'No quorum' });
  assert.ok(nodes().some(node => node.textContent === 'Removed Songs'));
  assert.ok(!nodes().some(node => node.attrs?.['aria-label'] === 'Test song: Vocal'));
  const removed = nodes().find(node => node.attrs?.['aria-label'] === 'Removed songs and role sign-ups');
  const table = descendants(removed.children).find(node => node.tag === 'table');
  const headings = table.children.find(node => node.tag === 'thead').children[0].children.map(node => node.textContent);
  assert.deepEqual(headings.slice(-3), ['Removal reason', 'Notes', 'Details']);
  const row = table.children.find(node => node.tag === 'tbody').children[0];
  const cells = row.children;
  assert.ok(descendants(cells[2].children).some(node => node.textContent === 'Player One'));
  assert.ok(descendants(cells[8].children).some(node => node.textContent === 'Saxophone'));
  assert.ok(descendants(cells[8].children).some(node => node.textContent === 'Maybe Player (tentative)'));
  assert.ok(descendants(cells.at(-3).children).some(node => node.textContent === 'No quorum'));
  assert.ok(descendants(cells.at(-2).children).some(node => node.textContent === 'Original song notes'));
  await click(nodes().find(node => node.attrs?.['aria-label'] === 'Unremove Test song'));
  assert.deepEqual(JSON.parse(requests[1].rr_payload), { suggestionId: 's1', removed: false });
  assert.ok(!nodes().some(node => node.textContent === 'Removed Songs'));
  assert.equal(nodes().find(node => node.attrs?.['aria-label'] === 'Test song: Vocal').checked, true);
  assert.ok(nodes().some(node => node.textContent === 'Original song notes'));
  assert.equal(setup.rr_jamsuggestions[0].rr_removalreason, null);

  const other = await render('/jam-edit/', '?jamId=jam-1', {
    ...setup, rr_jamparticipants: [], rr_jamsuggestions: [{ ...setup.rr_jamsuggestions[0], rr_isremoved: true }]
  });
  const otherNodes = descendants(other.elements['jam-content'].children);
  assert.ok(otherNodes.some(node => node.textContent === 'Removed Songs'));
  assert.ok(!otherNodes.some(node => node.textContent === 'Unremove'));
});

test('removal reason is optional and a failed removal keeps the dialog open', async () => {
  const setup = {
    rr_jamparticipants: [{ rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }]
  };
  const failed = await render('/jam-edit/', '?jamId=jam-1', setup);
  click(descendants(failed.elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Remove Test song'));
  const dialog = failed.elements['jam-app'].children.find(node => node.tag === 'dialog');
  const controls = descendants(dialog.children);
  const confirm = controls.find(node => node.textContent === 'Remove song');
  await confirm.listeners.click();
  assert.deepEqual(JSON.parse(failed.requests[0].rr_payload), { suggestionId: 's1', removed: true, reason: '' });
  assert.equal(dialog.open, true);
  assert.equal(confirm.disabled, false);
  assert.match(controls.find(node => node.attrs?.role === 'status').textContent, /Request failed/);
});

test('role checkboxes volunteer and withdraw, and failed saves restore their previous state', async () => {
  const setup = {
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
    rr_jamslots: [{ rr_jamslotid: 'slot-1', rr_role: 'Vocal', _rr_suggestionid_value: 's1' }]
  };
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', setup, {
    commandSucceeds: true,
    onCommand(request, rows) {
      rows.rr_jamvolunteers = request.rr_action === 'volunteer' ?
        [{ rr_jamvolunteerid: 'v1', rr_playername: 'Player One', _rr_contactid_value: ids.contact, _rr_slotid_value: 'slot-1' }] : [];
    }
  });
  const checkbox = () => descendants(elements['jam-content'].children)
    .find(node => node.attrs?.['aria-label'] === 'Test song: Vocal');
  assert.equal(checkbox().checked, false);
  checkbox().checked = true;
  await checkbox().listeners.change();
  assert.equal(requests[0].rr_action, 'volunteer');
  assert.equal(JSON.parse(requests[0].rr_payload).slotId, 'slot-1');
  assert.equal(checkbox().checked, true);
  checkbox().checked = false;
  await checkbox().listeners.change();
  assert.equal(requests[1].rr_action, 'withdraw');
  assert.equal(checkbox().checked, false);

  const failed = await render('/jam-edit/', '?jamId=jam-1', setup);
  const failedCheck = descendants(failed.elements['jam-content'].children)
    .find(node => node.attrs?.['aria-label'] === 'Test song: Vocal');
  failedCheck.checked = true;
  await failedCheck.listeners.change();
  assert.equal(failedCheck.checked, false);
  assert.equal(failedCheck.disabled, false);
  assert.match(failed.elements['jam-message'].textContent, /Request failed/);
});

test('role sign-up is unavailable to nonparticipants and dropped-out players', async () => {
  const setup = {
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
    rr_jamslots: [{ rr_jamslotid: 'slot-1', rr_role: 'Vocal', _rr_suggestionid_value: 's1' }]
  };
  for (const participants of [[], [{
    rr_jamparticipantid: 'p1', rr_participationstatus: 'DroppedOut',
    _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact
  }]]) {
    const { elements } = await render('/jam-edit/', '?jamId=jam-1', { ...setup, rr_jamparticipants: participants });
    const check = descendants(elements['jam-content'].children)
      .find(node => node.attrs?.['aria-label'] === 'Test song: Vocal');
    assert.equal(check.disabled, true);
  }
});

test('All songs displays a compact table with role checkboxes and custom part columns', async () => {
  const { elements, created } = await render('/all-songs/');
  const nodes = descendants(elements['jam-content'].children);
  const table = nodes.find(node => node.tag === 'table' && node.className === 'library-table');
  const headings = table.children.find(node => node.tag === 'thead').children[0].children.map(node => node.textContent);
  assert.deepEqual(headings, ['Song', 'Artist', 'Vocal', 'Rhythm Guitar', 'Lead Guitar', 'Bass', 'Keys', 'Drums', 'Other', 'Details']);
  const rows = table.children.find(node => node.tag === 'tbody').children;
  assert.equal(rows.length, 1);
  const known = descendants(rows[0].children).find(node => node.tag === 'input' && node.type === 'checkbox');
  assert.ok(known, JSON.stringify(created.map(node => [node.tag, node.type, node.textContent])));
  assert.equal(known.checked, true);
  assert.equal(known.attrs['aria-label'], 'Test song: Guitar');
  assert.ok(!nodes.some(node => node.textContent?.includes('I know')));
  assert.ok(created.some(node => node.tag === 'a' && node.textContent === 'Add song'));
  assert.ok(descendants(rows[0].children).some(node => node.tag === 'a' && node.textContent === 'Edit details'));
});

test('song details dialog submits link and duration with original values from both pages', async () => {
  const song = { rr_jamsongid: 'song-1', rr_name: 'Test song', rr_link: 'https://old.example/video', rr_durmins: 3.5 };
  for (const [pathname, search] of [['/all-songs/', ''], ['/jam-edit/', '?jamId=jam-1']]) {
    const { elements, requests } = await render(pathname, search, {
      rr_jamsongs: [song],
      rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }]
    });
    const nodes = descendants(elements['jam-content'].children);
    click(nodes.find(node => node.tag === 'a' && node.attrs?.['aria-label'] === 'Edit details for Test song'));
    const editor = elements['jam-app'].children.find(node => node.tag === 'dialog');
    assert.equal(editor.open, true);
    const controls = descendants(editor.children);
    const link = controls.find(node => node.attrs?.['aria-label'] === 'Video URL');
    const duration = controls.find(node => node.attrs?.['aria-label'] === 'Minutes');
    assert.equal(link.value, song.rr_link);
    assert.equal(duration.value, song.rr_durmins);
    link.value = '';
    duration.value = '4.25';
    await controls.find(node => node.textContent === 'Save details').listeners.click();
    assert.equal(requests[0].rr_action, 'editSong');
    assert.deepEqual(JSON.parse(requests[0].rr_payload), {
      songId: 'song-1', link: '', durationMinutes: '4.25',
      expectedLink: 'https://old.example/video', expectedDurationMinutes: 3.5
    });
    assert.equal(editor.open, true);
    assert.ok(controls.some(node => node.attrs?.role === 'status' && /Request failed/.test(node.textContent)));
  }
});

test('adding a part from the dialog keeps unsaved details and updates its part list', async () => {
  const { elements, requests } = await render('/all-songs/', '', {}, {
    commandSucceeds: true,
    onCommand(request, rows) {
      if (request.rr_action === 'addSongRole') {
        rows.rr_jamsongroles.push({ rr_jamsongroleid: 'role-2', rr_role: 'Saxophone', _rr_songid_value: 'song-1' });
      }
    }
  });
  let nodes = descendants(elements['jam-content'].children);
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
  const dialog = elements['jam-app'].children[0];
  nodes = descendants(dialog.children);
  nodes.find(node => node.attrs?.['aria-label'] === 'Video URL').value = 'https://example.com/unsaved';
  nodes.find(node => node.attrs?.['aria-label'] === 'New part').value = 'Saxophone';
  await nodes.find(node => node.textContent === 'Add part').listeners.click();
  assert.equal(requests[0].rr_action, 'addSongRole');
  assert.equal(dialog.open, true);
  assert.equal(nodes.find(node => node.attrs?.['aria-label'] === 'Video URL').value, 'https://example.com/unsaved');
  assert.ok(nodes.some(node => node.textContent === 'Guitar, Saxophone'));
  nodes.find(node => node.textContent === 'Close').listeners.click();
  assert.equal(elements['jam-app'].children.length, 0);
});

test('jam details dialog adds parts to the current jam and keeps management controls', async () => {
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamparticipants: [{ rr_playername: 'Player One', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }]
  }, {
    commandSucceeds: true,
    onCommand(request, rows) {
      if (request.rr_action === 'addSlot') {
        rows.rr_jamslots.push({ rr_jamslotid: 'slot-new', rr_role: 'Saxophone', _rr_suggestionid_value: 's1' });
        rows.rr_jamsongroles.push({ rr_jamsongroleid: 'role-new', rr_role: 'Saxophone', _rr_songid_value: 'song-1' });
      }
    }
  });
  click(descendants(elements['jam-content'].children)
    .find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
  const dialog = elements['jam-app'].children[0];
  let nodes = descendants(dialog.children);
  nodes.find(node => node.attrs?.['aria-label'] === 'New part').value = 'Saxophone';
  await nodes.find(node => node.textContent === 'Add part').listeners.click();
  assert.equal(requests[0].rr_action, 'addSlot');
  assert.deepEqual(JSON.parse(requests[0].rr_payload), { suggestionId: 's1', role: 'Saxophone' });
  nodes = descendants(dialog.children);
  assert.equal(dialog.open, true);
  assert.ok(nodes.some(node => node.attrs?.['aria-label'] === 'Select performer for Saxophone'));
});

test('completed plays are shown on their song row and admins can edit each play', async () => {
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Weekly jam', rr_startedat: '2026-12-24T11:00:00.000Z' }],
    rr_jamparticipants: [
      { rr_playername: 'Player One', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact },
      { rr_playername: 'Former Player', rr_participationstatus: 'DroppedOut', _rr_jamid_value: ids.jam, _rr_contactid_value: 'former' }
    ],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
    rr_jamplaies: [
      { rr_jamplayid: 'play-old', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 's1', rr_startedat: '2026-12-23T12:00:00.000Z', rr_endedat: '2026-12-23T12:04:00.000Z', rr_durationmins: 4 },
      { rr_jamplayid: 'play-new', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 's1', rr_startedat: '2026-12-24T12:00:00.000Z', rr_endedat: '2026-12-24T12:05:00.000Z', rr_durationmins: 5 }
    ],
    rr_jamplayplayers: [
      { _rr_playid_value: 'play-new', _rr_contactid_value: ids.contact, rr_playername: 'Player One' }
    ]
  }, { commandSucceeds: true });
  let nodes = descendants(elements['jam-content'].children);
  assert.ok(!nodes.some(node => node.textContent === 'Song history'));
  assert.ok(nodes.some(node => node.textContent === 'Played 2 times · 5 min'));
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Play stats for Test song'));
  const dialog = elements['jam-app'].children[0];
  const records = descendants(dialog.children).filter(node => node.className === 'play-record');
  assert.equal(records.length, 2);
  const controls = descendants(records[0].children);
  const start = controls.find(node => node.attrs?.['aria-label'] === 'Play start time');
  const duration = controls.find(node => node.attrs?.['aria-label'] === 'Play duration (minutes)');
  const first = controls.find(node => node.attrs?.['aria-label'] === 'Played: Player One');
  const former = controls.find(node => node.attrs?.['aria-label'] === 'Played: Former Player');
  assert.equal(first.checked, true);
  assert.equal(former.checked, false);
  start.value = '2026-12-24T14:00:00'; duration.value = '3.5';
  first.checked = false; former.checked = true;
  await click(controls.find(node => node.textContent === 'Save play stats'));
  assert.equal(requests[0].rr_action, 'editPlay');
  assert.deepEqual(JSON.parse(requests[0].rr_payload), {
    playId: 'play-new', startedAt: new Date('2026-12-24T14:00:00').toISOString(), durationMinutes: '3.5',
    expectedStartedAt: '2026-12-24T12:00:00.000Z', expectedEndedAt: '2026-12-24T12:05:00.000Z',
    expectedDurationMinutes: 5, expectedPlayerIds: [ids.contact], playerIds: ['former']
  });
  assert.equal(dialog.open, false);
});

test('a live song can be stopped from its row and non-admins can only view completed plays', async () => {
  const plays = [
    { rr_jamplayid: 'live', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 's1', rr_startedat: '2026-12-24T12:00:00.000Z' },
    { rr_jamplayid: 'past', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 's1', rr_startedat: '2026-12-23T12:00:00.000Z', rr_endedat: '2026-12-23T12:04:00.000Z', rr_durationmins: 4 }
  ];
  const setup = {
    rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Weekly jam', rr_startedat: '2026-12-24T11:00:00.000Z' }],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }], rr_jamplaies: plays
  };
  const admin = await render('/jam-edit/', '?jamId=jam-1', {
    ...setup, rr_jamparticipants: [{ rr_playername: 'Player One', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }]
  });
  let nodes = descendants(admin.elements['jam-content'].children);
  assert.ok(nodes.some(node => /^\d+:\d{2}$/.test(node.textContent || '')));
  await click(nodes.find(node => node.attrs?.['aria-label'] === 'Stop Test song'));
  assert.equal(admin.requests[0].rr_action, 'endSong');
  assert.deepEqual(JSON.parse(admin.requests[0].rr_payload), { playId: 'live' });
  const viewer = await render('/jam-edit/', '?jamId=jam-1', setup);
  nodes = descendants(viewer.elements['jam-content'].children);
  assert.ok(!nodes.some(node => node.attrs?.['aria-label'] === 'Stop Test song'));
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Play stats for Test song'));
  assert.ok(!descendants(viewer.elements['jam-app'].children).some(node => node.textContent === 'Save play stats'));
});

test('song row Start and Stop controls record and display the start time', async () => {
  const setup = {
    rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Weekly jam', rr_startedat: '2026-12-24T11:00:00.000Z' }],
    rr_jamparticipants: [{ rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
    rr_jamsongs: [
      { rr_jamsongid: 'song-1', rr_name: 'Test song' },
      { rr_jamsongid: 'song-2', rr_name: 'Other song' }
    ],
    rr_jamsuggestions: [
      { rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' },
      { rr_jamsuggestionid: 's2', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-2' }
    ]
  };
  const started = '2026-12-24T12:00:00.000Z';
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', setup, {
    commandSucceeds: true,
    onCommand(request, rows) {
      if (request.rr_action === 'startSong') rows.rr_jamplaies.push({
        rr_jamplayid: 'play-1', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 's1', rr_startedat: started
      });
      if (request.rr_action === 'endSong') {
        rows.rr_jamplaies[0].rr_endedat = '2026-12-24T12:03:00.000Z';
        rows.rr_jamplaies[0].rr_durationmins = 3;
      }
    }
  });
  const nodes = () => descendants(elements['jam-content'].children);
  const table = nodes().find(node => node.tag === 'table' && node.className === 'library-table');
  assert.deepEqual(table.children.find(item => item.tag === 'thead').children[0].children.slice(0, 4)
    .map(item => item.textContent), ['Start / Stop', 'Start time', 'Duration', 'Song']);
  assert.equal(nodes().find(node => node.attrs?.['aria-label'] === 'Start Test song').disabled, false);
  await click(nodes().find(node => node.attrs?.['aria-label'] === 'Start Test song'));
  assert.deepEqual(JSON.parse(requests[0].rr_payload), { suggestionId: 's1' });
  assert.equal(requests[0].rr_action, 'startSong');
  assert.ok(nodes().some(node => node.textContent === new Date(started).toLocaleString()));
  assert.equal(nodes().find(node => node.attrs?.['aria-label'] === 'Start Other song').disabled, true);
  await click(nodes().find(node => node.attrs?.['aria-label'] === 'Stop Test song'));
  assert.deepEqual(JSON.parse(requests[1].rr_payload), { playId: 'play-1' });
  assert.equal(requests[1].rr_action, 'endSong');
  assert.ok(nodes().some(node => node.textContent === 'Played 1 time · 3 min'));
  assert.ok(nodes().some(node => node.textContent === new Date(started).toLocaleString()));
  assert.equal(nodes().find(node => node.attrs?.['aria-label'] === 'Start Other song').disabled, false);
  assert.equal(nodes().find(node => node.attrs?.['aria-label'] === 'Start Test song').disabled, false);
  const completedRow = nodes().find(node => node.tag === 'tr' && node.className === 'song-completed');
  assert.ok(completedRow);
  assert.ok(descendants(completedRow.children).some(node => node.className === 'visually-hidden' && node.textContent === ' (completed)'));
  await click(nodes().find(node => node.attrs?.['aria-label'] === 'Start Test song'));
  assert.ok(!nodes().some(node => node.tag === 'tr' && node.className === 'song-completed'));
  assert.equal(nodes().find(node => node.attrs?.['aria-label'] === 'Start Other song').disabled, true);
});

test('jam song headers sort underlying values and started jams default to newest start first', async () => {
  const setup = {
    rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Jam', rr_startedat: '2026-12-24T11:00:00Z' }],
    rr_jamparticipants: [{ rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
    rr_jamsongs: [
      { rr_jamsongid: 'song-1', rr_name: 'Zulu', rr_artist: 'Alpha' },
      { rr_jamsongid: 'song-2', rr_name: 'Alpha', rr_artist: 'Zulu' },
      { rr_jamsongid: 'song-3', rr_name: 'Middle', rr_artist: 'Middle' }
    ],
    rr_jamsuggestions: [
      { rr_jamsuggestionid: 's1', rr_playorder: 1, rr_notes: 'Z note', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' },
      { rr_jamsuggestionid: 's2', rr_playorder: 2, rr_notes: 'A note', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-2' },
      { rr_jamsuggestionid: 's3', rr_playorder: 3, _rr_jamid_value: ids.jam, _rr_songid_value: 'song-3' }
    ],
    rr_jamslots: [
      { rr_jamslotid: 'v1', rr_role: 'Vocal', _rr_suggestionid_value: 's1' },
      { rr_jamslotid: 'v2', rr_role: 'Vocal', _rr_suggestionid_value: 's2' }
    ],
    rr_jamvolunteers: [
      { _rr_slotid_value: 'v1', rr_playername: 'Zoe' }, { _rr_slotid_value: 'v2', rr_playername: 'Alex' }
    ],
    rr_jamplaies: [
      { rr_jamplayid: 'p1', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 's1', rr_startedat: '2026-12-24T12:00:00Z', rr_endedat: '2026-12-24T12:10:00Z', rr_durationmins: 10 },
      { rr_jamplayid: 'p2', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 's2', rr_startedat: '2026-12-24T13:00:00Z', rr_endedat: '2026-12-24T13:02:00Z', rr_durationmins: 2 },
      { rr_jamplayid: 'p3', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 's2', rr_startedat: '2099-12-24T14:00:00Z' }
    ]
  };
  const { elements } = await render('/jam-edit/', '?jamId=jam-1', setup);
  const table = descendants(elements['jam-content'].children).find(node => node.tag === 'table' && node.className === 'library-table');
  const headers = table.children.find(node => node.tag === 'thead').children[0].children;
  const rows = () => table.children.find(node => node.tag === 'tbody').children;
  const names = () => rows().map(row => row.children.find(cell => cell.tag === 'th').textContent);
  const sortBy = column => click(headers.find(th => th.children[0].textContent === column).children[0]);
  assert.ok(headers.every(th => th.children[0].tag === 'button'));
  assert.equal(headers.find(th => th.children[0].textContent === 'Start time').attrs['aria-sort'], 'descending');
  assert.deepEqual(names(), ['2. Alpha', '1. Zulu', '3. Middle']);
  assert.notEqual(rows()[0].className, 'song-completed');
  assert.equal(rows()[1].className, 'song-completed');
  assert.notEqual(rows()[2].className, 'song-completed');
  sortBy('Start time');
  assert.deepEqual(names(), ['1. Zulu', '2. Alpha', '3. Middle']);
  sortBy('Song');
  assert.deepEqual(names(), ['2. Alpha', '3. Middle', '1. Zulu']);
  sortBy('Song');
  assert.deepEqual(names(), ['1. Zulu', '3. Middle', '2. Alpha']);
  sortBy('Artist');
  assert.deepEqual(names(), ['1. Zulu', '3. Middle', '2. Alpha']);
  sortBy('Vocal');
  assert.deepEqual(names(), ['2. Alpha', '1. Zulu', '3. Middle']);
  sortBy('Notes');
  assert.deepEqual(names(), ['2. Alpha', '1. Zulu', '3. Middle']);
  sortBy('Duration');
  assert.deepEqual(names(), ['2. Alpha', '1. Zulu', '3. Middle']);
  sortBy('Duration');
  assert.deepEqual(names(), ['1. Zulu', '2. Alpha', '3. Middle']);
});

test('jam Start toggles to End and timing columns appear only after starting', async () => {
  const setup = {
    rr_jamparticipants: [{ rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }]
  };
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', setup, {
    commandSucceeds: true,
    onCommand(request, rows) {
      if (request.rr_action === 'startJam') {
        rows.rr_jams[0].rr_startedat = '2026-12-24T11:00:00.000Z';
        rows.rr_jams[0].rr_jamstatus = 'Started';
      }
      if (request.rr_action === 'startSong') rows.rr_jamplaies.push({
        rr_jamplayid: 'play-1', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 's1', rr_startedat: '2026-12-24T12:00:00.000Z'
      });
      if (request.rr_action === 'endSong') rows.rr_jamplaies[0].rr_endedat = '2026-12-24T12:03:00.000Z';
      if (request.rr_action === 'endJam') rows.rr_jams[0].rr_jamstatus = 'Ended';
    }
  });
  const nodes = () => descendants(elements['jam-content'].children);
  const headers = () => nodes().find(item => item.tag === 'table' && item.className === 'library-table')
    .children.find(item => item.tag === 'thead').children[0].children.map(item => item.textContent);
  assert.equal(headers()[0], 'Song');
  assert.ok(!headers().includes('Start time'));
  assert.deepEqual(nodes().find(item => item.className === 'jam-start-row').children.map(item => item.textContent), ['Jam has not started.', 'Start jam']);
  click(nodes().find(item => item.tag === 'button' && item.className === 'sort-header' && item.textContent === 'Song'));
  await click(nodes().find(item => item.textContent === 'Start jam'));
  assert.equal(requests[0].rr_action, 'startJam');
  assert.deepEqual(headers().slice(0, 4), ['Start / Stop', 'Start time', 'Duration', 'Song']);
  const startHeading = nodes().find(item => item.tag === 'th' && item.children[0]?.textContent === 'Start time');
  assert.equal(startHeading.attrs['aria-sort'], 'descending');
  assert.equal(nodes().find(item => item.textContent === 'End jam').disabled, false);
  await click(nodes().find(item => item.attrs?.['aria-label'] === 'Start Test song'));
  assert.equal(nodes().find(item => item.textContent === 'End jam').disabled, true);
  await click(nodes().find(item => item.attrs?.['aria-label'] === 'Stop Test song'));
  assert.equal(nodes().find(item => item.textContent === 'End jam').disabled, false);
  await click(nodes().find(item => item.textContent === 'End jam'));
  assert.equal(requests.at(-1).rr_action, 'endJam');
  assert.ok(nodes().some(item => item.textContent === 'Jam ended.'));
  assert.ok(!nodes().some(item => item.textContent === 'Start jam' || item.textContent === 'End jam'));
  assert.ok(!nodes().some(item => item.attrs?.['aria-label'] === 'Start Test song'));
  assert.deepEqual(headers().slice(0, 3), ['Start time', 'Duration', 'Song']);
});

test('finished or cancelled jams retain timing but omit the Start / Stop column', async () => {
  for (const status of ['Ended', 'Cancelled']) {
    const { elements } = await render('/jam-edit/', '?jamId=jam-1', {
      rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Weekly jam', rr_startedat: '2026-12-24T11:00:00Z', rr_jamstatus: status }],
      rr_jamparticipants: [{ rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
      rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
      rr_jamplaies: [{
        rr_jamplayid: 'play-1', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 's1',
        rr_startedat: '2026-12-24T12:00:00Z', rr_endedat: '2026-12-24T12:03:00Z', rr_durationmins: 3
      }]
    });
    const nodes = descendants(elements['jam-content'].children);
    const table = nodes.find(item => item.tag === 'table' && item.className === 'library-table');
    const headers = table.children.find(item => item.tag === 'thead').children[0].children.map(item => item.textContent);
    assert.deepEqual(headers.slice(0, 3), ['Start time', 'Duration', 'Song']);
    assert.ok(!headers.includes('Start / Stop'));
    const row = table.children.find(item => item.tag === 'tbody').children[0];
    assert.equal(row.children.length, headers.length);
    assert.ok(descendants(row.children[1].children).some(item => item.textContent === 'Played 1 time · 3 min'));
  }
});

test('new songs use an add-song dialog with editable default parts on both pages', async () => {
  const defaults = 'Vocal, Rhythm Guitar, Lead Guitar, Bass, Keys, Drums';
  for (const [pathname, search, action, parts] of [
    ['/jam-edit/', '?jamId=jam-1', 'suggestNewSong', defaults],
    ['/all-songs/', '', 'addSong', 'Banjo, Piano'],
    ['/all-songs/', '', 'addSong', '']
  ]) {
    const { elements, requests } = await render(pathname, search);
    const pageNodes = descendants(elements['jam-content'].children);
    assert.ok(!pageNodes.some(node => node.attrs?.['aria-label'] === 'Song title'));
    click(pageNodes.find(node => node.tag === 'a' && node.textContent === 'Add song'));
    const dialog = elements['jam-app'].children.find(node => node.tag === 'dialog');
    assert.equal(dialog.open, true);
    const nodes = descendants(dialog.children);
    const input = nodes.find(node => node.tag === 'input' && node.attrs['aria-label'] === 'Parts, comma separated');
    assert.equal(input.value, defaults);
    assert.ok(nodes.some(node => node.tag === 'label' && node.textContent === 'Parts (edit as needed)' && node.children.includes(input)));
    input.value = parts;
    nodes.find(node => node.tag === 'input' && node.attrs['aria-label'] === 'Song title').value = 'New unique song';
    await nodes.find(node => node.tag === 'button' && node.textContent === 'Add song').listeners.click();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].rr_action, action);
    assert.equal(JSON.parse(requests[0].rr_payload).roles, parts);
    assert.equal(dialog.open, true);
    assert.ok(nodes.some(node => node.attrs?.role === 'status' && /Request failed/.test(node.textContent)));
  }
});

test('Add song offers close matches and reuses a selected or exact existing song', async () => {
  for (const selected of [true, false]) {
    const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1');
    click(descendants(elements['jam-content'].children).find(node => node.tag === 'a' && node.textContent === 'Add song'));
    const nodes = descendants(elements['jam-app'].children[0].children);
    const title = nodes.find(node => node.tag === 'input' && node.attrs['aria-label'] === 'Song title');
    const artist = nodes.find(node => node.tag === 'input' && node.attrs['aria-label'] === 'Artist');
    const choices = nodes.find(node => node.tag === 'select' && node.attrs['aria-label'] === 'Matching songs');
    title.value = selected ? 'Tset song' : 'Test song';
    artist.value = 'Test artist';
    title.listeners.input();
    assert.ok(choices.children.some(option => option.value === 'song-1'));
    if (selected) {
      choices.value = 'song-1';
      choices.listeners.change();
      assert.equal(title.value, 'Test song');
    }
    await nodes.find(node => node.tag === 'button' && node.textContent === 'Add song').listeners.click();
    assert.equal(requests[0].rr_action, 'suggest');
    assert.deepEqual(JSON.parse(requests[0].rr_payload), { jamId: ids.jam, songId: 'song-1' });
  }
});

test('Add song creates unmatched songs and prevents adding an existing jam song twice', async () => {
  const existing = { rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' };
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', { rr_jamsuggestions: [existing] });
  click(descendants(elements['jam-content'].children).find(node => node.tag === 'a' && node.textContent === 'Add song'));
  const nodes = descendants(elements['jam-app'].children[0].children);
  const title = nodes.find(node => node.tag === 'input' && node.attrs['aria-label'] === 'Song title');
  const artist = nodes.find(node => node.tag === 'input' && node.attrs['aria-label'] === 'Artist');
  const choices = nodes.find(node => node.tag === 'select' && node.attrs['aria-label'] === 'Matching songs');
  title.value = 'Test song'; artist.value = 'Test artist'; title.listeners.input();
  await nodes.find(node => node.tag === 'button' && node.textContent === 'Add song').listeners.click();
  assert.equal(requests.length, 0);
  assert.ok(nodes.some(node => node.attrs?.role === 'status' && /already in this jam/.test(node.textContent)));
  title.value = 'Entirely new'; title.listeners.input();
  assert.equal(choices.value, '');
  await nodes.find(node => node.tag === 'button' && node.textContent === 'Add song').listeners.click();
  assert.equal(requests[0].rr_action, 'suggestNewSong');
  assert.equal(JSON.parse(requests[0].rr_payload).title, 'Entirely new');
});

test('Add song from All Songs filters by title and band and adds an existing song', async () => {
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamsongs: [
      { rr_jamsongid: 's1', rr_name: 'Open Road', rr_artist: 'First Band' },
      { rr_jamsongid: 's2', rr_name: 'Open Sky', rr_artist: 'Second Band' },
      { rr_jamsongid: 's3', rr_name: 'Different', rr_artist: 'Second Band' },
      { rr_jamsongid: 's4', rr_name: 'Open Fire', rr_artist: 'Second Band' }
    ],
    rr_jamsuggestions: [
      { rr_jamsuggestionid: 'existing', _rr_jamid_value: ids.jam, _rr_songid_value: 's3' },
      { rr_jamsuggestionid: 'removed', _rr_jamid_value: ids.jam, _rr_songid_value: 's4', rr_isremoved: true }
    ]
  }, { commandSucceeds: true, onCommand(request, rows) {
    if (request.rr_action === 'suggest') {
      const payload = JSON.parse(request.rr_payload);
      rows.rr_jamsuggestions.push({ rr_jamsuggestionid: 'added', _rr_jamid_value: payload.jamId, _rr_songid_value: payload.songId });
    }
  } });
  click(descendants(elements['jam-content'].children).find(node => node.textContent === 'Add song from All Songs'));
  const dialog = elements['jam-app'].children[0], nodes = descendants(dialog.children);
  const control = label => nodes.find(node => node.attrs?.['aria-label'] === label);
  const title = control('Filter by title'), band = control('Filter by band'), choices = control('Select a song from All Songs');
  const add = nodes.find(node => node.textContent === 'Add selected song');
  assert.equal(choices.size, 8);
  assert.equal(choices.className, 'song-list');
  assert.equal(add.disabled, true);
  assert.equal(choices.children.length, 5);
  assert.equal(choices.children.find(item => item.value === 's3').disabled, true);
  assert.match(choices.children.find(item => item.value === 's3').textContent, /already in jam/);
  assert.equal(choices.children.find(item => item.value === 's4').disabled, true);
  assert.match(choices.children.find(item => item.value === 's4').textContent, /restore in Removed Songs/);
  title.value = 'oPeN'; title.listeners.input();
  band.value = 'SECOND'; band.listeners.input();
  assert.deepEqual(choices.children.map(item => item.value), ['', 's4', 's2']);
  choices.value = 's2'; choices.listeners.change();
  assert.equal(add.disabled, false);
  await click(add);
  assert.equal(requests[0].rr_action, 'suggest');
  assert.deepEqual(JSON.parse(requests[0].rr_payload), { jamId: ids.jam, songId: 's2' });
  assert.equal(dialog.open, false);
  assert.ok(descendants(elements['jam-content'].children).some(node => node.textContent === '2. Open Sky'));
});

test('All Songs picker handles empty results, duplicates and failed saves', async () => {
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamsongs: [{ rr_jamsongid: 'song-1', rr_name: 'Test song', rr_artist: 'Band' },
      { rr_jamsongid: 'removed', rr_name: 'Removed', rr_artist: 'Band' }],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 'removed-entry', _rr_jamid_value: ids.jam, _rr_songid_value: 'removed', rr_isremoved: true }]
  });
  click(descendants(elements['jam-content'].children).find(node => node.textContent === 'Add song from All Songs'));
  const dialog = elements['jam-app'].children[0], nodes = descendants(dialog.children);
  const title = nodes.find(node => node.attrs?.['aria-label'] === 'Filter by title');
  const choices = nodes.find(node => node.attrs?.['aria-label'] === 'Select a song from All Songs');
  const add = nodes.find(node => node.textContent === 'Add selected song');
  const status = nodes.find(node => node.attrs?.role === 'status');
  title.value = 'no matches'; title.listeners.input();
  assert.equal(choices.disabled, true);
  assert.equal(add.disabled, true);
  assert.equal(choices.children[0].textContent, 'No matching songs');
  title.value = ''; title.listeners.input();
  choices.value = 'removed'; choices.listeners.change();
  await click(add);
  assert.equal(requests.length, 0);
  assert.match(status.textContent, /Restore this song/);
  choices.value = 'song-1'; choices.listeners.change();
  await click(add);
  assert.equal(requests.length, 1);
  assert.equal(dialog.open, true);
  assert.equal(choices.value, 'song-1');
  assert.equal(add.disabled, false);
  assert.match(status.textContent, /Request failed/);
  const guest = await render('/jam-edit/', '?jamId=jam-1', { rr_jamparticipants: [] });
  assert.ok(!descendants(guest.elements['jam-content'].children).some(node => node.textContent === 'Add song from All Songs'));
});

test('existing matches preserve the new-song draft and cannot be duplicated in the library', async () => {
  const { elements, requests } = await render('/all-songs/');
  click(descendants(elements['jam-content'].children).find(node => node.tag === 'a' && node.textContent === 'Add song'));
  const dialog = elements['jam-app'].children[0], nodes = descendants(dialog.children);
  const control = label => nodes.find(node => node.attrs?.['aria-label'] === label);
  const title = control('Song title'), artist = control('Artist'), link = control('Video URL');
  const duration = control('Minutes'), roles = control('Parts, comma separated'), matches = control('Matching songs');
  link.value = 'https://example.com/draft'; duration.value = '4'; roles.value = 'Mandolin';
  title.value = 'Test song'; artist.value = 'Test artist'; title.listeners.input();
  assert.equal(link.disabled, true);
  assert.equal(duration.disabled, true);
  assert.equal(roles.disabled, true);
  assert.ok(matches.children.some(option => option.value === 'song-1'));
  await nodes.find(node => node.tag === 'button' && node.textContent === 'Add song').listeners.click();
  assert.equal(requests.length, 0);
  assert.ok(nodes.some(node => node.attrs?.role === 'status' && /already in All songs/.test(node.textContent)));
  title.value = 'A different song'; title.listeners.input();
  assert.equal(link.disabled, false);
  assert.equal(link.value, 'https://example.com/draft');
  assert.equal(duration.value, '4');
  assert.equal(roles.value, 'Mandolin');
  nodes.find(node => node.tag === 'button' && node.textContent === 'Close').listeners.click();
  assert.equal(dialog.open, false);
  assert.equal(requests.length, 0);
});

test('successful add-song actions close the dialog and refresh the page', async () => {
  for (const [pathname, search] of [['/all-songs/', ''], ['/jam-edit/', '?jamId=jam-1']]) {
    const { elements, requests } = await render(pathname, search, {}, { commandSucceeds: true });
    click(descendants(elements['jam-content'].children).find(node => node.tag === 'a' && node.textContent === 'Add song'));
    const dialog = elements['jam-app'].children[0], nodes = descendants(dialog.children);
    nodes.find(node => node.attrs?.['aria-label'] === 'Song title').value = 'New song';
    await nodes.find(node => node.tag === 'button' && node.textContent === 'Add song').listeners.click();
    assert.equal(requests.length, 1);
    assert.equal(dialog.open, false);
    assert.equal(elements['jam-app'].children.length, 0);
    assert.ok(descendants(elements['jam-content'].children).some(node => node.tag === 'a' && node.textContent === 'Add song'));
  }
});

test('sidebar chat supports song-specific and general conversations', async () => {
  const messages = [
    { _rr_jamid_value: ids.jam, _rr_suggestionid_value: null, rr_playername: 'Alex', rr_message: 'General hello', createdon: '2026-12-01T12:00:00Z' },
    { _rr_jamid_value: ids.jam, _rr_suggestionid_value: 's1', rr_playername: 'Sam', rr_message: 'Song hello', createdon: '2026-12-01T13:00:00Z' }
  ];
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1', rr_notes: 'Original note' }],
    rr_jammessages: messages
  }, { commandSucceeds: true, onCommand(request, rows) {
    const payload = JSON.parse(request.rr_payload);
    if (request.rr_action === 'saveNote') rows.rr_jamsuggestions[0].rr_notes = payload.note;
    if (request.rr_action === 'postMessage') messages.push({
      _rr_jamid_value: payload.jamId, _rr_suggestionid_value: payload.suggestionId || null,
      rr_playername: 'You', rr_message: payload.message, createdon: '2026-12-01T14:00:00Z'
    });
  } });
  let nodes = descendants(elements['jam-content'].children);
  const table = nodes.find(node => node.className === 'library-table');
  assert.ok(descendants(table.children).some(node => node.textContent === 'Notes'));
  assert.ok(descendants(table.children).some(node => node.textContent === 'Original note'));
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Edit notes for Test song'));
  let dialog = elements['jam-app'].children[0];
  let controls = descendants(dialog.children);
  controls.find(node => node.attrs?.['aria-label'] === 'Song notes').value = 'Updated note';
  await click(controls.find(node => node.textContent === 'Save notes'));
  assert.deepEqual(JSON.parse(requests[0].rr_payload), {
    jamId: ids.jam, suggestionId: 's1', note: 'Updated note', expectedNote: 'Original note'
  });
  nodes = descendants(elements['jam-content'].children);
  assert.ok(nodes.some(node => node.textContent === 'Updated note'));

  const sidebar = nodes.find(node => node.className === 'jam-sidebar');
  assert.ok(descendants(sidebar.children[0].children).some(node => node.tag === 'h2' && node.textContent === 'Participants'));
  assert.equal(sidebar.children[1].className, 'chat-window');
  let chat = sidebar.children[1];
  controls = descendants(chat.children);
  assert.ok(controls.some(node => node.textContent === 'General hello'));
  assert.ok(controls.some(node => node.textContent === 'Song hello'));
  const filter = controls.find(node => node.attrs?.['aria-label'] === 'Chat messages to show');
  filter.value = 'general'; filter.listeners.change();
  controls = descendants(chat.children);
  assert.ok(controls.some(node => node.textContent === 'General hello'));
  assert.ok(!controls.some(node => node.textContent === 'Song hello'));
  controls.find(node => node.attrs?.['aria-label'] === 'Jam message').value = 'General reply';
  await click(controls.find(node => node.textContent === 'Send'));
  assert.equal(messages.at(-1)._rr_suggestionid_value, null);

  nodes = descendants(elements['jam-content'].children);
  chat = nodes.find(node => node.className === 'chat-window');
  assert.equal(descendants(chat.children).find(node => node.attrs?.['aria-label'] === 'Chat messages to show').value, 'general');
  assert.equal(descendants(chat.children).find(node => node.attrs?.['aria-label'] === 'Jam message').value, '');
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Open chat for Test song'));
  controls = descendants(chat.children);
  assert.ok(controls.some(node => node.textContent === 'Song hello'));
  assert.ok(!controls.some(node => node.textContent === 'General hello'));
  controls.find(node => node.attrs?.['aria-label'] === 'Song message').value = 'Song reply';
  await click(controls.find(node => node.textContent === 'Send'));
  assert.equal(messages.at(-1)._rr_suggestionid_value, 's1');
  nodes = descendants(elements['jam-content'].children);
  chat = nodes.find(node => node.className === 'chat-window');
  assert.equal(descendants(chat.children).find(node => node.attrs?.['aria-label'] === 'Chat messages to show').value, 'song:s1');
  assert.ok(descendants(chat.children).some(node => node.textContent === 'Song reply'));
});

test('notes are read-only for a tentative participant', async () => {
  const { elements } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamparticipants: [{ rr_playername: 'Player One', rr_participationstatus: 'Tentative', _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1', rr_notes: 'Shared note' }]
  });
  const nodes = descendants(elements['jam-content'].children);
  assert.ok(nodes.some(node => node.textContent === 'Shared note'));
  assert.ok(!nodes.some(node => node.attrs?.['aria-label'] === 'Edit notes for Test song'));
  const controls = descendants(nodes.find(node => node.className === 'chat-window').children);
  assert.equal(controls.find(node => node.attrs?.['aria-label'] === 'Jam message').disabled, false);
});

test('chat messages remain visible but the composer is hidden from nonparticipants and dropped-out users', async () => {
  for (const participants of [[], [{
    rr_playername: 'Player One', rr_participationstatus: 'DroppedOut',
    _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact
  }]]) {
    const { elements } = await render('/jam-edit/', '?jamId=jam-1', {
      rr_jamparticipants: participants,
      rr_jammessages: [{ _rr_jamid_value: ids.jam, rr_playername: 'Alex', rr_message: 'Welcome', createdon: '2026-12-01T12:00:00Z' }]
    });
    const nodes = descendants(elements['jam-content'].children);
    const chat = descendants(nodes.find(node => node.className === 'chat-window').children);
    assert.ok(chat.some(node => node.textContent === 'Welcome'));
    assert.ok(!chat.some(node => node.textContent === 'Send'));
    assert.ok(!chat.some(node => node.attrs?.['aria-label'] === 'Jam message'));
    assert.ok(chat.some(node => /Join the jam/.test(node.textContent || '')));
  }
});

test('song chat opens the participant tab on mobile and preserves drafts and failures', async () => {
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }]
  }, { mobile: true });
  let nodes = descendants(elements['jam-content'].children);
  const sidebar = nodes.find(node => node.id === 'jam-participants-panel');
  assert.equal(sidebar.hidden, true);
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Open chat for Test song'));
  assert.equal(sidebar.hidden, false);
  let chat = nodes.find(node => node.className === 'chat-window');
  let controls = descendants(chat.children);
  let input = controls.find(node => node.attrs?.['aria-label'] === 'Song message');
  assert.equal(input.focused, true);
  input.value = 'Keep this draft'; input.listeners.input();
  let filter = controls.find(node => node.attrs?.['aria-label'] === 'Chat messages to show');
  filter.value = 'general'; filter.listeners.change();
  controls = descendants(chat.children);
  filter = controls.find(node => node.attrs?.['aria-label'] === 'Chat messages to show');
  filter.value = 'song:s1'; filter.listeners.change();
  controls = descendants(chat.children);
  assert.equal(controls.find(node => node.attrs?.['aria-label'] === 'Song message').value, 'Keep this draft');
  await click(controls.find(node => node.textContent === 'Send'));
  assert.equal(requests[0].rr_action, 'postMessage');
  nodes = descendants(elements['jam-content'].children);
  chat = nodes.find(node => node.className === 'chat-window');
  controls = descendants(chat.children);
  assert.equal(controls.find(node => node.attrs?.['aria-label'] === 'Song message').value, 'Keep this draft');
  assert.ok(controls.some(node => node.attrs?.role === 'status' && /Request failed/.test(node.textContent)));
  assert.equal(nodes.find(node => node.id === 'jam-participants-panel').hidden, false);
});
