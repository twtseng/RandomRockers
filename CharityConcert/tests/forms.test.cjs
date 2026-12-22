const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'WebResources', 'cha_charityconcert.js'), 'utf8');
const concertId = 'c433c6f7-188d-4c0d-a219-ad01af150239';
const previousId = 'd533c6f7-188d-4c0d-a219-ad01af150239';

function fixture({ definitions, formType = 1, concertError, state = 0, wait } = {}) {
    const form = {
        value: null,
        saves: [],
        notices: new Map(),
        getControl: () => ({ setVisible: value => { form.visible = value; } }),
        getAttribute: () => ({
            setValue: value => { form.value = value; },
            setSubmitMode: value => { form.submitMode = value; }
        }),
        ui: {
            getFormType: () => formType,
            setFormNotification: (message, level, id) => form.notices.set(id, message),
            clearFormNotification: id => form.notices.delete(id)
        },
        data: { entity: { addOnSave: callback => form.saves.push(callback) } }
    };
    const calls = [];
    const context = {
        Xrm: { WebApi: {
            retrieveMultipleRecords: async (entity, query) => {
                calls.push([entity, query]);
                if (wait) await wait;
                return { entities: definitions ?? [{ defaultvalue: concertId }] };
            },
            retrieveRecord: async (entity, id) => {
                calls.push([entity, id]);
                if (concertError) throw new Error(concertError);
                return { cha_name: 'Charity Concert', statecode: state };
            }
        } }
    };
    vm.createContext(context);
    vm.runInContext(source, context);
    return {
        form, calls,
        load: () => context.CharityConcert.songOnLoad({ getFormContext: () => form }),
        saveBlocked: () => {
            let blocked = false;
            form.saves.forEach(callback => callback({
                getEventArgs: () => ({ preventDefault: () => { blocked = true; } })
            }));
            return blocked;
        }
    };
}

test('new songs get the hidden Current Concert and may save after loading', async () => {
    const f = fixture();
    await f.load();
    assert.equal(f.form.visible, false);
    assert.equal(f.form.value[0].id, `{${concertId}}`);
    assert.equal(f.form.value[0].entityType, 'cha_concert');
    assert.equal(f.form.submitMode, 'always');
    assert.equal(f.saveBlocked(), false);
    assert.equal(f.form.notices.size, 0);
});

test('a current value overrides the default and accepts a braced record ID', async () => {
    const f = fixture({ definitions: [{
        defaultvalue: previousId,
        environmentvariabledefinition_environmentvariablevalue: [{ value: `{${concertId}}` }]
    }] });
    await f.load();
    assert.equal(f.calls[1][1], concertId);
});

test('existing songs keep their original concert without reading Current Concert', async () => {
    const f = fixture({ formType: 2 });
    f.form.value = previousId;
    await f.load();
    assert.equal(f.form.value, previousId);
    assert.equal(f.calls.length, 0);
});

test('save is blocked while Current Concert is loading; duplicate loads do not add handlers', async () => {
    let release;
    const wait = new Promise(resolve => { release = resolve; });
    const f = fixture({ wait });
    const first = f.load();
    const second = f.load();
    assert.equal(f.saveBlocked(), true);
    assert.equal(f.form.saves.length, 1);
    release();
    await Promise.all([first, second]);
    assert.equal(f.saveBlocked(), false);
    assert.equal(f.form.notices.size, 0);
});

for (const [name, options] of [
    ['missing setting', { definitions: [] }],
    ['missing record ID', { definitions: [{}] }],
    ['invalid record ID', { definitions: [{ defaultvalue: 'not-a-guid' }] }],
    ['ambiguous definitions', { definitions: [{}, {}] }],
    ['ambiguous current values', { definitions: [{ environmentvariabledefinition_environmentvariablevalue: [{ value: concertId }, { value: previousId }] }] }],
    ['inaccessible concert', { concertError: 'Concert not found.' }],
    ['finalized concert', { state: 1 }]
]) {
    test(`${name} prevents saving and shows a configuration error`, async () => {
        const f = fixture(options);
        await f.load();
        assert.equal(f.form.value, null);
        assert.equal(f.form.notices.size, 1);
        assert.equal(f.saveBlocked(), true);
    });
}
