'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, 'jam-live-read.js'), 'utf8');

function run({ user = {}, table = 'rr_jams', cursor, retrieve } = {}) {
  const calls = [];
  const server = {
    User: user,
    Context: { QueryParameters: { table, cursor } },
    Connector: { Dataverse: { RetrieveMultipleRecords: (...args) => {
      calls.push(args);
      return retrieve ? retrieve(...args) : { IsSuccessStatusCode: true, Body: JSON.stringify({ value: [] }) };
    } } }
  };
  const context = { Server: server };
  vm.runInNewContext(source, context);
  return { result: JSON.parse(context.get()), calls };
}

test('reads only a fixed allowed selection and bypasses the server cache', () => {
  const { result, calls } = run();
  assert.deepEqual(result.value, []);
  assert.deepEqual(calls, [['rr_jams', '$select=rr_jamid,rr_name,rr_plannedstart,rr_startedat,rr_jamstatus,rr_description', true]]);
  assert.equal(result.next, '');
});

test('reads participant lifecycle status for the jam roster', () => {
  const { calls } = run({ table: 'rr_jamparticipants' });
  assert.ok(calls[0][1].includes('rr_participationstatus'));
});

test('rejects anonymous and unknown table requests without querying Dataverse', () => {
  for (const options of [{ user: null }, { table: 'contacts' }, { table: '__proto__' }]) {
    const { result, calls } = run(options);
    assert.ok(result.error);
    assert.equal(calls.length, 0);
  }
});

test('passes opaque continuation safely and returns the next token', () => {
  const cursor = '<cookie x="a&b"/>';
  const { result, calls } = run({
    cursor,
    retrieve: () => JSON.stringify({
      IsSuccessStatusCode: true,
      Body: JSON.stringify({ value: [{ rr_jamid: 'a' }], '@odata.nextLink': 'https://example.test/rr_jams?$skiptoken=' + encodeURIComponent(cursor) })
    })
  });
  assert.match(calls[0][1], /&\$skiptoken=%3Ccookie%20x%3D%22a%26b%22%2F%3E$/);
  assert.equal(result.next, cursor);
  assert.equal(result.value[0].rr_jamid, 'a');
});

test('fails closed on invalid continuation and hides backend error details', () => {
  const oversized = run({ cursor: 'x'.repeat(16001) });
  assert.equal(oversized.calls.length, 0);
  assert.equal(oversized.result.status, 400);
  const invalid = run({ retrieve: () => ({ IsSuccessStatusCode: true, Body: JSON.stringify({ value: [], '@odata.nextLink': 'https://example.test/?other=1' }) }) });
  assert.equal(invalid.result.status, 500);
  const failed = run({ retrieve: () => { throw new Error('private details'); } });
  assert.equal(failed.result.status, 500);
  assert.doesNotMatch(JSON.stringify(failed.result), /private/);
});

test('server and portal use identical fixed table selections', () => {
  const html = fs.readFileSync(path.join(__dirname, 'portal.html'), 'utf8');
  const portal = [...html.matchAll(/'(rr_\w+)\?\$select=([^']+)'/g)].map(([, table, columns]) => [table, columns]);
  const server = [...source.matchAll(/case "(rr_\w+)": selection = "([^"]+)"/g)].map(([, table, columns]) => [table, columns]);
  assert.equal(portal.length, 11);
  assert.deepEqual(server, portal);
});
