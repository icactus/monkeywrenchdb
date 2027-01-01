// Run with: node --test tests/homepage-search.test.cjs
// Behavioral tests over tests/homepage-harness.cjs (stub DOM + fixture catalog).
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./homepage-harness.cjs');

before(async () => {
    h.buildContext();
    await h.settled();
    assert.ok(h.els()['study-results'].children.length > 0, 'catalog failed to render in harness');
});

test('default library is alphabetized by composer last name', () => {
    h.resetFilters();
    assert.deepEqual(h.titles(), ['Cello Suite No. 1', 'Symphony No. 5', 'Nocturne', 'Symphony No. 9', 'Requiem']);
});

test('search is accent-insensitive', () => {
    h.resetFilters();
    h.searchFor('dvorak');
    assert.deepEqual(h.titles(), ['Symphony No. 9']);
});

test('multi-word query requires every word', () => {
    h.resetFilters();
    h.searchFor('symphony beethoven');
    assert.deepEqual(h.titles(), ['Symphony No. 5']);
    h.searchFor('symphony mozart');
    assert.deepEqual(h.titles(), []);
    assert.equal(h.findByClass(h.els()['study-results'], 'study-empty').length, 1);
});

test('empty search offers a request with the query and instrument filled in', () => {
    h.resetFilters();
    h.chooseInstrument('Cello');
    h.searchFor('Unknown work & variations');
    const links = h.findByClass(h.els()['study-results'], 'study-request-link');
    assert.equal(links.length, 1);
    const url = new URL(links[0].href, 'https://example.test/');
    assert.equal(url.pathname, '/requests.php');
    assert.equal(url.searchParams.get('piece_name'), 'Unknown work & variations');
    assert.equal(url.searchParams.get('part_name'), 'Cello');
});

test('missing-part request keeps the selected piece and full composer name', async () => {
    h.resetFilters();
    h.chooseInstrument('Violin');
    await h.fire(h.titleButton('Symphony No. 9'), 'click');
    const panel = h.ctx().document.getElementById('study-chooser-3');
    const link = h.findByClass(panel, 'study-request-link')[0];
    const url = new URL(link.href, 'https://example.test/');
    assert.equal(url.searchParams.get('composer_name'), 'Antonín Dvořák');
    assert.equal(url.searchParams.get('piece_name'), 'Symphony No. 9');
    assert.equal(url.searchParams.get('part_name'), 'Violin');
});

test('instrument filter shows only pieces with a matching part', () => {
    h.resetFilters();
    h.chooseInstrument('Violin');
    assert.deepEqual(h.titles(), ['Symphony No. 5', 'Symphony No. 9']);
});

test('full-score fallback goes only to strings browsing Orchestra or Opera', async () => {
    const score = id => ({ metric_arr_id: id, instrument_id: 6, instrument_name: 'Full Score', is_score: true });
    const part = (id, name) => ({ metric_arr_id: id, instrument_id: 5, instrument_name: name, part_number: '1', is_score: false });
    const work = (id, title, category, parts) => ({ piece_id: id, piece_name: title, composer_first: 'Wolfgang Amadeus', composer_last: 'Mozart', category_name: category, solo_instrument_id: 0, recording_count: 0, parts });
    const catalog = [
        work(21, 'Symphony', 'Orchestra', [part(71, 'Violin'), score(72)]),
        work(22, 'Opera Gala', 'Opera', [score(73)]),
        work(23, 'Sonata', 'Solo', [part(74, 'Piano')]),
    ];
    h.buildContext(undefined, { pieces: catalog });
    await h.settled();
    h.chooseInstrument('Violin');
    assert.deepEqual(h.titles(), ['Opera Gala', 'Symphony']);
    const notes = h.findByClass(h.els()['study-results'], 'study-material-note').map(el => el.textContent);
    assert.deepEqual(notes, ['Full score only']);
    h.chooseInstrument('Oboe');
    assert.deepEqual(h.titles(), []);
    assert.equal(h.findByClass(h.els()['study-results'], 'study-empty').length, 1);
    h.chooseInstrument('Piano');
    assert.deepEqual(h.titles(), ['Sonata']);
    h.buildContext();
    await h.settled();
});

test('instrument matches and full-score-only matches share composer and numeric title order', async () => {
    const work = (id, title, composer, scoreOnly) => ({
        piece_id: id, piece_name: title, composer_first: '', composer_last: composer,
        category_name: 'Orchestra', solo_instrument_id: 0, recording_count: 1,
        parts: [{ metric_arr_id: id * 100 + 1, instrument_id: scoreOnly ? 6 : 5,
            instrument_name: scoreOnly ? 'Full Score' : 'Violin', is_score: scoreOnly }],
    });
    h.buildContext(undefined, { pieces: [
        work(1, 'Symphony No. 9', 'Beethoven', false),
        work(4, 'Overture', 'Berlioz', false),
        work(3, 'Symphony No. 13', 'Beethoven', true),
        work(2, 'Symphony No. 7', 'Beethoven', true),
    ] });
    await h.settled();
    h.chooseInstrument('Violin');
    assert.deepEqual(h.titles(), ['Symphony No. 7', 'Symphony No. 9', 'Symphony No. 13', 'Overture']);
    assert.equal(h.els()['study-results-count'].textContent, '4 pieces');
    assert.deepEqual(h.findByClass(h.els()['study-results'], 'study-material-note').map(el => el.textContent), ['Full score only', 'Full score only']);
    await h.fire(h.titleButton('Symphony No. 7'), 'click');
    await h.fire(h.findByClass(h.els()['study-results'], 'study-recording')[0], 'click');
    assert.equal(h.launched()[0].metric_arr_id, 201);
    assert.equal(h.launched()[0].recording_id, 201);
    h.buildContext();
    await h.settled();
});

test('single-recording works open a chooser and start only after recording selection', async () => {
    h.resetFilters();
    h.launched().length = 0;
    await h.fire(h.titleButton('Nocturne'), 'click');
    assert.equal(h.launched().length, 0);
    await h.fire(h.findByClass(h.els()['study-results'], 'study-recording')[0], 'click');
    assert.equal(h.launched().length, 1);
    assert.equal(h.launched()[0].piece_id, 4);
    assert.equal(h.launched()[0].metric_arr_id, 41);
    assert.equal(h.launched()[0].recording_id, 401);
});

test('launch guard resets so a second start works', async () => {
    h.resetFilters();
    h.launched().length = 0;
    await h.fire(h.titleButton('Nocturne'), 'click');
    const recording = h.findByClass(h.els()['study-results'], 'study-recording')[0];
    await h.fire(recording, 'click');
    await h.fire(recording, 'click');
    assert.equal(h.launched().length, 2);
});

test('homepage checks current barlines before launching a recording', async () => {
    h.buildContext();
    await h.settled();
    const requests = [], fetch = h.ctx().fetch;
    h.ctx().fetch = async (url, options) => {
        requests.push({ url, options });
        return fetch(url, options);
    };
    await h.fire(h.titleButton('Nocturne'), 'click');
    await h.fire(h.findByClass(h.els()['study-results'], 'study-recording')[0], 'click');
    const metricRequest = requests.find(r => r.url.includes('data/library/metrics/'));
    assert.match(metricRequest.url, /^data\/library\/metrics\/[a-f0-9]{64}\.json$/);
    assert.ok(h.ctx().lastPrepared.metricData, 'validated arrays are passed into the player');
    const fs = require('node:fs'), vm = require('node:vm');
    const source = fs.readFileSync(require('node:path').join(__dirname, '../stripped-synpdf-extras.js'), 'utf8');
    const context = h.ctx();
    context.MW = { player: { switchSeq: 0 } };
    context.getPdfBaseDir = () => '/pdfs/';
    context.buildPdfFilename = () => 'fixture.pdf';
    vm.runInContext(source.slice(source.indexOf('async function sendVarToSynpdf'), source.indexOf('function addInvertButtonListener')), context);
    await context.sendVarToSynpdf(context.lastPrepared.recordingData, null, context.lastPrepared);
    assert.equal(requests.filter(r => r.url.includes('data/library/metrics/')).length, 1);
    assert.equal(requests.filter(r => r.url.includes('data/library/times/')).length, 1);
    assert.equal(h.launched().length, 1);
});

test('multiple recordings render a chooser sorted by year', async () => {
    h.resetFilters();
    h.launched().length = 0;
    await h.fire(h.titleButton('Symphony No. 5'), 'click');
    assert.equal(h.launched().length, 0);
    const panel = h.ctx().document.getElementById('study-chooser-1');
    assert.ok(panel, 'chooser panel should render');
    const names = h.findByClass(panel, 'study-recording-name').map(n => n.textContent);
    assert.deepEqual(names, ['A', 'B']);
    assert.equal(h.findByClass(panel, 'study-recording').length, 2);
    assert.equal(h.findByClass(panel, 'study-materials').length, 1);
});

test('zero-recording piece opens an empty chooser, not the player', async () => {
    h.resetFilters();
    h.launched().length = 0;
    await h.fire(h.titleButton('Requiem'), 'click');
    assert.equal(h.launched().length, 0);
    const panel = h.ctx().document.getElementById('study-chooser-5');
    assert.ok(panel, 'chooser panel should render even with no recordings');
    assert.equal(h.findByClass(panel, 'study-empty').length, 1);
});

test('piece row opens part choices without separate action buttons', async () => {
    h.resetFilters();
    h.launched().length = 0;
    const row = h.findByClass(h.els()['study-results'], 'study-piece').find(r => String(r.dataset.pieceId) === '3');
    assert.ok(row, 'expected a row for piece 3');
    assert.equal(h.findByClass(row, 'study-open').length, 0);
    const btn = h.titleButton('Symphony No. 9');
    await h.fire(btn, 'click');
    assert.equal(h.launched().length, 0);
    const panel = h.ctx().document.getElementById('study-chooser-3');
    assert.ok(panel, 'chooser panel should render');
    assert.equal(h.findByClass(panel, 'study-materials').length, 1);
});

for (const wide of [true, false]) {
    test(`signed-out favorites show a toast and preserve ${wide ? 'desktop' : 'mobile'} results`, async () => {
        let hideToast;
        h.buildContext(undefined, { wide, setTimeout: fn => { hideToast = fn; return 1; }, clearTimeout() {} });
        await h.settled();
        h.chooseInstrument('Violin');
        h.searchFor('Symphony');
        await h.fire(h.titleButton('Symphony No. 9'), 'click');
        h.ctx().scrollY = 350;
        const results = h.els()['study-results'].children.slice();
        const chooser = h.ctx().document.getElementById('study-chooser-3');
        const requests = [];
        h.ctx().fetch = async url => { requests.push(url); throw new Error('Guest should not call the API'); };
        const star = h.starButtons()[0];
        h.ctx().document.activeElement = star;
        await h.fire(star, 'click');
        assert.match(h.els().notification.textContent, /Sign in.*favorites/);
        assert.equal(h.els().notification.style.display, 'block');
        assert.equal(h.els()['study-library-panel'].hidden, false);
        assert.equal(h.els()['study-favorites-panel'].hidden, true);
        assert.deepEqual(h.els()['study-results'].children, results);
        assert.equal(h.ctx().document.getElementById('study-chooser-3'), chooser);
        assert.equal(h.els()['study-search'].value, 'Symphony');
        assert.equal(h.els()['study-instrument'].value, 'Violin');
        assert.equal(h.ctx().scrollY, 350);
        assert.equal(h.ctx().document.activeElement, star);
        assert.equal(h.ctx().location.href, 'http://localhost/');
        assert.deepEqual(requests, []);
        hideToast();
        assert.equal(h.els().notification.style.display, 'none');
        h.buildContext();
        await h.settled();
    });
}

test('signed-in catalog stars save and remove a piece without selecting a recording', async () => {
    h.buildContext(undefined, { userId: 8, wide: true });
    await h.settled();
    const requests = [];
    h.ctx().fetch = async (url, options) => {
        requests.push({ url, data: Object.fromEntries(options.body) });
        return { ok: true, json: async () => ({ status: 'success' }) };
    };
    const star = h.starButtons()[0];
    await h.fire(star, 'click');
    assert.equal(star['aria-pressed'], 'true');
    assert.equal(star.disabled, false);
    assert.equal(h.findByClass(h.els()['study-favorites-list'], 'study-piece').length, 1);
    assert.deepEqual(requests[0], { url: 'favorites_api.php?action=add', data: { piece_id: '2' } });
    await h.fire(star, 'click');
    assert.equal(star['aria-pressed'], 'false');
    assert.deepEqual(requests[1], { url: 'favorites_api.php?action=delete', data: { piece_id: '2' } });
    assert.equal(h.findByClass(h.els()['study-favorites-list'], 'study-piece').length, 0);
    assert.equal(h.els()['study-library-panel'].hidden, false);
    h.buildContext();
    await h.settled();
});

test('a failed save keeps the star unsaved and allows retry', async () => {
    h.buildContext(undefined, { userId: 8 });
    await h.settled();
    const star = h.starButtons()[0];
    h.ctx().fetch = async () => ({ ok: false, json: async () => ({ error: 'Server error' }) });
    await h.fire(star, 'click');
    assert.equal(star['aria-pressed'], 'false');
    assert.equal(star.disabled, false);
    assert.match(h.els()['study-message'].textContent, /Server error/);
    h.ctx().fetch = async () => ({ ok: true, json: async () => ({ status: 'success' }) });
    await h.fire(star, 'click');
    assert.equal(star['aria-pressed'], 'true');
    h.buildContext();
    await h.settled();
});

test('an instrument filter still lets a violinist choose the second part', async () => {
    h.resetFilters();
    h.chooseInstrument('Violin');
    h.launched().length = 0;
    await h.fire(h.titleButton('Symphony No. 9'), 'click');
    assert.equal(h.launched().length, 0, 'multiple matching parts must not autostart');
    let panel = h.ctx().document.getElementById('study-chooser-3');
    const materials = h.findByClass(panel, 'study-materials')[0];
    assert.deepEqual(materials.children.map(b => b.textContent), ['Violin 1', 'Violin 2']);
    await h.fire(materials.children[1], 'click');
    panel = h.ctx().document.getElementById('study-chooser-3');
    const recording = h.findByClass(panel, 'study-recording')[0];
    await h.fire(recording, 'click');
    assert.equal(h.launched()[0].metric_arr_id, 32);
});

test('returning to the homepage ignores previously saved expanded recordings', async () => {
    h.buildContext(undefined, { storage: {
        'mw-home-state': JSON.stringify({ query: 'Symphony', view: 'library', expanded: 1, metric: 11, scroll: 0 }),
        'mw-home-instrument': JSON.stringify('Violin'),
    } });
    await h.settled();
    assert.equal(h.els()['study-search'].value, 'Symphony');
    assert.equal(h.els()['study-instrument'].value, 'Violin');
    assert.equal(h.findByClass(h.els()['study-results'], 'study-chooser').length, 0);
    assert.equal('expanded' in JSON.parse(h.ctx().localStorage.getItem('mw-home-state')), false);
});

test('surnames are sufficient when each composer has a distinct surname', () => {
    h.resetFilters();
    assert.deepEqual(h.findByClass(h.els()['study-results'], 'study-composer').map(el => el.textContent),
        ['Bach', 'Beethoven', 'Chopin', 'Dvořák', 'Mozart']);
});

test('piece rows toggle closed and keep only one recording chooser open', async () => {
    h.resetFilters();
    await h.fire(h.titleButton('Symphony No. 5'), 'click');
    await h.fire(h.titleButton('Symphony No. 9'), 'click');
    assert.equal(h.findByClass(h.els()['study-results'], 'study-chooser').length, 1);
    assert.equal(h.ctx().document.getElementById('study-chooser-1'), null);
    await h.fire(h.titleButton('Symphony No. 9'), 'click');
    assert.equal(h.findByClass(h.els()['study-results'], 'study-chooser').length, 0);
});

test('shared surnames use initials, remain stable under filtering, and retain full-name search', async () => {
    const part = { metric_arr_id: 21, instrument_id: 7, instrument_name: 'Cello', is_score: false };
    const work = (id, first, title) => ({ piece_id: id, piece_name: title, composer_first: first, composer_last: 'Bach', parts: [part], recording_count: 0 });
    h.buildContext(undefined, { pieces: [work(1, 'Johann Sebastian', 'Suite 1'), work(2, 'Johann Sebastian', 'Suite 2'), work(3, 'Carl Philipp Emanuel', 'Concerto')] });
    await h.settled();
    const labels = () => h.findByClass(h.els()['study-results'], 'study-composer').map(el => el.textContent);
    assert.deepEqual(labels(), ['CPE Bach', 'JS Bach', 'JS Bach']);
    h.searchFor('Suite 1'); assert.deepEqual(labels(), ['JS Bach']);
    h.searchFor('Johann Sebastian'); assert.equal(h.titles().length, 2);
    h.searchFor('JS Bach'); assert.equal(h.titles().length, 2);
    h.searchFor('CPE Bach'); assert.deepEqual(h.titles(), ['Concerto']);
});

test('new feature announcement appears after an older notice was dismissed, then stays dismissed', async () => {
    h.buildContext(undefined, { storage: { 'mw-home-notice-dismissed': 'true' } });
    await h.settled();
    const notice = () => h.ctx().document.getElementById('study-construction-notice');
    const dismiss = () => h.ctx().document.getElementById('study-construction-dismiss');
    assert.equal(notice().hidden, false);
    await h.fire(dismiss(), 'click');
    assert.equal(notice().hidden, true);
    assert.equal(h.ctx().localStorage.getItem('mw-home-notice-dismissed-requests-2026-10-16'), 'true');
    h.buildContext(undefined, { storage: { 'mw-home-notice-dismissed-requests-2026-10-16': 'true' } });
    await h.settled();
    assert.equal(notice().hidden, true);
});

test('category tabs filter the library, clear on a new search, instrument persists', async () => {
    h.buildContext();
    await h.settled();
    const tabs = () => h.findByClass(h.els()['study-categories'], 'study-category');
    const labels = () => tabs().map(b => b.textContent);
    const tab = name => tabs().find(b => b.dataset.category === (name === 'All' ? '' : name));
    assert.deepEqual(labels(), ['All 5', 'Orchestra 2', 'Solo 2', 'Choral Works 1']);
    assert.equal(tab('All')['aria-pressed'], 'true');
    await h.fire(tab('Solo'), 'click');
    assert.deepEqual(h.titles(), ['Cello Suite No. 1', 'Nocturne']);
    // A new search always clears the Orchestra/Solo/etc filter.
    h.searchFor('nocturne');
    assert.deepEqual(h.titles(), ['Nocturne']);
    assert.equal(tab('Solo')?.['aria-pressed'] ?? 'false', 'false');
    // Clearing the query shows everything; category does not stick.
    h.searchFor('');
    assert.deepEqual(h.titles(), ['Cello Suite No. 1', 'Symphony No. 5', 'Nocturne', 'Symphony No. 9', 'Requiem']);
    assert.deepEqual(labels(), ['All 5', 'Orchestra 2', 'Solo 2', 'Choral Works 1']);
    assert.equal(JSON.parse(h.ctx().localStorage.getItem('mw-home-state')).category, '');
    // Only the instrument persists across a new search.
    h.chooseInstrument('Violin');
    await h.fire(tab('Orchestra'), 'click');
    assert.deepEqual(h.titles(), ['Symphony No. 5', 'Symphony No. 9']);
    h.searchFor('symphony');
    assert.deepEqual(h.titles(), ['Symphony No. 5', 'Symphony No. 9']);
    assert.equal(h.els()['study-instrument'].value, 'Violin');
    assert.equal(tab('Orchestra')?.['aria-pressed'] ?? 'false', 'false');
    await h.fire(h.els()['study-reset'], 'click');
    assert.deepEqual(h.titles(), ['Cello Suite No. 1', 'Symphony No. 5', 'Nocturne', 'Symphony No. 9', 'Requiem']);
    assert.equal(tab('All')['aria-pressed'], 'true');
});

test('a saved category restores on load', async () => {
    h.buildContext(undefined, { storage: {
        'mw-home-state': JSON.stringify({ query: '', view: 'library', category: 'Choral Works', scroll: 0 }),
    } });
    await h.settled();
    assert.deepEqual(h.titles(), ['Requiem']);
    const tabs = h.findByClass(h.els()['study-categories'], 'study-category');
    assert.equal(tabs.find(b => b.textContent.startsWith('Choral'))['aria-pressed'], 'true');
});

test('tab counts follow the search query without switching tabs', async () => {
    h.buildContext();
    await h.settled();
    const labels = () => h.findByClass(h.els()['study-categories'], 'study-category').map(b => b.textContent);
    h.searchFor('symphony');
    assert.deepEqual(h.titles(), ['Symphony No. 5', 'Symphony No. 9']);
    assert.deepEqual(labels(), ['Orchestra 2']);
    h.searchFor('');
    assert.deepEqual(labels(), ['All 5', 'Orchestra 2', 'Solo 2', 'Choral Works 1']);
});

test('tabs rescope to the selected instrument and reset a stale category', async () => {
    const part = name => ({ metric_arr_id: 1, instrument_id: 5, instrument_name: name, is_score: false });
    const work = (id, title, category, instrument) => ({ piece_id: id, piece_name: title, composer_first: 'Johannes', composer_last: 'Brahms', category_name: category, solo_instrument_id: 0, recording_count: 0, parts: [part(instrument)] });
    h.buildContext(undefined, { pieces: [
        work(11, 'Symphony', 'Orchestra', 'Violin'),
        work(12, 'Sonata', 'Solo', 'Cello'),
        work(13, 'Quintet', 'Chamber', 'Viola'),
    ] });
    await h.settled();
    const tabs = () => h.findByClass(h.els()['study-categories'], 'study-category');
    const labels = () => tabs().map(b => b.textContent);
    const tab = name => tabs().find(b => b.dataset.category === (name === 'All' ? '' : name));
    assert.deepEqual(labels(), ['All 3', 'Orchestra 1', 'Solo 1', 'Chamber 1']);
    await h.fire(tab('Chamber'), 'click');
    assert.deepEqual(h.titles(), ['Quintet']);
    h.chooseInstrument('Violin');
    assert.deepEqual(labels(), ['Orchestra 1']);
    assert.deepEqual(h.titles(), ['Symphony']);
    assert.equal(tab('Orchestra')['aria-pressed'], 'false');
});

test('a lone category stands alone instead of hiding the tabs', async () => {
    const part = name => ({ metric_arr_id: 1, instrument_id: 5, instrument_name: name, is_score: false });
    h.buildContext(undefined, { pieces: [
        { piece_id: 31, piece_name: 'Symphony', composer_first: 'Johannes', composer_last: 'Brahms', category_name: 'Orchestra', solo_instrument_id: 0, recording_count: 0, parts: [part('Violin')] },
        { piece_id: 32, piece_name: 'Overture', composer_first: 'Johannes', composer_last: 'Brahms', category_name: 'Orchestra', solo_instrument_id: 0, recording_count: 0, parts: [part('Viola')] },
    ] });
    await h.settled();
    const tabs = () => h.findByClass(h.els()['study-categories'], 'study-category');
    assert.deepEqual(tabs().map(b => b.textContent), ['Orchestra 2']);
    await h.fire(tabs()[0], 'click');
    assert.equal(tabs()[0]['aria-pressed'], 'true');
    assert.deepEqual(h.titles(), ['Overture', 'Symphony']);
});

test('empty results still show a tab, and a new search clears a stale filter', async () => {
    h.buildContext();
    await h.settled();
    const tabs = () => h.findByClass(h.els()['study-categories'], 'study-category');
    const labels = () => tabs().map(b => b.textContent);
    const tab = name => tabs().find(b => b.dataset.category === (name === 'All' ? '' : name));
    h.searchFor('zzz-no-such-piece');
    assert.deepEqual(h.titles(), []);
    assert.deepEqual(labels(), ['All 0']);
    h.searchFor('');
    await h.fire(tab('Solo'), 'click');
    h.searchFor('symphony');
    assert.deepEqual(h.titles(), ['Symphony No. 5', 'Symphony No. 9']);
    assert.deepEqual(labels(), ['Orchestra 2']);
    assert.equal(tab('Solo'), undefined);
});

test('numbered works sort numerically, not lexicographically', async () => {
    const part = { metric_arr_id: 21, instrument_id: 7, instrument_name: 'Cello', is_score: false };
    const work = (id, title) => ({ piece_id: id, piece_name: title, composer_first: 'Ludwig van', composer_last: 'Beethoven', parts: [part], recording_count: 0 });
    h.buildContext(undefined, { pieces: [work(1, 'Symphony No. 13'), work(2, 'Symphony No. 7'), work(3, 'Symphony No. 9')] });
    await h.settled();
    assert.deepEqual(h.titles(), ['Symphony No. 7', 'Symphony No. 9', 'Symphony No. 13']);
    h.buildContext();
    await h.settled();
});

test('signed-in account views remain usable across mobile and desktop widths', async () => {
    h.buildContext(undefined, { userId: 8, wide: false });
    await h.settled();
    await h.fire(h.els()['study-history-tab'], 'click');
    assert.equal(h.els()['study-history-panel'].hidden, false);
    h.setNarrow(false);
    assert.equal(h.els()['study-history-panel'].hidden, false, 'resizing must not discard the current account view');
    await h.fire(h.els()['study-favorites-tab'], 'click');
    assert.equal(h.els()['study-favorites-panel'].hidden, false);
    h.setNarrow(true);
    assert.equal(h.els()['study-favorites-panel'].hidden, false);
});

test('signed-out tab keyboard navigation skips unavailable account views', async () => {
    h.buildContext(undefined, { wide: false });
    await h.settled();
    assert.equal(h.els()['study-history-tab'].hidden, true);
    assert.equal(h.els()['study-favorites-tab'].hidden, true);
    await h.fire(h.els()['study-library-tab'], 'keydown', { key: 'ArrowRight' });
    assert.equal(h.ctx().document.activeElement, h.els()['study-library-tab']);
    assert.equal(h.els()['study-library-panel'].hidden, false);
});

test('mobile category selection closes the disclosure and returns focus', async () => {
    h.buildContext(undefined, { wide: false });
    await h.settled();
    const toggle = h.els()['study-category-toggle'], toolbar = h.els()['study-filter-toolbar'];
    await h.fire(toggle, 'click');
    assert.equal(toolbar.classList.contains('open'), true);
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    const orchestra = h.findByClass(h.els()['study-categories'], 'study-category').find(tab => tab.dataset.category === 'Orchestra');
    await h.fire(orchestra, 'click');
    assert.deepEqual(h.titles(), ['Symphony No. 5', 'Symphony No. 9']);
    assert.equal(toolbar.classList.contains('open'), false);
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.match(toggle.textContent, /Orchestra/);
    assert.equal(h.ctx().document.activeElement, toggle);
    await h.fire(toggle, 'click');
    await h.fire(toolbar, 'keydown', { key: 'Escape' });
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(h.ctx().document.activeElement, toggle);
});

test('category disclosure closes on resize without clearing the selected filter', async () => {
    h.buildContext(undefined, { wide: false });
    await h.settled();
    const solo = h.findByClass(h.els()['study-categories'], 'study-category').find(tab => tab.dataset.category === 'Solo');
    await h.fire(solo, 'click');
    await h.fire(h.els()['study-category-toggle'], 'click');
    h.setNarrow(false);
    assert.equal(h.els()['study-category-toggle'].getAttribute('aria-expanded'), 'false');
    assert.match(h.els()['study-category-toggle'].textContent, /Solo/);
    assert.deepEqual(h.titles(), ['Cello Suite No. 1', 'Nocturne']);
});

test('full-score fallback is named in the chooser and launches the correct material', async () => {
    h.buildContext();
    await h.settled();
    h.chooseInstrument('Viola');
    await h.fire(h.titleButton('Symphony No. 9'), 'click');
    const panel = h.ctx().document.getElementById('study-chooser-3');
    assert.equal(h.findByClass(panel, 'study-selected-part')[0].textContent, 'Full Score');
    await h.fire(h.findByClass(panel, 'study-recording')[0], 'click');
    assert.equal(h.launched().length, 1);
    assert.equal(h.launched()[0].metric_arr_id, 33);
});

test('choosing a second part preserves focus and Play launches that part in the existing player', async () => {
    h.buildContext();
    await h.settled();
    h.chooseInstrument('Violin');
    await h.fire(h.titleButton('Symphony No. 9'), 'click');
    const panel = () => h.ctx().document.getElementById('study-chooser-3');
    const second = h.findByClass(panel(), 'study-open').find(button => button.textContent === 'Violin 2');
    await h.fire(second, 'click');
    assert.equal(h.ctx().document.activeElement.id, 'study-part-32');
    await new Promise(resolve => setTimeout(resolve, 0));
    const recording = h.findByClass(panel(), 'study-recording')[0];
    assert.equal(h.findByClass(recording, 'study-recording-action')[0].textContent, 'Play');
    await h.fire(recording, 'click');
    assert.equal(h.launched()[0].metric_arr_id, 32);
});

test('basso continuo parts appear when filtering by Cello or Double Bass', async () => {
    const part = (id, instId, name, partNumber = null) => ({
        metric_arr_id: id, instrument_id: instId, instrument_name: name,
        part_number: partNumber, instrument_key: '', edition_label: null, is_score: false,
    });
    const score = id => ({
        metric_arr_id: id, instrument_id: 39, instrument_name: 'Orchestra Full Score',
        part_number: null, instrument_key: '', edition_label: null, is_score: true,
    });
    const work = (id, title, category, parts) => ({
        piece_id: id, piece_name: title, composer_first: 'Johann Sebastian', composer_last: 'Bach',
        category_name: category, solo_instrument_id: 0, recording_count: 1, parts,
    });
    const catalog = [
        work(315, 'Orchestral Suite No. 2', 'Orchestra', [
            part(901, 6, 'Flute', '1'),
            part(902, 97, 'Basso Continuo'),
            score(903),
        ]),
        work(316, 'Brandenburg Concerto', 'Solo + Orchestra', [
            part(904, 4, 'Cello'),
            part(905, 97, 'Basso Continuo'),
        ]),
        work(317, 'Symphony No. 1', 'Orchestra', [
            part(906, 4, 'Cello'),
            part(907, 5, 'Double Bass'),
        ]),
    ];
    h.buildContext(undefined, { pieces: catalog });
    await h.settled();

    // Double Bass sees Basso Continuo (not full-score fallback) plus Double Bass works
    h.chooseInstrument('Double Bass');
    assert.deepEqual(h.titles(), ['Brandenburg Concerto', 'Orchestral Suite No. 2', 'Symphony No. 1']);
    assert.deepEqual(h.findByClass(h.els()['study-results'], 'study-material-note'), []);
    await h.fire(h.titleButton('Orchestral Suite No. 2'), 'click');
    assert.equal(h.findByClass(h.ctx().document.getElementById('study-chooser-315'), 'study-selected-part')[0].textContent, 'Basso Continuo');

    // Cello sees all three works, preferring the dedicated Cello part when both exist
    h.chooseInstrument('Cello');
    assert.deepEqual(h.titles(), ['Brandenburg Concerto', 'Orchestral Suite No. 2', 'Symphony No. 1']);
    await h.fire(h.titleButton('Brandenburg Concerto'), 'click');
    const chooser316 = h.ctx().document.getElementById('study-chooser-316');
    const pressed = h.findByClass(chooser316, 'study-open').find(b => b.getAttribute('aria-pressed') === 'true');
    assert.equal(pressed.textContent, 'Cello');

    // One-way only: Basso Continuo never matches plain Cello or Double Bass parts
    h.chooseInstrument('Basso Continuo');
    assert.deepEqual(h.titles(), ['Brandenburg Concerto', 'Orchestral Suite No. 2']);
    await h.fire(h.titleButton('Brandenburg Concerto'), 'click');
    assert.equal(h.findByClass(h.ctx().document.getElementById('study-chooser-316'), 'study-selected-part')[0].textContent, 'Basso Continuo');

    // Non-bass/cello instruments do not match Basso Continuo
    h.chooseInstrument('Flute');
    assert.deepEqual(h.titles(), ['Orchestral Suite No. 2']);

    // Search text also finds Basso Continuo pieces via "cello" and "bass"
    h.resetFilters();
    h.searchFor('suite bass');
    assert.deepEqual(h.titles(), ['Orchestral Suite No. 2']);
    h.searchFor('suite cello');
    assert.deepEqual(h.titles(), ['Orchestral Suite No. 2']);

    h.buildContext();
    await h.settled();
});

test('Tuba filter includes Tenor Tuba parts and prefers Tuba when both exist', async () => {
    const part = (id, instrumentId, name, number = null) => ({
        metric_arr_id: id, instrument_id: instrumentId, instrument_name: name,
        part_number: number, instrument_key: '', edition_label: null, is_score: false,
    });
    const score = id => ({
        metric_arr_id: id, instrument_id: 39, instrument_name: 'Orchestra Full Score',
        part_number: null, instrument_key: '', edition_label: null, is_score: true,
    });
    const work = (id, title, parts) => ({
        piece_id: id, piece_name: title, composer_first: 'Gustav', composer_last: 'Holst',
        category_name: 'Orchestra', solo_instrument_id: 0, recording_count: 1, parts,
    });
    const catalog = [
        work(86, 'The Planets', [
            part(1068, 31, 'Tuba'),
            part(1069, 120, 'Tenor Tuba'),
            part(1070, 27, 'Trombone', '1'),
            score(1071),
        ]),
        work(401, 'Tenor Tuba Study', [
            part(1100, 120, 'Tenor Tuba'),
            score(1101),
        ]),
    ];
    h.buildContext(undefined, { pieces: catalog });
    await h.settled();

    h.chooseInstrument('Tuba');
    assert.deepEqual(h.titles(), ['Tenor Tuba Study', 'The Planets']);
    assert.deepEqual(h.findByClass(h.els()['study-results'], 'study-material-note'), []);

    await h.fire(h.titleButton('The Planets'), 'click');
    const planetsChooser = h.ctx().document.getElementById('study-chooser-86');
    const pressed = h.findByClass(planetsChooser, 'study-open').find(b => b.getAttribute('aria-pressed') === 'true');
    assert.equal(pressed.textContent, 'Tuba');

    await h.fire(h.titleButton('Tenor Tuba Study'), 'click');
    assert.equal(h.findByClass(h.ctx().document.getElementById('study-chooser-401'), 'study-selected-part')[0].textContent, 'Tenor Tuba');

    h.chooseInstrument('Trombone');
    assert.deepEqual(h.titles(), ['The Planets']);

    h.buildContext();
    await h.settled();
});

test('Cello/Bass combined parts match both Cello and Double Bass filters and search while displaying as Cello/Bass', async () => {
    const part = (id, instrumentId, name, number = null) => ({
        metric_arr_id: id, instrument_id: instrumentId, instrument_name: name,
        part_number: number, instrument_key: '', edition_label: null, is_score: false,
    });
    const score = id => ({
        metric_arr_id: id, instrument_id: 39, instrument_name: 'Orchestra Full Score',
        part_number: null, instrument_key: '', edition_label: null, is_score: true,
    });
    const work = (id, title, parts) => ({
        piece_id: id, piece_name: title, composer_first: 'Ludwig van', composer_last: 'Beethoven',
        category_name: 'Orchestra', solo_instrument_id: 0, recording_count: 1, parts,
    });
    const catalog = [
        work(223, 'Symphony No. 1', [
            part(935, 6, 'Flute', '1'),
            part(937, 124, 'Cello/Bass'),
            score(936),
        ]),
        work(224, 'Symphony No. 9', [
            part(940, 4, 'Cello'),
            part(941, 124, 'Cello/Bass'),
            part(942, 5, 'Double Bass'),
            score(943),
        ]),
    ];
    h.buildContext(undefined, { pieces: catalog, instruments: ['Cello', 'Double Bass', 'Flute'] });
    await h.settled();

    // Cello filter matches Cello/Bass without full-score fallback and shows Cello/Bass as the part label
    h.chooseInstrument('Cello');
    assert.deepEqual(h.titles(), ['Symphony No. 1', 'Symphony No. 9']);
    assert.deepEqual(h.findByClass(h.els()['study-results'], 'study-material-note'), []);
    await h.fire(h.titleButton('Symphony No. 1'), 'click');
    assert.equal(h.findByClass(h.ctx().document.getElementById('study-chooser-223'), 'study-selected-part')[0].textContent, 'Cello/Bass');

    // When both dedicated Cello and Cello/Bass exist, Cello filter prefers dedicated Cello
    await h.fire(h.titleButton('Symphony No. 9'), 'click');
    const chooser224Cello = h.ctx().document.getElementById('study-chooser-224');
    assert.equal(h.findByClass(chooser224Cello, 'study-open').find(b => b.getAttribute('aria-pressed') === 'true').textContent, 'Cello');

    // Double Bass filter also matches Cello/Bass and shows Cello/Bass as the part label
    h.chooseInstrument('Double Bass');
    assert.deepEqual(h.titles(), ['Symphony No. 1', 'Symphony No. 9']);
    assert.deepEqual(h.findByClass(h.els()['study-results'], 'study-material-note'), []);
    await h.fire(h.titleButton('Symphony No. 1'), 'click');
    assert.equal(h.findByClass(h.ctx().document.getElementById('study-chooser-223'), 'study-selected-part')[0].textContent, 'Cello/Bass');

    // Non-cello/bass instruments do not match Cello/Bass
    h.chooseInstrument('Flute');
    assert.deepEqual(h.titles(), ['Symphony No. 1']);

    // Text search matches via cello, bass, double bass, and cello/bass
    h.resetFilters();
    for (const q of ['symphony cello', 'symphony bass', 'symphony double bass', 'symphony cello/bass']) {
        h.searchFor(q);
        assert.deepEqual(h.titles(), ['Symphony No. 1', 'Symphony No. 9'], `query "${q}" should match Cello/Bass`);
    }

    h.buildContext();
    await h.settled();
});
