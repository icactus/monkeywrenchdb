const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../admin-live-edit.js'), 'utf8');

function setup() {
    const listeners = {}, requests = [], controls = {};
    const element = () => ({
        style: {}, validity: { valid: true },
        addEventListener(type, fn) { this[type] = fn; },
        get valueAsNumber() { return Number(this.value); },
        querySelector(key) { return controls[key] ??= element(); }
    });
    const player = { recordingId: 17, recordingData: { youtube_id: '1osi_pQcUdM' },
        pieceData: { recordings: [{ recording_id: 17, offset_js: '0.01', times_url: 'old', youtube_id: '1osi_pQcUdM' }] } };
    const window = {
        offset$$module$synpdf: 0.01, detix$$module$synpdf: 1,
        deTijden$$module$synpdf: [{ t: 0, mix: 0 }, { t: 2.125, mix: 1 }, { t: 4, mix: 0 },
            { t: 6.5, mix: 1 }, { t: 9999, mix: 2, end: true }],
        addEventListener(type, fn) { listeners[type] = fn; }
    };
    const context = vm.createContext({ window, player, controlsHelp: { hidden: false }, movements: { before() {} },
        MutationObserver: class { observe() {} }, document: { createElement: element,
            addEventListener(type, fn) { listeners[type] = fn; } },
        FormData, confirm: () => true,
        fetch: async (url, { body }) => {
            assert.equal(url, '/editmode/dispatcher.php');
            requests.push(Object.fromEntries(body));
            return { ok: true, json: async () => ({ success: true, times_url: 'new', offset_js: body.get('offset_js') }) };
        }
    });
    const start = source.indexOf('    function installTimingControls(');
    vm.runInContext(source.slice(start, source.indexOf('    function notifyMovementsChanged()', start)) +
        '\ninstallTimingControls(player);', context);
    const key = (key, extra = {}) => listeners.keydown({ ctrlKey: true, shiftKey: true, key, preventDefault() {}, ...extra });
    return { window, player, controls, requests, listeners, key, times: () => window.deTijden$$module$synpdf.map(m => m.t) };
}

test('Live Edit nudges a performed occurrence and the rest of the recording, keeping the held shortcut anchored', () => {
    const h = setup();
    h.key('ArrowRight');
    h.window.detix$$module$synpdf = 2;
    h.key('ArrowRight', { repeat: true });
    assert.deepEqual(h.times(), [0, 2.325, 4.2, 6.7, 9999]);
    h.listeners.keyup({ shiftKey: false });
    h.key('ArrowLeft');
    assert.deepEqual(h.times(), [0, 2.325, 4.1, 6.6, 9999]);
    h.controls['#live-edit-undo-time'].click();
    assert.deepEqual(h.times(), [0, 2.325, 4.2, 6.7, 9999]);
    assert.equal(h.window.offset$$module$synpdf, 0.01);
    assert.equal(h.requests.length, 0);
});

test('Live Edit ignores other modifiers, form fields, unsafe shifts and stale selection', () => {
    const h = setup();
    for (const options of [{ ctrlKey: false }, { shiftKey: false }, { metaKey: true }, { altKey: true },
        { target: { closest: () => true } }]) h.key('ArrowLeft', options);
    h.window.detix$$module$synpdf = 0;
    h.key('ArrowLeft');
    h.listeners.keyup({});
    h.window.detix$$module$synpdf = 1;
    h.window.deTijden$$module$synpdf[1].t = 0.1;
    h.key('ArrowLeft');
    h.player.recordingId = 21;
    h.key('ArrowRight');
    assert.deepEqual(h.times(), [0, 0.1, 4, 6.5, 9999]);
    assert.equal(h.controls['#live-edit-save-times'].disabled, true);
});

test('offset and timing saves send independent edits and use the latest revision', async () => {
    const h = setup();
    const offset = h.controls['#live-edit-save-offset'], timings = h.controls['#live-edit-save-times'];
    h.key('ArrowRight');
    h.controls.input.value = '3.56';
    h.controls.input.input();
    assert.equal(h.window.offset$$module$synpdf, 3.56);
    assert.equal(h.window.offset_js$$module$synpdf, 3.56);
    await offset.click();
    assert.equal(offset.disabled, true);
    assert.equal(timings.disabled, false);
    const common = { action: 'update_recording_sync', recording_id: '17', youtube_id: '1osi_pQcUdM' };
    assert.deepEqual(h.requests[0], { ...common, live_field: 'offset', previous_offset: '0.01', offset_js: '3.56' });
    h.controls.input.value = '4.56';
    h.controls.input.input();
    await timings.click();
    assert.deepEqual(h.requests[1], { ...common, live_field: 'timings', times_url: 'old', shifts: '{"1":1}' });
    assert.equal(offset.disabled, false);
    assert.equal(timings.disabled, true);
    h.key('ArrowLeft');
    await timings.click();
    assert.equal(h.requests[2].times_url, 'new');
    assert.equal(h.requests[2].shifts, '{"1":-1}');
    assert.equal(h.window.offset$$module$synpdf, 4.56);
});

test('switching recordings clears the old edits and binds the new offset and timeline', () => {
    const h = setup();
    h.key('ArrowRight');
    const change = { target: { id: 'recordings-dropdown' }, stopImmediatePropagation() { this.stopped = true; } };
    h.listeners.change(change);
    assert.equal(change.stopped, undefined);
    h.player.recordingId = 21;
    h.player.pieceData.recordings = [{ recording_id: 21, offset_js: '3518.44', times_url: 'second', youtube_id: '1osi_pQcUdM' }];
    h.window.deTijden$$module$synpdf = [{ t: 0, mix: 0 }, { t: 3, mix: 1 }, { t: 6, mix: 2 }];
    h.window.offset$$module$synpdf = 3518.44;
    h.listeners['synpdf:recording-loaded']();
    assert.equal(h.controls.input.value, '3518.44');
    assert.equal(h.controls['#live-edit-save-times'].disabled, true);
    assert.equal(h.controls['#live-edit-undo-time'].disabled, true);
    assert.equal(h.controls['#live-edit-save-offset'].disabled, true);
    h.key('ArrowLeft');
    assert.deepEqual(h.times(), [0, 2.9, 5.9]);
});
