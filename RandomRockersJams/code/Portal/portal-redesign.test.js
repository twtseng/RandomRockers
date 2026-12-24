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
  const reads = [];
  const intervals = [];
  function element(tag) {
    const item = {
      tag, tagName: tag.toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, value: '', checked: false, scrollTop: 0,
      isConnected: Boolean(commandOptions.domConnected),
      get clientHeight() { return commandOptions.chatMetrics && this.className === 'chat-messages' ? 200 : 0; },
      get scrollHeight() { return commandOptions.chatMetrics && this.className === 'chat-messages' ? Math.max(500, this.children.length * 100) : 0; },
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; },
      contains(other) { return this === other || this.children.some(child => child.contains?.(other)); },
      cloneNode(deep) {
        const copy = element(tag);
        copy.className = this.className; copy.textContent = this.textContent; copy.attrs = { ...this.attrs }; copy.style = { ...this.style };
        if (deep) copy.children = this.children.map(child => child.cloneNode ? child.cloneNode(true) : { ...child });
        return copy;
      },
      querySelectorAll(selector) { return descendants(this.children).filter(child => child.tag === selector); },
      setAttribute(name, value) { this.attrs[name] = value; },
      getAttribute(name) { return this.attrs[name] ?? null; },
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
    if (tag === 'th') item.getBoundingClientRect = () => ({ width: 100 });
    if (tag === 'table') item.getBoundingClientRect = () => ({ width: 180 });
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
    rr_jamsonglinks: [], rr_jamlinks: [],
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
      listeners: {},
      addEventListener(name, callback) { this.listeners[name] = callback; },
      removeEventListener(name, callback) { if (this.listeners[name] === callback) delete this.listeners[name]; },
      getElementById: id => elements[id],
      querySelector: selector => selector === 'dialog[open]' ? elements['jam-app'].children.find(child => child.tag === 'dialog' && child.open) || null :
        selector === '.jam-app .participation-menu:not([hidden]), .jam-app .table-menu:not([hidden]), .jam-app details[open]' ?
          descendants(elements['jam-content'].children).find(child => (['participation-menu', 'table-menu'].includes(child.className) && child.hidden === false) || (child.tag === 'details' && child.open)) || null :
        commandOptions.headerNav && selector === '.rr-header-nav' ? {} : null,
      createElement: element,
      createTextNode: text => ({ textContent: text })
    },
    window: {
      location: { pathname, search },
      localStorage: commandOptions.localStorage,
      confirm: commandOptions.confirm || (() => true),
      matchMedia: () => media,
      jamPreviewFeatures: commandOptions.previewFeatures,
      shell: { getTokenDeferred: () => ({
        done(callback) { callback('test-csrf'); return this; },
        fail() { return this; }
      }) }
    },
    Date: commandOptions.now == null && !commandOptions.clock && !commandOptions.dateParseOverride ? Date : class extends Date {
      static now() { return commandOptions.clock ? commandOptions.clock.now : commandOptions.now == null ? Date.now() : commandOptions.now; }
      static parse(value) { return commandOptions.dateParseOverride ? new Date(new Date(value).getTime() + 8 * 60 * 60 * 1000) : Date.parse(value); }
    }, setTimeout, clearTimeout, clearInterval,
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
      const params = new URL(url, 'https://example.test').searchParams, table = params.get('table'), jamId = params.get('jamId');
      reads.push({ table, jamId });
      if (commandOptions.onRead) await commandOptions.onRead(table, jamId);
      let value = rows[table] || [];
      if (jamId) {
        const same = (left, right) => String(left || '').toLowerCase() === String(right || '').toLowerCase();
        const suggestions = rows.rr_jamsuggestions.filter(row => same(row._rr_jamid_value, jamId));
        const slots = rows.rr_jamslots.filter(row => suggestions.some(item => same(item.rr_jamsuggestionid, row._rr_suggestionid_value)));
        const plays = rows.rr_jamplaies.filter(row => same(row._rr_jamid_value, jamId));
        if (table === 'rr_jams') value = value.filter(row => same(row.rr_jamid, jamId));
        else if (['rr_jamlinks', 'rr_jamparticipants', 'rr_jamsuggestions', 'rr_jammessages', 'rr_jamplaies'].includes(table))
          value = value.filter(row => same(row._rr_jamid_value, jamId));
        else if (table === 'rr_jamslots') value = slots;
        else if (table === 'rr_jamvolunteers') value = value.filter(row => slots.some(slot => same(slot.rr_jamslotid, row._rr_slotid_value)));
        else if (table === 'rr_jamplayplayers') value = value.filter(row => plays.some(play => same(play.rr_jamplayid, row._rr_playid_value)));
      }
      return {
        ok: true,
        json: async () => ({ success: true, data: JSON.stringify({ value, scope: commandOptions.omitScope?.() && jamId ? '' : jamId || '' }) })
      };
    }
  };
  vm.runInNewContext(recommendations, context);
  vm.runInNewContext(script, context);
  return new Promise(resolve => setTimeout(() => resolve({ elements, created, requests, reads, media, intervals, rows, document: context.document }), 30));
}

function descendants(items) {
  return items.flatMap(item => [item, ...descendants(item.children || [])]);
}
function click(node) { return node.listeners.click({ preventDefault() {} }); }
const songTime = value => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value));
async function enter(input, overrides = {}) {
  let prevented = false;
  await input.listeners.keydown({ key: 'Enter', ...overrides, preventDefault() { prevented = true; } });
  return prevented;
}

test('song tables display duration and multiple safe links, and library columns sort', async () => {
  const setup = {
    rr_jamsongs: [
      { rr_jamsongid: 'song-1', rr_name: 'First', rr_durmins: 12.25 },
      { rr_jamsongid: 'song-2', rr_name: 'Second', rr_durmins: 3 }
    ],
    rr_jamsonglinks: [
      { rr_jamsonglinkid: 'l1', rr_name: 'Video', rr_url: 'https://example.test/video', _rr_songid_value: 'song-1' },
      { rr_jamsonglinkid: 'l2', rr_name: 'Chords', rr_url: 'https://example.test/chords', _rr_songid_value: 'song-1' },
      { rr_jamsonglinkid: 'bad', rr_name: 'Unsafe', rr_url: 'javascript:alert(1)', _rr_songid_value: 'song-1' }
    ],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }]
  };
  for (const [pathname, search] of [['/all-songs/', ''], ['/jam-edit/', '?jamId=jam-1']]) {
    const state = await render(pathname, search, setup), nodes = () => descendants(state.elements['jam-content'].children);
    const anchors = nodes().filter(item => item.tag === 'a' && ['Video', 'Chords', 'Unsafe'].includes(item.textContent));
    assert.deepEqual(anchors.map(item => item.textContent), ['Chords', 'Video']);
    assert.ok(anchors.every(item => item.target === '_blank' && item.rel === 'noopener noreferrer'));
    const table = nodes().find(item => item.tag === 'table' && item.className === 'library-table');
    const rows = table.children.find(item => item.tag === 'tbody').children;
    assert.equal(rows[0].children[pathname === '/all-songs/' ? 3 : 4].textContent, '12:15');
    if (pathname === '/all-songs/') {
      const headings = table.children.find(item => item.tag === 'thead').children[0].children;
      click(headings.find(item => item.children[0].textContent === 'Duration').children[0]);
      assert.equal(table.children.find(item => item.tag === 'tbody').children[0].children[1].textContent, 'Second');
    }
  }
});

test('all song tables display library duration as minutes and seconds', async () => {
  const songs = [
    { rr_jamsongid: 's0', rr_name: 'Zero', rr_durmins: 0 },
    { rr_jamsongid: 's1', rr_name: 'Seconds', rr_durmins: 0.5 },
    { rr_jamsongid: 's2', rr_name: 'Rounded', rr_durmins: 1.99 },
    { rr_jamsongid: 's3', rr_name: 'Unknown' }
  ];
  const suggestions = songs.map((song, i) => ({ rr_jamsuggestionid: 'x' + i, _rr_jamid_value: ids.jam,
    _rr_songid_value: song.rr_jamsongid, rr_isremoved: i === 2 }));
  for (const [pathname, search] of [['/all-songs/', ''], ['/jam-edit/', '?jamId=jam-1']]) {
    const state = await render(pathname, search, { rr_jamsongs: songs, rr_jamsuggestions: suggestions });
    const tables = descendants(state.elements['jam-content'].children).filter(item => item.tag === 'table' && item.className === 'library-table');
    const values = tables.flatMap(table => {
      const headings = table.children.find(item => item.tag === 'thead').children[0].children.map(item => item.textContent);
      const column = headings.findIndex(name => name === 'Duration' || name === 'Original Duration'); assert.ok(column >= 0);
      return table.children.find(item => item.tag === 'tbody').children.map(row => row.children[column].textContent);
    });
    assert.ok(values.includes('00:00') && values.includes('00:30') && values.includes('01:59') && values.includes('—'));
  }
});

test('set list estimates use 24-hour local time across midnight', async () => {
  const start = new Date(2027, 0, 1, 23, 59, 45).toISOString();
  const state = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Jam', rr_plannedstart: start }],
    rr_jamsongs: [{ rr_jamsongid: 's1', rr_name: 'First', rr_durmins: 2 }, { rr_jamsongid: 's2', rr_name: 'Second' }],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 'x1', rr_playorder: 1, _rr_jamid_value: ids.jam, _rr_songid_value: 's1' },
      { rr_jamsuggestionid: 'x2', rr_playorder: 2, _rr_jamid_value: ids.jam, _rr_songid_value: 's2' }]
  });
  const table = descendants(state.elements['jam-content'].children).find(item => item.tag === 'table' && item.className === 'library-table');
  const rows = table.children.find(item => item.tag === 'tbody').children;
  assert.deepEqual(rows.map(row => row.children[1].textContent), ['23:59', '00:01']);
});

test('set list estimates use planned or live timing, order, and a five-minute default', async () => {
  const start = Date.parse('2027-01-01T10:00:00Z');
  const songs = [
    { rr_jamsongid: 'song-a', rr_name: 'A', rr_durmins: 2 },
    { rr_jamsongid: 'song-b', rr_name: 'B' },
    { rr_jamsongid: 'song-c', rr_name: 'C', rr_durmins: 3 }
  ];
  const suggestions = songs.map((song, i) => ({ rr_jamsuggestionid: 's' + i, rr_playorder: i + 1,
    _rr_jamid_value: ids.jam, _rr_songid_value: song.rr_jamsongid }));
  const setup = { rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Jam', rr_plannedstart: new Date(start).toISOString() }],
    rr_jamsongs: songs, rr_jamsuggestions: suggestions };
  function cells(state) {
    const table = descendants(state.elements['jam-content'].children).find(item => item.tag === 'table' && item.className === 'library-table');
    const headers = table.children.find(item => item.tag === 'thead').children[0].children.map(item => item.textContent);
    const index = headers.findIndex(item => item === 'EstStart' || item === 'Start time');
    return table.children.find(item => item.tag === 'tbody').children.map(row => ({
      name: row.children.find(item => item.tag === 'th').textContent,
      cell: row.children[index]
    }));
  }
  const pending = await render('/jam-edit/', '?jamId=jam-1', setup);
  let list = cells(pending);
  assert.deepEqual(list.map(item => item.cell.textContent), [start, start + 120000, start + 420000].map(songTime));
  const numeric = await render('/jam-edit/', '?jamId=jam-1', { ...setup, rr_jams: [{ ...setup.rr_jams[0], rr_plannedstart: start }] });
  assert.deepEqual(cells(numeric).map(item => item.cell.textContent), [start, start + 120000, start + 420000].map(songTime));
  suggestions[1].rr_playorder = 3; suggestions[2].rr_playorder = 2;
  const reordered = await render('/jam-edit/', '?jamId=jam-1', setup);
  assert.deepEqual(cells(reordered).map(item => item.name), ['A', 'C', 'B']);
  assert.deepEqual(cells(reordered).map(item => item.cell.textContent), [start, start + 120000, start + 300000].map(songTime));
  suggestions[1].rr_playorder = 2; suggestions[2].rr_playorder = 3;
  const current = await render('/jam-edit/', '?jamId=jam-1', { ...setup,
    rr_jams: [{ ...setup.rr_jams[0], rr_startedat: new Date(start).toISOString() }],
    rr_jamplaies: [{ rr_jamplayid: 'live', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 's0', rr_startedat: new Date(start).toISOString() }]
  }, { now: start + 60000 });
  list = cells(current);
  const byName = name => list.find(item => item.name.includes(name)).cell;
  assert.equal(byName('A').children[0].textContent, songTime(start));
  assert.equal(byName('B').children[0].textContent, songTime(start + 120000) + ' (est)');
  assert.equal(byName('B').children[0].className, 'estimated-start');
  assert.equal(byName('C').children[0].textContent, songTime(start + 420000) + ' (est)');
  const overdue = await render('/jam-edit/', '?jamId=jam-1', { ...setup,
    rr_jams: [{ ...setup.rr_jams[0], rr_startedat: new Date(start).toISOString() }],
    rr_jamplaies: [{ rr_jamplayid: 'live', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 's0', rr_startedat: new Date(start).toISOString() }]
  }, { now: start + 600000 });
  assert.equal(cells(overdue).find(item => item.name.includes('B')).cell.children[0].textContent, songTime(start + 600000) + ' (est)');
  const between = await render('/jam-edit/', '?jamId=jam-1', { ...setup,
    rr_jams: [{ ...setup.rr_jams[0], rr_startedat: new Date(start).toISOString() }],
    rr_jamplaies: [{ rr_jamplayid: 'done', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 's0',
      rr_startedat: new Date(start).toISOString(), rr_endedat: new Date(start + 120000).toISOString() }]
  }, { now: start + 300000 });
  assert.equal(cells(between).find(item => item.name.includes('B')).cell.children[0].textContent, songTime(start + 300000) + ' (est)');
  const finished = await render('/jam-edit/', '?jamId=jam-1', { ...setup,
    rr_jams: [{ ...setup.rr_jams[0], rr_startedat: new Date(start).toISOString(), rr_jamstatus: 'Ended' }]
  }, { now: start + 300000 });
  assert.ok(cells(finished).every(item => item.cell.children[0].textContent === '—'));
  const unscheduled = await render('/jam-edit/', '?jamId=jam-1', { ...setup, rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Jam' }] });
  assert.ok(cells(unscheduled).every(item => item.cell.textContent === '—'));
});

test('song details add, edit and remove links without losing a duration draft', async () => {
  const state = await render('/all-songs/', '', {}, { commandSucceeds: true, onCommand(request, rows) {
    const payload = JSON.parse(request.rr_payload);
    if (request.rr_action === 'addSongLink') rows.rr_jamsonglinks.push({ rr_jamsonglinkid: 'new-link', rr_name: payload.text, rr_url: payload.url, _rr_songid_value: payload.songId });
    if (request.rr_action === 'editSongLink') Object.assign(rows.rr_jamsonglinks[0], { rr_name: payload.text, rr_url: payload.url });
    if (request.rr_action === 'deleteSongLink') rows.rr_jamsonglinks.splice(0, 1);
  } });
  click(descendants(state.elements['jam-content'].children).find(item => item.attrs?.['aria-label'] === 'Edit details for Test song'));
  const editor = state.elements['jam-app'].children[0], nodes = () => descendants(editor.children);
  nodes().find(item => item.attrs?.['aria-label'] === 'Minutes').value = '4.5';
  nodes().find(item => item.attrs?.['aria-label'] === 'Link text').value = 'Lyrics';
  nodes().find(item => item.attrs?.['aria-label'] === 'Link URL').value = 'https://example.test/lyrics';
  await click(nodes().find(item => item.textContent === 'Add link'));
  assert.equal(state.requests[0].rr_action, 'addSongLink');
  assert.equal(nodes().find(item => item.attrs?.['aria-label'] === 'Minutes').value, '4.5');
  click(nodes().find(item => item.attrs?.['aria-label'] === 'Edit link Lyrics'));
  nodes().find(item => item.attrs?.['aria-label'] === 'Edit link text').value = 'Words';
  await click(nodes().find(item => item.textContent === 'Save link'));
  assert.deepEqual(JSON.parse(state.requests[1].rr_payload), { linkId: 'new-link', text: 'Words', url: 'https://example.test/lyrics', expectedText: 'Lyrics', expectedUrl: 'https://example.test/lyrics' });
  click(nodes().find(item => item.attrs?.['aria-label'] === 'Remove link Words'));
  const confirmation = state.elements['jam-app'].children.find(item => item !== editor && item.tag === 'dialog');
  await click(descendants(confirmation.children).find(item => item.tag === 'button' && item.textContent === 'Remove link'));
  assert.equal(state.requests[2].rr_action, 'deleteSongLink');
  assert.ok(nodes().some(item => item.textContent === 'No links.'));
  assert.equal(nodes().find(item => item.attrs?.['aria-label'] === 'Minutes').value, '4.5');
});

test('jam descriptions and safe named links appear in the list and details for signed-in viewers', async () => {
  const setup = { rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Weekly jam', rr_description: 'Bring amps\nDoors at six' }],
    rr_jamlinks: [
      { rr_jamlinkid: 'video', _rr_jamid_value: ids.jam, rr_name: 'Recording', rr_url: 'https://example.test/video' },
      { rr_jamlinkid: 'docs', _rr_jamid_value: ids.jam, rr_name: 'Documents', rr_url: 'https://example.test/docs' },
      { rr_jamlinkid: 'unsafe', _rr_jamid_value: ids.jam, rr_name: 'Unsafe', rr_url: 'javascript:alert(1)' },
      { rr_jamlinkid: 'other', _rr_jamid_value: 'another-jam', rr_name: 'Other jam', rr_url: 'https://example.test/other' }
    ] };
  for (const [pathname, search] of [['/', ''], ['/jam-edit/', '?jamId=jam-1']]) {
    const { elements } = await render(pathname, search, setup, { webRoles: '' });
    const nodes = descendants(elements['jam-content'].children);
    assert.ok(nodes.some(node => node.textContent === 'Bring amps\nDoors at six'));
    const links = nodes.filter(node => node.tag === 'a' && ['Recording', 'Documents'].includes(node.textContent));
    assert.equal(links.length, 2);
    assert.ok(links.every(link => link.target === '_blank' && link.rel === 'noopener noreferrer'));
    assert.ok(!nodes.some(node => node.textContent === 'Unsafe' || node.textContent === 'Other jam' || /Manage links/.test(node.textContent || '')));
  }
});

test('jam admins add, edit and remove links from both pages without changing the description', async () => {
  for (const [pathname, search] of [['/', ''], ['/jam-edit/', '?jamId=jam-1']]) {
    const state = await render(pathname, search, {
      rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Weekly jam', rr_description: 'Keep this description' }],
      rr_jamparticipants: [{ _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact, rr_isjamadmin: true }]
    }, { commandSucceeds: true, onCommand(request, rows) {
      const payload = JSON.parse(request.rr_payload);
      if (request.rr_action === 'addJamLink') rows.rr_jamlinks.push({ rr_jamlinkid: 'new-link', rr_name: payload.text, rr_url: payload.url, _rr_jamid_value: payload.jamId });
      if (request.rr_action === 'editJamLink') Object.assign(rows.rr_jamlinks[0], { rr_name: payload.text, rr_url: payload.url });
      if (request.rr_action === 'deleteJamLink') rows.rr_jamlinks.splice(0, 1);
    } });
    click(descendants(state.elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Manage links for Weekly jam'));
    const dialog = state.elements['jam-app'].children[0], nodes = () => descendants(dialog.children);
    const text = nodes().find(node => node.attrs?.['aria-label'] === 'Jam link text');
    const url = nodes().find(node => node.attrs?.['aria-label'] === 'Jam link URL');
    text.value = 'Video'; url.value = 'javascript:alert(1)';
    await click(nodes().find(node => node.textContent === 'Add link'));
    assert.equal(state.requests.length, 0);
    url.value = 'https://example.test/video';
    await click(nodes().find(node => node.textContent === 'Add link'));
    assert.equal(state.requests[0].rr_action, 'addJamLink');
    click(nodes().find(node => node.textContent === 'Edit'));
    text.value = 'Recording';
    await click(nodes().find(node => node.textContent === 'Save link'));
    assert.deepEqual(JSON.parse(state.requests[1].rr_payload), { jamId: ids.jam, linkId: 'new-link', text: 'Recording',
      url: 'https://example.test/video', expectedText: 'Video', expectedUrl: 'https://example.test/video' });
    await click(nodes().find(node => node.textContent === 'Remove'));
    assert.equal(state.requests[2].rr_action, 'deleteJamLink');
    assert.ok(nodes().some(node => node.textContent === 'No jam links yet.'));
    assert.equal(state.rows.rr_jams[0].rr_description, 'Keep this description');
  }
});

test('failed jam link saves preserve the draft and ordinary participants cannot manage links', async () => {
  const state = await render('/jam-edit/', '?jamId=jam-1', {}, { globalAdmin: true });
  click(descendants(state.elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Manage links for Weekly jam'));
  const dialog = state.elements['jam-app'].children[0], nodes = () => descendants(dialog.children);
  const text = nodes().find(node => node.attrs?.['aria-label'] === 'Jam link text'); text.value = 'Draft';
  nodes().find(node => node.attrs?.['aria-label'] === 'Jam link URL').value = 'https://example.test/draft';
  await click(nodes().find(node => node.textContent === 'Add link'));
  assert.equal(dialog.open, true); assert.equal(text.value, 'Draft'); assert.equal(text.disabled, false);
  assert.ok(nodes().some(node => node.attrs?.role === 'status' && /Request failed/.test(node.textContent)));
  const ordinary = await render('/jam-edit/', '?jamId=jam-1');
  assert.ok(!descendants(ordinary.elements['jam-content'].children).some(node => /Manage links/.test(node.textContent || '')));
});

test('Went attendance is counted and completed jam admins retain editing, notes and chat', async () => {
  const setup = { rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Completed jam', rr_jamstatus: 'Ended', rr_startedat: '2026-12-23T12:00:00Z' }],
    rr_jamparticipants: [
      { rr_jamparticipantid: 'admin', _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact, rr_isjamadmin: true, rr_participationstatus: 'Went' },
      { rr_jamparticipantid: 'other', _rr_jamid_value: ids.jam, _rr_contactid_value: 'other', rr_playername: 'Other', rr_participationstatus: 'Went' },
      { rr_jamparticipantid: 'maybe', _rr_jamid_value: ids.jam, _rr_contactid_value: 'maybe', rr_participationstatus: 'Tentative' }
    ], rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }] };
  const state = await render('/jam-edit/', '?jamId=jam-1', setup);
  const nodes = () => descendants(state.elements['jam-content'].children);
  assert.ok(nodes().some(node => node.attrs?.['aria-label'] === 'Manage links for Completed jam'));
  const summary = nodes().find(node => node.className === 'participant-summary');
  assert.deepEqual(summary.children.map(node => node.children.map(child => child.textContent)), [['2', 'Went'], ['1', 'Tentative'], ['0', 'Dropped out']]);
  const trigger = nodes().find(node => node.className === 'participation-trigger');
  assert.equal(trigger.attrs['aria-label'], 'Participation status: Went'); assert.equal(trigger.disabled, true);
  assert.equal(nodes().find(node => node.attrs?.['aria-label'] === 'Jam message').disabled, false);
  click(nodes().find(node => node.attrs?.['aria-label'] === 'Change participation status for Other'));
  const choices = descendants(state.elements['jam-app'].children).find(node => node.attrs?.['aria-label'] === 'Participation status for Other');
  assert.deepEqual(choices.children.map(node => node.value), ['Went', 'Tentative', 'DroppedOut']);
  state.elements['jam-app'].children[0].close();
  click(nodes().find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
  assert.equal(descendants(state.elements['jam-app'].children).find(node => node.attrs?.['aria-label'] === 'Song notes').disabled, false);
  const list = await render('/', '', setup);
  const table = descendants(list.elements['jam-content'].children).find(node => node.tag === 'table');
  const headers = table.children[0].children[0].children.map(node => node.children[0].textContent);
  assert.equal(table.children[1].children[0].children[headers.indexOf('Went')].textContent, '2');
});

test('All songs shows the total and updates the count when filtering', async () => {
  const { elements } = await render('/all-songs/', '', { rr_jamsongs: [
    { rr_jamsongid: 's1', rr_name: 'Open Road', rr_artist: 'Band' },
    { rr_jamsongid: 's2', rr_name: 'Open Sky', rr_artist: 'Other' },
    { rr_jamsongid: 's3', rr_name: 'Night', rr_artist: 'Band' }
  ] });
  const nodes = descendants(elements['jam-content'].children);
  const count = nodes.find(node => node.className === 'song-count');
  const search = nodes.find(node => node.attrs?.['aria-label'] === 'Filter song library');
  assert.equal(count.textContent, '3 songs');
  assert.equal(count.attrs['aria-live'], 'polite');
  search.value = 'OPEN'; search.listeners.input();
  assert.equal(count.textContent, '2 of 3 songs');
  search.value = 'night'; search.listeners.input();
  assert.equal(count.textContent, '1 of 3 songs');
  search.value = 'missing'; search.listeners.input();
  assert.equal(count.textContent, '0 of 3 songs');
  search.value = ''; search.listeners.input();
  assert.equal(count.textContent, '3 songs');
  const empty = await render('/all-songs/', '', { rr_jamsongs: [] });
  assert.equal(descendants(empty.elements['jam-content'].children).find(node => node.className === 'song-count').textContent, '0 songs');
});

test('only site administrators can manage other players for a song part', async () => {
  const setup = { rr_jamknowledges: [{ rr_name: 'Existing', _rr_contactid_value: 'existing', _rr_songroleid_value: ids.role }] };
  const ordinary = await render('/all-songs/', '', setup);
  assert.ok(!descendants(ordinary.elements['jam-content'].children).some(node => node.textContent === 'Edit players'));
  const state = await render('/all-songs/', '', setup, {
    globalAdmin: true, commandSucceeds: true,
    commandResult: request => request.rr_action === 'searchSongPlayers' ? { people: [{ id: 'existing', name: 'Existing' }, { id: 'new', name: 'New Player' }] } : { saved: true },
    onCommand: (request, rows) => {
      if (request.rr_action !== 'setPlayerKnowledge') return;
      const payload = JSON.parse(request.rr_payload);
      rows.rr_jamknowledges = rows.rr_jamknowledges.filter(item => item._rr_contactid_value !== payload.contactId);
      if (payload.known) rows.rr_jamknowledges.push({ rr_name: 'New Player', _rr_contactid_value: payload.contactId, _rr_songroleid_value: payload.songRoleId });
    }
  });
  click(descendants(state.elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Edit players for Test song: Guitar'));
  await new Promise(resolve => setTimeout(resolve, 10));
  const dialog = state.elements['jam-app'].children[0];
  const nodes = () => descendants(dialog.children);
  assert.equal(nodes().find(node => node.attrs?.['aria-label'] === 'Add Existing to Guitar').disabled, true);
  await click(nodes().find(node => node.attrs?.['aria-label'] === 'Add New Player to Guitar'));
  let request = state.requests.find(item => item.rr_action === 'setPlayerKnowledge');
  assert.deepEqual(JSON.parse(request.rr_payload), { songRoleId: ids.role, contactId: 'new', known: true });
  assert.ok(nodes().some(node => node.attrs?.['aria-label'] === 'Remove New Player from Guitar'));
  await click(nodes().find(node => node.attrs?.['aria-label'] === 'Remove Existing from Guitar'));
  request = state.requests.filter(item => item.rr_action === 'setPlayerKnowledge').at(-1);
  assert.deepEqual(JSON.parse(request.rr_payload), { songRoleId: ids.role, contactId: 'existing', known: false });
  assert.ok(!nodes().some(node => node.attrs?.['aria-label'] === 'Remove Existing from Guitar'));
  const failing = await render('/all-songs/', '', setup, {
    globalAdmin: true, commandSucceeds: true,
    commandResult: () => ({ people: [] }),
    onCommand: request => { if (request.rr_action === 'setPlayerKnowledge') throw new Error('Save failed'); }
  });
  click(descendants(failing.elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Edit players for Test song: Guitar'));
  const failingDialog = failing.elements['jam-app'].children[0];
  await click(descendants(failingDialog.children).find(node => node.attrs?.['aria-label'] === 'Remove Existing from Guitar'));
  assert.equal(failingDialog.open, true);
  assert.equal(descendants(failingDialog.children).find(node => node.attrs?.['aria-label'] === 'Remove Existing from Guitar').disabled, false);
  assert.ok(descendants(failingDialog.children).some(node => /Save failed/.test(node.textContent || '')));
});

test('All Songs sorts headers and can show everyone who knows each part', async () => {
  const { elements } = await render('/all-songs/', '', {
    rr_jamsongs: [
      { rr_jamsongid: 's1', rr_name: 'Alpha', rr_artist: 'Z Band' },
      { rr_jamsongid: 's2', rr_name: 'Beta', rr_artist: 'A Band' }
    ],
    rr_jamsongroles: [
      { rr_jamsongroleid: 'r1', rr_role: 'Vocal', _rr_songid_value: 's1' },
      { rr_jamsongroleid: 'r2', rr_role: 'Vocal', _rr_songid_value: 's2' }
    ],
    rr_jamknowledges: [
      { rr_name: 'Zoe', _rr_contactid_value: ids.contact, _rr_songroleid_value: 'r1' },
      { rr_name: 'alice', _rr_contactid_value: 'alice', _rr_songroleid_value: 'r1' },
      { rr_name: 'Alex', _rr_contactid_value: 'other', _rr_songroleid_value: 'r2' }
    ]
  });
  const nodes = () => descendants(elements['jam-content'].children);
  const table = () => nodes().find(item => item.tag === 'table' && item.className === 'library-table');
  const headings = () => table().children.find(item => item.tag === 'thead').children[0].children;
  const names = () => table().children.find(item => item.tag === 'tbody').children.map(row => row.children[1].textContent);
  const sort = column => click(headings().find(th => th.children[0].textContent === column).children[0]);
  assert.deepEqual(names(), ['Alpha', 'Beta']);
  assert.ok(!nodes().some(item => item.textContent === 'Alex' || item.textContent === 'Zoe'));
  const toggle = nodes().find(item => item.attrs?.['aria-label'] === 'Show everyone who can play');
  toggle.checked = true; toggle.listeners.change();
  assert.ok(nodes().some(item => item.textContent === 'Alex'));
  assert.ok(nodes().some(item => item.textContent === 'Zoe'));
  const players = nodes().find(item => item.attrs?.['aria-label'] === 'Vocal players for Alpha');
  assert.equal(players.tag, 'ul');
  assert.deepEqual(players.children.map(item => item.textContent), ['alice', 'Zoe']);
  sort('Artist'); assert.deepEqual(names(), ['Beta', 'Alpha']);
  sort('Artist'); assert.deepEqual(names(), ['Alpha', 'Beta']);
  sort('Vocal'); assert.deepEqual(names(), ['Beta', 'Alpha']);
  assert.equal(headings().find(th => th.children[0].textContent === 'Vocal').attrs['aria-sort'], 'ascending');
  toggle.checked = false; toggle.listeners.change();
  assert.ok(!nodes().some(item => item.textContent === 'Alex' || item.textContent === 'Zoe'));
  const search = nodes().find(item => item.attrs?.['aria-label'] === 'Filter song library');
  search.value = 'alpha'; search.listeners.input(); assert.deepEqual(names(), ['Alpha']);
});

test('only site administrators see the permanent song deletion action', async () => {
  const nonAdmin = await render('/all-songs/', '', {
    rr_jamparticipants: [{ rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }]
  });
  assert.ok(!descendants(nonAdmin.elements['jam-content'].children).some(item => item.attrs?.['aria-label'] === 'Delete Test song'));
  const admin = await render('/all-songs/', '', {}, { globalAdmin: true, commandSucceeds: true });
  const remove = descendants(admin.elements['jam-content'].children).find(item => item.attrs?.['aria-label'] === 'Delete Test song');
  assert.equal(remove.tag, 'button');
  click(remove);
  const dialog = admin.elements['jam-app'].children[0], nodes = descendants(dialog.children);
  assert.ok(nodes.some(item => /play history/.test(item.textContent || '') && /cannot be undone/.test(item.textContent || '')));
  await click(nodes.find(item => item.tag === 'button' && item.textContent === 'Delete song'));
  assert.equal(admin.requests[0].rr_action, 'deleteSong');
  assert.deepEqual(JSON.parse(admin.requests[0].rr_payload), { songId: 'song-1' });
  assert.equal(dialog.open, false);
});

test('automatic refresh picks up other users changes without interrupting editing', async () => {
  const clock = { now: Date.now() };
  const { elements, intervals, rows, document } = await render('/', '', {}, { globalAdmin: true, clock });
  const poll = intervals.find(interval => interval.delay === 5000);
  assert.ok(poll);
  rows.rr_jams[0].rr_name = 'Changed by another user';
  clock.now += 30000;
  await poll.callback();
  assert.ok(descendants(elements['jam-content'].children).some(node => node.textContent === 'Changed by another user'));
  click(descendants(elements['jam-content'].children).find(node => node.textContent === 'Add jam'));
  const dialog = elements['jam-app'].children[0];
  const name = descendants(dialog.children).find(node => node.attrs?.['aria-label'] === 'Jam name'); name.value = 'Draft';
  rows.rr_jams[0].rr_name = 'Another update';
  clock.now += 30000;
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

test('active jam polls only scoped records while the library reconciles every 30 seconds', async () => {
  const clock = { now: Date.now() };
  const state = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
    rr_jamslots: [{ rr_jamslotid: 'slot', rr_role: 'Guitar', _rr_suggestionid_value: 's1' }]
  }, { clock, mobile: true });
  const nodes = () => descendants(state.elements['jam-content'].children);
  const poll = state.intervals.find(interval => interval.delay === 5000);
  state.reads.length = 0;
  state.rows.rr_jamparticipants.push({ rr_playername: 'New player', _rr_jamid_value: ids.jam, _rr_contactid_value: 'new' });
  state.rows.rr_jamparticipants.push({ rr_playername: 'Other jam player', _rr_jamid_value: 'jam-2', _rr_contactid_value: 'other' });
  state.rows.rr_jamsongs[0].rr_artist = 'Changed artist';
  clock.now += 5000; await poll.callback();
  assert.ok(nodes().some(node => node.textContent === 'New player'));
  assert.ok(!nodes().some(node => node.textContent === 'Other jam player'));
  assert.ok(!nodes().some(node => /Changed artist/.test(node.textContent || '')));
  assert.equal(state.reads.length, 9);
  assert.ok(state.reads.every(read => read.jamId === ids.jam));
  assert.ok(!state.reads.some(read => ['rr_jamsongs', 'rr_jamsongroles', 'rr_jamknowledges', 'rr_jamsonglinks'].includes(read.table)));
  state.reads.length = 0; clock.now += 25000; await poll.callback();
  assert.ok(nodes().some(node => /Changed artist/.test(node.textContent || '')));
  assert.equal(state.reads.length, 13);
  assert.ok(state.reads.every(read => !read.jamId));
});

test('an active jam referring to a new library song triggers immediate full reconciliation', async () => {
  const clock = { now: Date.now() };
  const state = await render('/jam-edit/', '?jamId=jam-1', {}, { clock, mobile: true });
  state.rows.rr_jamsongs.push({ rr_jamsongid: 'song-new', rr_name: 'New song' });
  state.rows.rr_jamsuggestions.push({ rr_jamsuggestionid: 's-new', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-new' });
  state.reads.length = 0; clock.now += 5000;
  await state.intervals.find(interval => interval.delay === 5000).callback();
  assert.ok(descendants(state.elements['jam-content'].children).some(node => node.textContent === 'New song'));
  assert.equal(state.reads.filter(read => read.table === 'rr_jamsongs' && !read.jamId).length, 1);
});

test('a missing library song triggers at most one extra reconciliation until it changes', async () => {
  const clock = { now: Date.now() };
  const state = await render('/jam-edit/', '?jamId=jam-1', {}, { clock });
  state.rows.rr_jamsuggestions.push({ rr_jamsuggestionid: 's-missing', _rr_jamid_value: ids.jam, _rr_songid_value: 'missing' });
  const poll = state.intervals.find(interval => interval.delay === 5000);
  state.reads.length = 0; clock.now += 5000; await poll.callback();
  assert.equal(state.reads.filter(read => read.table === 'rr_jamsongs').length, 1);
  state.reads.length = 0; clock.now += 5000; await poll.callback();
  assert.equal(state.reads.filter(read => read.table === 'rr_jamsongs').length, 0);
});

test('scoped refresh rejects an older server that ignores the jam filter and retries safely', async () => {
  const clock = { now: Date.now() }; let outdated = true;
  const state = await render('/jam-edit/', '?jamId=jam-1', {}, { clock, omitScope: () => outdated });
  state.rows.rr_jams[0].rr_name = 'Later update'; clock.now += 5000;
  const poll = state.intervals.find(interval => interval.delay === 5000);
  await poll.callback();
  assert.match(state.elements['jam-message'].textContent, /Automatic refresh failed/);
  assert.ok(!descendants(state.elements['jam-content'].children).some(node => node.textContent === 'Later update'));
  outdated = false; clock.now += 5000; await poll.callback();
  assert.ok(descendants(state.elements['jam-content'].children).some(node => node.textContent === 'Later update'));
});

test('scoped refresh removes stale slots and volunteers when a song is removed', async () => {
  const clock = { now: Date.now() };
  const state = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
    rr_jamslots: [{ rr_jamslotid: 'slot', rr_role: 'Guitar', _rr_suggestionid_value: 's1', _rr_selectedvolunteerid_value: 'v1' }],
    rr_jamvolunteers: [{ rr_jamvolunteerid: 'v1', rr_playername: 'Selected player', _rr_slotid_value: 'slot', _rr_contactid_value: 'other' }]
  }, { clock, mobile: true });
  const nodes = () => descendants(state.elements['jam-content'].children);
  click(nodes().find(node => node.attrs?.['aria-label'] === 'Song details for Test song'));
  assert.ok(nodes().some(node => node.textContent === 'Selected: Selected player'));
  state.rows.rr_jamsuggestions = []; state.rows.rr_jamslots = []; state.rows.rr_jamvolunteers = [];
  clock.now += 5000; await state.intervals.find(interval => interval.delay === 5000).callback();
  assert.ok(!nodes().some(node => node.textContent === 'Selected: Selected player'));
  assert.ok(!nodes().some(node => node.attrs?.['aria-label'] === 'Song details for Test song'));
});

test('a refresh already in flight does not replace a newly focused edit', async () => {
  let hold = false, release;
  const clock = { now: Date.now() };
  const gate = new Promise(resolve => { release = resolve; });
  const { elements, intervals, rows, document } = await render('/', '', {}, {
    clock, onRead: async table => { if (hold && table === 'rr_jams') await gate; }
  });

  hold = true; rows.rr_jams[0].rr_name = 'Later update'; clock.now += 30000;
  const poll = intervals.find(interval => interval.delay === 5000);
  const pending = poll.callback();
  await new Promise(resolve => setTimeout(resolve, 0));
  document.activeElement = { tagName: 'INPUT' }; release();
  await pending;
  assert.ok(!descendants(elements['jam-content'].children).some(node => node.textContent === 'Later update'));
  document.activeElement = null; await poll.callback();
  assert.ok(descendants(elements['jam-content'].children).some(node => node.textContent === 'Later update'));
});

test('open menus survive background refresh and updates resume after closing', async () => {
  let hold = false, release;
  const gate = new Promise(resolve => { release = resolve; });
  const state = await render('/jam-edit/', '?jamId=jam-1', {}, {
    onRead: async table => { if (hold && table === 'rr_jams') await gate; }
  });
  const nodes = () => descendants(state.elements['jam-content'].children);
  const poll = state.intervals.find(interval => interval.delay === 5000);
  const trigger = nodes().find(item => item.className === 'participation-trigger');
  const menu = nodes().find(item => item.className === 'participation-menu');
  click(trigger);
  state.rows.rr_jams[0].rr_name = 'Updated jam';
  await poll.callback();
  assert.equal(menu.hidden, false);
  assert.ok(!nodes().some(item => item.textContent === 'Updated jam'));
  click(trigger);
  hold = true;
  const pending = poll.callback();
  await new Promise(resolve => setTimeout(resolve, 0));
  click(trigger); release(); await pending;
  assert.equal(menu.hidden, false);
  assert.ok(!nodes().some(item => item.textContent === 'Updated jam'));
  click(trigger); hold = false; await poll.callback();
  assert.ok(nodes().some(item => item.textContent === 'Updated jam'));
});

test('an open column formatting menu is not replaced by a background refresh', async () => {
  const clock = { now: Date.now() };
  const state = await render('/all-songs/', '', {}, { clock });
  const nodes = () => descendants(state.elements['jam-content'].children);
  const heading = nodes().find(item => item.tag === 'th' && item.listeners.contextmenu);
  heading.listeners.contextmenu({ preventDefault() {}, stopPropagation() {} });
  const menu = nodes().find(item => item.className === 'table-menu' && !item.hidden);
  state.rows.rr_jamsongs[0].rr_name = 'Updated song';
  clock.now += 30000;
  const poll = state.intervals.find(interval => interval.delay === 5000);
  await poll.callback();
  assert.equal(menu.hidden, false);
  assert.ok(!nodes().some(item => item.textContent === 'Updated song'));
  click(descendants(menu.children).find(item => item.textContent === 'Clip'));
  await poll.callback();
  assert.ok(nodes().some(item => item.textContent === 'Updated song'));
});

test('automatic refresh retries an initial read failure', async () => {
  let failing = true;
  const { elements, intervals } = await render('/', '', {}, {
    onRead: async table => { if (failing && table === 'rr_jams') throw new Error('offline'); }
  });
  assert.match(elements['jam-message'].textContent, /Could not load/);
  failing = false;
  await intervals.find(interval => interval.delay === 5000).callback();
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
  assert.equal(pick.children[0].textContent, '--');
  assert.equal(pick.children[0].attrs['aria-label'], 'Not selected');
  assert.equal(pick.title, 'Not selected');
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

test('conflicting assignments warn and may be cancelled or allowed, including song overrides', async () => {
  for (const [rules, accept, warningExpected, sent] of [
    ['', false, true, false], ['', true, true, true],
    ['[{"a":"Guitar","b":"Bass","mode":"allow"}]', false, false, true]
  ]) {
    const warnings = [];
    const state = await render('/jam-edit/', '?jamId=jam-1', {
      rr_jamsongs: [{ rr_jamsongid: 'song-1', rr_name: 'Test song', rr_rolerules: rules }],
      rr_jamparticipants: [{ rr_playername: 'Alice', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
      rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
      rr_jamslots: [{ rr_jamslotid: 'guitar', rr_role: 'Guitar', _rr_suggestionid_value: 's1', _rr_selectedvolunteerid_value: 'v1' },
        { rr_jamslotid: 'bass', rr_role: 'Bass', _rr_suggestionid_value: 's1' },
        { rr_jamslotid: 'voice', rr_role: 'Vocal', _rr_suggestionid_value: 's1' }],
      rr_jamvolunteers: [{ rr_jamvolunteerid: 'v1', _rr_slotid_value: 'guitar', _rr_contactid_value: ids.contact }]
    }, { confirm: text => { warnings.push(text); return accept; } });
    const pick = descendants(state.elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Select performer for Test song: Bass');
    pick.value = 'participant:' + ids.contact; await pick.listeners.change();
    assert.equal(warnings.length > 0, warningExpected);
    if (warningExpected) assert.match(warnings[0], /Guitar.*Bass.*Assign anyway/);
    assert.equal(state.requests.length > 0, sent);
    if (!sent) assert.equal(pick.value, '');
    warnings.length = 0;
    const vocal = descendants(state.elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Select performer for Test song: Vocal');
    vocal.value = 'participant:' + ids.contact; await vocal.listeners.change();
    assert.equal(warnings.length, 0);
  }
});

test('song part compatibility editor saves pair overrides and resets them to defaults', async () => {
  const state = await render('/all-songs/', '', {
    rr_jamsongroles: [{ rr_jamsongroleid: 'g', rr_role: 'Guitar', _rr_songid_value: 'song-1' },
      { rr_jamsongroleid: 'b', rr_role: 'Bass', _rr_songid_value: 'song-1' }]
  }, { commandSucceeds: true, onCommand(request, rows) {
    if (request.rr_action === 'setSongRoleRules') rows.rr_jamsongs[0].rr_rolerules = JSON.parse(request.rr_payload).rules;
  } });
  click(descendants(state.elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
  const details = state.elements['jam-app'].children[0];
  click(descendants(details.children).find(node => node.attrs?.['aria-label'] === 'Edit part compatibility for Test song'));
  const dialog = state.elements['jam-app'].children[1], nodes = () => descendants(dialog.children);
  const mode = nodes().find(node => node.attrs?.['aria-label'] === 'Part compatibility setting');
  mode.value = 'allow'; await click(nodes().find(node => node.textContent === 'Save compatibility'));
  const first = JSON.parse(state.requests[0].rr_payload);
  assert.equal(first.expectedRules, '');
  assert.deepEqual(JSON.parse(first.rules), [{ a: 'Bass', b: 'Guitar', mode: 'allow' }]);
  assert.ok(nodes().some(node => node.textContent === 'Bass + Guitar: Allow together'));
  mode.value = 'default'; await click(nodes().find(node => node.textContent === 'Save compatibility'));
  const second = JSON.parse(state.requests[1].rr_payload);
  assert.equal(second.expectedRules, first.rules); assert.equal(second.rules, '[]');
});

test('invalid saved song role rules can be cleared with confirmation', async () => {
  const state = await render('/all-songs/', '', {
    rr_jamsongs: [{ rr_jamsongid: 'song-1', rr_name: 'Test song', rr_rolerules: 'invalid' }]
  }, { commandSucceeds: true });
  click(descendants(state.elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
  click(descendants(state.elements['jam-app'].children[0].children).find(node => node.attrs?.['aria-label'] === 'Edit part compatibility for Test song'));
  const nodes = descendants(state.elements['jam-app'].children[1].children);
  assert.ok(nodes.some(node => /settings are invalid/i.test(node.textContent || '')));
  await click(nodes.find(node => node.textContent === 'Clear overrides'));
  assert.deepEqual(JSON.parse(state.requests[0].rr_payload), { songId: 'song-1', rules: '[]', expectedRules: 'invalid' });
});

test('compact performer picker exposes the full selected name', async () => {
  const { elements } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamparticipants: [{ rr_jamparticipantid: 'p1', rr_playername: 'Long Performer Name', rr_isjamadmin: true,
      _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
    rr_jamslots: [{ rr_jamslotid: 'slot', _rr_suggestionid_value: 's1', rr_role: 'Guitar', _rr_selectedvolunteerid_value: 'v1' }],
    rr_jamvolunteers: [{ rr_jamvolunteerid: 'v1', rr_playername: 'Long Performer Name', _rr_slotid_value: 'slot', _rr_contactid_value: ids.contact }]
  });
  const pick = descendants(elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Select performer for Test song: Guitar');
  assert.equal(pick.value, 'v1');
  assert.equal(pick.title, 'Long Performer Name');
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
  await click(nodes.find(node => node.textContent === 'Save'));
  assert.deepEqual(JSON.parse(state.requests[0].rr_payload), { participantId: 'p2', status: 'Going' });
  assert.equal(dialog.open, false);
  assert.equal(rows.rr_jamparticipants[1].rr_participationstatus, 'Going');
  state = await render('/jam-edit/', '?jamId=jam-1', rows);
  click(descendants(state.elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Change participation status for Alex'));
  dialog = state.elements['jam-app'].children[0]; nodes = descendants(dialog.children);
  nodes.find(node => node.attrs?.['aria-label'] === 'Participation status for Alex').value = 'DroppedOut';
  await click(nodes.find(node => node.textContent === 'Save'));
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
  click(nodes.find(node => node.attrs?.['aria-label'] === 'View notes for Test song'));
  const notesDialog = detail.elements['jam-app'].children.find(node => node.tag === 'dialog');
  assert.ok(descendants(notesDialog.children).some(node => node.textContent === 'Visible note'));
  click(descendants(notesDialog.children).find(node => node.textContent === 'Close'));
  assert.ok(nodes.some(node => node.textContent === 'Visible message'));
  assert.equal(nodes.find(node => node.className === 'participation-trigger').disabled, true);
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
  await click(controls.find(node => node.tag === 'button' && node.textContent === 'Save'));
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

test('past jams show Went instead of Going and Tentative columns', async () => {
  const { elements } = await render('/', '', {
    rr_jams: [
      { rr_jamid: 'running', rr_name: 'Running', rr_startedat: '2026-01-01T00:00:00Z' },
      { rr_jamid: 'upcoming', rr_name: 'Upcoming' },
      { rr_jamid: 'ended', rr_name: 'Ended', rr_jamstatus: 'Ended' },
      { rr_jamid: 'cancelled', rr_name: 'Cancelled', rr_jamstatus: 'Cancelled' }
    ],
    rr_jamparticipants: [
      { _rr_jamid_value: 'ended', rr_participationstatus: 'Went' },
      { _rr_jamid_value: 'ended', rr_participationstatus: 'Tentative' }
    ]
  });
  const groups = descendants(elements['jam-content'].children).filter(node => node.className === 'jam-list-group');
  const table = group => descendants(group.children).find(node => node.tag === 'table');
  const headings = group => table(group).children[0].children[0].children.map(th => th.children[0].textContent);
  for (const group of groups.slice(0, 2))
    assert.deepEqual(headings(group), ['Jam', 'Date', 'Status', 'Going', 'Tentative', 'Description', 'Links', 'Manage']);
  assert.deepEqual(headings(groups[2]), ['Jam', 'Date', 'Status', 'Went', 'Description', 'Links', 'Manage']);
  const rows = table(groups[2]).children[1].children;
  assert.deepEqual(rows.map(row => [row.children[0].children[0].textContent, row.children[3].textContent]), [['Ended', '1'], ['Cancelled', '0']]);
  for (const row of rows) assert.equal(row.children.length, 7);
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
  const create = controls.find(node => node.textContent === 'Save');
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

test('only site administrators can delete a jam, with confirmation and failure recovery', async () => {
  for (const [pathname, search] of [['/', ''], ['/jam-edit/', '?jamId=jam-1']]) {
    const nonAdmin = await render(pathname, search, { rr_jamparticipants: [
      { rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }
    ] });
    assert.ok(!descendants(nonAdmin.elements['jam-content'].children).some(item => item.attrs?.['aria-label'] === 'Delete jam Weekly jam'));
    const admin = await render(pathname, search, {}, { globalAdmin: true });
    const remove = descendants(admin.elements['jam-content'].children).find(item => item.attrs?.['aria-label'] === 'Delete jam Weekly jam');
    assert.equal(remove.tag, pathname === '/' ? 'button' : 'a'); click(remove);
    const dialog = admin.elements['jam-app'].children.find(item => item.tag === 'dialog');
    const nodes = descendants(dialog.children);
    assert.ok(nodes.some(item => /cannot be undone/.test(item.textContent || '') && /Shared library songs will be kept/.test(item.textContent || '')));
    const confirm = nodes.find(item => item.textContent === 'Delete jam');
    assert.equal(admin.requests.length, 0);
    await click(confirm);
    assert.equal(admin.requests[0].rr_action, 'deleteJam');
    assert.deepEqual(JSON.parse(admin.requests[0].rr_payload), { jamId: ids.jam });
    assert.equal(confirm.disabled, false);
    assert.equal(dialog.open, true);
  }
  const admin = await render('/', '', {}, { globalAdmin: true, commandSucceeds: true,
    onCommand(request, rows) { if (request.rr_action === 'deleteJam') rows.rr_jams = []; } });
  click(descendants(admin.elements['jam-content'].children).find(item => item.attrs?.['aria-label'] === 'Delete jam Weekly jam'));
  const dialog = admin.elements['jam-app'].children.find(item => item.tag === 'dialog');
  await click(descendants(dialog.children).find(item => item.textContent === 'Delete jam'));
  assert.equal(dialog.open, false);
  assert.ok(!descendants(admin.elements['jam-content'].children).some(item => item.attrs?.['aria-label'] === 'Delete jam Weekly jam'));
});

test('jam table places Add jam beside its heading and allows a jam admin to edit and cancel', async () => {
  const { elements, requests } = await render('/', '', {
    rr_jamparticipants: [{ rr_playername: 'Player One', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
    rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Weekly jam', rr_plannedstart: '2026-12-24T05:25:00.000Z', rr_description: 'Old details' }]
  }, {
    commandSucceeds: true,
    onCommand(request, rows) {
      const payload = JSON.parse(request.rr_payload), jam = rows.rr_jams[0];
      if (request.rr_action === 'editJamDetails') { jam.rr_name = payload.name; jam.rr_plannedstart = payload.plannedStart; jam.rr_description = payload.description; }
      if (request.rr_action === 'cancelJam') jam.rr_jamstatus = 'Cancelled';
    }
  });
  let nodes = descendants(elements['jam-content'].children);
  const table = nodes.find(node => node.className === 'jam-list-table');
  assert.deepEqual(table.children[0].children[0].children.map(node => node.children[0].textContent), ['Jam', 'Date', 'Status', 'Going', 'Tentative', 'Description', 'Links', 'Manage']);
  assert.ok(!nodes.some(node => node.textContent === 'Add jam'));
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Edit jam details for Weekly jam'));
  let dialog = elements['jam-app'].children.find(node => node.tag === 'dialog');
  let controls = descendants(dialog.children);
  const name = controls.find(node => node.attrs?.['aria-label'] === 'Jam name');
  const date = controls.find(node => node.attrs?.['aria-label'] === 'Planned start');
  const description = controls.find(node => node.attrs?.['aria-label'] === 'Description');
  assert.equal(name.value, 'Weekly jam');
  name.value = '  Renamed jam  ';
  assert.equal(description.value, 'Old details');
  date.value = '2027-01-10T18:00'; description.value = 'New details';
  await controls.find(node => node.textContent === 'Save').listeners.click();
  assert.deepEqual(JSON.parse(requests[0].rr_payload), {
    jamId: ids.jam, name: 'Renamed jam', expectedName: 'Weekly jam', plannedStart: new Date(date.value).toISOString(), description: 'New details',
    expectedPlannedStart: '2026-12-24T05:25:00.000Z', expectedDescription: 'Old details'
  });
  nodes = descendants(elements['jam-content'].children);
  assert.ok(nodes.some(node => node.textContent === 'Renamed jam'));
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Cancel jam Renamed jam'));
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
  const create = controls.find(node => node.textContent === 'Save');
  name.value = 'New jam'; start.value = '2027-01-09T18:00';
  await create.listeners.click();
  assert.equal(dialog.open, true);
  assert.equal(name.value, 'New jam');
  assert.equal(create.disabled, false);
  assert.match(controls.find(node => node.attrs?.role === 'status').textContent, /Request failed/);
});

test('jam overview keeps title, time and participation together with description below', async () => {
  const { elements } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Weekly jam', rr_plannedstart: '2026-12-24T05:25:00Z', rr_description: 'Bring your guitar' }]
  }, { globalAdmin: true });
  const nodes = descendants(elements['jam-content'].children);
  const overview = nodes.find(item => item.className === 'jam-overview');
  assert.equal(overview.attrs['aria-label'], 'Jam details');
  assert.equal(elements['jam-page-title'].className, 'visually-hidden');
  const summary = overview.children.find(item => item.className === 'jam-overview-row');
  assert.ok(summary.children.some(item => item.tag === 'h2' && item.textContent === 'Weekly jam'));
  assert.ok(summary.children.some(item => item.textContent === new Date('2026-12-24T05:25:00Z').toLocaleString()));
  assert.ok(descendants(summary.children).some(item => item.attrs?.['aria-label'] === 'Participation status'));
  assert.ok(descendants(summary.children).some(item => item.textContent === 'Start jam' && item.tag === 'a'));
  assert.ok(descendants(summary.children).some(item => item.textContent === 'Delete jam' && item.tag === 'a'));
  assert.ok(descendants(summary.children).some(item => item.attrs?.['aria-label'] === 'Edit jam details for Weekly jam'));
  assert.equal(overview.children[1].className, 'audit-note');
  assert.match(overview.children[1].textContent, /Created by Unknown/);
  assert.equal(overview.children[2].className, 'jam-description');
  assert.equal(overview.children[2].textContent, 'Bring your guitar');
});

test('jam and song details show contact audit information with unknown legacy values', async () => {
  const created = new Date(2026, 11, 24, 9, 5).toISOString(), modified = new Date(2026, 11, 25, 16, 7).toISOString();
  const state = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Jam', createdon: created, rr_contactmodifiedon: modified,
      rr_CreatedByContact: { fullname: 'Alex' }, rr_ModifiedByContact: { fullname: 'Sam' } }],
    rr_jamsongs: [{ rr_jamsongid: 'song-1', rr_name: 'Test song', createdon: created, rr_CreatedByContact: { fullname: 'Alex' } }],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }]
  }, { globalAdmin: true });
  let nodes = descendants(state.elements['jam-content'].children);
  assert.ok(nodes.some(node => node.className === 'audit-note' && node.textContent ===
    'Created by Alex at 2026-12-24 09:05, LastModified by Sam 2026-12-25 16:07'));
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
  nodes = descendants(state.elements['jam-app'].children);
  assert.ok(nodes.some(node => node.className === 'audit-note' && node.textContent ===
    'Created by Alex at 2026-12-24 09:05, LastModified by Unknown Unknown'));
  assert.ok(nodes.some(node => node.className === 'audit-note' && node.textContent ===
    'Jam entry: Created by Unknown at Unknown, LastModified by Unknown Unknown'));
});

test('attendance dropdown displays existing status, saves changes and restores failed changes', async () => {
  const state = await render('/jam-edit/', '?jamId=jam-1');
  const nodes = descendants(state.elements['jam-content'].children);
  const trigger = nodes.find(node => node.className === 'participation-trigger');
  const menu = nodes.find(node => node.className === 'participation-menu');
  const radios = descendants(menu.children).filter(node => node.type === 'radio');
  assert.equal(trigger.attrs['aria-label'], 'Participation status: Going');
  assert.equal(menu.hidden, true);
  assert.deepEqual(radios.map(radio => radio.value), ['Going', 'Tentative', 'DroppedOut']);
  assert.equal(radios[0].checked, true);
  click(trigger);
  assert.equal(menu.hidden, false);
  assert.equal(trigger.attrs['aria-expanded'], 'true');
  radios[0].checked = false; radios[1].checked = true;
  await radios[1].listeners.change();
  assert.deepEqual(JSON.parse(state.requests[0].rr_payload), { jamId: ids.jam, status: 'Tentative' });
  assert.equal(radios[0].checked, true);
  assert.equal(radios[1].checked, false);
  assert.equal(trigger.disabled, false);
  assert.equal(menu.hidden, true);
  const joining = await render('/jam-edit/', '?jamId=jam-1', { rr_jamparticipants: [] }, { commandSucceeds: true });
  const joiningNodes = descendants(joining.elements['jam-content'].children);
  const joinRadios = joiningNodes.filter(node => node.type === 'radio' && node.name === 'participation-status');
  assert.deepEqual(joinRadios.map(radio => radio.value), ['', 'Going', 'Tentative']);
  joinRadios[1].checked = true;
  await joinRadios[1].listeners.change();
  assert.deepEqual(JSON.parse(joining.requests[0].rr_payload), { jamId: ids.jam, status: 'Going' });
  assert.ok(state.created.some(node => node.textContent === 'Player One'));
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
  assert.deepEqual(layout.children.map(node => node.className), ['jam-main', 'jam-side-divider', 'jam-sidebar']);
  const sidebar = descendants(layout.children.find(node => node.className === 'jam-sidebar').children);
  const summary = sidebar.find(node => node.className === 'participant-summary');
  assert.deepEqual(summary.children.map(item => item.children.map(child => child.textContent)), [
    ['1', 'Going'], ['1', 'Tentative'], ['1', 'Dropped out']
  ]);
  assert.ok(sidebar.some(node => node.textContent === 'Going player'));
  assert.ok(sidebar.some(node => node.textContent === 'Jam admin' && node.className === 'participant-badge'));
  assert.ok(nodes.some(node => node.className === 'participation-help' && node.textContent.includes('Have another admin remove you as admin')));
  assert.ok(sidebar.some(node => node.textContent === 'Former player'));
  assert.deepEqual(sidebar.filter(node => node.className === 'participant').map(node =>
    descendants(node.children).find(child => child.tag === 'strong').textContent), ['Going player', 'Former player', 'Maybe player']);
  assert.ok(!sidebar.some(node => node.className === 'participant-avatar'));
  assert.match(html, /@media \(max-width: 900px\)/);
});

test('participant list puts admins first and sorts each group by name after refresh', async () => {
  const { elements, intervals, rows } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamparticipants: [
      { rr_playername: 'Zoe', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact },
      { rr_playername: 'Alice', _rr_jamid_value: ids.jam, _rr_contactid_value: 'alice' },
      { rr_playername: 'Admin 10', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: 'admin10' },
      { rr_playername: 'Admin 2', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: 'admin2' },
      { rr_playername: 'Bob', _rr_jamid_value: ids.jam, _rr_contactid_value: 'bob' }
    ]
  });
  const names = () => descendants(elements['jam-content'].children).filter(node => node.className === 'participant')
    .map(node => descendants(node.children).find(child => child.tag === 'strong').textContent);
  assert.deepEqual(names(), ['Admin 2', 'Admin 10', 'Zoe', 'Alice', 'Bob']);
  rows.rr_jamparticipants.find(person => person.rr_playername === 'Alice').rr_isjamadmin = true;
  rows.rr_jamparticipants.find(person => person.rr_playername === 'Admin 10').rr_isjamadmin = false;
  await intervals.find(interval => interval.delay === 5000).callback();
  assert.deepEqual(names(), ['Admin 2', 'Alice', 'Zoe', 'Admin 10', 'Bob']);
});

test('participant play stats appear only for started or finished jams', async () => {
  const { elements, intervals, rows } = await render('/jam-edit/', '?jamId=jam-1');
  const stats = () => descendants(elements['jam-content'].children).filter(node => node.className === 'participant-stats');
  assert.equal(stats().length, 0);
  rows.rr_jams[0].rr_startedat = '2026-12-24T12:00:00Z';
  rows.rr_jams[0].rr_jamstatus = 'Started';
  await intervals.find(interval => interval.delay === 5000).callback();
  assert.equal(stats()[0].textContent, 'Played: 0.00 min · Last played: —');
  rows.rr_jams[0].rr_jamstatus = 'Ended';
  await intervals.find(interval => interval.delay === 5000).callback();
  assert.equal(stats().length, 1);
  rows.rr_jams[0].rr_jamstatus = 'Cancelled';
  await intervals.find(interval => interval.delay === 5000).callback();
  assert.equal(stats().length, 0);
});

test('participant play stats use completed current-jam records and update after refresh', async () => {
  const { elements, intervals, rows } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Weekly jam', rr_startedat: '2026-12-24T11:00:00Z' }],
    rr_jamparticipants: [
      { rr_playername: 'Player One', _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact },
      { rr_playername: 'Maybe player', rr_participationstatus: 'Tentative', _rr_jamid_value: ids.jam, _rr_contactid_value: 'other' },
      { rr_playername: 'No contact', _rr_jamid_value: ids.jam }
    ],
    rr_jamplaies: [
      { rr_jamplayid: 'p1', _rr_jamid_value: ids.jam, rr_endedat: '2026-12-24T12:04:00Z', rr_durationmins: 4 },
      { rr_jamplayid: 'p2', _rr_jamid_value: ids.jam, rr_endedat: '2026-12-24T13:03:30Z', rr_durationmins: 3.5 },
      { rr_jamplayid: 'live', _rr_jamid_value: ids.jam, rr_durationmins: 9 },
      { rr_jamplayid: 'foreign', _rr_jamid_value: 'other-jam', rr_endedat: '2026-12-24T14:00:00Z', rr_durationmins: 20 }
    ],
    rr_jamplayplayers: [
      { _rr_playid_value: 'p1', _rr_contactid_value: 'CONTACT-1' },
      { _rr_playid_value: 'p1', _rr_contactid_value: ids.contact },
      { _rr_playid_value: 'p2', _rr_contactid_value: ids.contact },
      { _rr_playid_value: 'live', _rr_contactid_value: ids.contact },
      { _rr_playid_value: 'foreign', _rr_contactid_value: ids.contact }
    ]
  });
  const stat = name => {
    const row = descendants(elements['jam-content'].children).find(node => node.className === 'participant' &&
      descendants(node.children).some(child => child.textContent === name));
    return descendants(row.children).find(node => node.className === 'participant-stats');
  };
  const last = new Date('2026-12-24T13:03:30Z');
  assert.equal(stat('Player One').textContent, 'Played: 7.50 min · Last played: ' + last.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
  assert.equal(stat('Player One').title, last.toLocaleString());
  assert.equal(stat('Maybe player').textContent, 'Played: 0.00 min · Last played: —');
  assert.equal(stat('No contact').textContent, 'Play stats unavailable');
  rows.rr_jamplaies[1].rr_durationmins = 2;
  await intervals.find(interval => interval.delay === 5000).callback();
  assert.match(stat('Player One').textContent, /^Played: 6\.00 min/);
});

test('stopping a song refreshes selected players totals, including decimal-string durations', async () => {
  const { elements } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Jam', rr_startedat: '2026-12-24T11:00:00Z' }],
    rr_jamparticipants: [
      { rr_playername: 'Player One', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact },
      { rr_playername: 'Other', _rr_jamid_value: ids.jam, _rr_contactid_value: 'other' }
    ],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
    rr_jamplaies: [{ rr_jamplayid: 'p1', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 's1', rr_startedat: '2026-12-24T12:00:00Z' }],
    rr_jamplayplayers: [{ _rr_playid_value: 'p1', _rr_contactid_value: ids.contact }]
  }, { dateParseOverride: true, commandSucceeds: true, onCommand(request, rows) {
    if (request.rr_action === 'endSong') { rows.rr_jamplaies[0].rr_endedat = '2026-12-24T12:02:36Z'; rows.rr_jamplaies[0].rr_durationmins = '2.61'; }
  } });
  const nodes = () => descendants(elements['jam-content'].children);
  const stat = name => descendants(nodes().find(node => node.className === 'participant' &&
    descendants(node.children).some(child => child.textContent === name)).children).find(node => node.className === 'participant-stats').textContent;
  assert.match(stat('Player One'), /^Played: 0\.00 min/);
  await click(nodes().find(node => node.attrs?.['aria-label'] === 'Stop Test song'));
  assert.match(stat('Player One'), /^Played: 2\.61 min/);
  assert.match(stat('Other'), /^Played: 0\.00 min/);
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
  assert.equal(nodes.find(node => node.className === 'participation-trigger').disabled, true);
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
  assert.equal(nodes.find(node => node.className === 'participation-trigger').disabled, true);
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

test('mobile song cards preserve expansion, filters and jam info across refresh without changing desktop', async () => {
  const clock = { now: Date.now() };
  const state = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
    rr_jamslots: [{ rr_jamslotid: 'slot', rr_role: 'Guitar', _rr_suggestionid_value: 's1' }]
  }, { mobile: true, clock });
  const nodes = () => descendants(state.elements['jam-content'].children);
  assert.ok(!nodes().some(node => node.className?.includes('jam-set-list')));
  const summary = () => nodes().find(node => node.attrs?.['aria-label'] === 'Song details for Test song');
  assert.equal(summary().attrs['aria-expanded'], 'false'); click(summary());
  click(nodes().find(node => node.textContent === 'Jam info'));
  assert.equal(nodes().find(node => node.className === 'jam-overview').attrs['data-info-open'], 'true');
  const search = nodes().find(node => node.attrs?.['aria-label'] === 'Search jam songs');
  search.value = 'test'; search.listeners.input();
  state.rows.rr_jamsongs[0].rr_artist = 'Updated artist';
  clock.now += 30000;
  await state.intervals.find(interval => interval.delay === 5000).callback();
  assert.equal(summary().attrs['aria-expanded'], 'true');
  assert.equal(nodes().find(node => node.attrs?.['aria-label'] === 'Search jam songs').value, 'test');
  assert.equal(nodes().find(node => node.className === 'jam-overview').attrs['data-info-open'], 'true');
  assert.ok(nodes().some(node => /Updated artist/.test(node.textContent || '')));
  click(nodes().find(node => node.textContent === 'My signups'));
  assert.ok(nodes().some(node => node.textContent === 'No songs match these filters.'));
  click(nodes().find(node => node.textContent === 'Needs players'));
  assert.ok(summary());
  state.media.setMatches(false);
  assert.ok(nodes().some(node => node.className?.includes('jam-set-list')));
  assert.ok(!nodes().some(node => node.className === 'mobile-song-card'));
  state.media.setMatches(true);
  assert.equal(summary().attrs['aria-expanded'], 'true');
});

test('mobile volunteering saves and selected players confirm before withdrawing', async () => {
  const state = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
    rr_jamslots: [{ rr_jamslotid: 'slot', rr_role: 'Guitar', _rr_suggestionid_value: 's1' }]
  }, { mobile: true, commandSucceeds: true, onCommand(request, rows) {
    if (request.rr_action === 'volunteer') {
      rows.rr_jamvolunteers.push({ rr_jamvolunteerid: 'v1', rr_playername: 'Player One', _rr_slotid_value: 'slot', _rr_contactid_value: ids.contact });
      rows.rr_jamslots[0]._rr_selectedvolunteerid_value = 'v1';
    }
    if (request.rr_action === 'withdraw') { rows.rr_jamvolunteers = []; rows.rr_jamslots[0]._rr_selectedvolunteerid_value = null; }
  } });
  const nodes = () => descendants(state.elements['jam-content'].children);
  click(nodes().find(node => node.attrs?.['aria-label'] === 'Song details for Test song'));
  await click(nodes().find(node => node.attrs?.['aria-label'] === 'Volunteer for Test song: Guitar'));
  assert.equal(state.requests[0].rr_action, 'volunteer');
  assert.ok(nodes().some(node => node.textContent === 'You volunteered'));
  await click(nodes().find(node => node.attrs?.['aria-label'] === 'Withdraw from Test song: Guitar'));
  assert.equal(state.requests.length, 1);
  const dialog = state.elements['jam-app'].children.find(node => node.tag === 'dialog');
  await click(descendants(dialog.children).find(node => node.textContent === 'Withdraw'));
  assert.equal(state.requests[1].rr_action, 'withdraw'); assert.equal(dialog.open, false);
});

test('mobile player search assigns a participant and failed assignments keep the picker usable', async () => {
  for (const succeeds of [true, false]) {
    const state = await render('/jam-edit/', '?jamId=jam-1', {
      rr_jamparticipants: [
        { rr_jamparticipantid: 'p1', rr_isjamadmin: true, rr_playername: 'Player One', _rr_contactid_value: ids.contact, _rr_jamid_value: ids.jam },
        { rr_jamparticipantid: 'p2', rr_playername: 'Alex', _rr_contactid_value: 'alex', _rr_jamid_value: ids.jam },
        { rr_jamparticipantid: 'p3', rr_playername: 'Maybe', rr_participationstatus: 'Tentative', _rr_contactid_value: 'maybe', _rr_jamid_value: ids.jam }
      ], rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
      rr_jamslots: [{ rr_jamslotid: 'slot', rr_role: 'Guitar', _rr_suggestionid_value: 's1' }]
    }, { mobile: true, commandSucceeds: succeeds });
    const nodes = () => descendants(state.elements['jam-content'].children);
    click(nodes().find(node => node.attrs?.['aria-label'] === 'Choose player for Test song: Guitar'));
    const dialog = state.elements['jam-app'].children[0], controls = () => descendants(dialog.children);
    assert.ok(!controls().some(node => node.attrs?.['aria-label'] === 'Select player Maybe'));
    const search = controls().find(node => node.attrs?.['aria-label'] === 'Search players');
    search.value = 'alex'; search.listeners.input();
    assert.ok(!controls().some(node => node.attrs?.['aria-label'] === 'Select player Player One'));
    await click(controls().find(node => node.attrs?.['aria-label'] === 'Select player Alex'));
    assert.equal(state.requests[0].rr_action, 'assignParticipant');
    assert.deepEqual(JSON.parse(state.requests[0].rr_payload), { slotId: 'slot', contactId: 'alex' });
    assert.equal(dialog.open, !succeeds); if (!succeeds) assert.equal(search.disabled, false);
  }
});

test('mobile performer selection warns about incompatible parts without forcing the assignment', async () => {
  const warnings = [];
  const state = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamparticipants: [{ rr_playername: 'Alice', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
    rr_jamslots: [{ rr_jamslotid: 'guitar', rr_role: 'Guitar', _rr_suggestionid_value: 's1', _rr_selectedvolunteerid_value: 'v1' },
      { rr_jamslotid: 'drums', rr_role: 'Drums', _rr_suggestionid_value: 's1' }],
    rr_jamvolunteers: [{ rr_jamvolunteerid: 'v1', _rr_slotid_value: 'guitar', _rr_contactid_value: ids.contact }]
  }, { mobile: true, confirm: text => { warnings.push(text); return false; } });
  const nodes = () => descendants(state.elements['jam-content'].children);
  click(nodes().find(node => node.attrs?.['aria-label'] === 'Choose player for Test song: Drums'));
  const dialog = state.elements['jam-app'].children[0];
  await click(descendants(dialog.children).find(node => node.attrs?.['aria-label'] === 'Select player Alice'));
  assert.match(warnings[0], /Guitar.*Drums.*Assign anyway/);
  assert.equal(state.requests.length, 0);
  assert.equal(dialog.open, true);
});

test('mobile live and played cards hide volunteers, retain order and update elapsed time', async () => {
  const now = new Date('2026-12-23T12:05:00Z').getTime();
  const state = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Live', rr_startedat: '2026-12-23T12:00:00Z' }],
    rr_jamsongs: [{ rr_jamsongid: 'upcoming', rr_name: 'Upcoming' }, { rr_jamsongid: 'live', rr_name: 'Live' }, { rr_jamsongid: 'played', rr_name: 'Played' }],
    rr_jamsuggestions: ['upcoming', 'live', 'played'].map((id, i) => ({ rr_jamsuggestionid: id, _rr_jamid_value: ids.jam, _rr_songid_value: id, rr_playorder: i })),
    rr_jamslots: ['upcoming', 'live', 'played'].map(id => ({ rr_jamslotid: id, _rr_suggestionid_value: id, rr_role: 'Guitar', _rr_selectedvolunteerid_value: id + '-chosen' })),
    rr_jamvolunteers: ['live', 'played'].flatMap(id => [
      { rr_jamvolunteerid: id + '-chosen', rr_playername: 'Chosen', _rr_slotid_value: id, _rr_contactid_value: ids.contact },
      { rr_jamvolunteerid: id + '-other', rr_playername: 'Not chosen', _rr_slotid_value: id, _rr_contactid_value: 'other' }
    ]), rr_jamplaies: [
      { rr_jamplayid: 'p1', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 'played', rr_startedat: '2026-12-23T12:00:00Z', rr_endedat: '2026-12-23T12:03:00Z' },
      { rr_jamplayid: 'p2', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 'live', rr_startedat: '2026-12-23T12:03:00Z' }
    ]
  }, { mobile: true, now });
  const nodes = descendants(state.elements['jam-content'].children), cards = nodes.filter(node => node.tag === 'article');
  assert.deepEqual(cards.map(node => node.attrs['aria-label']), ['Played', 'Live', 'Upcoming']);
  for (const card of cards.slice(0, 2)) {
    const controls = descendants(card.children);
    assert.ok(controls.some(node => node.textContent === 'Selected: Chosen'));
    assert.ok(!controls.some(node => /Not chosen|volunteer/i.test(node.textContent || '') || /Choose player/.test(node.attrs?.['aria-label'] || '')));
  }
  const elapsed = nodes.find(node => node.textContent === 'Playing for 2:00');
  assert.ok(elapsed); assert.ok(state.intervals.some(interval => interval.delay === 1000));
});

test('small screens use accessible tabs while desktop shows both jam panels', async () => {
  const { elements, media } = await render('/jam-edit/', '?jamId=jam-1', {}, { mobile: true });
  const nodes = descendants(elements['jam-content'].children);
  const tabs = nodes.find(node => node.className === 'jam-tabs');
  const songs = nodes.find(node => node.id === 'jam-songs-panel');
  const participants = nodes.find(node => node.id === 'jam-participants-panel');
  const songsTab = nodes.find(node => node.id === 'jam-songs-tab');
  const participantsTab = nodes.find(node => node.id === 'jam-participants-tab');
  const chatTab = nodes.find(node => node.id === 'jam-chat-tab');
  assert.deepEqual(tabs.children.map(node => node.textContent), ['Songs', 'People', 'Chat']);
  assert.equal(tabs.hidden, false);
  assert.equal(songs.hidden, false);
  assert.equal(participants.hidden, true);
  assert.equal(songs.attrs.role, 'tabpanel');
  assert.equal(songsTab.attrs['aria-selected'], 'true');
  click(participantsTab);
  assert.equal(songs.hidden, true);
  assert.equal(participants.hidden, false);
  assert.equal(participantsTab.attrs['aria-selected'], 'true');
  assert.equal(nodes.find(node => node.id === 'jam-chat-area').hidden, true);
  click(chatTab);
  assert.equal(nodes.find(node => node.id === 'jam-chat-area').hidden, false);
  assert.equal(nodes.find(node => node.id === 'jam-participant-area').hidden, true);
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

test('jam border arrows resize the sidebar and survive refresh and screen changes', async () => {
  const { elements, intervals, media } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }]
  });
  const nodes = () => descendants(elements['jam-content'].children);
  const choose = label => click(nodes().find(item => item.attrs?.['aria-label'] === label));
  const panel = name => nodes().find(item => item.className === name);
  const main = () => nodes().find(item => item.id === 'jam-songs-panel');
  const sidebar = () => nodes().find(item => item.id === 'jam-participants-panel');
  const control = label => nodes().find(item => item.attrs?.['aria-label'] === label);
  assert.equal(main().hidden, false); assert.equal(sidebar().hidden, false);
  assert.equal(control('Split song list and sidebar').attrs['aria-pressed'], 'true');
  assert.deepEqual(['Expand song list', 'Split song list and sidebar', 'Expand participants and chat'].map(label => control(label).textContent), ['>', '<|>', '<']);
  assert.deepEqual(['Expand participants', 'Split participants and chat evenly', 'Expand chat'].map(label => control(label).children[0].textContent), ['<', '<|>', '>']);
  choose('Expand song list');
  assert.equal(main().hidden, false); assert.equal(sidebar().hidden, true);
  assert.equal(control('Expand song list').attrs['aria-pressed'], 'true');
  await intervals.find(interval => interval.delay === 5000).callback();
  assert.equal(sidebar().hidden, true);
  choose('Expand participants and chat');
  assert.equal(main().hidden, true); assert.equal(sidebar().hidden, false);
  assert.equal(nodes().find(item => item.className === 'jam-layout').attrs['data-main-hidden'], 'true');
  await intervals.find(interval => interval.delay === 5000).callback();
  assert.equal(main().hidden, true); assert.equal(sidebar().hidden, false);
  choose('Split song list and sidebar');
  assert.equal(main().hidden, false); assert.equal(sidebar().hidden, false);
  choose('Expand song list');
  choose('Open chat for Test song');
  assert.equal(sidebar().hidden, false); assert.equal(panel('jam-chat-area').hidden, false);
  const draft = nodes().find(item => item.attrs?.['aria-label'] === 'Song message');
  draft.value = 'Draft'; draft.listeners.input();
  choose('Expand participants');
  assert.equal(main().hidden, false); assert.equal(panel('jam-participant-area').hidden, false);
  assert.equal(panel('jam-chat-area').hidden, true);
  choose('Expand chat');
  assert.equal(main().hidden, false); assert.equal(panel('jam-participant-area').hidden, true);
  assert.equal(panel('jam-chat-area').hidden, false);
  assert.equal(nodes().find(item => item.attrs?.['aria-label'] === 'Song message').value, 'Draft');
  choose('Split participants and chat evenly');
  assert.equal(sidebar().attrs['data-view'], 'both');
  assert.equal(panel('jam-participant-area').hidden, false); assert.equal(panel('jam-chat-area').hidden, false);
  media.setMatches(true);
  click(nodes().find(item => item.id === 'jam-participants-tab'));
  choose('Expand participants');
  assert.equal(panel('jam-chat-area').hidden, true);
  click(nodes().find(item => item.id === 'jam-songs-tab'));
  choose('Open chat for Test song');
  assert.equal(sidebar().hidden, false); assert.equal(panel('jam-chat-area').hidden, false);
  media.setMatches(false);
  assert.equal(sidebar().attrs['data-view'], 'both');
});

test('suggested next songs are not shown', async () => {
  for (const started of [false, true]) {
    const { elements } = await render('/jam-edit/', '?jamId=jam-1', {
      rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Weekly jam', rr_startedat: started ? '2026-12-24T05:30:00Z' : null }]
    });
    const nodes = descendants(elements['jam-content'].children);
    assert.equal(nodes.some(node => node.textContent === 'Suggested next songs'), false);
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
  assert.ok(nodes.some(node => node.textContent === 'Dropped player (dropped out)' && node.className === 'volunteer-name'),
    JSON.stringify(nodes.map(node => [node.tag, node.textContent, node.className])));
  assert.ok(nodes.some(node => node.textContent === 'Tentative player (tentative)' && node.className === 'volunteer-name'));
  const volunteers = nodes.find(node => node.attrs?.['aria-label'] === 'Guitar volunteers for Test song');
  assert.deepEqual(volunteers.children.map(node => node.textContent), ['Going player', 'Tentative player (tentative)', 'Dropped player (dropped out)']);
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
  const dialogNodes = descendants(elements['jam-app'].children);
  const performer = dialogNodes.find(node => node.tag === 'select' && node.attrs['aria-label'] === 'Select performer for Guitar');
  assert.deepEqual(performer.children.filter(item => item.tag === 'optgroup').map(group => group.attrs.label), ['Volunteers', 'Other participants']);
  assert.deepEqual(performer.children[1].children.map(option => option.textContent), ['Going player']);
});

test('selected volunteer appears first without changing the order of other volunteers', async () => {
  const setup = {
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
    rr_jamslots: [{ rr_jamslotid: 'slot', rr_role: 'Vocal', _rr_suggestionid_value: 's1', _rr_selectedvolunteerid_value: 'v2' }],
    rr_jamvolunteers: [
      { rr_jamvolunteerid: 'v1', rr_playername: 'First player', _rr_slotid_value: 'slot' },
      { rr_jamvolunteerid: 'v3', rr_playername: 'Second player', _rr_slotid_value: 'slot' },
      { rr_jamvolunteerid: 'v2', rr_playername: 'Selected player', _rr_slotid_value: 'slot' }
    ]
  };
  const first = await render('/jam-edit/', '?jamId=jam-1', setup);
  const list = descendants(first.elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Vocal volunteers for Test song');
  assert.deepEqual(list.children.map(node => [node.textContent, node.className]), [
    ['Selected player', 'volunteer-selected'], ['First player', 'volunteer-unselected'], ['Second player', 'volunteer-unselected']
  ]);
  assert.equal(list.children[0].attrs['aria-label'], 'Selected player, selected player');
  setup.rr_jamslots[0]._rr_selectedvolunteerid_value = null;
  const second = await render('/jam-edit/', '?jamId=jam-1', setup);
  const unselected = descendants(second.elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Vocal volunteers for Test song');
  assert.deepEqual(unselected.children.map(node => [node.textContent, node.className]), [
    ['First player', 'volunteer-name'], ['Second player', 'volunteer-name'], ['Selected player', 'volunteer-name']
  ]);
});

test('spreadsheet controls work independently on jam lists, the library and removed songs', async () => {
  const saved = new Map(), storage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
  const options = { localStorage: storage, domConnected: true };
  const setup = {
    rr_jams: [
      { rr_jamid: ids.jam, rr_name: 'Alpha jam', rr_plannedstart: '2026-12-24T05:25:00Z' },
      { rr_jamid: 'jam-2', rr_name: 'Beta jam', rr_plannedstart: '2026-12-25T05:25:00Z' }
    ],
    rr_jamsongs: [
      { rr_jamsongid: 'song-1', rr_name: 'Alpha song', rr_durmins: 12 },
      { rr_jamsongid: 'song-2', rr_name: 'Beta song', rr_durmins: 2 }
    ],
    rr_jamsuggestions: [
      { rr_jamsuggestionid: 's1', rr_isremoved: true, rr_notes: 'Zulu', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' },
      { rr_jamsuggestionid: 's2', rr_isremoved: true, rr_notes: 'Alpha', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-2' }
    ]
  };
  const cases = [
    { path: '/', search: '', caption: 'Upcoming Jams', column: 'Jam', namespace: 'jam-list-upcoming' },
    { path: '/all-songs/', search: '', caption: 'Song library and playable parts', column: 'Song', namespace: 'song-library' },
    { path: '/jam-edit/', search: '?jamId=jam-1', caption: 'Removed songs and role sign-ups', column: 'Song', namespace: 'removed-songs' }
  ];
  for (const item of cases) {
    const first = await render(item.path, item.search, setup, options);
    const nodes = () => descendants(first.elements['jam-content'].children);
    const region = () => nodes().find(node => node.attrs?.['aria-label'] === item.caption);
    const table = () => descendants(region().children).find(node => node.tag === 'table');
    const headers = () => table().children.find(node => node.tag === 'thead').children[0].children;
    const index = headers().findIndex(node => node.children[0].textContent === item.column);
    const heading = headers()[index], handle = heading.children.find(node => node.className === 'column-resize');
    const body = () => table().children.find(node => node.tag === 'tbody');
    const menu = nodes().find(node => node.className === 'table-menu');
    assert.equal(body().children[0].children[index].attrs['data-column-wrapping'], 'clip');
    heading.listeners.contextmenu({ preventDefault() {}, stopPropagation() {} });
    click(descendants(menu.children).find(node => node.textContent === 'Wrap'));
    assert.equal(body().children[0].children[index].attrs['data-column-wrapping'], undefined);
    assert.equal(JSON.parse(saved.get('random-rockers-' + item.namespace + '-column-wrapping-v1'))[item.column], 'wrap');
    handle.listeners.dblclick({ preventDefault() {}, stopPropagation() {} });
    assert.equal(heading.style.width, '182px');
    handle.listeners.keydown({ key: 'ArrowRight', preventDefault() {}, stopPropagation() {} });
    assert.equal(heading.style.width, '198px');
    handle.setPointerCapture = () => {};
    handle.listeners.pointerdown({ button: 0, pointerId: 7, clientX: 100, preventDefault() {}, stopPropagation() {} });
    handle.listeners.pointermove({ pointerId: 7, clientX: 135 });
    handle.listeners.pointerup({ pointerId: 7 });
    assert.equal(heading.style.width, '233px');
    handle.listeners.keydown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
    assert.equal(heading.style.width, '182px');
    assert.equal(JSON.parse(saved.get('random-rockers-' + item.namespace + '-column-widths-v1'))[item.column], 182);
    click(heading.children[0]);
    assert.ok(body().children.every(row => row.children[index].attrs['data-column-wrapping'] === undefined));
    assert.equal(heading.attrs['aria-sort'], item.namespace === 'song-library' ? 'descending' : 'ascending');
    if (item.namespace === 'removed-songs') {
      assert.deepEqual(body().children.map(row => row.children[0].textContent), ['Alpha song', 'Beta song']);
      click(heading.children[0]);
      assert.deepEqual(body().children.map(row => row.children[0].textContent), ['Beta song', 'Alpha song']);
      click(heading.children[0]);
      click(headers().find(node => node.children[0].textContent === 'Notes').children[0]);
      assert.deepEqual(body().children.map(row => row.children[0].textContent), ['Beta song', 'Alpha song']);
      click(heading.children[0]);
      click(headers().find(node => node.children[0].textContent === 'Duration').children[0]);
      assert.deepEqual(body().children.map(row => row.children[0].textContent), ['Beta song', 'Alpha song']);
    }
    if (item.namespace === 'song-library') {
      const filter = nodes().find(node => node.attrs?.['aria-label'] === 'Filter song library');
      filter.value = 'no matching song'; filter.listeners.input();
      assert.equal(body().children[0].children[0].attrs.colspan, '12');
      handle.listeners.dblclick({ preventDefault() {}, stopPropagation() {} });
      assert.equal(body().children[0].children[0].attrs['data-column-wrapping'], undefined);
      filter.value = ''; filter.listeners.input();
      assert.ok(body().children.every(row => row.children[index].attrs['data-column-wrapping'] === undefined));
      const showPlayers = nodes().find(node => node.attrs?.['aria-label'] === 'Show everyone who can play');
      showPlayers.checked = true; showPlayers.listeners.change();
      assert.ok(body().children.every(row => row.children[index].attrs['data-column-wrapping'] === undefined));
    }
    const restored = await render(item.path, item.search, setup, options);
    const restoredRegion = descendants(restored.elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === item.caption);
    const restoredTable = descendants(restoredRegion.children).find(node => node.tag === 'table');
    assert.equal(restoredTable.children.find(node => node.tag === 'thead').children[0].children[index].style.width, '182px');
    assert.equal(restoredTable.children.find(node => node.tag === 'tbody').children[0].children[index].attrs['data-column-wrapping'], undefined);
  }
  assert.equal(saved.has('random-rockers-jam-column-wrapping-v1'), false);
});

test('renamed original duration retains saved width and wrapping', async () => {
  const saved = new Map([
    ['random-rockers-jam-column-widths-v1', JSON.stringify({ Dur: 150 })],
    ['random-rockers-jam-column-wrapping-v1', JSON.stringify({ OriginalDurMins: 'wrap' })]
  ]);
  const localStorage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
  const state = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }]
  }, { localStorage, domConnected: true });
  const table = descendants(state.elements['jam-content'].children).find(item => item.tag === 'table' && item.className === 'library-table resized-table');
  const headings = table.children.find(item => item.tag === 'thead').children[0].children;
  const index = headings.findIndex(item => item.children[0].textContent === 'Original Duration');
  assert.ok(index >= 0);
  assert.equal(headings[index].style.width, '150px');
  assert.equal(table.children.find(item => item.tag === 'tbody').children[0].children[index].attrs['data-column-wrapping'], undefined);
});

test('set list wrapping applies per column and persists across reloads', async () => {
  const saved = new Map(), storage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
  const setup = { rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }] };
  const options = { localStorage: storage, domConnected: true };
  const first = await render('/jam-edit/', '?jamId=jam-1', setup, options);
  const nodes = descendants(first.elements['jam-content'].children);
  const menu = nodes.find(item => item.tag === 'nav' && item.attrs['aria-label'] === 'Column formatting');
  assert.ok(menu);
  const controls = descendants(menu.children);
  assert.ok(controls.some(item => item.tag === 'summary' && item.textContent === 'Wrapping'));
  const wrap = controls.find(item => item.tag === 'button' && item.textContent === 'Wrap');
  const clip = controls.find(item => item.tag === 'button' && item.textContent === 'Clip');
  const wrapping = controls.find(item => item.tag === 'details');
  const summary = wrapping.children[0];
  assert.equal(wrap.attrs.role, 'menuitemradio');
  const table = nodes.find(item => item.tag === 'table' && item.className === 'library-table resized-table');
  const headings = table.children.find(item => item.tag === 'thead').children[0].children;
  const row = table.children.find(item => item.tag === 'tbody').children[0];
  const song = headings.findIndex(item => item.children[0].textContent === 'Song');
  const artist = headings.findIndex(item => item.children[0].textContent === 'Artist');
  const open = index => headings[index].listeners.contextmenu({ clientX: 100, clientY: 100, preventDefault() {}, stopPropagation() {} });
  assert.equal(menu.hidden, true);
  assert.equal(row.children[song].attrs['data-column-wrapping'], 'clip');
  assert.equal(row.children[artist].attrs['data-column-wrapping'], 'clip');
  open(song);
  assert.equal(menu.hidden, false);
  assert.equal(menu.children[0].textContent, 'Format: Song');
  assert.equal(clip.attrs['aria-checked'], 'true');
  wrapping.listeners.pointerenter({ pointerType: 'mouse' });
  assert.equal(wrapping.open, true);
  wrapping.listeners.pointerleave({ pointerType: 'mouse' });
  assert.equal(wrapping.open, false);
  summary.listeners.keydown({ key: 'ArrowRight', preventDefault() {} });
  assert.equal(wrapping.open, true);
  assert.equal(clip.focused, true);
  click(wrap);
  assert.equal(menu.hidden, true);
  assert.equal(wrapping.open, false);
  assert.equal(headings[song].children[0].focused, true);
  assert.equal(row.children[song].attrs['data-column-wrapping'], undefined);
  assert.equal(row.children[artist].attrs['data-column-wrapping'], 'clip');
  assert.equal(JSON.parse(saved.get('random-rockers-jam-column-wrapping-v1')).Song, 'wrap');
  open(artist);
  assert.equal(menu.children[0].textContent, 'Format: Artist');
  first.document.listeners.pointerdown({ target: {} });
  assert.equal(menu.hidden, true);
  open(artist);
  menu.listeners.focusout({ relatedTarget: {} });
  assert.equal(menu.hidden, true);
  const second = await render('/jam-edit/', '?jamId=jam-1', setup, options);
  const restored = descendants(second.elements['jam-content'].children);
  const restoredTable = restored.find(item => item.tag === 'table' && item.className === 'library-table resized-table');
  const restoredRow = restoredTable.children.find(item => item.tag === 'tbody').children[0];
  assert.equal(restoredRow.children[song].attrs['data-column-wrapping'], undefined);
  assert.equal(restoredRow.children[artist].attrs['data-column-wrapping'], 'clip');
  const restoredHeadings = restoredTable.children.find(item => item.tag === 'thead').children[0].children;
  restoredHeadings[song].listeners.contextmenu({ preventDefault() {}, stopPropagation() {} });
  const restoredClip = restored.find(item => item.tag === 'button' && item.textContent === 'Clip');
  click(restoredClip);
  assert.equal(restoredRow.children[song].attrs['data-column-wrapping'], 'clip');
  assert.equal(restoredRow.children[artist].attrs['data-column-wrapping'], 'clip');
  assert.equal(JSON.parse(saved.get('random-rockers-jam-column-wrapping-v1')).Song, undefined);
  const blockedStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  const third = await render('/jam-edit/', '?jamId=jam-1', setup, { localStorage: blockedStorage, domConnected: true });
  const thirdNodes = descendants(third.elements['jam-content'].children);
  const blockedHeader = thirdNodes.find(item => item.tag === 'th' && item.children[0]?.textContent === 'Song');
  blockedHeader.listeners.contextmenu({ preventDefault() {}, stopPropagation() {} });
  const blockedWrap = thirdNodes.find(item => item.tag === 'button' && item.textContent === 'Wrap');
  assert.doesNotThrow(() => click(blockedWrap));
});

test('double-click and Enter fit a column and persist the width without sorting', async () => {
  const saved = new Map(), storage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
  const setup = { rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }] };
  const options = { localStorage: storage, domConnected: true };
  const first = await render('/jam-edit/', '?jamId=jam-1', setup, options);
  const nodes = descendants(first.elements['jam-content'].children);
  const header = nodes.find(item => item.tag === 'th' && item.children[0]?.textContent === 'Song');
  const resize = nodes.find(item => item.attrs?.['aria-label'] === 'Resize Song column');
  let prevented = false, stopped = false;
  resize.listeners.dblclick({ preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } });
  assert.equal(prevented, true); assert.equal(stopped, true);
  assert.equal(header.style.width, '182px');
  assert.equal(header.attrs['aria-sort'], undefined);
  assert.equal(JSON.parse(saved.get('random-rockers-jam-column-widths-v1')).Song, 182);
  const second = await render('/jam-edit/', '?jamId=jam-1', setup, options);
  const restored = descendants(second.elements['jam-content'].children);
  assert.equal(restored.find(item => item.tag === 'th' && item.children[0]?.textContent === 'Song').style.width, '182px');
  assert.doesNotThrow(() => restored.find(item => item.attrs?.['aria-label'] === 'Resize Song column').listeners.keydown({ key: 'Enter', preventDefault() {}, stopPropagation() {} }));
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

  test('set list column widths survive rerenders and reloads in browser storage', async () => {
    const saved = new Map(), storage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
    const setup = { rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }] };
    const options = { localStorage: storage, domConnected: true };
    const first = await render('/jam-edit/', '?jamId=jam-1', setup, options);
    const resize = descendants(first.elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Resize Song column');
    let prevented = false;
    resize.listeners.keydown({ key: 'ArrowRight', preventDefault() { prevented = true; }, stopPropagation() {} });
    assert.equal(prevented, true);
    assert.equal(JSON.parse(saved.get('random-rockers-jam-column-widths-v1')).Song, 116);
    assert.equal(resize.attrs['aria-valuenow'], '116');
    const second = await render('/jam-edit/', '?jamId=jam-1', setup, options);
    const nodes = descendants(second.elements['jam-content'].children);
    const header = nodes.find(node => node.tag === 'th' && node.children[0]?.textContent === 'Song');
    assert.equal(header.style.width, '116px');
    assert.ok(nodes.some(node => node.tag === 'table' && node.className === 'library-table resized-table'));
    const blockedStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
    const third = await render('/jam-edit/', '?jamId=jam-1', setup, { localStorage: blockedStorage, domConnected: true });
    const handle = descendants(third.elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Resize Song column');
    assert.doesNotThrow(() => handle.listeners.keydown({ key: 'ArrowLeft', preventDefault() {}, stopPropagation() {} }));
  });
  const nodes = descendants(elements['jam-content'].children);
  const help = nodes.find(node => node.className === 'volunteer-help');
  assert.equal(help.textContent, 'Check a role to volunteer, or uncheck it to withdraw. When a jam admin selects a volunteer, their name appears in green.');
  const table = nodes.find(node => node.tag === 'table' && node.className === 'library-table');
  const headings = table.children.find(node => node.tag === 'thead').children[0].children.map(node => node.textContent);
  assert.deepEqual(headings, ['Manage', 'EstStart', 'Song', 'Artist', 'Original Duration', 'Links', 'Vocal', 'Rhythm Guitar', 'Lead Guitar', 'Bass', 'Keys', 'Drums', 'Other', 'Notes']);
  const headerCells = table.children.find(node => node.tag === 'thead').children[0].children;
  assert.deepEqual(headerCells.slice(1, 5).map(node => node.className), ['song-time-column', 'song-title-column', 'song-artist-column', 'song-duration-column']);
  const songs = table.children.find(node => node.tag === 'tbody').children;
  assert.equal(songs.length, 2);
  const first = descendants(songs[0].children);
  assert.deepEqual(songs[0].children[0].children[0].children.map(node => node.className), ['reorder-handle', 'jam-manage-actions']);
  const actions = descendants(songs[0].children[0].children).filter(node => node.tag === 'a');
  assert.deepEqual(actions.map(node => node.textContent), ['Edit', 'Chat', 'Remove']);
  assert.equal(first.find(node => node.attrs?.['aria-label'] === 'Open chat for First song'), actions[1]);
  assert.equal(first.find(node => node.attrs?.['aria-label'] === 'First song: Vocal 1').checked, true);
  assert.equal(first.find(node => node.attrs?.['aria-label'] === 'First song: vocal 2').checked, false);
  assert.ok(first.some(node => node.attrs?.['aria-label'] === 'First song: Saxophone'));
  assert.ok(first.some(node => node.textContent === 'Saxophone'));
  assert.ok(first.some(node => node.textContent === 'Player One' && node.className === 'volunteer-selected'));
  click(first.find(node => node.attrs?.['aria-label'] === 'Edit details for First song'));
  const controls = descendants(elements['jam-app'].children);
  assert.ok(controls.some(node => node.textContent === 'Jam management'));
  assert.ok(controls.some(node => node.textContent === 'Add new part'));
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
  assert.deepEqual(headings.slice(-3), ['Removal reason', 'Notes', 'Actions']);
  const row = table.children.find(node => node.tag === 'tbody').children[0];
  const cells = row.children;
  assert.ok(descendants(cells[4].children).some(node => node.textContent === 'Player One'));
  assert.ok(descendants(cells[10].children).some(node => node.textContent === 'Saxophone'));
  assert.ok(descendants(cells[10].children).some(node => node.textContent === 'Maybe Player (tentative)'));
  assert.ok(descendants(cells.at(-3).children).some(node => node.textContent === 'No quorum'));
  click(descendants(cells.at(-2).children).find(node => node.attrs?.['aria-label'] === 'View notes for Test song'));
  let noteDialog = elements['jam-app'].children.find(node => node.tag === 'dialog');
  assert.ok(descendants(noteDialog.children).some(node => node.textContent === 'Original song notes'));
  click(descendants(noteDialog.children).find(node => node.textContent === 'Close'));
  await click(nodes().find(node => node.attrs?.['aria-label'] === 'Unremove Test song'));
  assert.deepEqual(JSON.parse(requests[1].rr_payload), { suggestionId: 's1', removed: false });
  assert.ok(!nodes().some(node => node.textContent === 'Removed Songs'));
  assert.equal(nodes().find(node => node.attrs?.['aria-label'] === 'Test song: Vocal').checked, true);
  click(nodes().find(node => node.attrs?.['aria-label'] === 'View notes for Test song'));
  noteDialog = elements['jam-app'].children.find(node => node.tag === 'dialog');
  assert.ok(descendants(noteDialog.children).some(node => node.textContent === 'Original song notes'));
  click(descendants(noteDialog.children).find(node => node.textContent === 'Close'));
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

test('jam song role controls place the checkbox before the performer picker', async () => {
  const { elements } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamparticipants: [{ rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
    rr_jamslots: [{ rr_jamslotid: 'slot-1', rr_role: 'Saxophone', _rr_suggestionid_value: 's1' }]
  });
  const nodes = descendants(elements['jam-content'].children);
  const cell = nodes.find(node => node.className?.split(' ').includes('jam-role-cell') && descendants(node.children).some(item => item.attrs?.['aria-label'] === 'Test song: Saxophone'));
  const block = cell.children[0], controls = block.children[0];
  assert.equal(controls.className, 'role-slot-controls');
  assert.deepEqual(controls.children.map(item => item.tag), ['input', 'select']);
  assert.equal(block.children[1].textContent, 'Saxophone');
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
  assert.deepEqual(headings, ['Edit', 'Song', 'Artist', 'Duration', 'Links', 'Vocal', 'Rhythm Guitar', 'Lead Guitar', 'Bass', 'Keys', 'Drums', 'Other']);
  const rows = table.children.find(node => node.tag === 'tbody').children;
  assert.equal(rows.length, 1);
  const known = descendants(rows[0].children).find(node => node.tag === 'input' && node.type === 'checkbox');
  assert.ok(known, JSON.stringify(created.map(node => [node.tag, node.type, node.textContent])));
  assert.equal(known.checked, true);
  assert.equal(known.attrs['aria-label'], 'Test song: Guitar');
  assert.ok(!nodes.some(node => node.textContent?.includes('I know')));
  assert.ok(created.some(node => node.tag === 'a' && node.textContent === 'Add song'));
  assert.ok(descendants(rows[0].children).some(node => node.tag === 'button' && node.attrs?.['aria-label'] === 'Edit details for Test song'));
});

test('song details dialog submits duration with its original value from both pages', async () => {
  const song = { rr_jamsongid: 'song-1', rr_name: 'Test song', rr_durmins: 3.5 };
  for (const [pathname, search] of [['/all-songs/', ''], ['/jam-edit/', '?jamId=jam-1']]) {
    const { elements, requests } = await render(pathname, search, {
      rr_jamsongs: [song],
      rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }]
    });
    const nodes = descendants(elements['jam-content'].children);
    click(nodes.find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
    const editor = elements['jam-app'].children.find(node => node.tag === 'dialog');
    assert.equal(editor.open, true);
    const controls = descendants(editor.children);
    const duration = controls.find(node => node.attrs?.['aria-label'] === 'Minutes');
    assert.equal(duration.value, song.rr_durmins);
    duration.value = '4.25';
    await controls.find(node => node.textContent === 'Save').listeners.click();
    assert.equal(requests[0].rr_action, 'editSong');
    assert.deepEqual(JSON.parse(requests[0].rr_payload), {
      songId: 'song-1', durationMinutes: '4.25', expectedDurationMinutes: 3.5,
      ...(pathname === '/jam-edit/' ? { jamId: ids.jam, suggestionId: 's1', note: '', expectedNote: '' } : {})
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
  nodes.find(node => node.attrs?.['aria-label'] === 'Minutes').value = '5.25';
  nodes.find(node => node.attrs?.['aria-label'] === 'New part').value = 'Saxophone';
  await nodes.find(node => node.textContent === 'Add part').listeners.click();
  assert.equal(requests[0].rr_action, 'addSongRole');
  assert.equal(dialog.open, true);
  assert.equal(nodes.find(node => node.attrs?.['aria-label'] === 'Minutes').value, '5.25');
  assert.ok(nodes.some(node => node.textContent === 'Guitar, Saxophone'));
  nodes.find(node => node.textContent === 'Cancel').listeners.click();
  assert.equal(elements['jam-app'].children.length, 0);
});

test('only site administrators can remove library parts and must confirm the effects', async () => {
  const viewer = await render('/all-songs/');
  click(descendants(viewer.elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
  assert.ok(!descendants(viewer.elements['jam-app'].children[0].children).some(node => node.attrs?.['aria-label'] === 'Remove library part Guitar'));

  let confirmed = false, prompt = '';
  const admin = await render('/all-songs/', '', {}, { globalAdmin: true, commandSucceeds: true,
    confirm: text => { prompt = text; return confirmed; },
    onCommand(request, rows) {
      if (request.rr_action === 'deleteSongRole') rows.rr_jamsongroles = rows.rr_jamsongroles.filter(item => item.rr_jamsongroleid !== ids.role);
    }
  });
  click(descendants(admin.elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
  const editor = admin.elements['jam-app'].children[0], nodes = () => descendants(editor.children);
  const duration = nodes().find(node => node.attrs?.['aria-label'] === 'Minutes'); duration.value = '5.25';
  await click(nodes().find(node => node.attrs?.['aria-label'] === 'Remove library part Guitar'));
  assert.match(prompt, /deletes recorded knowledge.*Existing jam roles, sign-ups, and play history remain/);
  assert.equal(admin.requests.length, 0);
  confirmed = true;
  await click(nodes().find(node => node.attrs?.['aria-label'] === 'Remove library part Guitar'));
  assert.equal(admin.requests[0].rr_action, 'deleteSongRole');
  assert.deepEqual(JSON.parse(admin.requests[0].rr_payload), { songId: 'song-1', songRoleId: ids.role, expectedRole: 'Guitar' });
  assert.ok(nodes().some(node => node.textContent === 'No parts defined.'));
  assert.equal(duration.value, '5.25');
  assert.equal(editor.open, true);

  const failed = await render('/all-songs/', '', {}, { globalAdmin: true });
  click(descendants(failed.elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
  const failedNodes = descendants(failed.elements['jam-app'].children[0].children);
  const remove = failedNodes.find(node => node.attrs?.['aria-label'] === 'Remove library part Guitar');
  await click(remove);
  assert.equal(remove.disabled, false);
  assert.ok(failedNodes.some(node => node.attrs?.role === 'status' && /Request failed/.test(node.textContent)));
});

test('dialog close buttons dismiss only their own dialog without saving', async () => {
  for (const mobile of [false, true]) {
    const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', {
      rr_jamparticipants: [{ rr_playername: 'Player One', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
      rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }]
    }, { mobile });
    click(descendants(elements['jam-content'].children).find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
    const dialog = elements['jam-app'].children[0], nodes = () => descendants(dialog.children);
    const duration = nodes().find(node => node.attrs?.['aria-label'] === 'Minutes'); duration.value = '5.25';
    click(nodes().find(node => node.textContent === 'Add new part' && node.tag === 'a'));
    const child = elements['jam-app'].children.find(item => item !== dialog);
    const childHeading = child.children[0], childClose = childHeading.children[1];
    assert.equal(childHeading.children[0].textContent, 'Add new part');
    assert.equal(childClose.attrs['aria-label'], 'Close dialog');
    assert.equal(childClose.type, 'button');
    click(childClose);
    assert.equal(child.open, false);
    assert.equal(dialog.open, true);
    assert.equal(duration.value, '5.25');
    const close = dialog.children[0].children[1];
    assert.equal(close.attrs['aria-label'], 'Close dialog');
    click(close);
    assert.equal(dialog.open, false);
    assert.equal(elements['jam-app'].children.length, 0);
    assert.equal(requests.length, 0);
  }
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
      if (request.rr_action === 'addSongLink') rows.rr_jamsonglinks.push({ rr_jamsonglinkid: 'link-new', rr_name: 'Video', rr_url: 'https://example.test', _rr_songid_value: 'song-1' });
    }
  });
  click(descendants(elements['jam-content'].children)
    .find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
  const dialog = elements['jam-app'].children[0];
  let nodes = descendants(dialog.children);
  nodes.find(node => node.attrs?.['aria-label'] === 'Minutes').value = '5.25';
  nodes.find(node => node.attrs?.['aria-label'] === 'Song notes').value = 'Draft note';
  assert.ok(!nodes.some(node => node.attrs?.['aria-label'] === 'New part' || node.attrs?.['aria-label'] === 'Link URL'));
  click(nodes.find(node => node.textContent === 'Add new part' && node.tag === 'a'));
  let child = elements['jam-app'].children.find(item => item !== dialog);
  let childNodes = descendants(child.children);
  childNodes.find(node => node.attrs?.['aria-label'] === 'New part').value = 'Saxophone';
  await click(childNodes.find(node => node.textContent === 'Save'));
  assert.equal(requests[0].rr_action, 'addSlot');
  assert.deepEqual(JSON.parse(requests[0].rr_payload), { suggestionId: 's1', role: 'Saxophone' });
  nodes = descendants(dialog.children);
  assert.equal(dialog.open, true);
  assert.ok(nodes.some(node => node.attrs?.['aria-label'] === 'Select performer for Saxophone'));
  click(nodes.find(node => node.textContent === 'Add link' && node.tag === 'a'));
  child = elements['jam-app'].children.find(item => item !== dialog); childNodes = descendants(child.children);
  childNodes.find(node => node.attrs?.['aria-label'] === 'Link text').value = 'Video';
  childNodes.find(node => node.attrs?.['aria-label'] === 'Link URL').value = 'https://example.test';
  await click(childNodes.find(node => node.textContent === 'Save'));
  assert.equal(requests[1].rr_action, 'addSongLink');
  assert.ok(descendants(dialog.children).some(node => node.textContent === 'Video — https://example.test'));
  assert.equal(nodes.find(node => node.attrs?.['aria-label'] === 'Minutes').value, '5.25');
  assert.equal(nodes.find(node => node.attrs?.['aria-label'] === 'Song notes').value, 'Draft note');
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
  }, { commandSucceeds: true, onCommand(request, rows) {
    if (request.rr_action !== 'editPlay') return;
    const payload = JSON.parse(request.rr_payload), play = rows.rr_jamplaies.find(item => item.rr_jamplayid === payload.playId);
    play.rr_startedat = payload.startedAt; play.rr_durationmins = Number(payload.durationMinutes);
    play.rr_endedat = new Date(Date.parse(payload.startedAt) + play.rr_durationmins * 60000).toISOString();
    rows.rr_jamplayplayers = rows.rr_jamplayplayers.filter(item => item._rr_playid_value !== play.rr_jamplayid);
    payload.playerIds.forEach(id => rows.rr_jamplayplayers.push({ _rr_playid_value: play.rr_jamplayid, _rr_contactid_value: id }));
  } });
  let nodes = descendants(elements['jam-content'].children);
  assert.ok(!nodes.some(node => node.textContent === 'Song history'));
  const table = nodes.find(node => node.tag === 'table' && node.className === 'library-table');
  const durationCell = table.children.find(node => node.tag === 'tbody').children[0].children[3];
  assert.deepEqual(durationCell.children.map(node => node.textContent), ['05:00']);
  assert.ok(!nodes.some(node => node.attrs?.['aria-label'] === 'Play stats for Test song'));
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
  const dialog = elements['jam-app'].children[0];
  const notes = descendants(dialog.children).find(node => node.attrs?.['aria-label'] === 'Song notes');
  notes.value = 'Unsaved note';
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
  await click(controls.find(node => node.textContent === 'Save play'));
  assert.equal(requests[0].rr_action, 'editPlay');
  assert.deepEqual(JSON.parse(requests[0].rr_payload), {
    playId: 'play-new', startedAt: new Date('2026-12-24T14:00:00').toISOString(), durationMinutes: '3.5',
    expectedStartedAt: '2026-12-24T12:00:00.000Z', expectedEndedAt: '2026-12-24T12:05:00.000Z',
    expectedDurationMinutes: 5, expectedPlayerIds: [ids.contact], playerIds: ['former']
  });
  assert.equal(dialog.open, true);
  assert.equal(notes.value, 'Unsaved note');
  assert.ok(controls.some(node => node.textContent === 'Play stats saved.'));
  duration.value = '4';
  await click(controls.find(node => node.textContent === 'Save play'));
  assert.equal(JSON.parse(requests[1].rr_payload).expectedDurationMinutes, 3.5);
  assert.deepEqual(JSON.parse(requests[1].rr_payload).expectedPlayerIds, ['former']);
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
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
  assert.ok(descendants(viewer.elements['jam-app'].children).some(node => node.textContent === 'Play stats'));
  assert.ok(!descendants(viewer.elements['jam-app'].children).some(node => node.textContent === 'Save play'));
  const readOnly = await render('/jam-edit/', '?jamId=jam-1', setup, { webRoles: '' });
  nodes = descendants(readOnly.elements['jam-content'].children);
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Play stats for Test song'));
  assert.ok(!descendants(readOnly.elements['jam-app'].children).some(node => node.textContent === 'Save play'));
});

test('completed songs lock sign-ups and Replay song creates an editable unplayed entry', async () => {
  const setup = {
    rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Jam', rr_startedat: '2026-12-24T11:00:00Z' }],
    rr_jamparticipants: [{ rr_playername: 'Player One', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', rr_playorder: 1, rr_notes: 'Keep this', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
    rr_jamslots: [{ rr_jamslotid: 'slot-1', rr_role: 'Vocal', _rr_suggestionid_value: 's1', _rr_selectedvolunteerid_value: 'v1' }],
    rr_jamvolunteers: [{ rr_jamvolunteerid: 'v1', rr_playername: 'Player One', _rr_contactid_value: ids.contact, _rr_slotid_value: 'slot-1' }],
    rr_jamplaies: [{ rr_jamplayid: 'p1', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 's1',
      rr_startedat: '2026-12-24T12:00:00Z', rr_endedat: '2026-12-24T12:03:00Z', rr_durationmins: 3 }]
  };
  const state = await render('/jam-edit/', '?jamId=jam-1', setup, { now: Date.parse('2026-12-24T13:00:00Z'), commandSucceeds: true,
    onCommand(request, rows) {
      if (request.rr_action !== 'cloneSong') return;
      rows.rr_jamsuggestions.push({ ...rows.rr_jamsuggestions[0], rr_jamsuggestionid: 's2', rr_playorder: 2 });
      rows.rr_jamslots.push({ ...rows.rr_jamslots[0], rr_jamslotid: 'slot-2', _rr_suggestionid_value: 's2', _rr_selectedvolunteerid_value: 'v2' });
      rows.rr_jamvolunteers.push({ ...rows.rr_jamvolunteers[0], rr_jamvolunteerid: 'v2', _rr_slotid_value: 'slot-2' });
    }
  });
  const nodes = () => descendants(state.elements['jam-content'].children);
  const rows = () => nodes().find(node => node.tag === 'table' && node.className === 'library-table')
    .children.find(node => node.tag === 'tbody').children;
  assert.ok(!nodes().some(node => node.attrs?.['aria-label'] === 'Test song: Vocal'));
  assert.ok(!nodes().some(node => node.attrs?.['aria-label'] === 'Select performer for Test song: Vocal'));
  assert.ok(nodes().some(node => node.attrs?.['aria-label'] === 'Vocal: Player One'));
  assert.ok(!nodes().some(node => node.attrs?.['aria-label'] === 'Start Test song'));
  click(nodes().find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
  const dialog = state.elements['jam-app'].children.find(item => item.tag === 'dialog');
  let controls = descendants(dialog.children);
  assert.equal(controls.find(node => node.textContent === 'Add new part').attrs['aria-disabled'], 'true');
  assert.equal(controls.find(node => node.attrs?.['aria-label'] === 'Select performer for Vocal').disabled, false);
  assert.ok(!controls.some(node => node.textContent === 'Start song'));
  await click(controls.find(node => node.textContent === 'Replay song'));
  assert.equal(state.requests[0].rr_action, 'cloneSong');
  assert.deepEqual(JSON.parse(state.requests[0].rr_payload), { suggestionId: 's1' });
  assert.equal(dialog.open, false);
  assert.equal(rows().length, 2);
  const old = rows().find(row => row.className === 'song-completed'), fresh = rows().find(row => row.className !== 'song-completed');
  assert.ok(old && fresh);
  assert.ok(!descendants(old.children).some(node => node.attrs?.['aria-label'] === 'Test song: Vocal'));
  assert.equal(descendants(fresh.children).find(node => node.attrs?.['aria-label'] === 'Test song: Vocal').disabled, false);
  assert.equal(descendants(fresh.children).find(node => node.attrs?.['aria-label'] === 'Select performer for Test song: Vocal').value, 'v2');
  assert.ok(descendants(fresh.children).some(node => node.attrs?.['aria-label'] === 'Start Test song'));
  click(descendants(fresh.children).find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
  controls = descendants(state.elements['jam-app'].children.find(item => item.tag === 'dialog').children);
  assert.equal(controls.find(node => node.attrs?.['aria-label'] === 'Song notes').value, 'Keep this');
});

test('playing and completed rows show only selected players and admins edit them in the dialog', async () => {
  for (const completed of [false, true]) {
    const state = await render('/jam-edit/', '?jamId=jam-1', {
      rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Jam', rr_startedat: '2026-12-24T11:00:00Z' }],
      rr_jamparticipants: [
        { rr_playername: 'Player One', rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact },
        { rr_playername: 'Second Player', rr_participationstatus: 'DroppedOut', _rr_jamid_value: ids.jam, _rr_contactid_value: 'other' },
        { rr_playername: 'Draft Player', _rr_jamid_value: ids.jam, _rr_contactid_value: 'draft' }
      ],
      rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
      rr_jamslots: [{ rr_jamslotid: 'slot', rr_role: 'Vocal', _rr_suggestionid_value: 's1', _rr_selectedvolunteerid_value: 'v1' }],
      rr_jamvolunteers: [
        { rr_jamvolunteerid: 'v1', rr_playername: 'Player One', _rr_contactid_value: ids.contact, _rr_slotid_value: 'slot' },
        { rr_jamvolunteerid: 'v2', rr_playername: 'Second Player', _rr_contactid_value: 'other', _rr_slotid_value: 'slot' }
      ],
      rr_jamplaies: [{ rr_jamplayid: 'play', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 's1',
        rr_startedat: '2026-12-24T12:00:00Z', ...(completed ? { rr_endedat: '2026-12-24T12:03:00Z', rr_durationmins: 3 } : {}) }],
      rr_jamplayplayers: [{ _rr_playid_value: 'play', _rr_contactid_value: ids.contact, rr_playername: 'Player One' }]
    }, { commandSucceeds: true, onCommand(request, rows) {
      if (request.rr_action === 'assignPlayedRole') {
        rows.rr_jamslots[0]._rr_selectedvolunteerid_value = 'v2';
        rows.rr_jamplayplayers = [{ _rr_playid_value: 'play', _rr_contactid_value: 'other', rr_playername: 'Second Player' }];
      }
    } });
    const nodes = () => descendants(state.elements['jam-content'].children);
    const row = () => nodes().find(item => item.tag === 'tr' && item.className === (completed ? 'song-completed' : 'song-playing'));
    let cells = descendants(row().children);
    assert.ok(cells.some(item => item.attrs?.['aria-label'] === 'Vocal: Player One'));
    assert.ok(!cells.some(item => item.textContent === 'Second Player' || item.tag === 'select' || item.type === 'checkbox'));
    click(cells.find(item => item.attrs?.['aria-label'] === 'Edit details for Test song'));
    const dialog = state.elements['jam-app'].children.find(item => item.tag === 'dialog');
    const pick = descendants(dialog.children).find(item => item.attrs?.['aria-label'] === 'Select performer for Vocal');
    assert.equal(pick.disabled, false);
    if (completed) descendants(dialog.children).find(item => item.attrs?.['aria-label'] === 'Played: Draft Player').checked = true;
    pick.value = 'v2'; await pick.listeners.change();
    assert.equal(state.requests[0].rr_action, 'assignPlayedRole');
    assert.deepEqual(JSON.parse(state.requests[0].rr_payload), { slotId: 'slot', playId: 'play', expectedVolunteerId: 'v1',
      expectedPlayerIds: [ids.contact], contactId: 'other' });
    cells = descendants(row().children);
    assert.ok(cells.some(item => item.attrs?.['aria-label'] === 'Vocal: Second Player'));
    if (completed) {
      const checks = descendants(dialog.children).filter(item => item.attrs?.['aria-label']?.startsWith('Played:'));
      assert.equal(checks.find(item => item.attrs['aria-label'] === 'Played: Player One').checked, false);
      assert.equal(checks.find(item => item.attrs['aria-label'] === 'Played: Second Player').checked, true);
      assert.equal(checks.find(item => item.attrs['aria-label'] === 'Played: Draft Player').checked, true);
      assert.ok(nodes().some(item => /^Played: 3\.00 min/.test(item.textContent || '')));
    }
  }
});

test('play duration updates while running, including after sorting and refresh', async () => {
  const started = Date.parse('2026-12-24T12:00:00Z'), options = { now: started, dateParseOverride: true };
  const state = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Jam', rr_startedat: '2026-12-24T11:00:00Z' }],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', rr_playorder: 1, _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }],
    rr_jamplaies: [{ rr_jamplayid: 'p1', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 's1',
      rr_startedat: '2026-12-24T12:00:00Z' }]
  }, options);
  const table = () => descendants(state.elements['jam-content'].children).find(node => node.tag === 'table' && node.className === 'library-table');
  const headers = () => table().children.find(node => node.tag === 'thead').children[0].children;
  const duration = () => {
    const index = headers().findIndex(node => node.children[0].textContent === 'Play duration');
    return table().children.find(node => node.tag === 'tbody').children[0].children[index].children[0];
  };
  const tick = () => state.intervals.filter(interval => interval.delay === 1000).at(-1).callback();
  assert.equal(duration().textContent, '0:00');
  options.now = started + 65000; tick();
  assert.equal(duration().textContent, '1:05');
  click(headers().find(node => node.children[0].textContent === 'Start time').children[0]);
  options.now = started + 66000; tick();
  assert.equal(duration().textContent, '1:06');
  state.rows.rr_jams[0].rr_description = 'Updated';
  await state.intervals.find(interval => interval.delay === 5000).callback();
  options.now = started + 130000; tick();
  assert.equal(duration().textContent, '2:10');
  state.rows.rr_jamplaies[0].rr_endedat = '2026-12-24T12:02:10Z';
  state.rows.rr_jamplaies[0].rr_durationmins = 2.17;
  await state.intervals.find(interval => interval.delay === 5000).callback();
  assert.equal(duration().textContent, '02:10');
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
  assert.deepEqual(table.children.find(item => item.tag === 'thead').children[0].children.slice(0, 5)
    .map(item => item.textContent), ['Manage', 'Start / Stop', 'Start time', 'Play duration', 'Song']);
  assert.equal(nodes().find(node => node.attrs?.['aria-label'] === 'Start Test song').disabled, false);
  await click(nodes().find(node => node.attrs?.['aria-label'] === 'Start Test song'));
  assert.deepEqual(JSON.parse(requests[0].rr_payload), { suggestionId: 's1' });
  assert.equal(requests[0].rr_action, 'startSong');
  const playingRow = nodes().find(node => node.tag === 'tr' && node.className === 'song-playing');
  assert.ok(playingRow);
  assert.ok(descendants(playingRow.children).some(node => node.className === 'visually-hidden' && node.textContent === ' (playing)'));
  assert.ok(!nodes().some(node => node.tag === 'tr' && node.className === 'song-playing' &&
    descendants(node.children).some(child => child.textContent === 'Other song')));
  assert.ok(nodes().some(node => node.textContent === songTime(started)));
  assert.equal(nodes().find(node => node.attrs?.['aria-label'] === 'Start Other song').disabled, true);
  await click(nodes().find(node => node.attrs?.['aria-label'] === 'Stop Test song'));
  assert.deepEqual(JSON.parse(requests[1].rr_payload), { playId: 'play-1' });
  assert.equal(requests[1].rr_action, 'endSong');
  assert.ok(nodes().some(node => node.textContent === '03:00'));
  assert.ok(!nodes().some(node => node.tag === 'tr' && node.className === 'song-playing'));
  assert.ok(nodes().some(node => node.textContent === songTime(started)));
  assert.equal(nodes().find(node => node.attrs?.['aria-label'] === 'Start Other song').disabled, false);
  assert.ok(!nodes().some(node => node.attrs?.['aria-label'] === 'Start Test song'));
  const completedRow = nodes().find(node => node.tag === 'tr' && node.className === 'song-completed');
  assert.ok(completedRow);
  assert.ok(descendants(completedRow.children).some(node => node.className === 'visually-hidden' && node.textContent === ' (completed)'));
});

test('only Going jam admins can reorder by drag, even when sorted', async () => {
  const setup = {
    rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Jam', rr_startedat: '2026-12-24T11:00:00Z' }],
    rr_jamparticipants: [{ rr_isjamadmin: true, rr_participationstatus: 'Going', _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
    rr_jamsongs: ['First', 'Second', 'Third'].map((name, i) => ({ rr_jamsongid: 'song-' + i, rr_name: name })),
    rr_jamsuggestions: ['First', 'Second', 'Third'].map((_, i) => ({ rr_jamsuggestionid: 's' + i,
      rr_playorder: i + 1, _rr_jamid_value: ids.jam, _rr_songid_value: 'song-' + i }))
  };
  const state = await render('/jam-edit/', '?jamId=jam-1', setup, { commandSucceeds: true, onCommand(request, rows) {
    if (request.rr_action !== 'reorder') return;
    const payload = JSON.parse(request.rr_payload);
    const order = rows.rr_jamsuggestions.slice().sort((a, b) => a.rr_playorder - b.rr_playorder);
    const index = order.findIndex(item => item.rr_jamsuggestionid === payload.suggestionId);
    const [item] = order.splice(index, 1);
    const target = order.findIndex(item => item.rr_jamsuggestionid === payload.targetSuggestionId);
    order.splice(target + (payload.position === 'after' ? 1 : 0), 0, item);
    order.forEach((item, index) => { item.rr_playorder = index + 1; });
  } });
  const nodes = () => descendants(state.elements['jam-content'].children);
  const table = () => nodes().find(item => item.tag === 'table' && item.className === 'library-table');
  const rows = () => table().children.find(item => item.tag === 'tbody').children;
  const names = () => rows().map(row => row.children.find(cell => cell.tag === 'th').textContent);
  assert.equal(descendants(rows()[0].children).find(item => item.className === 'reorder-handle').draggable, true);
  assert.ok(!nodes().some(item => /^Move (First|Second|Third) (up|down)$/.test(item.attrs?.['aria-label'] || '')));
  assert.ok(!nodes().some(item => item.textContent === 'Show set list order'));
  click(descendants(table().children).find(item => item.className === 'sort-header' && item.textContent === 'Song'));
  const dataTransfer = { setData() {} }, event = { preventDefault() {}, dataTransfer };
  const second = rows()[1], target = rows()[0], secondHandle = descendants(second.children).find(item => item.className === 'reorder-handle');
  assert.equal(secondHandle.draggable, true);
  secondHandle.listeners.dragstart(event); target.listeners.dragover(event); await target.listeners.drop(event);
  assert.deepEqual(JSON.parse(state.requests[0].rr_payload), { suggestionId: 's1', targetSuggestionId: 's0', position: 'before', expectedOrder: ['s0', 's1', 's2'] });
  assert.deepEqual(names(), ['Second', 'First', 'Third']);
  const first = rows()[0], third = rows()[2], handle = descendants(first.children).find(item => item.className === 'reorder-handle');
  handle.listeners.dragstart(event); third.listeners.dragover(event); await third.listeners.drop(event);
  assert.deepEqual(JSON.parse(state.requests[1].rr_payload), { suggestionId: 's1', targetSuggestionId: 's2', position: 'after', expectedOrder: ['s1', 's0', 's2'] });
  assert.deepEqual(names(), ['First', 'Third', 'Second']);
  click(descendants(table().children).find(item => item.className === 'sort-header' && item.textContent === 'Song'));
  assert.deepEqual(names(), ['First', 'Second', 'Third']);
  const sortedFirst = rows()[0], sortedLast = rows()[2], sortedHandle = descendants(sortedFirst.children).find(item => item.className === 'reorder-handle');
  assert.equal(sortedHandle.draggable, true);
  sortedHandle.listeners.dragstart(event); sortedLast.listeners.dragover(event); await sortedLast.listeners.drop(event);
  assert.deepEqual(JSON.parse(state.requests[2].rr_payload), { suggestionId: 's0', targetSuggestionId: 's2', position: 'after', expectedOrder: ['s0', 's2', 's1'] });
  assert.deepEqual(names(), ['Third', 'First', 'Second']);
  for (const [member, globalAdmin] of [
    [{ rr_isjamadmin: false, rr_participationstatus: 'Going' }, false],
    [{ rr_isjamadmin: true, rr_participationstatus: 'Tentative' }, false],
    [{ rr_isjamadmin: false, rr_participationstatus: 'Going' }, true]
  ]) {
    const viewer = await render('/jam-edit/', '?jamId=jam-1', { ...setup, rr_jamparticipants: [{ ...member,
      _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }] }, { globalAdmin });
    const visible = descendants(viewer.elements['jam-content'].children);
    assert.ok(!visible.some(item => item.className === 'reorder-handle' || item.textContent === 'Show set list order'));
    click(visible.find(item => item.attrs?.['aria-label'] === 'Edit details for First'));
    assert.ok(!descendants(viewer.elements['jam-app'].children).some(item => item.textContent === 'Move up' || item.textContent === 'Move down'));
  }
});

test('a failed drag preserves the active sort', async () => {
  const state = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamparticipants: [{ rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
    rr_jamsongs: [{ rr_jamsongid: 's1', rr_name: 'Zulu' }, { rr_jamsongid: 's2', rr_name: 'Alpha' }],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 'x1', rr_playorder: 1, _rr_jamid_value: ids.jam, _rr_songid_value: 's1' },
      { rr_jamsuggestionid: 'x2', rr_playorder: 2, _rr_jamid_value: ids.jam, _rr_songid_value: 's2' }]
  });
  const nodes = () => descendants(state.elements['jam-content'].children);
  click(nodes().find(item => item.className === 'sort-header' && item.textContent === 'Song'));
  const table = nodes().find(item => item.tag === 'table' && item.className === 'library-table');
  const body = table.children.find(item => item.tag === 'tbody');
  const [first, second] = body.children;
  const event = { preventDefault() {}, dataTransfer: { setData() {} } };
  descendants(first.children).find(item => item.className === 'reorder-handle').listeners.dragstart(event);
  await second.listeners.drop(event);
  assert.deepEqual(body.children.map(row => row.children.find(cell => cell.tag === 'th').textContent), ['Alpha', 'Zulu']);
  assert.equal(nodes().find(item => item.tag === 'th' && item.children[0]?.textContent === 'Song').attrs['aria-sort'], 'ascending');
});

test('starting a jam orders actual and estimated start times from earliest to latest', async () => {
  const setup = {
    rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Jam', rr_plannedstart: '2026-12-24T11:00:00Z' }],
    rr_jamparticipants: [{ rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
    rr_jamsongs: [
      { rr_jamsongid: 'song-1', rr_name: 'First', rr_durmins: 4 },
      { rr_jamsongid: 'song-2', rr_name: 'Second', rr_durmins: 3 },
      { rr_jamsongid: 'song-3', rr_name: 'Third', rr_durmins: 5 }
    ],
    rr_jamsuggestions: [1, 2, 3].map(n => ({ rr_jamsuggestionid: 's' + n, rr_playorder: n,
      _rr_jamid_value: ids.jam, _rr_songid_value: 'song-' + n }))
  };
  const { elements, intervals } = await render('/jam-edit/', '?jamId=jam-1', setup, {
    now: Date.parse('2026-12-24T11:20:00Z'), dateParseOverride: true, commandSucceeds: true,
    onCommand(request, rows) {
      const payload = JSON.parse(request.rr_payload);
      if (request.rr_action === 'startJam') {
        rows.rr_jams[0].rr_startedat = '2026-12-24T11:00:00Z';
        rows.rr_jams[0].rr_jamstatus = 'Started';
      }
      if (request.rr_action === 'startSong') rows.rr_jamplaies.push({
        rr_jamplayid: 'play-' + payload.suggestionId, _rr_jamid_value: ids.jam, _rr_suggestionid_value: payload.suggestionId,
        rr_startedat: payload.suggestionId === 's1' ? '2026-12-24T11:01:00Z' : '2026-12-24T11:10:00Z'
      });
      if (request.rr_action === 'endSong') rows.rr_jamplaies.find(play => !play.rr_endedat).rr_endedat = '2026-12-24T11:05:00Z';
    }
  });
  const nodes = () => descendants(elements['jam-content'].children);
  const table = () => nodes().find(item => item.tag === 'table' && item.className === 'library-table');
  const names = () => table().children.find(item => item.tag === 'tbody').children
    .map(row => row.children.find(cell => cell.tag === 'th').textContent);
  const startHeading = () => table().children.find(item => item.tag === 'thead').children[0].children
    .find(item => item.children[0].textContent === 'Start time');
  await click(nodes().find(item => item.textContent === 'Start jam'));
  assert.deepEqual(names(), ['First', 'Second', 'Third']);
  assert.equal(startHeading().attrs['aria-sort'], 'ascending');
  await intervals.find(interval => interval.delay === 5000).callback();
  assert.deepEqual(names(), ['First', 'Second', 'Third']);
  await click(nodes().find(item => item.attrs?.['aria-label'] === 'Start First'));
  await click(nodes().find(item => item.attrs?.['aria-label'] === 'Stop First'));
  await click(nodes().find(item => item.attrs?.['aria-label'] === 'Start Third'));
  assert.deepEqual(names(), ['First', 'Third', 'Second']);
  click(startHeading().children[0]);
  assert.equal(startHeading().attrs['aria-sort'], 'descending');
  assert.deepEqual(names(), ['Second', 'Third', 'First']);
  click(startHeading().children[0]);
  assert.deepEqual(names(), ['First', 'Third', 'Second']);
});

test('jam song headers sort underlying values and started jams default to earliest start first', async () => {
  const setup = {
    rr_jams: [{ rr_jamid: ids.jam, rr_name: 'Jam', rr_startedat: '2026-12-24T11:00:00Z' }],
    rr_jamparticipants: [{ rr_isjamadmin: true, _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
    rr_jamsongs: [
      { rr_jamsongid: 'song-1', rr_name: 'Zulu', rr_artist: 'Alpha', rr_durmins: 1.99 },
      { rr_jamsongid: 'song-2', rr_name: 'Alpha', rr_artist: 'Zulu', rr_durmins: 0.5 },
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
  assert.equal(headers.find(th => th.children[0].textContent === 'Start time').attrs['aria-sort'], 'ascending');
  assert.deepEqual(names(), ['Zulu', 'Alpha', 'Middle']);
  assert.equal(rows()[0].className, 'song-completed');
  assert.notEqual(rows()[1].className, 'song-completed');
  assert.notEqual(rows()[2].className, 'song-completed');
  sortBy('Start time');
  assert.deepEqual(names(), ['Middle', 'Alpha', 'Zulu']);
  sortBy('Song');
  assert.deepEqual(names(), ['Alpha', 'Middle', 'Zulu']);
  sortBy('Song');
  assert.deepEqual(names(), ['Zulu', 'Middle', 'Alpha']);
  sortBy('Artist');
  assert.deepEqual(names(), ['Zulu', 'Middle', 'Alpha']);
  sortBy('Vocal');
  assert.deepEqual(names(), ['Alpha', 'Zulu', 'Middle']);
  sortBy('Notes');
  assert.deepEqual(names(), ['Alpha', 'Zulu', 'Middle']);
  sortBy('Play duration');
  assert.deepEqual(names(), ['Alpha', 'Zulu', 'Middle']);
  sortBy('Play duration');
  assert.deepEqual(names(), ['Zulu', 'Alpha', 'Middle']);
  sortBy('Original Duration');
  assert.deepEqual(names(), ['Alpha', 'Zulu', 'Middle']);
  assert.ok(descendants(rows()[0].children).some(node => node.textContent === '00:30'));
  assert.ok(descendants(rows()[1].children).some(node => node.textContent === '01:59'));
  assert.ok(descendants(rows()[2].children).some(node => node.textContent === '—'));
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
  assert.deepEqual(headers().slice(0, 3), ['Manage', 'EstStart', 'Song']);
  assert.ok(!headers().includes('Start time'));
  assert.deepEqual(nodes().find(item => item.className === 'jam-start-row').children.map(item => item.textContent), ['Jam has not started.', 'Start jam']);
  click(nodes().find(item => item.tag === 'button' && item.className === 'sort-header' && item.textContent === 'Song'));
  await click(nodes().find(item => item.textContent === 'Start jam'));
  assert.equal(requests[0].rr_action, 'startJam');
  assert.deepEqual(headers().slice(0, 5), ['Manage', 'Start / Stop', 'Start time', 'Play duration', 'Song']);
  const startHeading = nodes().find(item => item.tag === 'th' && item.children[0]?.textContent === 'Start time');
  assert.equal(startHeading.className, 'song-time-column');
  assert.equal(startHeading.attrs['aria-sort'], 'ascending');
  assert.equal(nodes().find(item => item.textContent === 'End jam').attrs['aria-disabled'], undefined);
  await click(nodes().find(item => item.attrs?.['aria-label'] === 'Start Test song'));
  const blockedEnd = nodes().find(item => item.textContent === 'End jam');
  assert.equal(blockedEnd.attrs['aria-disabled'], 'true');
  const before = requests.length; await click(blockedEnd); assert.equal(requests.length, before);
  await click(nodes().find(item => item.attrs?.['aria-label'] === 'Stop Test song'));
  assert.equal(nodes().find(item => item.textContent === 'End jam').attrs['aria-disabled'], undefined);
  await click(nodes().find(item => item.textContent === 'End jam'));
  assert.equal(requests.at(-1).rr_action, 'endJam');
  assert.ok(nodes().some(item => item.textContent === 'Jam ended.'));
  assert.ok(!nodes().some(item => item.textContent === 'Start jam' || item.textContent === 'End jam'));
  assert.ok(!nodes().some(item => item.attrs?.['aria-label'] === 'Start Test song'));
  assert.deepEqual(headers().slice(0, 4), ['Manage', 'Start time', 'Play duration', 'Song']);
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
    assert.deepEqual(headers.slice(0, 4), ['Manage', 'Start time', 'Play duration', 'Song']);
    assert.ok(!headers.includes('Start / Stop'));
    const row = table.children.find(item => item.tag === 'tbody').children[0];
    assert.equal(row.children.length, headers.length);
    assert.ok(descendants(row.children[2].children).some(item => item.textContent === '03:00'));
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
    await nodes.find(node => node.tag === 'button' && node.textContent === 'Save').listeners.click();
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
    await nodes.find(node => node.tag === 'button' && node.textContent === 'Save').listeners.click();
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
  await nodes.find(node => node.tag === 'button' && node.textContent === 'Save').listeners.click();
  assert.equal(requests.length, 0);
  assert.ok(nodes.some(node => node.attrs?.role === 'status' && /already in this jam/.test(node.textContent)));
  title.value = 'Entirely new'; title.listeners.input();
  assert.equal(choices.value, '');
  await nodes.find(node => node.tag === 'button' && node.textContent === 'Save').listeners.click();
  assert.equal(requests[0].rr_action, 'suggestNewSong');
  assert.equal(JSON.parse(requests[0].rr_payload).title, 'Entirely new');
});

test('Add song lists matching library songs, flags jam duplicates and adds a selection', async () => {
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamsongs: [
      { rr_jamsongid: 's1', rr_name: 'Open Road', rr_artist: 'First Band' },
      { rr_jamsongid: 's2', rr_name: 'Open Sky', rr_artist: 'Second Band' },
      { rr_jamsongid: 's3', rr_name: 'Different', rr_artist: 'Second Band' },
      { rr_jamsongid: 's4', rr_name: 'Open Fire', rr_artist: 'Second Band' }
    ],
    rr_jamsuggestions: [
      { rr_jamsuggestionid: 'existing', rr_playorder: 1, _rr_jamid_value: ids.jam, _rr_songid_value: 's3' },
      { rr_jamsuggestionid: 'removed', rr_playorder: 2, _rr_jamid_value: ids.jam, _rr_songid_value: 's4', rr_isremoved: true }
    ]
  }, { commandSucceeds: true, onCommand(request, rows) {
    if (request.rr_action === 'suggest') {
      const payload = JSON.parse(request.rr_payload);
      rows.rr_jamsuggestions.push({ rr_jamsuggestionid: 'added', rr_playorder: 3, _rr_jamid_value: payload.jamId, _rr_songid_value: payload.songId });
    }
  } });
  const page = descendants(elements['jam-content'].children);
  assert.ok(!page.some(node => node.textContent === 'Add song from All Songs'));
  click(page.find(node => node.textContent === 'Add song'));
  const dialog = elements['jam-app'].children[0], nodes = descendants(dialog.children);
  const control = label => nodes.find(node => node.attrs?.['aria-label'] === label);
  const title = control('Song title'), band = control('Artist'), choices = control('Matching songs');
  const add = nodes.find(node => node.tag === 'button' && node.textContent === 'Save');
  assert.equal(choices.size, 8);
  assert.equal(choices.className, 'song-list');
  const matchLabel = nodes.find(node => node.tag === 'label' && node.children.includes(choices));
  const partsLabel = nodes.find(node => node.tag === 'label' && node.children.includes(control('Parts, comma separated')));
  const formPanel = dialog.children.find(node => node.id === 'add-song-find-panel');
  assert.ok(formPanel.children.indexOf(matchLabel) > formPanel.children.indexOf(partsLabel));
  assert.equal(choices.children.length, 5);
  assert.equal(choices.children.find(item => item.value === 's3').disabled, true);
  assert.match(choices.children.find(item => item.value === 's3').textContent, /already in jam/);
  assert.equal(choices.children.find(item => item.value === 's4').disabled, true);
  assert.match(choices.children.find(item => item.value === 's4').textContent, /restore in Removed Songs/);
  title.value = 'oPeN'; title.listeners.input();
  band.value = 'SECOND'; band.listeners.input();
  assert.deepEqual(choices.children.map(item => item.value), ['', 's4', 's2']);
  choices.value = 's2'; choices.listeners.change();
  await click(add);
  assert.equal(requests[0].rr_action, 'suggest');
  assert.deepEqual(JSON.parse(requests[0].rr_payload), { jamId: ids.jam, songId: 's2' });
  assert.equal(dialog.open, false);
  assert.ok(descendants(elements['jam-content'].children).some(node => node.textContent === 'Open Sky'));
});

test('Add song recommends attendee knowledge, filters matches, and adds the chosen existing song', async () => {
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamparticipants: [
      { rr_playername: 'Alice', _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact },
      { rr_playername: 'Bob', _rr_jamid_value: ids.jam, _rr_contactid_value: 'B' },
      { rr_playername: 'Tess', rr_participationstatus: 'Tentative', _rr_jamid_value: ids.jam, _rr_contactid_value: 'C' },
      { rr_playername: 'Dropped', rr_participationstatus: 'DroppedOut', _rr_jamid_value: ids.jam, _rr_contactid_value: 'D' }
    ],
    rr_jamsongs: [
      { rr_jamsongid: 'covered', rr_name: 'Covered', rr_artist: 'Band' },
      { rr_jamsongid: 'partial', rr_name: 'Partial', rr_artist: 'Other' },
      { rr_jamsongid: 'added', rr_name: 'Already added' },
      { rr_jamsongid: 'removed', rr_name: 'Removed' },
      { rr_jamsongid: 'none', rr_name: 'No parts' }
    ],
    rr_jamsongroles: [
      { rr_jamsongroleid: 'c1', _rr_songid_value: 'covered', rr_role: 'Voice' },
      { rr_jamsongroleid: 'c2', _rr_songid_value: 'covered', rr_role: 'Guitar' },
      { rr_jamsongroleid: 'p1', _rr_songid_value: 'partial', rr_role: 'Guitar' },
      { rr_jamsongroleid: 'p2', _rr_songid_value: 'partial', rr_role: 'Drums' },
      { rr_jamsongroleid: 'a1', _rr_songid_value: 'added', rr_role: 'Voice' },
      { rr_jamsongroleid: 'r1', _rr_songid_value: 'removed', rr_role: 'Voice' }
    ],
    rr_jamknowledges: [
      { _rr_songroleid_value: 'c1', _rr_contactid_value: 'CONTACT-1' },
      { _rr_songroleid_value: 'c2', _rr_contactid_value: 'CONTACT-1' },
      { _rr_songroleid_value: 'p1', _rr_contactid_value: 'CONTACT-1' },
      { _rr_songroleid_value: 'p1', _rr_contactid_value: 'b' },
      { _rr_songroleid_value: 'p2', _rr_contactid_value: 'c' },
      { _rr_songroleid_value: 'a1', _rr_contactid_value: 'CONTACT-1' },
      { _rr_songroleid_value: 'r1', _rr_contactid_value: 'CONTACT-1' }
    ],
    rr_jamsuggestions: [
      { rr_jamsuggestionid: 'a', _rr_jamid_value: ids.jam, _rr_songid_value: 'added' },
      { rr_jamsuggestionid: 'r', _rr_jamid_value: ids.jam, _rr_songid_value: 'removed', rr_isremoved: true }
    ]
  });
  click(descendants(elements['jam-content'].children).find(node => node.textContent === 'Add song'));
  const dialog = elements['jam-app'].children[0];
  const nodes = () => descendants(dialog.children);
  const control = label => nodes().find(node => node.attrs?.['aria-label'] === label);
  const tabs = () => nodes().filter(node => node.attrs?.role === 'tab');
  const results = () => nodes().find(node => node.className === 'attendee-song-results').children;
  assert.deepEqual(tabs().map(node => node.textContent), ['Find or create', 'Songs attendees know']);
  assert.equal(control('Include Alice').checked, true);
  assert.equal(control('Include Bob').checked, true);
  assert.equal(control('Include Tess').checked, false);
  assert.equal(control('Include Dropped'), undefined);
  click(tabs()[1]);
  assert.equal(tabs()[1].attrs['aria-selected'], 'true');
  assert.equal(nodes().find(node => node.textContent === 'Save').hidden, true);
  assert.deepEqual(results().map(row => row.children[0].children[0].textContent), ['Covered — Band']);
  assert.match(results()[0].children[0].children[1].textContent, /2\/2 parts covered.*1 attendee/);
  const parts = row => row.children[0].children.find(node => node.className === 'attendee-song-parts').children.map(node => node.textContent);
  assert.deepEqual(parts(results()[0]), ['Voice: Alice', 'Guitar: Alice']);
  const band = control('Filter by artist or band');
  band.value = '  bAn  '; band.listeners.input();
  assert.deepEqual(results().map(row => row.children[0].children[0].textContent), ['Covered — Band']);
  band.value = 'Covered'; band.listeners.input();
  assert.equal(results().length, 0);
  band.value = ''; band.listeners.input();
  assert.equal(results().length, 1);
  const filter = control('Song recommendation filter');
  filter.value = 'all'; filter.listeners.change();
  assert.deepEqual(results().map(row => row.children[0].children[0].textContent), ['Covered — Band']);
  filter.value = 'several'; filter.listeners.change();
  assert.equal(results().length, 0);
  control('Include Tess').checked = true; control('Include Tess').listeners.change();
  assert.deepEqual(results().map(row => row.children[0].children[0].textContent), ['Partial — Other']);
  band.value = 'band'; band.listeners.input();
  assert.equal(results().length, 0);
  band.value = 'other'; band.listeners.input();
  assert.equal(results().length, 1);
  assert.match(results()[0].children[0].children[1].textContent, /2\/2 parts covered/);
  assert.deepEqual(parts(results()[0]), ['Guitar: Alice', 'Drums: Tess']);
  const allKnown = results()[0].children[0].children.find(node => node.tag === 'details');
  assert.deepEqual(allKnown.children[1].children.map(node => node.textContent), ['Guitar: Alice, Bob', 'Drums: Tess']);
  control('Include Bob').checked = false; control('Include Bob').listeners.change();
  assert.deepEqual(parts(results()[0]), ['Guitar: Alice', 'Drums: Tess']);
  const search = control('Search recommended songs'); search.value = 'no match'; search.listeners.input();
  assert.equal(results().length, 0);
  search.value = 'partial'; search.listeners.input();
  assert.equal(results().length, 1);
  click(control('Use Partial by Other'));
  assert.equal(tabs()[0].attrs['aria-selected'], 'true');
  assert.equal(control('Song title').value, 'Partial');
  assert.equal(control('Matching songs').value, 'partial');
  await click(nodes().find(node => node.textContent === 'Save'));
  assert.deepEqual(JSON.parse(requests[0].rr_payload), { jamId: ids.jam, songId: 'partial' });
  assert.equal(requests[0].rr_action, 'suggest');
});

test('attendee recommendations require a compatible lineup as selection changes', async () => {
  const { elements } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamparticipants: [
      { rr_playername: 'Alice', _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact },
      { rr_playername: 'Bob', _rr_jamid_value: ids.jam, _rr_contactid_value: 'b' }
    ],
    rr_jamsongs: [{ rr_jamsongid: 'song', rr_name: 'Song' }],
    rr_jamsongroles: [
      { rr_jamsongroleid: 'bass', _rr_songid_value: 'song', rr_role: 'Bass' },
      { rr_jamsongroleid: 'guitar', _rr_songid_value: 'song', rr_role: 'Lead Guitar' }
    ],
    rr_jamknowledges: [
      { _rr_songroleid_value: 'bass', _rr_contactid_value: ids.contact },
      { _rr_songroleid_value: 'guitar', _rr_contactid_value: ids.contact },
      { _rr_songroleid_value: 'guitar', _rr_contactid_value: 'b' }
    ],
    rr_jamsuggestions: []
  });
  click(descendants(elements['jam-content'].children).find(node => node.textContent === 'Add song'));
  const dialog = elements['jam-app'].children[0], nodes = () => descendants(dialog.children);
  const control = label => nodes().find(node => node.attrs?.['aria-label'] === label);
  const results = () => nodes().find(node => node.className === 'attendee-song-results').children;
  click(nodes().find(node => node.textContent === 'Songs attendees know'));
  assert.equal(results().length, 1);
  assert.deepEqual(results()[0].children[0].children.find(node => node.className === 'attendee-song-parts').children.map(node => node.textContent),
    ['Bass: Alice', 'Lead Guitar: Bob']);
  control('Include Bob').checked = false; control('Include Bob').listeners.change();
  assert.equal(results().length, 0);
  control('Include Bob').checked = true; control('Include Bob').listeners.change();
  assert.equal(results().length, 1);
});

test('attendee recommendations can include mostly covered compatible lineups', async () => {
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamparticipants: [
      { rr_playername: 'Alice', _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact },
      { rr_playername: 'Bob', _rr_jamid_value: ids.jam, _rr_contactid_value: 'b' }
    ],
    rr_jamsongs: [{ rr_jamsongid: 'conflict', rr_name: 'Conflict', rr_artist: 'Band' },
      { rr_jamsongid: 'unfilled', rr_name: 'Unfilled', rr_artist: 'Other' }],
    rr_jamsongroles: [
      { rr_jamsongroleid: 'bass', _rr_songid_value: 'conflict', rr_role: 'Bass' },
      { rr_jamsongroleid: 'guitar', _rr_songid_value: 'conflict', rr_role: 'Lead Guitar' },
      { rr_jamsongroleid: 'drums', _rr_songid_value: 'conflict', rr_role: 'Drums' },
      { rr_jamsongroleid: 'voice', _rr_songid_value: 'unfilled', rr_role: 'Vocal' },
      { rr_jamsongroleid: 'guitar2', _rr_songid_value: 'unfilled', rr_role: 'Guitar' },
      { rr_jamsongroleid: 'drums2', _rr_songid_value: 'unfilled', rr_role: 'Drums' }
    ],
    rr_jamknowledges: [
      { _rr_songroleid_value: 'bass', _rr_contactid_value: ids.contact },
      { _rr_songroleid_value: 'guitar', _rr_contactid_value: ids.contact },
      { _rr_songroleid_value: 'drums', _rr_contactid_value: 'b' },
      { _rr_songroleid_value: 'voice', _rr_contactid_value: ids.contact },
      { _rr_songroleid_value: 'guitar2', _rr_contactid_value: ids.contact }
    ],
    rr_jamsuggestions: []
  });
  click(descendants(elements['jam-content'].children).find(node => node.textContent === 'Add song'));
  const dialog = elements['jam-app'].children[0], nodes = () => descendants(dialog.children);
  const control = label => nodes().find(node => node.attrs?.['aria-label'] === label);
  const results = () => nodes().find(node => node.className === 'attendee-song-results').children;
  click(nodes().find(node => node.textContent === 'Songs attendees know'));
  const coverage = control('Part coverage');
  assert.equal(coverage.value, 'complete');
  assert.equal(results().length, 0);
  coverage.value = 'majority'; coverage.listeners.change();
  assert.deepEqual(results().map(row => row.children[0].children[0].textContent), ['Conflict — Band', 'Unfilled — Other']);
  assert.match(results()[0].children[0].children[1].textContent, /2\/3 parts covered/);
  const parts = row => row.children[0].children.find(node => node.className === 'attendee-song-parts').children.map(node => node.textContent);
  assert.deepEqual(parts(results()[0]), ['Bass: Alice', 'Lead Guitar: Not covered in this lineup', 'Drums: Bob']);
  assert.deepEqual(parts(results()[1]), ['Vocal: Alice', 'Guitar: Alice', 'Drums: Not covered in this lineup']);
  const details = results()[1].children[0].children.find(node => node.tag === 'details');
  assert.deepEqual(details.children[1].children.map(node => node.textContent), ['Vocal: Alice', 'Guitar: Alice', 'Drums: No selected attendees']);
  const filter = control('Song recommendation filter'); filter.value = 'several'; filter.listeners.change();
  assert.deepEqual(results().map(row => row.children[0].children[0].textContent), ['Conflict — Band']);
  control('Include Bob').checked = false; control('Include Bob').listeners.change();
  assert.equal(results().length, 0);
  filter.value = 'all'; filter.listeners.change();
  assert.deepEqual(results().map(row => row.children[0].children[0].textContent), ['Unfilled — Other']);
  coverage.value = 'complete'; coverage.listeners.change();
  assert.equal(results().length, 0);
  coverage.value = 'majority'; coverage.listeners.change();
  click(control('Use Unfilled by Other'));
  assert.equal(control('Matching songs').value, 'unfilled');
  await click(nodes().find(node => node.textContent === 'Save'));
  assert.equal(requests[0].rr_action, 'suggest');
  assert.deepEqual(JSON.parse(requests[0].rr_payload), { jamId: ids.jam, songId: 'unfilled' });
});

test('attendee song recommendations handle empty selections and preserve a draft', async () => {
  const { elements } = await render('/jam-edit/', '?jamId=jam-1');
  click(descendants(elements['jam-content'].children).find(node => node.textContent === 'Add song'));
  const dialog = elements['jam-app'].children[0], nodes = () => descendants(dialog.children);
  const find = label => nodes().find(node => node.attrs?.['aria-label'] === label);
  const tabs = () => nodes().filter(node => node.attrs?.role === 'tab');
  find('Song title').value = 'My draft'; find('Minutes').value = '4';
  click(tabs()[1]);
  find('Include Player One').checked = false; find('Include Player One').listeners.change();
  assert.ok(nodes().some(node => node.textContent === 'Select at least one attendee to find songs.'));
  click(tabs()[0]);
  assert.equal(find('Song title').value, 'My draft');
  assert.equal(find('Minutes').value, '4');
});

test('touch Add song picker prompts to open existing songs and preserves filtering and selection', async () => {
  for (const [pathname, search] of [['/jam-edit/', '?jamId=jam-1'], ['/all-songs/', '']]) {
    const { elements, requests } = await render(pathname, search, {}, { mobile: true });
    click(descendants(elements['jam-content'].children).find(node => node.textContent === 'Add song'));
    const dialog = elements['jam-app'].children[0], nodes = descendants(dialog.children);
    const control = label => nodes.find(node => node.attrs?.['aria-label'] === label);
    const choices = control('Matching songs'), title = control('Song title');
    assert.equal(choices.size, 1);
    assert.equal(choices.value, '');
    assert.equal(choices.children[0].textContent, 'Tap here to select an existing song');
    assert.ok(choices.children.some(option => option.value === 'song-1'));
    title.value = 'No matching song'; title.listeners.input();
    assert.equal(choices.disabled, true);
    assert.equal(choices.children[0].textContent, 'No match found');
    title.value = ''; title.listeners.input();
    assert.equal(choices.disabled, false);
    assert.equal(choices.children[0].textContent, 'Tap here to select an existing song');
    choices.value = 'song-1'; choices.listeners.change();
    assert.equal(title.value, 'Test song');
    assert.equal(control('Artist').value, 'Test artist');
    await click(nodes.find(node => node.textContent === 'Save'));
    if (pathname === '/jam-edit/') {
      assert.equal(requests[0].rr_action, 'suggest');
      assert.equal(JSON.parse(requests[0].rr_payload).songId, 'song-1');
    } else {
      assert.equal(requests.length, 0);
      assert.ok(nodes.some(node => node.attrs?.role === 'status' && /already in All songs/.test(node.textContent)));
    }
  }
});

test('Add song handles no matches, removed songs and failed saves', async () => {
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamsongs: [{ rr_jamsongid: 'song-1', rr_name: 'Test song', rr_artist: 'Band' },
      { rr_jamsongid: 'removed', rr_name: 'Removed', rr_artist: 'Band' }],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 'removed-entry', _rr_jamid_value: ids.jam, _rr_songid_value: 'removed', rr_isremoved: true }]
  });
  click(descendants(elements['jam-content'].children).find(node => node.textContent === 'Add song'));
  const dialog = elements['jam-app'].children[0], nodes = descendants(dialog.children);
  const title = nodes.find(node => node.attrs?.['aria-label'] === 'Song title');
  const choices = nodes.find(node => node.attrs?.['aria-label'] === 'Matching songs');
  const add = nodes.find(node => node.tag === 'button' && node.textContent === 'Save');
  const status = elements['jam-app'].children[0].children.find(node => node.attrs?.role === 'status');
  title.value = 'no matches'; title.listeners.input();
  assert.equal(choices.disabled, true);
  assert.equal(choices.children[0].textContent, 'No match found');
  await click(add);
  assert.equal(requests[0].rr_action, 'suggestNewSong');
  requests.length = 0;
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
  const title = control('Song title'), artist = control('Artist');
  const duration = control('Minutes'), roles = control('Parts, comma separated'), matches = control('Matching songs');
  duration.value = '4'; roles.value = 'Mandolin';
  title.value = 'Test song'; artist.value = 'Test artist'; title.listeners.input();
  assert.equal(duration.disabled, true);
  assert.equal(roles.disabled, true);
  assert.ok(matches.children.some(option => option.value === 'song-1'));
  await nodes.find(node => node.tag === 'button' && node.textContent === 'Save').listeners.click();
  assert.equal(requests.length, 0);
  assert.ok(nodes.some(node => node.attrs?.role === 'status' && /already in All songs/.test(node.textContent)));
  title.value = 'A different song'; title.listeners.input();
  assert.equal(duration.value, '4');
  assert.equal(roles.value, 'Mandolin');
  nodes.find(node => node.tag === 'button' && node.textContent === 'Cancel').listeners.click();
  assert.equal(dialog.open, false);
  assert.equal(requests.length, 0);
});

test('successful add-song actions close the dialog and refresh the page', async () => {
  for (const [pathname, search] of [['/all-songs/', ''], ['/jam-edit/', '?jamId=jam-1']]) {
    const { elements, requests } = await render(pathname, search, {}, { commandSucceeds: true });
    click(descendants(elements['jam-content'].children).find(node => node.tag === 'a' && node.textContent === 'Add song'));
    const dialog = elements['jam-app'].children[0], nodes = descendants(dialog.children);
    nodes.find(node => node.attrs?.['aria-label'] === 'Song title').value = 'New song';
    await nodes.find(node => node.tag === 'button' && node.textContent === 'Save').listeners.click();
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
    if (request.rr_action === 'editSong') rows.rr_jamsuggestions[0].rr_notes = payload.note;
    if (request.rr_action === 'postMessage') messages.push({
      _rr_jamid_value: payload.jamId, _rr_suggestionid_value: payload.suggestionId || null,
      rr_playername: 'You', rr_message: payload.message, createdon: '2026-12-01T14:00:00Z'
    });
  } });
  let nodes = descendants(elements['jam-content'].children);
  const table = nodes.find(node => node.className === 'library-table');
  assert.ok(descendants(table.children).some(node => node.textContent === 'Notes'));
  click(descendants(table.children).find(node => node.attrs?.['aria-label'] === 'View notes for Test song'));
  let noteDialog = elements['jam-app'].children.find(node => node.tag === 'dialog');
  assert.ok(descendants(noteDialog.children).some(node => node.textContent === 'Original note'));
  click(descendants(noteDialog.children).find(node => node.textContent === 'Close'));
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
  let dialog = elements['jam-app'].children[0];
  let controls = descendants(dialog.children);
  controls.find(node => node.attrs?.['aria-label'] === 'Song notes').value = 'Updated note';
  await click(controls.find(node => node.textContent === 'Save'));
  assert.deepEqual(JSON.parse(requests[0].rr_payload), {
    songId: 'song-1', durationMinutes: '', expectedDurationMinutes: '',
    jamId: ids.jam, suggestionId: 's1', note: 'Updated note', expectedNote: 'Original note'
  });
  nodes = descendants(elements['jam-content'].children);
  click(nodes.find(node => node.attrs?.['aria-label'] === 'View notes for Test song'));
  noteDialog = elements['jam-app'].children.find(node => node.tag === 'dialog');
  assert.ok(descendants(noteDialog.children).some(node => node.textContent === 'Updated note'));
  click(descendants(noteDialog.children).find(node => node.textContent === 'Close'));

  const sidebar = nodes.find(node => node.className === 'jam-sidebar');
  assert.ok(descendants(sidebar.children).some(node => node.tag === 'h2' && node.textContent === 'Participants'));
  let chat = descendants(sidebar.children).find(node => node.className === 'chat-window');
  assert.ok(chat);
  controls = descendants(chat.children);
  assert.ok(controls.some(node => node.textContent === 'General hello'));
  assert.ok(controls.some(node => node.textContent === 'Song hello'));
  const filter = controls.find(node => node.attrs?.['aria-label'] === 'Chat messages to show');
  filter.value = 'general'; filter.listeners.change();
  controls = descendants(chat.children);
  assert.ok(controls.some(node => node.textContent === 'General hello'));
  assert.ok(!controls.some(node => node.textContent === 'Song hello'));
  const generalInput = controls.find(node => node.attrs?.['aria-label'] === 'Jam message');
  generalInput.value = 'General reply';
  await enter(generalInput);
  assert.equal(messages.at(-1)._rr_suggestionid_value, null);

  nodes = descendants(elements['jam-content'].children);
  chat = nodes.find(node => node.className === 'chat-window');
  assert.equal(descendants(chat.children).find(node => node.attrs?.['aria-label'] === 'Chat messages to show').value, 'general');
  assert.equal(descendants(chat.children).find(node => node.attrs?.['aria-label'] === 'Jam message').value, '');
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Open chat for Test song'));
  controls = descendants(chat.children);
  assert.ok(controls.some(node => node.textContent === 'Song hello'));
  assert.ok(!controls.some(node => node.textContent === 'General hello'));
  const songInput = controls.find(node => node.attrs?.['aria-label'] === 'Song message');
  songInput.value = 'Song reply';
  await enter(songInput);
  assert.equal(messages.at(-1)._rr_suggestionid_value, 's1');
  nodes = descendants(elements['jam-content'].children);
  chat = nodes.find(node => node.className === 'chat-window');
  assert.equal(descendants(chat.children).find(node => node.attrs?.['aria-label'] === 'Chat messages to show').value, 'song:s1');
  assert.ok(descendants(chat.children).some(node => node.textContent === 'Song reply'));
  assert.ok(!descendants(chat.children).some(node => node.textContent === 'Sent.'));
});

test('compact chat composer sends on Enter but not during multiline editing or IME composition', async () => {
  const { elements, requests } = await render('/jam-edit/', '?jamId=jam-1', {}, { commandSucceeds: true });
  let nodes = descendants(elements['jam-content'].children);
  const input = nodes.find(node => node.attrs?.['aria-label'] === 'Jam message');
  assert.equal(input.rows, 1);
  assert.equal(input.placeholder, 'type message here');
  assert.equal(input.attrs.enterkeyhint, 'send');
  assert.ok(!nodes.some(node => node.tag === 'button' && node.textContent === 'Send'));
  assert.ok(nodes.some(node => node.id === input.attrs['aria-describedby'] && /Shift\+Enter/.test(node.textContent)));
  input.value = '  ';
  assert.equal(await enter(input), true);
  assert.equal(requests.length, 0);
  input.value = 'First line\nSecond line';
  for (const modifiers of [{ shiftKey: true }, { isComposing: true }, { keyCode: 229 }, { ctrlKey: true }])
    assert.equal(await enter(input, modifiers), false);
  assert.equal(requests.length, 0);
  assert.equal(await enter(input), true);
  assert.equal(JSON.parse(requests[0].rr_payload).message, 'First line\nSecond line');
  nodes = descendants(elements['jam-content'].children);
  assert.equal(nodes.find(node => node.attrs?.['aria-label'] === 'Jam message').value, '');
});

test('chat follows new messages without interrupting someone reading older messages', async () => {
  const message = n => ({ rr_jammessageid: 'm' + n, _rr_jamid_value: ids.jam, rr_playername: 'Alex',
    rr_message: 'Message ' + n, createdon: '2026-12-01T12:00:' + String(n).padStart(2, '0') + 'Z' });
  const { elements, intervals, rows } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jammessages: [1, 2, 3, 4, 5].map(message)
  }, { chatMetrics: true, commandSucceeds: true, onCommand(request, data) {
    if (request.rr_action === 'postMessage') data.rr_jammessages = [...data.rr_jammessages, message(8)];
  } });
  const nodes = () => descendants(elements['jam-content'].children);
  const list = () => nodes().find(item => item.className === 'chat-messages');
  const latest = () => nodes().find(item => item.className === 'chat-new-messages');
  const poll = intervals.find(interval => interval.delay === 5000);
  assert.equal(list().scrollTop, list().scrollHeight);
  list().scrollTop = 100; list().listeners.scroll();
  rows.rr_jammessages = [...rows.rr_jammessages, message(6)];
  await poll.callback();
  assert.equal(list().scrollTop, 100);
  assert.equal(latest().hidden, false);
  click(latest());
  assert.equal(list().scrollTop, list().scrollHeight);
  assert.equal(latest().hidden, true);
  rows.rr_jammessages = [...rows.rr_jammessages, message(7)];
  await poll.callback();
  assert.equal(list().scrollTop, list().scrollHeight);
  assert.equal(latest().hidden, true);
  list().scrollTop = 100; list().listeners.scroll();
  const input = nodes().find(item => item.attrs?.['aria-label'] === 'Jam message');
  input.value = 'My reply';
  await enter(input);
  assert.equal(list().scrollTop, list().scrollHeight);
  assert.ok(!nodes().some(item => item.textContent === 'Sent.'));
  assert.ok(nodes().some(item => item.attrs?.role === 'status' && item.hidden));
});

test('chat refreshes while composing without replacing the input or interrupting older messages', async () => {
  const reads = [];
  const message = n => ({ rr_jammessageid: 'm' + n, _rr_jamid_value: ids.jam, rr_playername: 'Alex',
    rr_message: 'Message ' + n, createdon: '2026-12-01T12:00:' + String(n).padStart(2, '0') + 'Z' });
  const { elements, intervals, rows, document } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jammessages: [1, 2, 3, 4, 5].map(message)
  }, { chatMetrics: true, onRead: table => reads.push(table) });
  const nodes = () => descendants(elements['jam-content'].children);
  const list = nodes().find(item => item.className === 'chat-messages');
  const input = nodes().find(item => item.attrs?.['aria-label'] === 'Jam message');
  input.value = 'Draft message'; input.listeners.input(); document.activeElement = input;
  list.scrollTop = 100; list.listeners.scroll();
  rows.rr_jammessages = [...rows.rr_jammessages, message(6)];
  reads.length = 0;
  await intervals.find(interval => interval.delay === 10000).callback();
  assert.deepEqual(reads, ['rr_jammessages']);
  assert.equal(nodes().find(item => item.attrs?.['aria-label'] === 'Jam message'), input);
  assert.equal(document.activeElement, input);
  assert.equal(input.value, 'Draft message');
  assert.equal(list.scrollTop, 100);
  assert.ok(descendants(list.children).some(item => item.textContent === 'Message 6'));
  assert.equal(nodes().find(item => item.className === 'chat-new-messages').hidden, false);
  document.hidden = true;
  reads.length = 0;
  await intervals.find(interval => interval.delay === 10000).callback();
  assert.deepEqual(reads, []);
});

test('chat refresh reports errors and retries without losing the draft', async () => {
  let failing = false;
  const { elements, intervals, rows } = await render('/jam-edit/', '?jamId=jam-1', {}, {
    onRead: table => { if (failing && table === 'rr_jammessages') throw new Error('offline'); }
  });
  const nodes = () => descendants(elements['jam-content'].children);
  const input = nodes().find(item => item.attrs?.['aria-label'] === 'Jam message');
  input.value = 'Keep draft'; input.listeners.input();
  const poll = intervals.find(interval => interval.delay === 10000);
  failing = true; await poll.callback();
  assert.equal(nodes().find(item => item.textContent === 'Chat refresh failed. Retrying.').hidden, false);
  failing = false;
  rows.rr_jammessages = [{ rr_jammessageid: 'new', _rr_jamid_value: ids.jam, rr_message: 'Recovered', createdon: '2026-12-01T12:00:00Z' }];
  await poll.callback();
  assert.equal(nodes().find(item => item.textContent === 'Chat refresh failed. Retrying.').hidden, true);
  assert.ok(nodes().some(item => item.textContent === 'Recovered'));
  assert.equal(input.value, 'Keep draft');
});

test('a chat refresh in flight does not update a replaced chat scope', async () => {
  let hold = false, release;
  const gate = new Promise(resolve => { release = resolve; });
  const { elements, intervals, rows } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }]
  }, { onRead: async table => { if (hold && table === 'rr_jammessages') { hold = false; await gate; } } });
  const nodes = () => descendants(elements['jam-content'].children);
  const poll = intervals.find(interval => interval.delay === 10000);
  rows.rr_jammessages = [{ rr_jammessageid: 'song-message', _rr_jamid_value: ids.jam, _rr_suggestionid_value: 's1',
    rr_message: 'Song update', createdon: '2026-12-01T12:00:00Z' }];
  hold = true;
  const pending = poll.callback();
  await new Promise(resolve => setTimeout(resolve, 0));
  click(nodes().find(item => item.attrs?.['aria-label'] === 'Open chat for Test song'));
  release(); await pending;
  assert.ok(!nodes().some(item => item.textContent === 'Song update'));
  await poll.callback();
  assert.ok(nodes().some(item => item.textContent === 'Song update'));
});

test('notes links open a full read-only dialog', async () => {
  const note = 'Beginning of the note. ' + 'Long content '.repeat(20) + '\nLast line.';
  for (const options of [{}, { webRoles: '' }, { mobile: true }]) {
    const state = await render('/jam-edit/', '?jamId=jam-1', {
      rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1', rr_notes: note }]
    }, options);
    const nodes = descendants(state.elements['jam-content'].children);
    const preview = nodes.find(item => item.attrs?.['aria-label'] === 'View notes for Test song');
    assert.equal(preview.tag, 'a'); assert.equal(preview.textContent, 'Notes');
    assert.ok(!nodes.some(item => item.attrs?.['aria-label'] === 'Edit notes for Test song'));
    click(preview);
    const dialog = state.elements['jam-app'].children.find(item => item.tag === 'dialog');
    assert.ok(descendants(dialog.children).some(item => item.className === 'song-notes-full' && item.textContent === note));
    assert.ok(!descendants(dialog.children).some(item => item.tag === 'textarea'));
    click(descendants(dialog.children).find(item => item.textContent === 'Close'));
    assert.equal(dialog.open, false);
  }
});

test('notes links also open for songs without notes', async () => {
  const state = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1' }]
  });
  click(descendants(state.elements['jam-content'].children).find(item => item.attrs?.['aria-label'] === 'View notes for Test song'));
  const dialog = state.elements['jam-app'].children.find(item => item.tag === 'dialog');
  assert.ok(descendants(dialog.children).some(item => item.textContent === 'No notes.'));
});

test('notes are read-only for a tentative participant', async () => {
  const { elements } = await render('/jam-edit/', '?jamId=jam-1', {
    rr_jamparticipants: [{ rr_playername: 'Player One', rr_participationstatus: 'Tentative', _rr_jamid_value: ids.jam, _rr_contactid_value: ids.contact }],
    rr_jamsuggestions: [{ rr_jamsuggestionid: 's1', _rr_jamid_value: ids.jam, _rr_songid_value: 'song-1', rr_notes: 'Shared note' }]
  });
  const nodes = descendants(elements['jam-content'].children);
  assert.ok(nodes.some(node => node.textContent === 'Notes' && node.attrs?.['aria-label'] === 'View notes for Test song'));
  assert.ok(!nodes.some(node => node.attrs?.['aria-label'] === 'Edit notes for Test song'));
  click(nodes.find(node => node.attrs?.['aria-label'] === 'Edit details for Test song'));
  const editor = elements['jam-app'].children.find(item => item.tag === 'dialog');
  assert.equal(descendants(editor.children).find(item => item.attrs?.['aria-label'] === 'Song notes').disabled, true);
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
  await enter(controls.find(node => node.attrs?.['aria-label'] === 'Song message'));
  assert.equal(requests[0].rr_action, 'postMessage');
  nodes = descendants(elements['jam-content'].children);
  chat = nodes.find(node => node.className === 'chat-window');
  controls = descendants(chat.children);
  assert.equal(controls.find(node => node.attrs?.['aria-label'] === 'Song message').value, 'Keep this draft');
  assert.ok(controls.some(node => node.attrs?.role === 'status' && /Request failed/.test(node.textContent)));
  assert.equal(nodes.find(node => node.id === 'jam-participants-panel').hidden, false);
});
