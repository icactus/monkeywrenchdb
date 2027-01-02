const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'js/yubsync-page.js'), 'utf8');

function setup({ dark = false, storageError = false } = {}) {
    const elements = new Map(), documentEvents = {}, windowEvents = {}, writes = [];
    function element(id) {
        if (!elements.has(id)) {
            const classes = new Set();
            elements.set(id, { checked: false, listeners: {}, attributes: {},
                classList: { contains: name => classes.has(name), remove: name => classes.delete(name),
                    toggle(name, force = !classes.has(name)) { force ? classes.add(name) : classes.delete(name); } },
                setAttribute(name, value) { this.attributes[name] = value; },
                addEventListener(type, handler) { this.listeners[type] = handler; }
            });
        }
        return elements.get(id);
    }
    const html = element('html'); html.classList.toggle('inverted', dark);
    const c = vm.createContext({
        document: { documentElement: html, getElementById: element,
            addEventListener(type, handler) { documentEvents[type] = handler; } },
        localStorage: { setItem(key, value) { if (storageError) throw new Error('Unavailable'); writes.push([key, value]); } },
        addEventListener(type, handler) { windowEvents[type] = handler; }
    });
    c.window = c;
    vm.runInContext(source, c);
    return { c, element, html, writes, documentEvents, windowEvents };
}

test('the theme button and menu checkbox share the homepage preference without touching sync state', () => {
    const h = setup({ dark: true });
    h.c.deTijden$$module$synpdf = [{ t: 0, mix: 0 }, { t: 9999, mix: 5, end: true }];
    const before = JSON.stringify(h.c.deTijden$$module$synpdf);
    assert.equal(h.element('invert-check-menu-mobile').checked, true);
    assert.equal(h.element('darkmode-fab').attributes['aria-pressed'], 'true');
    assert.deepEqual(h.writes, [], 'initial rendering must not overwrite the saved preference');
    h.element('darkmode-fab').listeners.click();
    assert.equal(h.html.classList.contains('inverted'), false);
    assert.equal(h.element('invert-check-menu-mobile').checked, false);
    assert.equal(h.element('monkey-logo').src, '/assets/img/monkeywrench-monkey100x100.png');
    assert.deepEqual(h.writes, [['darkMode', '0']]);
    h.element('invert-check-menu-mobile').listeners.change({ target: { checked: true } });
    assert.equal(h.html.classList.contains('inverted'), true);
    assert.equal(h.element('darkmode-fab').attributes['aria-label'], 'Switch to light mode');
    assert.deepEqual(h.writes.at(-1), ['darkMode', '1']);
    assert.equal(JSON.stringify(h.c.deTijden$$module$synpdf), before);
});

test('theme changes from another page update controls without writing back', () => {
    const h = setup();
    h.windowEvents.storage({ key: 'darkMode', newValue: '1' });
    assert.equal(h.html.classList.contains('inverted'), true);
    assert.equal(h.element('invert-check-menu-mobile').checked, true);
    h.windowEvents.storage({ key: 'unrelated', newValue: '0' });
    assert.equal(h.html.classList.contains('inverted'), true);
    h.windowEvents.storage({ key: 'darkMode', newValue: null });
    assert.equal(h.html.classList.contains('inverted'), false);
    assert.deepEqual(h.writes, []);
});

test('a storage failure does not prevent toggling the theme', () => {
    const h = setup({ storageError: true });
    assert.doesNotThrow(() => h.element('darkmode-fab').listeners.click());
    assert.equal(h.html.classList.contains('inverted'), true);
});

test('Help and About work on the signed-out screen and close with Escape', () => {
    const h = setup();
    h.element('helpm').listeners.click();
    assert.equal(h.element('help').classList.contains('showhlp'), true);
    h.c.toggleAboutLinkMenu();
    assert.equal(h.element('help').classList.contains('showhlp'), false);
    assert.equal(h.element('about').classList.contains('showabout'), true);
    h.documentEvents.keydown({ key: 'Escape' });
    assert.equal(h.element('about').classList.contains('showabout'), false);
    assert.equal(h.element('about-backdrop').classList.contains('visible'), false);
});

test('both the Help corner button and the bottom button close Help', () => {
    const h = setup();
    for (const id of ['help-close', 'closehelp']) {
        h.element('helpm').listeners.click();
        assert.equal(h.element('help').classList.contains('showhlp'), true);
        h.element(id).listeners.click();
        assert.equal(h.element('help').classList.contains('showhlp'), false);
    }
});

test('live YuBSync grants allow testers to sync and submit recordings with their existing role', () => {
    const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'yubsync-account-test-'));
    try {
        for (const name of ['site-navigation.php', 'site-information.php', 'synpdf_182/editmode/yubsync.php',
            'synpdf_182/editmode/dispatcher.php']) {
            const target = path.join(fixture, name);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.copyFileSync(path.join(root, name), target);
        }
        fs.mkdirSync(path.join(fixture, 'phpfiles'));
        fs.writeFileSync(path.join(fixture, 'session_config.php'), '<?php // Session supplied by the test.');
        fs.writeFileSync(path.join(fixture, 'phpfiles/get_pieces_and_composers.php'), '<?php $piecesArray = []; $composersArray = [];');
        fs.writeFileSync(path.join(fixture, 'phpfiles/leaderboard_cache.php'), '<?php function mwSyncReadLeaderboardCache() { return ["entries" => []]; }');
        fs.writeFileSync(path.join(fixture, 'phpfiles/yubsync_access.php'), `<?php
            function mwYubSyncTesterHasLiveAccess(int $userId): bool { return $userId === 3; }
            function mwEditmodeStartSession(string $callerDir): void {}
            function mwEditmodeCanAccess(int $userId, bool $allowLiveTester = false): bool {
                if (isset($_SESSION['configuredId'])) define('MW_SUPER_ADMIN_USER_ID', $_SESSION['configuredId']);
                $role = $_SESSION['databaseRole'] ?? $_SESSION['user_role'] ?? '';
                return ($userId > 0 && $role === 'admin') || ($allowLiveTester && $role === 'tester' && mwYubSyncTesterHasLiveAccess($userId));
            }
            function mwCsrfToken(): string {
                return $_SESSION['csrf_token'] ?? ($_SESSION['csrf_token'] = 'yubsync-test-csrf');
            }
            function mwRequireCsrf(bool $jsonResponse = true): void {
                $expected = $_SESSION['csrf_token'] ?? '';
                $provided = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? $_POST['csrf_token'] ?? '';
                if (!is_string($expected) || $expected === '' || !is_string($provided) || !hash_equals($expected, $provided)) {
                    http_response_code(403);
                    echo $jsonResponse ? json_encode(['error' => 'Invalid CSRF token']) : 'Invalid CSRF token';
                    exit;
                }
            }
            function mwEditmodeRequireAccess(string $callerDir, bool $allowLiveTester = false, bool $jsonResponse = true): void {
                $uid = (int) ($_SESSION['user_id'] ?? 0);
                if (!mwEditmodeCanAccess($uid, $allowLiveTester)) {
                    http_response_code(403);
                    echo $jsonResponse ? json_encode(['error' => 'Access denied']) : 'Access Denied';
                    exit;
                }
            }`);
        fs.writeFileSync(path.join(fixture, 'phpfiles/submit_recording.php'), '<?php echo "submit recording";');
        fs.writeFileSync(path.join(fixture, 'phpfiles/update_recording_sync.php'), '<?php echo "update recording";');
        const editmode = path.join(fixture, 'synpdf_182/editmode');
        function render(session) {
            return execFileSync('php', ['-r', '$_SESSION = json_decode($argv[1], true); chdir($argv[2]); require "yubsync.php";',
                JSON.stringify(session), editmode], { encoding: 'utf8' });
        }
        function dispatch(session, action, csrf = 'yubsync-test-csrf') {
            return execFileSync('php', ['-r',
                `$_SESSION = json_decode($argv[1], true); $_SESSION["csrf_token"] = "yubsync-test-csrf";
                 $_SERVER["REQUEST_METHOD"] = "POST"; $_SERVER["HTTP_X_CSRF_TOKEN"] = $argv[4];
                 chdir($argv[2]); $_POST["action"] = $argv[3];
                 register_shutdown_function(fn() => print("\\n" . (http_response_code() ?: 200)));
                 require "dispatcher.php";`,
                JSON.stringify(session), editmode, action, csrf], { encoding: 'utf8' });
        }
        for (const [role, id, configuredId, expected] of [
            ['admin', 1, null, true], ['admin', 2, null, false], ['user', 1, null, false],
            ['admin', 0, null, false], ['admin', 7, 7, true], ['admin', 1, 7, false]
        ]) {
            const html = render({ user_role: 'admin', databaseRole: role, user_id: id, configuredId });
            if (!id || role !== 'admin') {
                assert.doesNotMatch(html, /window.yubsyncCanStampWithDownArrow|window.yubsyncCanEditScore/);
                continue;
            }
            for (const flag of ['yubsyncCanStampWithDownArrow', 'yubsyncCanEditScore']) {
                assert.ok(html.includes(`window.${flag} = ${expected};`), `${flag} for admin ${id}, configured ID ${configuredId}`);
            }
        }
        const guest = render({});
        assert.match(guest, /id="yubsync-site-header"/);
        assert.match(guest, /href="\/auth_login.php\?provider=google&amp;return_to=editmode%2Fyubsync.php"/);
        assert.doesNotMatch(guest, /id="yubsync-sidebar"|src="synpdf-full-yubsync2.js/);
        const user = render({ user_id: 2, user_role: 'user', user_name: '<script>alert(1)</script>' });
        assert.match(user, /class="nav-user-trigger"/);
        assert.match(user, /&lt;script&gt;/);
        assert.doesNotMatch(user, /id="yubsync-sidebar"|src="synpdf-full-yubsync2.js/);
        const tester = { user_id: 2, user_role: 'tester' };
        const approved = { user_id: 3, user_role: 'tester' };
        assert.doesNotMatch(render(tester), /id="yubsync-sidebar"/);
        const contributor = render(approved);
        assert.match(contributor, /id="yubsync-sidebar"/);
        assert.match(contributor, /window.yubsyncCanEditScore = false/);
        assert.match(contributor, /window.yubsyncCanStampWithDownArrow = false/);
        assert.doesNotMatch(contributor, /href="\/requests.php\?view=admin"/);
        assert.equal(dispatch(tester, 'add_recording'), 'Access Denied\n403');
        assert.equal(dispatch({ ...approved, user_role: 'user' }, 'add_recording'), 'Access Denied\n403');
        assert.equal(dispatch(approved, 'add_recording'), 'submit recording\n200');
        assert.equal(dispatch(approved, 'add_recording', ''), 'Invalid CSRF token\n403');
        assert.equal(dispatch(approved, 'update_recording_sync'), 'Access Denied\n403');
        assert.equal(dispatch(approved, 'delete_recording'), 'Access Denied\n403');
        assert.equal(dispatch(approved, 'add_metric_arr'), 'Access Denied\n403');
        assert.equal(dispatch({ user_id: 1, user_role: 'admin' }, 'update_recording_sync'), 'update recording\n200');
        const admin = render({ user_id: 1, user_role: 'admin', user_name: 'Alice' });
        assert.match(admin, /id="yubsync-sidebar"/);
        assert.match(admin, /src="synpdf-full-yubsync2.js/);
        assert.match(admin, /href="\/requests.php\?view=admin"/);
        assert.equal((admin.match(/id="help"/g) || []).length, 1);
        assert.match(admin, /id="help-close"[^>]*aria-label="Close Help"[^>]*>×<\/button>/);
        assert.match(admin, /id="closehelp">Close Help<\/button>/);
        assert.match(admin, /window.yubsyncCanEditScore = true/);
        assert.match(admin, /id="yubsync-edit-toolbar"[^>]*hidden/);
        const otherAdmin = render({ user_id: 2, user_role: 'admin', user_name: 'Bob' });
        assert.match(otherAdmin, /id="yubsync-sidebar"/);
        assert.match(otherAdmin, /window.yubsyncCanEditScore = false/);
    } finally { fs.rmSync(fixture, { recursive: true, force: true }); }
});

test('login and callback only return to supported local destinations', () => {
    const login = fs.readFileSync(path.join(root, 'auth_login.php'), 'utf8');
    const callback = fs.readFileSync(path.join(root, 'auth_callback.php'), 'utf8');
    const loginCode = login.slice(login.indexOf('    $returnTo = $_GET'), login.indexOf("    $authUrl ="));
    const callbackCode = callback.slice(callback.indexOf("        $returnTo = $_SESSION['oauth_return_to']"), callback.indexOf("        unset($_SESSION['oauth_return_to'])"));
    for (const destination of ['requests.php', 'editmode/yubsync.php', 'editmode/yubsync-tutorial.php', 'https://evil.test', '//evil.test', '../private.php', '']) {
        const expected = ['requests.php', 'editmode/yubsync.php', 'editmode/yubsync-tutorial.php'].includes(destination) ? destination : 'index.php';
        const output = execFileSync('php', ['-r', '$_GET["return_to"] = $argv[1];' + loginCode + callbackCode + 'echo $returnTo;', destination], { encoding: 'utf8' });
        assert.equal(output, expected);
    }
});
