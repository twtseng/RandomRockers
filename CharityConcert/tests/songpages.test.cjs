const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'WebResources', 'cha_songpages.js'), 'utf8');
const setlistSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'WebResources', 'cha_setlist.js'), 'utf8');
const ids = Object.fromEntries(['user', 'other', 'concert', 'song', 'role', 'volunteer', 'privilege'].map((name, index) =>
    [name, `00000000-0000-0000-0000-${String(index + 1).padStart(12, '0')}`]));

function fixture({ admin = false, finalized = false, failWrite = false, definitions, pages = false, volunteers = [], settings, rosterPages = false, batchFailure = false } = {}) {
    const calls = [];
    const songs = [{ cha_songid: ids.song, cha_title: '<img src=x onerror=alert(1)>', cha_artist: 'Test Artist', cha_selected: true, cha_playorder: 1, cha_durmins: 3.5 }];
    const roles = [{ cha_songroleid: ids.role, _cha_songid_value: ids.song, cha_roletype: 710880000 }];
    const rows = volunteers.map(row => ({ ...row }));
    const context = vm.createContext({});
    vm.runInContext(source, context);
    vm.runInContext(setlistSource, context);
    const xrm = {
        Utility: {
            getEntityMetadata: async () => ({ Privileges: [{ PrivilegeType: 3, PrivilegeId: ids.privilege }] }),
            getGlobalContext: () => ({ userSettings: {
                userId: `{${ids.user}}`,
                getSecurityRolePrivilegesInfo: async () => admin ? { [ids.privilege]: { depth: 4 } } : {}
            } })
        },
        WebApi: {
            online: {
                executeMultiple: async batches => {
                    calls.push(['batch', batches]);
                    assert.equal(batches.length, 1);
                    assert.ok(Array.isArray(batches[0]), 'Order changes must be one atomic change set.');
                    if (failWrite) throw new Error('Insufficient permissions.');
                    if (finalized) throw new Error('This concert is inactive.');
                    if (batchFailure) return [{ ok: false, status: 400, statusText: 'Bad Request',
                        json: async () => ({ error: { message: 'Reordering was rejected.' } }) }];
                    for (const request of batches[0]) {
                        assert.equal(request.etn, 'cha_song');
                        assert.equal(request.getMetadata().operationType, 2);
                        assert.equal(request.getMetadata().operationName, 'Update');
                        assert.deepEqual(Object.keys(request.payload), ['cha_playorder']);
                    }
                    for (const request of batches[0]) {
                        songs.find(song => song.cha_songid === request.id).cha_playorder = request.payload.cha_playorder;
                    }
                    return batches[0].map(() => ({ ok: true, status: 204 }));
                }
            },
            retrieveRecord: async () => ({ cha_name: 'Current concert', statecode: finalized ? 1 : 0 }),
            retrieveMultipleRecords: async (entity, query) => {
                calls.push(['read', entity, query]);
                if (entity === 'environmentvariabledefinition') {
                    if (query.includes('cha_StartTime')) return { entities: settings ?? [
                        { schemaname: 'cha_StartTime', defaultvalue: '19:30' },
                        { schemaname: 'cha_BandSwitchMins', defaultvalue: '2' }
                    ] };
                    return { entities: definitions ?? [{ defaultvalue: ids.concert }] };
                }
                if (entity === 'cha_song') {
                    if (pages && !query.includes('skiptoken')) return { entities: [], nextLink: 'https://example.invalid/api/data/v9.2/cha_songs?$skiptoken=second' };
                    return { entities: query.includes('cha_selected eq true') ? songs.filter(song => song.cha_selected === true) : songs };
                }
                if (entity === 'cha_songrole') {
                    if (rosterPages && !query.includes('skiptoken')) return { entities: roles.slice(0, 1),
                        nextLink: 'https://example.invalid/api/data/v9.2/cha_songroles?$skiptoken=roles' };
                    return { entities: rosterPages ? roles.slice(1) : roles };
                }
                const visible = rows.filter(row => !query.includes('_ownerid_value eq ') || row._ownerid_value === ids.user);
                if (rosterPages && !query.includes('skiptoken')) return { entities: visible.slice(0, 1),
                    nextLink: 'https://example.invalid/api/data/v9.2/cha_rolevolunteers?$skiptoken=volunteers' };
                return { entities: rosterPages ? visible.slice(1) : visible };
            },
            createRecord: async (entity, data) => {
                calls.push(['create', entity, data]);
                if (failWrite) throw new Error('Insufficient permissions.');
                rows.push({ cha_rolevolunteerid: ids.volunteer, _cha_songroleid_value: ids.role, _ownerid_value: ids.user });
            },
            deleteRecord: async (entity, id) => {
                calls.push(['delete', entity, id]);
                if (failWrite) throw new Error('Insufficient permissions.');
                rows.splice(rows.findIndex(row => row.cha_rolevolunteerid === id), 1);
                if (roles[0]._cha_finalperformerid_value === ids.user) roles[0]._cha_finalperformerid_value = null;
            },
            updateRecord: async (entity, id, data) => {
                calls.push(['update', entity, id, data]);
                if (failWrite) throw new Error('Insufficient permissions.');
                if (entity === 'cha_songrole') {
                    const binding = data['cha_finalperformerid@odata.bind'];
                    const role = roles.find(role => role.cha_songroleid === id);
                    role._cha_finalperformerid_value = binding ? binding.match(/\(([^)]+)\)/)[1] : null;
                    role.cha_finalperformerid = rows.find(row => row._ownerid_value === role._cha_finalperformerid_value)?.owninguser ?? null;
                }
                if (entity === 'cha_song') {
                    for (const column of ['cha_playorder', 'cha_selected']) {
                        if (Object.hasOwn(data, column)) songs.find(song => song.cha_songid === id)[column] = data[column];
                    }
                }
            }
        }
    };
    return { calls, songs, roles, rows, xrm, page: context.CharitySongPages, setlist: context.CharitySetList,
        controller: context.CharitySongPages.createController(xrm) };
}

// Only the DOM surface used by the pages; real Dataverse calls remain mocked.
class Element {
    constructor(tag) {
        this.tagName = tag;
        this.children = [];
        this.attributes = {};
        this.events = {};
        this.value = '';
        this.dataset = {};
        this.text = '';
    }
    set textContent(value) { this.text = String(value); this.children = []; }
    get textContent() { return this.text + this.children.map(child => child.textContent).join(''); }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.text = ''; this.children = children; }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, callback) { this.events[name] = callback; }
    async fire(name) { if (!this.disabled) await this.events[name](); }
    querySelectorAll(selector) {
        const names = selector.split(',');
        return this.children.flatMap(child => [...(names.includes(child.tagName) ? [child] : []), ...child.querySelectorAll(selector)]);
    }
    focus() { this.focused = true; }
}

function documentFixture(admin = false, setlist = false) {
    const body = new Element('body');
    body.dataset.mode = setlist ? 'setlist' : admin ? 'admin' : 'volunteer';
    for (const id of (setlist ? ['concert', 'timing', 'refresh', 'status', 'warnings', 'setlist'] :
        ['concert', 'search', 'refresh', 'status', 'songs', ...(admin ? ['initialize'] : ['timing', 'warnings'])])) {
        const element = new Element(id === 'search' ? 'input' : 'div');
        element.id = id;
        body.append(element);
    }
    return { body, createElement: tag => new Element(tag), getElementById: id => {
        const visit = node => node.id === id ? node : node.children.map(visit).find(Boolean);
        return visit(body);
    } };
}

test('all song, role, and volunteer queries are scoped to Current Concert and follow pagination', async () => {
    const f = fixture({ pages: true });
    const state = await f.controller.load(false);
    assert.equal(state.songs.length, 1);
    assert.ok(f.calls.some(call => call[2] === '?$skiptoken=second'));
    for (const entity of ['cha_song', 'cha_songrole', 'cha_rolevolunteer']) {
        const query = f.calls.find(call => call[1] === entity)[2];
        assert.ok(query.includes(ids.concert));
        assert.ok(query.includes('statecode eq 0'));
    }
    const query = f.calls.find(call => call[1] === 'cha_rolevolunteer')[2];
    assert.ok(!query.includes('_ownerid_value eq '), 'The roster must include volunteers other than the signed-in user.');
    assert.ok(query.includes('owninguser($select=fullname,isdisabled)'));
});

test('set list loads only active selected songs for Current Concert and resolves environment overrides', async () => {
    const f = fixture({ admin: true, pages: true, settings: [
        { schemaname: 'cha_StartTime', defaultvalue: '19:00',
            environmentvariabledefinition_environmentvariablevalue: [{ value: '20:30' }] },
        { schemaname: 'cha_BandSwitchMins', defaultvalue: '0' }
    ] });
    const state = await f.controller.loadSetList();
    assert.equal(state.canEdit, true);
    assert.equal(state.settings.startTime, '20:30');
    assert.equal(state.settings.bandSwitchMins, '0');
    const query = f.calls.find(call => call[1] === 'cha_song')[2];
    assert.ok(query.includes(`_cha_concertid_value eq ${ids.concert}`));
    assert.ok(query.includes('cha_selected eq true and statecode eq 0'));
    assert.ok(query.includes('cha_playorder'));
    assert.ok(f.calls.some(call => call[2] === '?$skiptoken=second'));
    const roleQuery = f.calls.find(call => call[1] === 'cha_songrole')[2];
    assert.ok(roleQuery.includes(`cha_songid/_cha_concertid_value eq ${ids.concert}`));
    assert.ok(roleQuery.includes('cha_songid/cha_selected eq true'));
    assert.ok(roleQuery.includes('cha_finalperformerid($select=fullname)'));
});

test('organizers swap positions atomically without changing gaps or unrelated songs; participants cannot reorder', async () => {
    const f = fixture({ admin: true });
    f.songs.push({ cha_songid: ids.other, cha_title: 'Second', cha_playorder: 10 },
        { cha_songid: ids.volunteer, cha_title: 'Third', cha_playorder: 20 });
    await f.controller.swapSongs(f.songs, ids.song, ids.other);
    assert.deepEqual(f.songs.map(song => song.cha_playorder), [10, 1, 20]);
    const batch = f.calls.find(call => call[0] === 'batch')[1][0];
    assert.equal(batch.length, 2);
    await assert.rejects(f.controller.swapSongs(f.songs, ids.song, ids.song), /different songs/);
    await assert.rejects(f.controller.swapSongs(f.songs, ids.song, ids.concert), /different songs/);
    const participant = fixture();
    await assert.rejects(participant.controller.swapSongs(f.songs, ids.song, ids.other), /organizer/);
    assert.equal(participant.calls.filter(call => call[0] === 'batch').length, 0);
});

test('organizer pages initialize missing or duplicate positions, including a one-song set list', async () => {
    const single = fixture({ admin: true });
    single.songs[0].cha_playorder = null;
    const doc = documentFixture(true, true);
    await single.setlist.start(doc, single.xrm);
    assert.equal(single.songs[0].cha_playorder, 1);
    assert.equal(doc.getElementById(`up-${ids.song}`).disabled, true);
    assert.equal(doc.getElementById(`down-${ids.song}`).disabled, true);
    assert.match(doc.getElementById('setlist').textContent, /19:30:00/);
    assert.equal(single.calls.find(call => call[0] === 'batch')[1][0].length, 1);
    for (const setlist of [false, true]) {
        const f = fixture({ admin: true });
        f.songs[0].cha_title = 'Zulu';
        f.songs[0].cha_playorder = 3;
        f.songs.push(
            { cha_songid: ids.other, cha_title: 'Alpha', cha_selected: true, cha_playorder: 3 },
            { cha_songid: ids.volunteer, cha_title: 'Missing position', cha_selected: true, cha_playorder: null }
        );
        if (setlist) await f.controller.loadSetList();
        else await f.controller.load(true);
        assert.deepEqual(f.songs.map(song => song.cha_playorder), [2, 1, 3]);
        assert.equal(f.calls.filter(call => call[0] === 'batch').length, 1);
        if (setlist) await f.controller.loadSetList();
        else await f.controller.load(true);
        assert.equal(f.calls.filter(call => call[0] === 'batch').length, 1, 'Already ordered songs must not be rewritten.');
    }
});

test('participants and finalized concerts never initialize positions', async () => {
    for (const options of [{}, { admin: true, finalized: true }]) {
        const f = fixture(options);
        f.songs[0].cha_playorder = null;
        await f.controller.loadSetList();
        if (options.admin) await f.controller.load(true);
        else await f.controller.load(false);
        assert.equal(f.songs[0].cha_playorder, null);
        assert.equal(f.calls.filter(call => call[0] === 'batch').length, 0);
    }
});

test('administration swaps the visible neighbors when searching without moving hidden songs', async () => {
    const f = fixture({ admin: true });
    f.songs[0].cha_title = 'Match first';
    f.songs.push(
        { cha_songid: ids.other, cha_title: 'Hidden', cha_playorder: 2 },
        { cha_songid: ids.volunteer, cha_title: 'Match last', cha_playorder: 3 }
    );
    const doc = documentFixture(true);
    await f.page.start(doc, f.xrm);
    doc.getElementById('search').value = 'Match';
    await doc.getElementById('search').fire('input');
    assert.equal(doc.getElementById(`up-${ids.song}`).disabled, true);
    assert.equal(doc.getElementById(`down-${ids.volunteer}`).disabled, true);
    await doc.getElementById(`down-${ids.song}`).fire('click');
    assert.deepEqual(f.songs.map(song => song.cha_playorder), [3, 2, 1]);
    assert.equal(f.calls.find(call => call[0] === 'batch')[1][0].length, 2);
    const rows = doc.getElementById('songs').querySelectorAll('tbody')[0].children;
    assert.equal(rows.length, 2);
    assert.ok(rows[0].children[0].textContent.startsWith('Match last'));
    assert.ok(rows[1].children[0].textContent.startsWith('Match first'));
});

test('set list swaps selected neighbors without changing an unselected song between their positions', async () => {
    const f = fixture({ admin: true });
    f.songs.push(
        { cha_songid: ids.other, cha_title: 'Proposal', cha_selected: false, cha_playorder: 2, cha_durmins: 100 },
        { cha_songid: ids.volunteer, cha_title: 'Next selected', cha_selected: true, cha_playorder: 3, cha_durmins: 4 }
    );
    const doc = documentFixture(true, true);
    await f.setlist.start(doc, f.xrm);
    await doc.getElementById(`down-${ids.song}`).fire('click');
    assert.deepEqual(f.songs.map(song => song.cha_playorder), [3, 2, 1]);
    const rows = doc.getElementById('setlist').querySelectorAll('tbody')[0].children;
    assert.equal(rows.length, 2);
    assert.equal(rows[0].children[1].textContent, 'Next selected');
    assert.equal(rows[1].children[4].textContent, '19:36:00');
    assert.ok(!doc.getElementById('setlist').textContent.includes('Proposal'));
});

test('rejected transaction responses restore the unchanged order on both pages', async () => {
    for (const setlist of [false, true]) {
        const f = fixture({ admin: true, batchFailure: true });
        f.songs.push({ cha_songid: ids.other, cha_title: 'Second', cha_selected: true, cha_playorder: 2, cha_durmins: 4 });
        const doc = documentFixture(true, setlist);
        await (setlist ? f.setlist : f.page).start(doc, f.xrm);
        await doc.getElementById(`down-${ids.song}`).fire('click');
        assert.deepEqual(f.songs.map(song => song.cha_playorder), [1, 2]);
        assert.equal(doc.getElementById(`order-${ids.song}`).textContent, '1');
        assert.equal(doc.getElementById(`order-${ids.other}`).textContent, '2');
        assert.equal(doc.getElementById(`down-${ids.song}`).disabled, false);
        assert.match(doc.getElementById('status').textContent, /Reordering was rejected/);
    }
});

test('both pages disable all changes while a swap saves and ignore duplicate clicks', async () => {
    for (const setlist of [false, true]) {
        const f = fixture({ admin: true });
        f.songs.push({ cha_songid: ids.other, cha_title: 'Second', cha_selected: true, cha_playorder: 2, cha_durmins: 4 });
        const doc = documentFixture(true, setlist);
        await (setlist ? f.setlist : f.page).start(doc, f.xrm);
        const execute = f.xrm.WebApi.online.executeMultiple;
        let release;
        f.xrm.WebApi.online.executeMultiple = async requests => {
            await new Promise(resolve => { release = resolve; });
            return execute(requests);
        };
        const button = doc.getElementById(`down-${ids.song}`);
        const saving = button.fire('click');
        await new Promise(resolve => setImmediate(resolve));
        const container = doc.getElementById(setlist ? 'setlist' : 'songs');
        assert.ok(container.querySelectorAll('input,select,button').every(control => control.disabled));
        assert.equal(doc.getElementById('refresh').disabled, true);
        await button.fire('click');
        release();
        await saving;
        assert.deepEqual(f.songs.map(song => song.cha_playorder), [2, 1]);
        assert.equal(f.calls.filter(call => call[0] === 'batch').length, 1);
        assert.equal(doc.getElementById(`up-${ids.song}`).disabled, false);
    }
});

test('live set list swaps adjacent songs, disables edge buttons, and recalculates estimates', async () => {
    const settings = [
        { schemaname: 'cha_StartTime', defaultvalue: '19:30' },
        { schemaname: 'cha_BandSwitchMins', defaultvalue: '2' }
    ];
    const f = fixture({ admin: true, settings });
    f.songs.push({ cha_songid: ids.other, cha_title: 'Second', cha_artist: '', cha_selected: true, cha_playorder: 2, cha_durmins: 4 });
    const doc = documentFixture(true, true);
    await f.setlist.start(doc, f.xrm);
    assert.match(doc.getElementById('setlist').textContent, /19:35:30/);
    assert.equal(doc.body.querySelectorAll('img').length, 0);
    assert.equal(doc.getElementById(`up-${ids.song}`).disabled, true);
    assert.equal(doc.getElementById(`down-${ids.other}`).disabled, true);
    assert.equal(doc.getElementById('setlist').querySelectorAll('input').length, 0);
    await doc.getElementById(`up-${ids.other}`).fire('click');
    assert.equal(f.songs[1].cha_playorder, 1);
    assert.equal(f.songs[0].cha_playorder, 2);
    assert.equal(doc.getElementById(`down-${ids.other}`).focused, true);
    assert.equal(doc.getElementById(`up-${ids.other}`).disabled, true);
    let rows = doc.getElementById('setlist').querySelectorAll('tbody')[0].children;
    assert.equal(rows[0].children[1].textContent, 'Second');
    assert.equal(rows[1].children[4].textContent, '19:36:00');
    settings[0].defaultvalue = '20:00';
    settings[1].defaultvalue = '1';
    f.songs[0].cha_durmins = 2.5;
    await doc.getElementById('refresh').fire('click');
    assert.match(doc.getElementById('setlist').textContent, /20:05:00/);
    assert.equal(doc.getElementById('warnings').textContent, '');
    await doc.getElementById(`down-${ids.other}`).fire('click');
    rows = doc.getElementById('setlist').querySelectorAll('tbody')[0].children;
    assert.equal(rows[0].children[0].textContent.startsWith('1'), true);
    assert.equal(rows[1].children[4].textContent, '20:03:30');
    assert.equal(doc.getElementById(`up-${ids.other}`).focused, true);
});

test('set list restores persisted order after write failure and remains read-only for participants or finalized concerts', async () => {
    const f = fixture({ admin: true, failWrite: true });
    f.songs.push({ cha_songid: ids.other, cha_title: 'Second', cha_selected: true, cha_playorder: 2, cha_durmins: 4 });
    const doc = documentFixture(true, true);
    await f.setlist.start(doc, f.xrm);
    await doc.getElementById(`down-${ids.song}`).fire('click');
    assert.equal(doc.getElementById(`order-${ids.song}`).textContent, '1');
    assert.equal(doc.getElementById(`order-${ids.other}`).textContent, '2');
    assert.match(doc.getElementById('status').textContent, /Insufficient permissions/);
    for (const options of [{}, { admin: true, finalized: true }]) {
        const readonly = fixture(options);
        const view = documentFixture(false, true);
        await readonly.setlist.start(view, readonly.xrm);
        assert.equal(view.getElementById('setlist').querySelectorAll('input').length, 0);
        assert.equal(view.getElementById('setlist').querySelectorAll('button').length, 0);
        assert.match(view.getElementById('setlist').textContent, /19:30:00/);
    }
});

test('missing or ambiguous timing settings show warnings but still allow organizers to assign order', async () => {
    for (const settings of [[], [
        { schemaname: 'cha_StartTime', environmentvariabledefinition_environmentvariablevalue: [{ value: '19:00' }, { value: '20:00' }] },
        { schemaname: 'cha_BandSwitchMins', defaultvalue: '0' }
    ]]) {
        const f = fixture({ admin: true, settings });
        const doc = documentFixture(true, true);
        await f.setlist.start(doc, f.xrm);
        assert.notEqual(doc.getElementById('warnings').textContent, '');
        assert.match(doc.getElementById('setlist').textContent, /Not available/);
        assert.equal(doc.getElementById(`order-${ids.song}`).textContent, '1');
        assert.equal(doc.getElementById(`up-${ids.song}`).disabled, true);
        assert.equal(doc.getElementById(`down-${ids.song}`).disabled, true);
    }
});

test('administration is blocked without Song Role write privileges', async () => {
    const f = fixture();
    await assert.rejects(f.controller.load(true), /Organizer role/);
    assert.equal(f.calls.length, 0);
});

test('administration swaps songs and preserves order and performer assignments when changing Selected', async () => {
    const f = fixture({ admin: true });
    f.songs.push({ cha_songid: ids.other, cha_title: 'Second', cha_selected: true, cha_playorder: 2, cha_durmins: 4 });
    f.roles[0]._cha_finalperformerid_value = ids.user;
    const doc = documentFixture(true);
    await f.page.start(doc, f.xrm);
    const query = f.calls.find(call => call[1] === 'cha_song')[2];
    assert.ok(query.includes('cha_selected,cha_playorder'));
    assert.equal(doc.getElementById(`selected-${ids.song}`).checked, true);
    await doc.getElementById(`down-${ids.song}`).fire('click');
    assert.equal(f.songs[0].cha_playorder, 2);
    assert.equal(doc.getElementById(`up-${ids.song}`).focused, true);
    let selected = doc.getElementById(`selected-${ids.song}`);
    selected.checked = false;
    await selected.fire('change');
    assert.equal(doc.getElementById(`selected-${ids.song}`).checked, false);
    assert.equal(f.songs[0].cha_playorder, 2);
    assert.equal(f.roles[0]._cha_finalperformerid_value, ids.user);
    assert.equal((await f.controller.loadSetList()).songs.length, 1);
    assert.equal((await f.controller.load(true)).songs.length, 2, 'Unselected songs must remain editable in Administration.');
    selected = doc.getElementById(`selected-${ids.song}`);
    selected.checked = true;
    await selected.fire('change');
    const setlist = await f.controller.loadSetList();
    assert.equal(setlist.songs.length, 2);
    assert.equal(f.songs[0].cha_playorder, 2);
    assert.equal(doc.getElementById('songs').querySelectorAll('input').filter(input => input.type === 'number').length, 0);
});

test('administration restores both song fields after failed saves and disables them for finalized concerts', async () => {
    const f = fixture({ admin: true, failWrite: true });
    f.songs.push({ cha_songid: ids.other, cha_title: 'Second', cha_selected: true, cha_playorder: 2 });
    const doc = documentFixture(true);
    await f.page.start(doc, f.xrm);
    const selected = doc.getElementById(`selected-${ids.song}`);
    selected.checked = false;
    await selected.fire('change');
    assert.equal(doc.getElementById(`selected-${ids.song}`).checked, true);
    await doc.getElementById(`down-${ids.song}`).fire('click');
    assert.equal(doc.getElementById(`order-${ids.song}`).textContent, '1');
    assert.match(doc.getElementById('status').textContent, /Insufficient permissions/);
    const finalized = fixture({ admin: true, finalized: true });
    const readonly = documentFixture(true);
    await finalized.page.start(readonly, finalized.xrm);
    assert.equal(readonly.getElementById(`selected-${ids.song}`).disabled, true);
    assert.equal(readonly.getElementById(`up-${ids.song}`).disabled, true);
    assert.equal(readonly.getElementById(`down-${ids.song}`).disabled, true);
});

test('selection writes require organizer rights and a boolean; volunteering does not expose song selection controls', async () => {
    const f = fixture();
    await assert.rejects(f.controller.setSelected(ids.song, true), /organizer/);
    assert.equal(f.calls.filter(call => call[0] === 'update').length, 0);
    const admin = fixture({ admin: true });
    await assert.rejects(admin.controller.setSelected(ids.song, 'true'), /true or false/);
    const doc = documentFixture();
    await f.page.start(doc, f.xrm);
    assert.equal(doc.getElementById(`selected-${ids.song}`), undefined);
    assert.equal(doc.getElementById(`order-${ids.song}`), undefined);
});

test('checking a role creates the current user registration, not a chosen owner; repeat checks are idempotent', async () => {
    const f = fixture();
    await f.controller.volunteer(ids.role, true);
    await f.controller.volunteer(ids.role, true);
    const creates = f.calls.filter(call => call[0] === 'create');
    assert.equal(creates.length, 1);
    assert.equal(JSON.stringify(creates[0][2]), JSON.stringify({ 'cha_songroleid@odata.bind': `/cha_songroles(${ids.role})` }));
});

test('unchecking deletes only this users registration', async () => {
    const f = fixture({ volunteers: [
        { cha_rolevolunteerid: ids.volunteer, _ownerid_value: ids.user, _cha_songroleid_value: ids.role },
        { cha_rolevolunteerid: ids.other, _ownerid_value: ids.other, _cha_songroleid_value: ids.role }
    ] });
    await f.controller.volunteer(ids.role, false);
    assert.equal(f.rows.length, 1);
    assert.equal(f.rows[0]._ownerid_value, ids.other);
});

test('performer selection and clearing use the lookup navigation property', async () => {
    const f = fixture({ admin: true });
    await f.controller.selectPerformer(ids.role, ids.other);
    assert.equal(f.roles[0]._cha_finalperformerid_value, ids.other);
    await f.controller.selectPerformer(ids.role, '');
    assert.equal(f.roles[0]._cha_finalperformerid_value, null);
    assert.equal(f.calls.at(-1)[3]['cha_finalperformerid@odata.bind'], null);
});

test('backfill requests missing slots without changing the song title or existing slots', async () => {
    const f = fixture({ admin: true });
    await f.controller.initialize(await f.controller.load(true));
    const write = f.calls.find(call => call[0] === 'update');
    assert.equal(write[1], 'cha_song');
    assert.equal(write[3].cha_title, f.songs[0].cha_title);
    f.roles.push(...[1, 2, 3, 4].map(index => ({ _cha_songid_value: ids.song, cha_roletype: 710880000 + index })));
    f.calls.length = 0;
    await f.controller.initialize({ songs: f.songs, roles: f.roles });
    assert.equal(f.calls.length, 0);
});

test('volunteering page renders text safely, persists a checkbox, and supports searching', async () => {
    const f = fixture();
    const doc = documentFixture();
    await f.page.start(doc, f.xrm);
    assert.ok(doc.getElementById('songs').textContent.includes('<img src=x onerror=alert(1)>'));
    assert.equal(doc.body.querySelectorAll('img').length, 0);
    let checkbox = doc.getElementById(`role-${ids.role}`);
    assert.equal(checkbox.checked, false);
    checkbox.checked = true;
    await checkbox.fire('change');
    checkbox = doc.getElementById(`role-${ids.role}`);
    assert.equal(checkbox.checked, true);
    assert.equal(checkbox.focused, true);
    checkbox.checked = false;
    await checkbox.fire('change');
    assert.equal(doc.getElementById(`role-${ids.role}`).checked, false);
    doc.getElementById('search').value = 'does not exist';
    await doc.getElementById('search').fire('input');
    assert.match(doc.getElementById('songs').textContent, /No songs match/);
});

test('volunteering uses concert order and timing, excludes proposals from estimates, and preserves starts during search', async () => {
    const settings = [
        { schemaname: 'cha_StartTime', defaultvalue: '19:30' },
        { schemaname: 'cha_BandSwitchMins', defaultvalue: '2' }
    ];
    const f = fixture({ settings });
    const opener = f.songs[0];
    opener.cha_title = 'Zulu Opener';
    f.songs.unshift(
        { cha_songid: ids.volunteer, cha_title: 'Unselected proposal', cha_selected: false, cha_playorder: 1, cha_durmins: 1000 },
        { cha_songid: ids.other, cha_title: 'Alpha Closer', cha_selected: true, cha_playorder: 2, cha_durmins: 4.25 }
    );
    const doc = documentFixture();
    await f.page.start(doc, f.xrm);
    const rows = () => doc.getElementById('songs').querySelectorAll('tbody')[0].children;
    assert.deepEqual(doc.getElementById('songs').querySelectorAll('thead')[0].children[0].children
        .slice(0, 4).map(cell => cell.textContent), ['Song', 'PlayOrder', 'EstStartTime', 'DurMins']);
    assert.ok(rows()[0].children[0].textContent.startsWith('Zulu Opener'));
    assert.ok(rows()[1].children[0].textContent.startsWith('Alpha Closer'));
    assert.deepEqual(rows().map(row => row.children.slice(1, 4).map(cell => cell.textContent)),
        [['1', '19:30:00', '3.5'], ['2', '19:35:30', '4.25'], ['1', 'Not in set list', '1000']]);
    assert.equal(doc.getElementById('warnings').textContent, '');
    assert.ok(f.calls.find(call => call[1] === 'cha_song')[2].includes('cha_durmins'));
    assert.equal(doc.getElementById('order-' + ids.song), undefined, 'Timing must be read only.');
    doc.getElementById('search').value = 'Alpha';
    await doc.getElementById('search').fire('input');
    assert.equal(rows().length, 1);
    assert.equal(rows()[0].children[2].textContent, '19:35:30');
    opener.cha_durmins = 6;
    settings[0].defaultvalue = '20:00';
    settings[1].defaultvalue = '2.5';
    await doc.getElementById('refresh').fire('click');
    assert.equal(rows()[0].children[2].textContent, '20:08:30');
    assert.match(doc.getElementById('timing').textContent, /StartTime: 20:00.*BandSwitchMins: 2.5/);
});

test('missing timing settings warn without preventing volunteering', async () => {
    const f = fixture({ settings: [] });
    const doc = documentFixture();
    await f.page.start(doc, f.xrm);
    assert.match(doc.getElementById('warnings').textContent, /Configure exactly one StartTime/);
    const row = doc.getElementById('songs').querySelectorAll('tbody')[0].children[0];
    assert.equal(row.children[2].textContent, 'Not available');
    const checkbox = doc.getElementById(`role-${ids.role}`);
    assert.equal(checkbox.disabled, false);
    checkbox.checked = true;
    await checkbox.fire('change');
    assert.equal(doc.getElementById(`role-${ids.role}`).checked, true);
    assert.match(doc.getElementById('warnings').textContent, /Configure exactly one StartTime/);
});

test('volunteering exposes missing durations and suppresses dependent start times even when filtered', async () => {
    const f = fixture();
    f.songs[0].cha_title = 'Missing duration';
    f.songs[0].cha_durmins = null;
    f.songs.push({ cha_songid: ids.other, cha_title: 'Later song', cha_selected: true, cha_playorder: 2, cha_durmins: 5 });
    const doc = documentFixture();
    await f.page.start(doc, f.xrm);
    const rows = doc.getElementById('songs').querySelectorAll('tbody')[0].children;
    assert.equal(rows[0].children[2].textContent, '19:30:00');
    assert.equal(rows[0].children[3].textContent, 'Not set');
    assert.equal(rows[1].children[2].textContent, 'Not available');
    doc.getElementById('search').value = 'Later song';
    await doc.getElementById('search').fire('input');
    assert.match(doc.getElementById('warnings').textContent, /Set DurMins for Missing duration/);
    assert.equal(doc.getElementById('songs').querySelectorAll('tbody')[0].children[0].children[2].textContent, 'Not available');
});

for (const admin of [false, true]) {
    test(`${admin ? 'administration' : 'volunteering'} HTML loads shared ordering without starting the set list page`, async () => {
        const f = fixture({ admin });
        const doc = documentFixture(admin);
        const handlers = [];
        const context = vm.createContext({ window: {
            document: doc, parent: { Xrm: f.xrm },
            addEventListener: (event, handler) => { if (event === 'DOMContentLoaded') handlers.push(handler); }
        } });
        const resources = path.join(__dirname, '..', 'src', 'WebResources');
        const html = fs.readFileSync(path.join(resources, admin ? 'cha_songadministration.html' : 'cha_songvolunteering.html'), 'utf8');
        for (const match of html.matchAll(/<script src="([^"]+)" defer><\/script>/g)) {
            vm.runInContext(fs.readFileSync(path.join(resources, match[1]), 'utf8'), context);
        }
        handlers.forEach(handler => handler());
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(typeof context.CharitySetList.calculate, 'function');
        assert.equal(doc.getElementById('status').textContent, 'Changes save automatically.');
        assert.equal(f.calls.filter(call => call[1] === 'environmentvariabledefinition' && call[2].includes('cha_CurrentConcert')).length, 1);
        if (admin) assert.equal(doc.getElementById(`order-${ids.song}`).textContent, '1');
        else assert.equal(doc.getElementById('songs').querySelectorAll('tbody')[0].children[0].children[2].textContent, '19:30:00');
    });
}

test('other volunteers appear on separate lines without checking the signed-in user checkbox', async () => {
    const name = '<img src=x onerror=alert(1)> Musician';
    const f = fixture({ volunteers: [
        { cha_rolevolunteerid: ids.other, _ownerid_value: ids.other, _cha_songroleid_value: ids.role, owninguser: { fullname: name } }
    ] });
    const doc = documentFixture();
    await f.page.start(doc, f.xrm);
    const checkbox = doc.getElementById(`role-${ids.role}`);
    assert.equal(checkbox.checked, false);
    assert.equal(checkbox.disabled, false);
    assert.deepEqual(doc.getElementById(`volunteers-${ids.role}`).children.map(item => item.textContent), [name]);
    assert.equal(doc.body.querySelectorAll('img').length, 0);
    checkbox.checked = true;
    await checkbox.fire('change');
    assert.equal(doc.getElementById(`role-${ids.role}`).checked, true);
    assert.equal(doc.getElementById(`volunteers-${ids.role}`).children.length, 2);
    assert.equal(f.rows.filter(row => row._ownerid_value === ids.other).length, 1);
});

test('filled roles allow existing volunteers to withdraw while selection changes retain the roster', async () => {
    const f = fixture({ admin: true, volunteers: [
        { cha_rolevolunteerid: ids.volunteer, _ownerid_value: ids.user, _cha_songroleid_value: ids.role, owninguser: { fullname: 'Alex' } },
        { cha_rolevolunteerid: ids.other, _ownerid_value: ids.other, _cha_songroleid_value: ids.role, owninguser: { fullname: 'Blair' } }
    ] });
    await f.controller.selectPerformer(ids.role, ids.other);
    const doc = documentFixture();
    await f.page.start(doc, f.xrm);
    const roster = () => doc.getElementById(`volunteers-${ids.role}`);
    const checkbox = () => doc.getElementById(`role-${ids.role}`);
    assert.deepEqual(roster().children.map(item => item.textContent), ['Alex', 'Blair (Selected)']);
    assert.equal(roster().children[1].className, 'volunteer-selected');
    assert.equal(checkbox().checked, true);
    assert.equal(checkbox().disabled, false);
    assert.equal(f.rows.length, 2);
    await f.controller.selectPerformer(ids.role, ids.user);
    await doc.getElementById('refresh').fire('click');
    assert.deepEqual(roster().children.map(item => item.textContent), ['Alex (Selected)', 'Blair']);
    assert.equal(roster().children[0].className, 'volunteer-selected');
    assert.equal(checkbox().disabled, false);
    await f.controller.selectPerformer(ids.role, '');
    await doc.getElementById('refresh').fire('click');
    assert.equal(checkbox().disabled, false);
    assert.deepEqual(roster().children.map(item => item.textContent), ['Alex', 'Blair']);
    assert.equal(f.rows.length, 2);
    assert.equal(f.calls.filter(call => call[0] === 'delete').length, 0);
});

test('multiple slots keep their volunteer lists and checkbox ownership independent', async () => {
    const f = fixture({ volunteers: [
        { cha_rolevolunteerid: ids.volunteer, _ownerid_value: ids.user, _cha_songroleid_value: ids.role, owninguser: { fullname: 'Alex' } },
        { cha_rolevolunteerid: ids.other, _ownerid_value: ids.other, _cha_songroleid_value: ids.other, owninguser: { fullname: 'Blair' } }
    ] });
    f.roles[0]._cha_finalperformerid_value = ids.user;
    f.roles.push({ cha_songroleid: ids.other, _cha_songid_value: ids.song, cha_roletype: 710880000 });
    const doc = documentFixture();
    await f.page.start(doc, f.xrm);
    assert.equal(doc.getElementById(`volunteers-${ids.role}`).textContent, 'Alex (Selected)');
    assert.equal(doc.getElementById(`volunteers-${ids.other}`).textContent, 'Blair');
    assert.equal(doc.getElementById(`role-${ids.role}`).checked, true);
    assert.equal(doc.getElementById(`role-${ids.role}`).disabled, false);
    assert.equal(doc.getElementById(`role-${ids.other}`).checked, false);
    assert.equal(doc.getElementById(`role-${ids.other}`).disabled, false);
});

test('withdrawing the selected performer clears selection, retains other volunteers, and reopens signups', async () => {
    const f = fixture({ volunteers: [
        { cha_rolevolunteerid: ids.volunteer, _ownerid_value: ids.user, _cha_songroleid_value: ids.role, owninguser: { fullname: 'Alex' } },
        { cha_rolevolunteerid: ids.other, _ownerid_value: ids.other, _cha_songroleid_value: ids.role, owninguser: { fullname: 'Blair' } }
    ] });
    f.roles[0]._cha_finalperformerid_value = ids.user;
    const doc = documentFixture();
    await f.page.start(doc, f.xrm);
    const checkbox = doc.getElementById(`role-${ids.role}`);
    assert.equal(checkbox.checked, true);
    assert.equal(checkbox.disabled, false);
    checkbox.checked = false;
    await checkbox.fire('change');
    assert.equal(f.roles[0]._cha_finalperformerid_value, null);
    assert.deepEqual(f.rows.map(row => row._ownerid_value), [ids.other]);
    assert.equal(doc.getElementById(`role-${ids.role}`).checked, false);
    assert.equal(doc.getElementById(`role-${ids.role}`).disabled, false);
    assert.equal(doc.getElementById(`volunteers-${ids.role}`).textContent, 'Blair');
    assert.match(doc.getElementById('status').textContent, /selection was cleared/);
    const setlist = documentFixture(false, true);
    await f.setlist.start(setlist, f.xrm);
    assert.equal(setlist.getElementById('setlist').querySelectorAll('tbody')[0].children[0].children[5].textContent, 'Not selected');
});

test('withdrawing a nonselected volunteer preserves the performer and keeps new signups blocked', async () => {
    const f = fixture({ volunteers: [
        { cha_rolevolunteerid: ids.volunteer, _ownerid_value: ids.user, _cha_songroleid_value: ids.role, owninguser: { fullname: 'Alex' } },
        { cha_rolevolunteerid: ids.other, _ownerid_value: ids.other, _cha_songroleid_value: ids.role, owninguser: { fullname: 'Blair' } }
    ] });
    f.roles[0]._cha_finalperformerid_value = ids.other;
    const doc = documentFixture();
    await f.page.start(doc, f.xrm);
    const checkbox = doc.getElementById(`role-${ids.role}`);
    assert.equal(checkbox.disabled, false);
    checkbox.checked = false;
    await checkbox.fire('change');
    assert.equal(f.roles[0]._cha_finalperformerid_value, ids.other);
    assert.equal(doc.getElementById(`volunteers-${ids.role}`).textContent, 'Blair (Selected)');
    assert.equal(doc.getElementById(`role-${ids.role}`).checked, false);
    assert.equal(doc.getElementById(`role-${ids.role}`).disabled, true);
    await doc.getElementById('refresh').fire('click');
    assert.equal(doc.getElementById(`role-${ids.role}`).disabled, true);
});

test('failed selected-performer withdrawal restores the checkbox, assignment, and highlighted roster', async () => {
    const f = fixture({ failWrite: true, volunteers: [
        { cha_rolevolunteerid: ids.volunteer, _ownerid_value: ids.user, _cha_songroleid_value: ids.role, owninguser: { fullname: 'Alex' } }
    ] });
    f.roles[0]._cha_finalperformerid_value = ids.user;
    const doc = documentFixture();
    await f.page.start(doc, f.xrm);
    const checkbox = doc.getElementById(`role-${ids.role}`);
    assert.equal(checkbox.disabled, false);
    checkbox.checked = false;
    await checkbox.fire('change');
    assert.equal(f.roles[0]._cha_finalperformerid_value, ids.user);
    assert.equal(doc.getElementById(`role-${ids.role}`).checked, true);
    assert.equal(doc.getElementById(`role-${ids.role}`).disabled, false);
    assert.equal(doc.getElementById(`volunteers-${ids.role}`).textContent, 'Alex (Selected)');
    assert.match(doc.getElementById('status').textContent, /Insufficient permissions/);
});

test('a selected performer missing from registrations is still named and highlighted', async () => {
    const f = fixture();
    f.roles[0]._cha_finalperformerid_value = ids.other;
    f.roles[0].cha_finalperformerid = { fullname: 'Previous performer' };
    const doc = documentFixture();
    await f.page.start(doc, f.xrm);
    const roster = doc.getElementById(`volunteers-${ids.role}`);
    assert.equal(roster.children[0].className, 'volunteer-selected');
    assert.match(roster.textContent, /Previous performer \(Selected; no longer registered\)/);
    assert.equal(doc.getElementById(`role-${ids.role}`).checked, false);
    assert.equal(doc.getElementById(`role-${ids.role}`).disabled, true);
});

test('set list shows all role columns, every slot and selected performer, with safe name rendering', async () => {
    const f = fixture();
    const name = '<img src=x onerror=alert(1)> Singer';
    f.roles[0]._cha_finalperformerid_value = ids.other;
    f.roles[0].cha_finalperformerid = { fullname: name };
    f.roles.push(
        { cha_songroleid: ids.other, _cha_songid_value: ids.song, cha_roletype: 710880001,
            _cha_finalperformerid_value: ids.user, cha_finalperformerid: { fullname: 'Guitarist' } },
        { cha_songroleid: ids.volunteer, _cha_songid_value: ids.song, cha_roletype: 710880001 },
        { cha_songroleid: ids.privilege, _cha_songid_value: ids.song, cha_roletype: 710880002 },
        { cha_songroleid: ids.user, _cha_songid_value: ids.song, cha_roletype: 710880004,
            _cha_finalperformerid_value: ids.other },
        { cha_songroleid: ids.concert, _cha_songid_value: ids.other, cha_roletype: 710880000,
            _cha_finalperformerid_value: ids.other, cha_finalperformerid: { fullname: 'Unrelated song performer' } }
    );
    const doc = documentFixture(false, true);
    await f.setlist.start(doc, f.xrm);
    const container = doc.getElementById('setlist');
    const heading = container.querySelectorAll('thead')[0].children[0];
    assert.deepEqual(heading.children.slice(5).map(cell => cell.textContent), ['Vocal', 'Guitar', 'Bass', 'Drums', 'Keys']);
    const cells = container.querySelectorAll('tbody')[0].children[0].children;
    assert.equal(cells[4].textContent, '19:30:00');
    assert.equal(cells[5].textContent, name);
    assert.deepEqual(cells[6].children.map(slot => slot.textContent), ['Guitar 1: Guitarist', 'Guitar 2: Not selected']);
    assert.equal(cells[7].textContent, 'Not selected');
    assert.equal(cells[8].textContent, 'Not set up');
    assert.equal(cells[9].textContent, 'Selected performer (name unavailable)');
    assert.ok(!container.textContent.includes('Unrelated song performer'));
    assert.equal(container.querySelectorAll('img').length, 0);
    f.roles[0].cha_finalperformerid = { fullname: 'Replacement singer' };
    await doc.getElementById('refresh').fire('click');
    assert.match(container.textContent, /Replacement singer/);
    assert.ok(!container.textContent.includes(name));
});

test('roster and set list loading follow role and volunteer pagination', async () => {
    const f = fixture({ rosterPages: true, volunteers: [
        { cha_rolevolunteerid: ids.volunteer, _ownerid_value: ids.user, _cha_songroleid_value: ids.role },
        { cha_rolevolunteerid: ids.other, _ownerid_value: ids.other, _cha_songroleid_value: ids.role }
    ] });
    f.roles.push({ cha_songroleid: ids.other, _cha_songid_value: ids.song, cha_roletype: 710880001,
        _cha_finalperformerid_value: ids.other, cha_finalperformerid: { fullname: 'Second page performer' } });
    const state = await f.controller.load(false);
    assert.equal(state.roles.length, 2);
    assert.equal(state.volunteers.length, 2);
    const setlist = await f.controller.loadSetList();
    assert.equal(setlist.roles.length, 2);
    assert.equal(setlist.roles[1].cha_finalperformerid.fullname, 'Second page performer');
    assert.ok(f.calls.some(call => call[2] === '?$skiptoken=volunteers'));
});

test('a failed save restores the persisted checkbox and reports the error', async () => {
    const f = fixture({ failWrite: true });
    const doc = documentFixture();
    await f.page.start(doc, f.xrm);
    const checkbox = doc.getElementById(`role-${ids.role}`);
    checkbox.checked = true;
    await checkbox.fire('change');
    assert.equal(doc.getElementById(`role-${ids.role}`).checked, false);
    assert.match(doc.getElementById('status').textContent, /Insufficient permissions/);
    assert.equal(doc.getElementById('status').attributes.role, 'alert');
});

test('administration labels empty slots No volunteers and updates when someone volunteers', async () => {
    const f = fixture({ admin: true, volunteers: [
        { cha_rolevolunteerid: ids.other, _ownerid_value: ids.other, _cha_songroleid_value: ids.other,
            owninguser: { fullname: 'Other slot volunteer', isdisabled: false } }
    ] });
    f.roles.push({ cha_songroleid: ids.other, _cha_songid_value: ids.song, cha_roletype: 710880000 });
    const doc = documentFixture(true);
    await f.page.start(doc, f.xrm);
    const empty = doc.getElementById(`role-${ids.role}`);
    assert.deepEqual(empty.children.map(option => option.textContent), ['No volunteers']);
    assert.equal(empty.value, '');
    assert.deepEqual(doc.getElementById(`role-${ids.other}`).children.map(option => option.textContent),
        ['Not selected', 'Other slot volunteer']);
    f.rows.push({ cha_rolevolunteerid: ids.volunteer, _ownerid_value: ids.user, _cha_songroleid_value: ids.role,
        owninguser: { fullname: 'New volunteer', isdisabled: false } });
    await doc.getElementById('refresh').fire('click');
    assert.deepEqual(doc.getElementById(`role-${ids.role}`).children.map(option => option.textContent),
        ['Not selected', 'New volunteer']);
});

test('administration dropdown lists registered, enabled users only and persists selection', async () => {
    const f = fixture({ admin: true, volunteers: [
        { cha_rolevolunteerid: ids.volunteer, _ownerid_value: ids.user, _cha_songroleid_value: ids.role, owninguser: { fullname: 'A Musician', isdisabled: false } },
        { cha_rolevolunteerid: ids.other, _ownerid_value: ids.other, _cha_songroleid_value: ids.role, owninguser: { fullname: 'Disabled user', isdisabled: true } }
    ] });
    const doc = documentFixture(true);
    await f.page.start(doc, f.xrm);
    const select = doc.getElementById(`role-${ids.role}`);
    assert.deepEqual(select.children.map(option => option.textContent), ['Not selected', 'A Musician']);
    select.value = ids.user;
    await select.fire('change');
    assert.equal(doc.getElementById(`role-${ids.role}`).value, ids.user);
});

test('finalized concerts are read-only and missing configuration produces an actionable error', async () => {
    const f = fixture({ finalized: true });
    const doc = documentFixture();
    await f.page.start(doc, f.xrm);
    assert.equal(doc.getElementById(`role-${ids.role}`).disabled, true);
    assert.match(doc.getElementById('concert').textContent, /finalized/);
    const missing = fixture({ definitions: [] });
    await assert.rejects(missing.controller.load(false), /configure exactly one Current Concert/);
});
