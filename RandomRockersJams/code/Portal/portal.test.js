'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('waits for document and portal runtime before loading data', async () => {
  const html = fs.readFileSync(path.join(__dirname, 'portal.html'), 'utf8');
  const blocks = [...html.matchAll(/<script>\s*([\s\S]*?)\s*<\/script>/g)];
  assert.equal(blocks.length, 3);
  let onReady;
  let requests = 0;
  const elements = {
    'jam-app': { dataset: { contact: 'a', globalAdmin: 'false' } },
    'jam-message': { textContent: 'Loading jams...' },
    'jam-content': { replaceChildren() {}, append() {} }
  };
  const document = {
    readyState: 'loading',
    getElementById: id => elements[id],
    addEventListener: (event, callback) => { if (event === 'DOMContentLoaded') onReady = callback; },
    createElement: () => ({ append() {}, setAttribute() {}, addEventListener() {} })
  };
  const window = {};
  const context = {
    document, window, Date, setTimeout, clearInterval, setInterval: () => 1,
    fetch: async (_url, options) => {
      assert.equal(options.headers.__RequestVerificationToken, 'test-csrf');
      requests++;
      return { ok: true, json: async () => ({ success: true, data: JSON.stringify({ value: [] }) }) };
    }
  };
  vm.runInNewContext(blocks[1][1], context);
  assert.equal(requests, 0);
  assert.equal(typeof onReady, 'function');
  onReady();
  assert.equal(requests, 0);
  window.shell = {
    getTokenDeferred: () => ({
      done(callback) { callback('test-csrf'); return this; },
      fail() { return this; }
    })
  };
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(requests, 13);
  assert.equal(elements['jam-message'].textContent, 'Page status: Ready.');
});

test('reports when the portal security helper never loads', () => {
  const html = fs.readFileSync(path.join(__dirname, 'portal.html'), 'utf8');
  const script = [...html.matchAll(/<script>\s*([\s\S]*?)\s*<\/script>/g)][1][1];
  const elements = {
    'jam-app': { dataset: { contact: 'a', globalAdmin: 'false' } },
    'jam-message': { textContent: '' },
    'jam-content': {}
  };
  let time = 0;
  const context = {
    document: { readyState: 'complete', getElementById: id => elements[id] },
    window: {}, Date: { now: () => time },
    setInterval: () => 1,
    setTimeout: callback => { time += 1000; callback(); },
    fetch: () => { throw new Error('Unexpected request'); }
  };
  vm.runInNewContext(script, context);
  assert.match(elements['jam-message'].textContent, /security helper did not load/);
  assert.equal(elements['jam-message'].className, 'page-status page-status-error');
});

test('site navigation keeps Jam links and hides the legacy menu items', () => {
  const html = fs.readFileSync(path.join(__dirname, 'portal.html'), 'utf8');
  const script = [...html.matchAll(/<script>\s*([\s\S]*?)\s*<\/script>/g)][2][1];
  const inserted = [];
  const list = {
    querySelectorAll: () => anchors,
    append() {}
  };
  const homeItem = {
    className: 'nav-item',
    parentElement: list,
    after(item) { inserted.push(item); }
  };
  const anchor = text => {
    const item = { hidden: false, parentElement: list };
    return {
      textContent: text, className: 'nav-link', item,
      setAttribute() {},
      closest: selector => selector === 'li' ? item : null,
      parentElement: null
    };
  };
  const home = {
    ...anchor('Home'),
    closest: selector => selector === 'li' ? homeItem : null
  };
  const pages = anchor('Pages'), contact = anchor('Contact us'), legacy = anchor('10011');
  const anchors = [home, pages, contact, legacy];
  const document = {
    readyState: 'complete',
    querySelectorAll: () => anchors,
    createElement: tag => ({
      tag, className: '', children: [],
      append(child) { this.children.push(child); }
    })
  };
  vm.runInNewContext(script, { document });
  assert.equal(home.textContent, 'Jams');
  assert.equal(home.href, '/');
  assert.equal(pages.item.hidden, true);
  assert.equal(contact.item.hidden, true);
  assert.equal(legacy.item.hidden, true);
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].children[0].textContent, 'All songs');
  assert.equal(inserted[0].children[0].href, '/all-songs/');
});

test('profile role template avoids unsupported loop else and escapes role names', () => {
  const template = fs.readFileSync(path.join(__dirname, 'profile-roles.liquid'), 'utf8');
  const loop = template.match(/{%\s*for role in user\.roles\s*%}([\s\S]*?){%\s*endfor\s*%}/);
  assert.ok(loop);
  assert.doesNotMatch(loop[1], /{%\s*else\s*%}/);
  assert.match(loop[1], /{{\s*role\s*\|\s*escape\s*}}/);
  assert.match(template, /{%\s*if user\.roles\.size == 0\s*%}[\s\S]*?None[\s\S]*?{%\s*endif\s*%}/);
});

test('site header puts navigation beside the logo and retains an accessible home link', () => {
  const html = fs.readFileSync(path.join(__dirname, 'portal.html'), 'utf8');
  const script = [...html.matchAll(/<script>\s*([\s\S]*?)\s*<\/script>/g)][2][1];
  const classes = [], textClasses = [], hostClasses = [], brandClasses = [], inserted = [];
  const title = { textContent: 'Random Rockers', parentElement: { classList: { add: value => textClasses.push(value) } } };
  const logo = { classList: { add: value => classes.push(value) } };
  const host = { classList: { add: value => hostClasses.push(value) }, querySelector: () => inserted[0] || null };
  const brand = {
    textContent: 'Random Rockers JAM SESSIONS', attrs: {}, parentElement: host,
    classList: { add: value => brandClasses.push(value) },
    querySelector: selector => selector === 'strong' ? title : logo,
    setAttribute(name, value) { this.attrs[name] = value; },
    after(node) { inserted.push(node); }
  };
  const oldItem = { hidden: false };
  const home = { textContent: 'Home', closest: selector => selector === 'header, .navbar' ? host : oldItem };
  const document = {
    readyState: 'complete',
    querySelectorAll: () => [brand, home],
    createElement: tag => ({
      tag, attrs: {}, children: [],
      setAttribute(name, value) { this.attrs[name] = value; },
      append(...children) { this.children.push(...children); }
    })
  };
  vm.runInNewContext(script, { document });
  assert.deepEqual(classes, ['rr-brand-logo']);
  assert.deepEqual(textClasses, ['rr-brand-text']);
  assert.deepEqual(hostClasses, ['rr-header-host']);
  assert.deepEqual(brandClasses, ['rr-header-brand']);
  assert.equal(brand.attrs['aria-label'], 'Random Rockers home');
  assert.equal(inserted[0].className, 'rr-header-nav');
  assert.equal(inserted[0].attrs['aria-label'], 'Jam organizer navigation');
  assert.deepEqual(inserted[0].children.map(node => [node.textContent, node.href]), [['Jams', '/'], ['All songs', '/all-songs/']]);
  assert.equal(oldItem.hidden, true);
});

test('follows fresh-read pagination through the server logic', async () => {
  const html = fs.readFileSync(path.join(__dirname, 'portal.html'), 'utf8');
  const script = [...html.matchAll(/<script>\s*([\s\S]*?)\s*<\/script>/g)][1][1];
  const elements = {
    'jam-app': { dataset: { contact: 'a', globalAdmin: 'false' } },
    'jam-message': { textContent: '' },
    'jam-content': { replaceChildren() {}, append() {} }
  };
  const urls = [];
  const context = {
    document: {
      readyState: 'complete', getElementById: id => elements[id],
      createElement: () => ({ append() {}, setAttribute() {}, addEventListener() {} })
    },
    window: { shell: { getTokenDeferred: () => ({
      done(callback) { callback('test-csrf'); return this; },
      fail() { return this; }
    }) } },
    Date, setTimeout, clearInterval, setInterval: () => 1,
    fetch: async url => {
      urls.push(url);
      const next = url.endsWith('?table=rr_jams') ? '<cookie&next>' : '';
      return { ok: true, json: async () => ({ success: true, data: JSON.stringify({ value: [], next }) }) };
    }
  };
  vm.runInNewContext(script, context);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(urls.length, 14);
  assert.ok(urls.some(url => url.includes('&cursor=%3Ccookie%26next%3E')));
  assert.equal(elements['jam-message'].textContent, 'Page status: Ready.');
});

test('reports every failed read without exposing response or network details', async () => {
  const html = fs.readFileSync(path.join(__dirname, 'portal.html'), 'utf8');
  const script = [...html.matchAll(/<script>\s*([\s\S]*?)\s*<\/script>/g)][1][1];
  const elements = {
    'jam-app': { dataset: { contact: 'a', globalAdmin: 'false' } },
    'jam-message': { textContent: '' },
    'jam-content': {}
  };
  const context = {
    document: { readyState: 'complete', getElementById: id => elements[id] },
    window: { shell: { getTokenDeferred: () => ({
      done(callback) { callback('test-csrf'); return this; },
      fail() { return this; }
    }) } },
    Date, setTimeout, clearInterval, setInterval: () => 1,
    fetch: async url => {
      if (url.includes('table=rr_jamparticipants')) {
        return { ok: false, status: 500, json: async () => ({ error: { code: '90040101', message: 'private response' } }) };
      }
      if (url.includes('table=rr_jamvolunteers')) {
        return { ok: false, status: 403, json: async () => ({ error: { code: 'bad code!', message: 'private response' } }) };
      }
      if (url.includes('table=rr_jamplaies')) throw new Error('private network details');
      return { ok: true, json: async () => ({ success: true, data: JSON.stringify({ value: [] }) }) };
    }
  };
  vm.runInNewContext(script, context);
  await new Promise(resolve => setTimeout(resolve, 20));
  const message = elements['jam-message'].textContent;
  assert.match(message, /rr_jamparticipants \(HTTP 500, code 90040101\)/);
  assert.match(message, /rr_jamvolunteers \(HTTP 403\)/);
  assert.match(message, /rr_jamplaies \(network or security-token error\)/);
  assert.doesNotMatch(message, /private|bad code|test-csrf/);
  assert.equal(elements['jam-message'].className, 'page-status page-status-error');
});

for (const canReadSelf of [true, false]) {
  test(`diagnoses contact association failure when self-read ${canReadSelf ? 'succeeds' : 'fails'}`, async () => {
    const html = fs.readFileSync(path.join(__dirname, 'portal.html'), 'utf8');
    const script = [...html.matchAll(/<script>\s*([\s\S]*?)\s*<\/script>/g)][1][1];
    const inputs = [], buttons = [], links = [], statuses = [];
    const elements = {
      'jam-app': { dataset: { contact: 'a', globalAdmin: 'true' }, append() {} },
      'jam-message': { textContent: '' },
      'jam-content': { replaceChildren() {}, append() {} }
    };
    const context = {
      document: {
        readyState: 'complete',
        getElementById: id => elements[id],
        createElement: tag => {
          const element = {
            textContent: '', value: '', append() {}, showModal() {}, remove() {},
            setAttribute(name, value) { if (name === 'role' && value === 'status') statuses.push(this); },
            addEventListener(event, callback) { this[event] = callback; }
          };
          if (tag === 'input') inputs.push(element);
          if (tag === 'button') buttons.push(element);
          if (tag === 'a') links.push(element);
          return element;
        }
      },
      window: { shell: { getTokenDeferred: () => ({
        done(callback) { callback('test-csrf'); return this; },
        fail() { return this; }
      }) } },
      Date, setTimeout, clearInterval, setInterval: () => 1,
      fetch: async (url, options) => {
        if (options.method === 'POST') {
          const command = JSON.parse(options.body);
          assert.equal(command.rr_action, 'createJam');
          assert.ok(!Object.keys(command).some(key => /contact/i.test(key)));
          return {
            ok: false, status: 403,
            json: async () => ({ error: { code: '90040106', message: 'Cannot associate contact.' } })
          };
        }
        if (url.startsWith('/_api/contacts(')) return canReadSelf
          ? { ok: true, json: async () => ({ contactid: 'a' }) }
          : { ok: false, status: 403, json: async () => ({ error: { message: 'private' } }) };
        return { ok: true, json: async () => ({ success: true, data: JSON.stringify({ value: [] }) }) };
      }
    };
    vm.runInNewContext(script, context);
    await new Promise(resolve => setTimeout(resolve, 20));
    links.find(link => link.textContent === 'Add jam').click({ preventDefault() {} });
    const fields = inputs.filter(input => input.type !== 'checkbox');
    fields[0].value = 'Test jam';
    fields[1].value = '2026-12-23T18:00';
    buttons.find(button => button.textContent === 'Save').click();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.match(statuses[0].textContent, canReadSelf
      ? /signed-in contact is readable/
      : /Signed-in contact read failed \(HTTP 403\)/);
    assert.doesNotMatch(statuses[0].textContent, /private|test-csrf/);
  });
}

test('existing portal Web API settings stay intact without exposing conversation writes', () => {
  const html = fs.readFileSync(path.join(__dirname, 'portal.html'), 'utf8');
  const settings = JSON.parse(fs.readFileSync(path.join(__dirname, 'portal-webapi-fields.json'), 'utf8'));
  const tables = {
    rr_jams: 'rr_jam', rr_jamparticipants: 'rr_jamparticipant', rr_jamsongs: 'rr_jamsong',
    rr_jamsongroles: 'rr_jamsongrole', rr_jamknowledges: 'rr_jamknowledge',
    rr_jamsuggestions: 'rr_jamsuggestion', rr_jamslots: 'rr_jamslot',
    rr_jamvolunteers: 'rr_jamvolunteer', rr_jamplaies: 'rr_jamplay',
    rr_jamplayplayers: 'rr_jamplayplayer'
  };
  const queries = [...html.matchAll(/'(rr_\w+)\?\$select=([^']+)'/g)];
  assert.equal(queries.length, Object.keys(tables).length + 3);
  for (const [, set, selection] of queries) {
    if (set === 'rr_jammessages' || set === 'rr_jamsonglinks' || set === 'rr_jamlinks') continue;
    const table = tables[set];
    assert.ok(table && settings[table], `Missing settings for ${set}`);
    for (const column of selection.split(',')) {
      if (set === 'rr_jamsuggestions' && column === 'rr_notes') continue;
      if (set === 'rr_jamsongs' && column === 'rr_rolerules') continue;
      if (column === 'createdon' || column === 'rr_contactmodifiedon') continue;
      const logical = column.replace(/^_(.+)_value$/, '$1');
      assert.ok(settings[table].includes(logical), `${table}.${logical} is not enabled`);
      assert.ok(settings[table].includes(column), `${table}.${column} is not enabled`);
    }
  }
  assert.ok(settings.rr_jamcommand.includes('rr_jamcommandid'));
  assert.ok(settings.rr_jamcommand.includes('rr_result'));
  assert.equal(settings.rr_jammessage, undefined);
  assert.equal(settings.rr_jamsonglink, undefined);
  assert.ok(!settings.rr_jamsuggestion.includes('rr_notes'));
  assert.ok(!settings.rr_jamsong.includes('rr_rolerules'));
});
