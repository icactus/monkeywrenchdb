const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('Add Piece accepts Bach (composer 0) and identifies missing or invalid form fields', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mw-add-piece-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.copyFileSync(path.join(__dirname, '../phpfiles/bootstrap.php'), path.join(dir, 'bootstrap.php'));
    fs.copyFileSync(path.join(__dirname, '../phpfiles/pieces-addnew.php'), path.join(dir, 'pieces-addnew.php'));
    // Stop at the prepared statement so the test never connects to a database.
    fs.writeFileSync(path.join(dir, 'config.php'), `<?php
        const DB_HOST = '', DB_USER = '', DB_PASSWORD = '', DB_NAME = '';
        function mysqli_set_charset($db, $charset) {}
        class mysqli {
            public $connect_error = null;
            function set_charset($charset) {}
            function prepare($sql) { return $this; }
            function bind_param($types, ...$values) { exit(json_encode(['bound' => $values])); }
        }
    `);
    function submit(overrides) {
        const fields = { piece_name: 'Test piece', composer_id: '0', category_id: '2', ...overrides };
        const result = execFileSync('php', ['-n', '-r', `
            $_SERVER['REQUEST_METHOD'] = 'POST';
            $_POST = json_decode(stream_get_contents(STDIN), true);
            require 'pieces-addnew.php';
        `], { cwd: dir, input: JSON.stringify(fields), encoding: 'utf8' });
        return JSON.parse(result);
    }
    assert.deepEqual(submit({}).bound, ['Test piece', 0, 2, null]);
    assert.deepEqual(submit({ composer_id: '59', piece_name: '0' }).bound, ['0', 59, 2, null]);
    for (const [field, value, message] of [
        ['composer_id', undefined, /composer/i],
        ['composer_id', '', /composer/i],
        ['composer_id', 'abc', /composer/i],
        ['category_id', '', /category/i],
        ['piece_name', '   ', /piece name/i]
    ]) {
        const result = submit({ [field]: value });
        assert.equal(result.success, false);
        assert.match(result.message, message);
    }
});
