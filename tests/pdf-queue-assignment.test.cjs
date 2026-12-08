const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../synpdf_182/editmode/part-pdf-queue.js'), 'utf8');

function harness() {
    class Element {
        constructor(tag) {
            this.tag = tag;
            this.children = [];
            this.listeners = {};
            this.value = '';
            this.hidden = false;
            this.attributes = {};
            this.classList = { add() {}, remove() {} };
        }
        append(...nodes) { this.children.push(...nodes); }
        replaceChildren(...nodes) { this.children = nodes; }
        setAttribute(name, value) { this.attributes[name] = value; }
        addEventListener(type, callback) { this.listeners[type] = callback; }
        showModal() { this.open = true; }
        close() { this.open = false; }
        remove() { this.removed = true; }
        focus() {}
    }

    function findElement(root, predicate) {
        for (const child of root.children) {
            if (!(child instanceof Element)) continue;
            if (predicate(child)) return child;
            const match = findElement(child, predicate);
            if (match) return match;
        }
    }

    const body = new Element('body');
    const c = vm.createContext({
        document: { createElement: tag => new Element(tag), body, querySelectorAll: () => [] },
        pieceSelect: { options: [
            { value: '71', textContent: 'Test piece' },
            { value: '72', textContent: 'Another piece' }
        ] },
        partSelect: { options: [
            { value: '3', textContent: 'Viola' },
            { value: '4', textContent: 'Cello' },
            { value: '5', textContent: 'Double Bass' },
            { value: '6', textContent: 'Solo Cello' },
            { value: '39', textContent: 'Full Score' }
        ] }
    });
    const start = source.indexOf('    function assignment(');
    const end = source.indexOf('    function uploadFinished(');
    assert(start >= 0 && end > start, 'Could not find the PDF assignment dialog functions');
    vm.runInContext(source.slice(start, end), c);

    const job = (instrument, name = `${instrument}.pdf`) => {
        const result = { file: { name } };
        if (instrument) result.details = { piece_id: '71', instrument_id: String(instrument) };
        return result;
    };
    function pickerTrigger(row, label) {
        const trigger = findElement(row, element => element.className === 'pdf-assignment-picker-trigger' &&
            element.attributes['aria-label']?.startsWith(`${label} for `));
        assert(trigger, `Missing ${label} picker`);
        return trigger;
    }
    function choose(row, label, text) {
        const trigger = pickerTrigger(row, label);
        trigger.listeners.click();
        const optionList = findElement(row, element => element.id === trigger.attributes['aria-controls']);
        assert(optionList, `Missing options for ${label}`);
        const option = optionList.children.find(element => element.attributes.role === 'option' && element.textContent === text);
        assert(option, `Picker must offer ${text}`);
        option.listeners.click();
    }
    function dialog() {
        const element = body.children.at(-1);
        assert.equal(element?.id, 'pdf-queue-assignment', 'Expected the PDF assignment dialog');
        return element;
    }
    function clickDialogButton(text) {
        const button = dialog().children.find(child => child.tag === 'button' && child.textContent === text);
        assert(button, `Dialog must offer ${text}`);
        button.onclick();
    }
    return {
        c, body, job, dialog, pickerTrigger, choose,
        hasPiecePicker: row => !!findElement(row, element => element.attributes['aria-label']?.startsWith('Piece for ')),
        combined: row => row.children.find(child => child.tag === 'label'),
        rows: () => dialog().children.filter(child => child.className === 'pdf-assignment-row'),
        submit: () => clickDialogButton('Upload PDFs'),
        cancel: () => clickDialogButton('Cancel')
    };
}

test('matched cello and bass prompt with an opt-in checkbox, while solo cello and other parts do not', async () => {
    const h = harness(), jobs = [h.job(4), h.job(5), h.job(6), h.job(39)];
    const pending = h.c.chooseMissing(jobs);
    const rows = h.rows();
    assert.equal(rows.length, 2);
    for (const row of rows) {
        assert.equal(h.pickerTrigger(row, 'Piece').textContent, 'Test piece');
        const label = h.combined(row), checkbox = label.children[0];
        assert.equal(label.hidden, false);
        assert.equal(checkbox.checked, false);
        assert.equal(label.children[1], ' Combined cello/bass part');
    }
    h.combined(rows[0]).children[0].checked = true;
    h.submit(); await pending;
    assert.equal(jobs[0].combinedCelloBass, true);
    assert.equal(jobs[1].combinedCelloBass, false);
    assert.equal(jobs[2].combinedCelloBass, undefined);
    assert.equal(jobs[3].combinedCelloBass, undefined);
});

test('selecting cello or bass shows the option; switching to solo cello clears and hides it', async () => {
    const h = harness(), job = h.job(null, 'unknown.pdf');
    const pending = h.c.chooseMissing([job]);
    const row = h.rows()[0], label = h.combined(row), checkbox = label.children[0];
    assert.equal(label.hidden, true);
    for (const instrument of ['Cello', 'Double Bass']) {
        h.choose(row, 'Part', instrument);
        assert.equal(label.hidden, false);
        assert.equal(checkbox.disabled, false);
        checkbox.checked = true;
    }
    h.choose(row, 'Part', 'Solo Cello');
    assert.equal(label.hidden, true);
    assert.equal(checkbox.disabled, true);
    assert.equal(checkbox.checked, false);
    h.choose(row, 'Piece', 'Test piece');
    checkbox.checked = true; // Hidden stale state must not enable duplication.
    h.submit(); await pending;
    assert.equal(job.details.instrument_id, '6');
    assert.equal(job.combinedCelloBass, false);
});

test('a named PDF assigned to bass retains the combined choice and existing edition', async () => {
    const h = harness(), job = h.job(5);
    job.details.edition_label = 'Test edition'; job.combinedCelloBass = true;
    const pending = h.c.chooseMissing([job]);
    assert.equal(h.combined(h.rows()[0]).children[0].checked, true);
    h.submit(); await pending;
    assert.equal(job.combinedCelloBass, true);
    assert.equal(job.details.edition_label, 'Test edition');
});

test('known non-cello/bass files keep the automatic upload path', async () => {
    const h = harness();
    await h.c.chooseMissing([h.job(6), h.job(39)]);
    assert.equal(h.body.children.length, 0);
});

test('one shared selection assigns unnamed PDFs while each file keeps its selected part', async () => {
    const h = harness(), jobs = [h.job(null, 'Viola.pdf'), h.job(null, 'Bass.pdf')];
    const pending = h.c.chooseMissing(jobs, true);
    const rows = h.rows();
    assert.equal(rows.length, 2);
    assert(rows.every(row => !h.hasPiecePicker(row)));
    h.choose(rows[0], 'Part', 'Viola');
    h.choose(rows[1], 'Part', 'Double Bass');
    h.combined(rows[1]).children[0].checked = true;
    h.submit();
    assert(!h.dialog().removed, 'Choose the shared piece before uploading');
    h.choose(h.dialog(), 'Piece', 'Another piece');
    h.submit(); await pending;
    assert.deepEqual(jobs.map(job => [job.details.piece_id, job.details.instrument_id]), [['72', '3'], ['72', '5']]);
    assert.equal(jobs[1].combinedCelloBass, true);
});

test('a shared piece overrides conflicting filenames and retains valid inferred parts', async () => {
    const h = harness();
    const jobs = ['71-3.pdf', '72-39.pdf', '499-6.pdf'].map(name => ({
        file: { name }, details: h.c.assignment(name, true)
    }));
    assert.equal(h.c.assignment('499-6.pdf', false), null);
    const pending = h.c.chooseMissing(jobs, true);
    assert.equal(h.pickerTrigger(h.dialog(), 'Piece').textContent, 'Select...');
    h.choose(h.dialog(), 'Piece', 'Test piece');
    h.submit(); await pending;
    assert.deepEqual(jobs.map(job => [job.details.piece_id, job.details.instrument_id]), [['71', '3'], ['71', '39'], ['71', '6']]);
});

test('cancelling assignment never changes the upload choice', async () => {
    const h = harness(), job = h.job(4);
    const pending = h.c.chooseMissing([job]);
    h.combined(h.rows()[0]).children[0].checked = true;
    h.cancel();
    await assert.rejects(pending, /Upload cancelled/);
    assert.equal(job.combinedCelloBass, undefined);
    assert.equal(h.dialog().removed, true);
});
