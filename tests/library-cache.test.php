<?php
// Real SQL uses a disposable local DB; all generated assets live in a temporary web root.
require_once dirname(__DIR__) . '/phpfiles/config.php';
if (!in_array(DB_HOST, ['localhost', '127.0.0.1', '::1'], true)) exit('Local database required.');
$root = dirname(__DIR__);
$fixture = sys_get_temp_dir() . '/mw-library-' . bin2hex(random_bytes(6));
mkdir($fixture, 0700); mkdir($fixture . '/phpfiles');
define('MW_LIBRARY_CACHE_DIR', $fixture . '/phpfiles/cache/library');
require_once $root . '/phpfiles/library_cache.php';
mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
$admin = new mysqli(DB_HOST, DB_USER, DB_PASSWORD, DB_NAME);
$database = 'mw_library_test_' . bin2hex(random_bytes(6));
$checks = 0; $server = null;
function checkLibrary($ok, $label) { global $checks; if (!$ok) throw new RuntimeException($label); $checks++; }
function removeLibraryFixture($dir) { foreach (scandir($dir) as $name) if ($name !== '.' && $name !== '..') { $p = "$dir/$name"; is_dir($p) ? removeLibraryFixture($p) : unlink($p); } rmdir($dir); }
function libraryRequest($port, $route, $method = 'GET', $etag = null, $form = null, $cookie = null, $csrf = null) {
    $ch = curl_init("http://127.0.0.1:$port/$route");
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_HEADER => true, CURLOPT_TIMEOUT => 5, CURLOPT_CUSTOMREQUEST => $method]);
    if ($form !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, http_build_query($form));
    $headers = [];
    if ($etag !== null) $headers[] = 'If-None-Match: ' . $etag;
    if ($cookie !== null) $headers[] = 'Cookie: ' . $cookie;
    if ($csrf !== null) $headers[] = 'X-CSRF-Token: ' . $csrf;
    if ($headers) curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);
    $response = curl_exec($ch);
    if ($response === false) throw new RuntimeException(curl_error($ch));
    $status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE); $size = curl_getinfo($ch, CURLINFO_HEADER_SIZE); curl_close($ch);
    return [$status, substr($response, 0, $size), substr($response, $size)];
}
try {
    $admin->query("CREATE DATABASE `$database` CHARACTER SET utf8mb4");
    $db = new mysqli(DB_HOST, DB_USER, DB_PASSWORD, $database); $db->set_charset('utf8mb4');
    foreach ([
        'CREATE TABLE composers (composer_id INT PRIMARY KEY, composer_first VARCHAR(100), composer_last VARCHAR(100))',
        'CREATE TABLE piece_categories (category_id INT PRIMARY KEY, category_name VARCHAR(100))',
        'CREATE TABLE pieces (piece_id INT PRIMARY KEY, piece_name VARCHAR(100), composer_id INT, category_id INT, solo_instrument_id INT)',
        'CREATE TABLE instrument_group (instrument_group_id INT PRIMARY KEY, instrument_group_name VARCHAR(100), instrument_group_order INT)',
        'CREATE TABLE instruments (instrument_id INT PRIMARY KEY, instrument_name VARCHAR(100), part_number VARCHAR(64), instrument_key VARCHAR(30), instrument_group_id INT)',
        'CREATE TABLE metric_arr (metric_arr_id INT PRIMARY KEY, piece_id INT, instrument_id INT, edition_label VARCHAR(100), metric_arr_data LONGTEXT, measures_version INT DEFAULT 1)',
        'CREATE TABLE recordings (recording_id INT PRIMARY KEY, piece_id INT, youtube_id VARCHAR(20), offset_js DECIMAL(10,2), year INT, conductor_name VARCHAR(100), ensemble_name VARCHAR(100), times_arr_data LONGTEXT)',
        "INSERT INTO composers VALUES (1, 'Antonín', 'Dvořák')",
        "INSERT INTO piece_categories VALUES (1, 'Orchestra')",
        "INSERT INTO pieces VALUES (1, 'Work', 1, 1, 2), (2, 'Other', 1, 1, NULL)",
        "INSERT INTO instrument_group VALUES (1, 'Strings', 1)",
        "INSERT INTO instruments VALUES (2, 'Violin', '2', '', 1), (3, 'Viola', '0', '', NULL)",
        "INSERT INTO metric_arr (metric_arr_id, piece_id, instrument_id, edition_label, metric_arr_data) VALUES (42, 1, 2, NULL, '[1000,{\"x\":1}]')",
        "INSERT INTO recordings VALUES (91, 1, 'abcdefghijk', 0, 2000, 'Example', 'Orchestra', '[{\"t\":0,\"mix\":0}]')"
    ] as $sql) $db->query($sql);
    $db->query("INSERT INTO pieces VALUES (3, 'bachsuite1-tutorial', 1, 1, 2)");
    $db->query("INSERT INTO metric_arr (metric_arr_id,piece_id,instrument_id,metric_arr_data) VALUES (44,3,2,'[1000,{}]')");
    $db->query("INSERT INTO recordings VALUES (92,3,'zyxwvutsrqp',0,2026,'Tutor','','[{\"t\":0,\"mix\":0}]')");
    $first = mwLibraryRefresh($db, null, $fixture);
    checkLibrary(!isset($first['pieces'][3]) && !isset($first['metrics'][44]) && !isset($first['recordings'][92]), 'Tutorial preparation never appears in public ID maps.');
    $publicCatalog = mwLibraryReadSnapshot($first['catalog'], $fixture);
    checkLibrary(!in_array(3, array_column($publicCatalog['pieces'], 'piece_id'), true), 'Tutorial preparation is absent from the library catalog.');
    checkLibrary(mwLibraryBuildPiece($db, 3, $fixture) === null, 'Direct publication cannot create a public tutorial snapshot.');
    checkLibrary(mwLibraryRefresh($db, 3, $fixture) === $first, 'Saving tutorial recordings or barlines keeps the public index unchanged.');
    require_once $root . '/phpfiles/piece_landing_helpers.php';
    checkLibrary(!in_array(3, array_column(mwGetPieceLandingCandidates($db), 'piece_id'), true), 'Tutorial preparation has no public landing page or sitemap entry.');
    $piece = mwLibraryReadSnapshot($first['pieces'][1], $fixture);
    checkLibrary($piece['composer_last'] === 'Dvořák', 'Preserve international metadata.');
    checkLibrary($piece['parts'][0]['displayText'] === 'Violin 2', 'Preserve numbered part labels.');
    checkLibrary(!isset($piece['parts'][0]['metric_arr_data'], $piece['recordings'][0]['times_arr_data']), 'Snapshots contain URLs, not sync blobs.');
    checkLibrary(mwLibraryRefresh($db, 1, $fixture) === $first, 'Identical data keeps every revision stable.');
    $oldTimes = $piece['recordings'][0]['times_url']; $oldMetrics = $piece['parts'][0]['metric_url'];
    $oldBytes = file_get_contents($fixture . '/' . $oldTimes);
    $db->query("UPDATE recordings SET times_arr_data = '[{\"t\":5,\"mix\":0}]', offset_js = 4 WHERE recording_id = 91");
    checkLibrary(mwLibraryRefresh($db, 1, $fixture) !== null, 'Normal recording saves refresh the library snapshot.');
    $second = mwLibraryReadIndex();
    $changed = mwLibraryReadSnapshot($second['pieces'][1], $fixture);
    checkLibrary($changed['recordings'][0]['times_url'] !== $oldTimes, 'Timing edits receive a new immutable path.');
    checkLibrary($changed['parts'][0]['metric_url'] === $oldMetrics, 'Timing edits reuse unchanged measures.');
    checkLibrary(file_get_contents($fixture . '/' . $oldTimes) === $oldBytes, 'Old revision bytes remain immutable.');
    checkLibrary($changed['recordings'][0]['offset_js'] === '4.00', 'Metadata and timings publish in the same snapshot.');
    $db->query("UPDATE metric_arr SET metric_arr_data = '[1000,{\"x\":2}]' WHERE metric_arr_id = 42");
    $pdfHash = hash('sha256', 'reviewed compressed PDF');
    $db->query("INSERT INTO metric_arr (metric_arr_id, piece_id, instrument_id, edition_label, metric_arr_data) VALUES (43, 1, 3, 'Edition', '[1000,{\"cnnTraining\":{\"pdfSha256\":\"$pdfHash\",\"renderWidth\":2000}}]')");
    $third = mwLibraryRefresh($db, 1, $fixture);
    $latest = mwLibraryReadSnapshot($third['pieces'][1], $fixture);
    checkLibrary($latest['parts'][0]['metric_url'] !== $oldMetrics, 'Measure edits change the URL.');
    checkLibrary($latest['parts'][1]['displayText'] === 'Viola (Edition)', 'Ungrouped parts and editions remain available.');
    checkLibrary(mwLibraryManifest(['metricArrId' => 43]) === mwLibraryManifest(['recordingId' => 91]), 'Deep links resolve through file-backed ID maps.');
    $catalog = mwLibraryReadSnapshot($third['catalog'], $fixture);
    checkLibrary(count($catalog['pieces'][0]['parts']) === 2 && $catalog['pieces'][0]['recording_count'] === 1, 'Catalog publishes changed parts and recording counts.');
    checkLibrary(!isset($catalog['pieces'][0]['parts'][0]['cnn_training']) &&
        $catalog['pieces'][0]['parts'][1]['cnn_training'] === ['pdf_file' => '1-3-edition.pdf', 'pdf_sha256' => $pdfHash],
        'CNN discovery identifies the exact reviewed edition and leaves legacy rows out.');
    // A failed rebuild must never move the current pointer to incomplete assets.
    $db->query("UPDATE metric_arr SET metric_arr_data = 'invalid JSON' WHERE metric_arr_id = 42");
    try { mwLibraryRefresh($db, 1, $fixture); throw new RuntimeException('Invalid JSON was accepted.'); }
    catch (JsonException $e) { checkLibrary(mwLibraryReadIndex() === $third, 'Failed publication retains the last complete index.'); }
    $db->query("UPDATE metric_arr SET metric_arr_data = '[1000,{\"x\":2}]' WHERE metric_arr_id = 42");
    // Reader HTTP server has no configuration and no mysqli extension at all.
    copy($root . '/library-manifest.php', $fixture . '/library-manifest.php');
    copy($root . '/phpfiles/library_cache.php', $fixture . '/phpfiles/library_cache.php');
    $socket = stream_socket_server('tcp://127.0.0.1:0'); $address = stream_socket_get_name($socket, false); fclose($socket);
    $port = (int) substr(strrchr($address, ':'), 1);
    $server = proc_open([PHP_BINARY, '-n', '-S', "127.0.0.1:$port", '-t', $fixture], [0 => ['file', '/dev/null', 'r'], 1 => ['file', $fixture . '/server.log', 'a'], 2 => ['file', $fixture . '/server.log', 'a']], $pipes);
    for ($i = 0; $i < 100; $i++) { $ready = @fsockopen('127.0.0.1', $port); if ($ready) { fclose($ready); break; } usleep(20000); }
    [$status, $headers, $body] = libraryRequest($port, 'library-manifest.php?pieceId=1');
    checkLibrary($status === 200 && strlen($body) < 150 && json_decode($body, true)['url'] === $third['pieces'][1], 'Freshness response is a tiny current pointer.');
    preg_match('/^ETag: (.+)\r?$/mi', $headers, $match); $etag = trim($match[1]);
    checkLibrary(libraryRequest($port, 'library-manifest.php?pieceId=1', 'GET', $etag)[0] === 304, 'GET manifests support conditional revalidation.');
    checkLibrary(libraryRequest($port, 'library-manifest.php?pieceId=1', 'POST', $etag)[0] === 200, 'POST freshness checks bypass cached GET responses.');
    foreach (['library-manifest.php', 'library-manifest.php?recordingId=91', 'library-manifest.php?metricArrId=42'] as $route) {
        [$status, , $body] = libraryRequest($port, $route);
        checkLibrary($status === 200 && is_array(json_decode($body, true)), 'Manifest metadata reads work with no database configuration or extension: ' . $route);
    }
    checkLibrary(libraryRequest($port, 'library-manifest.php?pieceId=999')[0] === 404, 'Unknown IDs do not trigger a database fallback.');
    proc_terminate($server); proc_close($server); $server = null;
    $db->query("CREATE TABLE users (id INT PRIMARY KEY, role VARCHAR(20))");
    $db->query("INSERT INTO users VALUES (1, 'admin'), (7, 'admin')");
    copy($root . '/update_monkeywrench_metric_arr.php', $fixture . '/update_monkeywrench_metric_arr.php');
    copy($root . '/phpfiles/metric-arr-functions.php', $fixture . '/phpfiles/metric-arr-functions.php');
    file_put_contents($fixture . '/session_config.php', '<?php $_SESSION = ["user_id" => 1, "user_role" => "admin", "csrf_token" => "lib-test-csrf"];');
    $config = '<?php ';
    foreach (['DB_HOST' => DB_HOST, 'DB_USER' => DB_USER, 'DB_PASSWORD' => DB_PASSWORD, 'DB_NAME' => $database] as $key => $value) $config .= 'define(' . var_export($key, true) . ',' . var_export($value, true) . ');';
    file_put_contents($fixture . '/phpfiles/config.php', $config); chmod($fixture . '/phpfiles/config.php', 0600);
    $server = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", '-t', $fixture], [0 => ['file', '/dev/null', 'r'], 1 => ['file', $fixture . '/server.log', 'a'], 2 => ['file', $fixture . '/server.log', 'a']], $pipes, $fixture);
    for ($i = 0; $i < 100; $i++) { $ready = @fsockopen('127.0.0.1', $port); if ($ready) { fclose($ready); break; } usleep(20000); }
    [$noCsrfStatus] = libraryRequest($port, 'update_monkeywrench_metric_arr.php', 'POST', null, ['metric_arr_id' => 42, 'metric_arr_data' => '[1000,{"x":3}]']);
    checkLibrary($noCsrfStatus === 403, 'Live metric updates reject missing CSRF tokens.');
    [$status, , $body] = libraryRequest($port, 'update_monkeywrench_metric_arr.php', 'POST', null, ['metric_arr_id' => 42, 'metric_arr_data' => '[1000,{"x":3}]'], null, 'lib-test-csrf');
    checkLibrary($status === 200 && json_decode($body, true)['success'] === true, 'Real live corrections publish a fresh snapshot before returning success.');
    $corrected = mwLibraryReadSnapshot(mwLibraryManifest(['pieceId' => 1])['url'], $fixture);
    $metric = json_decode(file_get_contents($fixture . '/' . $corrected['parts'][0]['metric_url']), true);
    checkLibrary($metric[1]['x'] === 3, 'Readers receive the newly saved measure data.');
    $yubSave = ['source' => 'yubsync', 'metric_arr_id' => 42, 'metric_arr_data' => '[1000,{"x":4}]'];
    file_put_contents($fixture . '/phpfiles/config.php', $config . 'define("MW_SUPER_ADMIN_USER_ID", 7);');
    [$status] = libraryRequest($port, 'update_monkeywrench_metric_arr.php', 'POST', null, $yubSave, null, 'lib-test-csrf');
    checkLibrary($status === 403, 'Admin 1 loses YubSync correction access when a different superuser is configured.');
    $session = file_get_contents($fixture . '/session_config.php');
    file_put_contents($fixture . '/session_config.php', $session . '$_SESSION["user_id"] = 7;');
    [$status, , $body] = libraryRequest($port, 'update_monkeywrench_metric_arr.php', 'POST', null, $yubSave, null, 'lib-test-csrf');
    checkLibrary($status === 200 && json_decode($body, true)['success'] === true, 'The configured superuser can save YubSync corrections.');
    file_put_contents($fixture . '/session_config.php', $session);
    file_put_contents($fixture . '/phpfiles/config.php', $config);
    mkdir($fixture . '/pdfs');
    file_put_contents($fixture . '/pdfs/1-2.pdf', 'legacy part PDF');
    $events = [['page' => 1, 'x' => 250.2, 'y' => 102.1, 'label' => 1]];
    $liveSave = ['metric_arr_id' => 42, 'metric_arr_data' => '[1500,{"x":6}]'];
    $eSave = $liveSave + ['cnn_corrections' => json_encode($events)];
    [$status, , $body] = libraryRequest($port, 'update_monkeywrench_metric_arr.php', 'POST', null, $eSave, null, 'lib-test-csrf');
    checkLibrary($status === 200 && json_decode($body, true)['cnn_corrections_saved'] === 1, 'E saves the correction with the metric update.');
    [$status, , ] = libraryRequest($port, 'update_monkeywrench_metric_arr.php', 'POST', null, $eSave, null, 'lib-test-csrf');
    checkLibrary($status === 200, 'An E save can be retried.');
    [$status, , ] = libraryRequest($port, 'update_monkeywrench_metric_arr.php', 'POST', null, $liveSave, null, 'lib-test-csrf');
    $corrected = mwLibraryReadSnapshot(mwLibraryManifest(['pieceId' => 1])['url'], $fixture);
    $metric = json_decode(file_get_contents($fixture . '/' . $corrected['parts'][0]['metric_url']), true);
    $catalog = mwLibraryReadSnapshot(mwLibraryManifest([])['url'], $fixture);
    $catalogPart = $catalog['pieces'][0]['parts'][0];
    $hash = hash_file('sha256', $fixture . '/pdfs/1-2.pdf');
    checkLibrary($status === 200 && $metric[1]['cnnCorrections'] === ['pdfSha256' => $hash, 'events' => $events],
        'The canonical coordinates survive a retry and a Q save from another tab without duplication.');
    checkLibrary(!isset($catalogPart['cnn_training']) &&
        $catalogPart['cnn_corrections'] === ['pdf_file' => '1-2.pdf', 'pdf_sha256' => $hash],
        'The legacy part appears as a correction source without becoming a full reviewed training source.');
    foreach (['rebuild-library-cache.php', 'export_static_json.php'] as $command) {
        $beforeRebuild = mwLibraryReadIndex();
        $child = proc_open([PHP_BINARY, $root . '/scripts/' . $command, '--config=' . $fixture . '/phpfiles/config.php', '--webroot=' . $fixture],
            [0 => ['file', '/dev/null', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $childPipes, sys_get_temp_dir());
        $output = stream_get_contents($childPipes[1]); $errors = stream_get_contents($childPipes[2]);
        fclose($childPipes[1]); fclose($childPipes[2]); $exit = proc_close($child);
        checkLibrary($exit === 0 && $errors === '' && mwLibraryReadIndex() === $beforeRebuild, 'CLI rebuilds share the deployed pointer cache and preserve unchanged URLs: ' . $command);
    }
    $db->query('DELETE FROM recordings WHERE recording_id = 91');
    mwLibraryRefresh($db, 1, $fixture);
    checkLibrary(libraryRequest($port, 'library-manifest.php?recordingId=91', 'POST')[0] === 404, 'Deleted recordings are removed from current lookup maps.');

    $db->query("INSERT INTO instrument_group VALUES (5, 'Scores', 0)");
    $db->query("INSERT INTO instruments VALUES (5, 'Double Bass', NULL, '', 1), (39, 'Full Score', NULL, '', 5)");
    $numberedParts = file_get_contents($root . '/docs/migrations/2026-12-numbered-string-parts.sql');
    $db->query($numberedParts);
    $db->query("INSERT INTO metric_arr (metric_arr_id, piece_id, instrument_id)
        VALUES (45, 2, 5), (46, 2, 39), (47, 2, 98), (48, 2, 99), (49, 2, 100), (50, 2, 101), (51, 2, 105)");
    $scoreOrder = [105, 98, 99, 100, 101, 5];
    $legacyViolin = mwLibraryBuildPiece($db, 2, $fixture);
    checkLibrary(array_column($legacyViolin['parts'], 'instrument_id') === [39, ...$scoreOrder],
        'The player keeps the score first and sorts string parts even with the original combined violin name.');

    $rename = file_get_contents($root . '/docs/migrations/2026-12-violin-combined-part-name.sql');
    $db->query($rename);
    checkLibrary($db->affected_rows === 1, 'The combined violin name migrates in place.');
    $db->query($rename);
    checkLibrary($db->affected_rows === 0, 'The combined violin migration can be rerun.');
    $db->query($numberedParts);
    checkLibrary($db->affected_rows === 0, 'The earlier numbered parts migration recognizes the renamed part.');

    $catalog = mwLibraryBuildCatalog($db);
    $catalogParts = array_column($catalog['pieces'], 'parts', 'piece_id')[2];
    $stringParts = array_filter($catalogParts, static fn($part) => !$part['is_score']);
    checkLibrary(array_column($stringParts, 'instrument_id') === $scoreOrder && $stringParts[array_key_first($stringParts)]['instrument_name'] === 'Violin',
        'The catalog lists string parts in score order and groups the combined part with Violin.');

    mkdir($fixture . '/public/editmode', 0700, true);
    mkdir($fixture . '/public/sessions', 0700, true);
    copy($root . '/session_config.php', $fixture . '/public/session_config.php');
    copy($root . '/phpfiles/yubsync_access.php', $fixture . '/phpfiles/yubsync_access.php');
    copy($root . '/synpdf_182/editmode/get_parts.php', $fixture . '/public/editmode/get_parts.php');
    copy($fixture . '/phpfiles/config.php', $fixture . '/phpfiles/read_only_user_config.php');
    $adminSid = bin2hex(random_bytes(16));
    file_put_contents($fixture . '/public/sessions/sess_' . $adminSid, 'user_id|i:1;user_role|s:5:"admin";');
    $adminCookie = 'PHPSESSID=' . $adminSid;
    [$anonStatus] = libraryRequest($port, 'public/editmode/get_parts.php?piece_id=2');
    checkLibrary($anonStatus === 403, 'Edit Mode part loader rejects unauthenticated requests.');
    [$status, , $body] = libraryRequest($port, 'public/editmode/get_parts.php?piece_id=2', 'GET', null, null, $adminCookie);
    $editorParts = json_decode($body, true);
    checkLibrary($status === 200 && array_column($editorParts, 'part_id') === [39, ...$scoreOrder]
        && $editorParts[1]['label'] === 'Violin 1 & 2' && $editorParts[1]['suggested_pdf'] === '2-105.pdf',
        'The editor follows score order and keeps the combined violin PDF tied to its existing ID.');

    $db->query('UPDATE pieces SET solo_instrument_id = 101 WHERE piece_id = 2');
    $solo = mwLibraryBuildPiece($db, 2, $fixture);
    checkLibrary(array_column($solo['parts'], 'instrument_id') === [39, ...$scoreOrder],
        'The player always leads with the full score and keeps score order even when a solo instrument is set.');

    // Full orchestral score order (including high-ID parts like Flute 3, Celeste, Harp, transposed brass, and Opera Full Score).
    $db->query("INSERT INTO instrument_group VALUES (2, 'Woodwinds', 4), (3, 'Brass', 5), (4, 'Percussion', 7), (6, 'Voice', 6), (8, 'Keyboard', 2)");
    $db->query("INSERT INTO instruments (instrument_id, instrument_name, part_number, instrument_key, instrument_group_id) VALUES
        (1, 'Violin', '1', '', 1),
        (4, 'Cello', NULL, '', 1),
        (6, 'Flute', '1', '', 2),
        (7, 'Flute', '2', '', 2),
        (8, 'Piccolo', NULL, '', 2),
        (9, 'Oboe', '1', '', 2),
        (11, 'English Horn', NULL, '', 2),
        (12, 'Clarinet', '1', '', 2),
        (14, 'Clarinet', 'E-flat', '', 2),
        (15, 'Bass Clarinet', NULL, '', 2),
        (16, 'Bassoon', '1', '', 2),
        (18, 'Contrabassoon', NULL, '', 2),
        (19, 'French Horn', '1', '', 3),
        (20, 'French Horn', '2', '', 3),
        (23, 'Trumpet', '1', '', 3),
        (27, 'Trombone', '1', '', 3),
        (30, 'Bass Trombone', NULL, '', 3),
        (31, 'Tuba', NULL, '', 3),
        (33, 'Timpani', NULL, '', 4),
        (35, 'Percussion', NULL, '', 4),
        (40, 'Trombone', 'Alto', '', 3),
        (44, 'French Horn', '1 F (transposed)', '', 3),
        (48, 'Choral Score', NULL, '', 5),
        (49, 'Flute', '3', '', 2),
        (50, 'Piano', NULL, '', 8),
        (51, 'Celeste', NULL, '', 8),
        (52, 'Harp', NULL, '', 4),
        (75, 'Soprano Solo', NULL, '', 6),
        (82, 'Opera Full Score', NULL, '', 5)");
    $db->query("INSERT INTO pieces VALUES (4, 'Nutcracker Suite', 1, 1, NULL), (5, 'La Boheme', 1, 1, NULL)");
    $orchIds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 14, 15, 16, 18, 19, 20, 23, 27, 30, 31, 33, 35, 39, 40, 44, 48, 49, 50, 51, 52, 75];
    $mid = 200;
    foreach ($orchIds as $iid) {
        $db->query("INSERT INTO metric_arr (metric_arr_id, piece_id, instrument_id) VALUES ($mid, 4, $iid)");
        $mid++;
    }
    $db->query("INSERT INTO metric_arr (metric_arr_id, piece_id, instrument_id) VALUES (300, 5, 1), (301, 5, 49), (302, 5, 82)");
    $db->query("INSERT INTO recordings VALUES (95, 5, 'abcdefghijk', 0, 2000, 'Opera', 'Orchestra', '[{\"t\":0,\"mix\":0}]')");

    $expectedOrchOrder = [
        39, 48,                             // Full Score, Choral Score
        8, 6, 7, 49, 9, 11, 14, 12, 15, 16, 18, // Woodwinds (Piccolo, Flute 1-3, Oboe, EH, Eb Cl, Cl 1, BCl, Bsn, Cbsn)
        19, 44, 20, 23, 27, 40, 30, 31,     // Brass (Horn 1, Horn 1 transposed, Horn 2, Trp, Trb 1, Trb Alto, Bass Trb, Tuba)
        33, 35,                             // Percussion (Timpani, Percussion)
        52, 51, 50,                         // Harp & Keyboard (Harp, Celeste, Piano)
        75,                                 // Voice
        1, 2, 3, 4, 5,                      // Strings (Violin 1, Violin 2, Viola, Cello, Double Bass)
    ];
    $orchPiece = mwLibraryBuildPiece($db, 4, $fixture);
    checkLibrary(array_column($orchPiece['parts'], 'instrument_id') === $expectedOrchOrder,
        'Player piece snapshot sorts full orchestral parts in score order and leads with Full Score.');
    $orchCatalog = mwLibraryBuildCatalog($db);
    $orchCatalogParts = array_column($orchCatalog['pieces'], 'parts', 'piece_id')[4];
    checkLibrary(array_column($orchCatalogParts, 'instrument_id') === $expectedOrchOrder,
        'Homepage catalog sorts full orchestral parts in score order and leads with Full Score.');
    [$status, , $body] = libraryRequest($port, 'public/editmode/get_parts.php?piece_id=4', 'GET', null, null, $adminCookie);
    checkLibrary($status === 200 && array_column(json_decode($body, true), 'part_id') === $expectedOrchOrder,
        'Edit Mode part loader sorts full orchestral parts in score order and leads with Full Score.');

    $operaPiece = mwLibraryBuildPiece($db, 5, $fixture);
    checkLibrary(array_column($operaPiece['parts'], 'instrument_id') === [82, 49, 1],
        'Opera pieces lead with Opera Full Score followed by parts in score order.');
    $operaLanding = mwResolvePieceLandingBySlug($db, 'dvorak-la-boheme');
    checkLibrary($operaLanding !== null && $operaLanding['instrument_id'] === 82,
        'Piece landing pages default to Opera Full Score when present.');

    $combinedOrchestral = file_get_contents($root . '/docs/migrations/2026-12-combined-orchestral-parts.sql');
    $db->query($combinedOrchestral);
    checkLibrary($db->affected_rows === 15, 'Combined orchestral parts migration inserts all fifteen parts.');
    $db->query($combinedOrchestral);
    checkLibrary($db->affected_rows === 0, 'Combined orchestral parts migration can be rerun.');
    $db->query("INSERT INTO pieces VALUES (6, 'The Planets', 1, 1, NULL)");
    $planetsIds = [31, 120, 30, 119, 27, 118, 117, 23, 116, 115, 114, 20, 19, 18, 113, 112, 16, 15, 111, 110, 12, 14, 11, 109, 108, 9, 107, 49, 7, 106, 6, 8];
    $mid = 400;
    foreach ($planetsIds as $iid) {
        $db->query("INSERT INTO metric_arr (metric_arr_id, piece_id, instrument_id) VALUES ($mid, 6, $iid)");
        $mid++;
    }
    $expectedPlanetsOrder = [
        8, 6, 106, 7, 49, 107,
        9, 108, 109, 11,
        14, 12, 110, 111, 15,
        16, 112, 113, 18,
        19, 114, 20, 115, 116,
        23, 117, 118,
        27, 119, 30,
        120, 31,
    ];
    $expectedLabels = [
        106 => 'Flute 1/2',
        107 => 'Flute 3/4',
        108 => 'Oboe 1/2',
        109 => 'Oboe 3/bass',
        110 => 'Clarinet 1/2',
        111 => 'Clarinet 3',
        112 => 'Bassoon 1/2',
        113 => 'Bassoon 3',
        114 => 'French Horn 1/2',
        115 => 'French Horn 3/4',
        116 => 'French Horn 5/6',
        117 => 'Trumpet 1/2',
        118 => 'Trumpet 3/4',
        119 => 'Trombone 1/2',
        120 => 'Tenor Tuba',
    ];
    $planetsPiece = mwLibraryBuildPiece($db, 6, $fixture);
    $planetsDisplayById = array_column($planetsPiece['parts'], 'displayText', 'instrument_id');
    $displayOk = true;
    foreach ($expectedLabels as $id => $label) {
        if (($planetsDisplayById[$id] ?? null) !== $label) {
            $displayOk = false;
            break;
        }
    }
    checkLibrary(array_column($planetsPiece['parts'], 'instrument_id') === $expectedPlanetsOrder && $displayOk,
        'Combined orchestral parts keep score order and display labels.');
    [$status, , $body] = libraryRequest($port, 'public/editmode/get_parts.php?piece_id=6', 'GET', null, null, $adminCookie);
    $planetsEditor = json_decode($body, true);
    $planetsEditorLabels = array_column($planetsEditor, 'label', 'part_id');
    $planetsEditorPdfs = array_column($planetsEditor, 'suggested_pdf', 'part_id');
    $editorOk = $status === 200 && array_column($planetsEditor, 'part_id') === $expectedPlanetsOrder;
    foreach ($expectedLabels as $id => $label) {
        if (($planetsEditorLabels[$id] ?? null) !== $label || ($planetsEditorPdfs[$id] ?? null) !== "6-$id.pdf") {
            $editorOk = false;
            break;
        }
    }
    checkLibrary($editorOk, 'Edit Mode renders combined orchestral labels and PDF filenames with production IDs.');
    $db->query("INSERT IGNORE INTO instrument_group (instrument_group_id, instrument_group_name, instrument_group_order) VALUES (6, 'Voice', 6)");
    $db->query("INSERT IGNORE INTO instruments (instrument_id, instrument_name, instrument_group_id) VALUES (75, 'Soprano Solo', 6), (83, 'Manuscript', NULL), (97, 'Basso Continuo', NULL)");
    $db->query("INSERT INTO metric_arr (metric_arr_id, piece_id, instrument_id) VALUES (490, 6, 75), (491, 6, 83), (492, 6, 97)");
    $planetsCatalog = mwLibraryBuildCatalog($db);
    checkLibrary(in_array('Flute', $planetsCatalog['instruments'], true)
        && in_array('Oboe', $planetsCatalog['instruments'], true)
        && in_array('Clarinet', $planetsCatalog['instruments'], true)
        && in_array('Bassoon', $planetsCatalog['instruments'], true)
        && in_array('French Horn', $planetsCatalog['instruments'], true)
        && in_array('Trumpet', $planetsCatalog['instruments'], true)
        && in_array('Trombone', $planetsCatalog['instruments'], true)
        && in_array('Tuba', $planetsCatalog['instruments'], true)
        && !in_array('Tenor Tuba', $planetsCatalog['instruments'], true)
        && !in_array('Soprano Solo', $planetsCatalog['instruments'], true)
        && !in_array('Manuscript', $planetsCatalog['instruments'], true)
        && !in_array('Basso Continuo', $planetsCatalog['instruments'], true)
        && !in_array('Flute 1/2', $planetsCatalog['instruments'], true)
        && !in_array('French Horn 5/6', $planetsCatalog['instruments'], true),
        'Catalog excludes voices, Manuscript, Basso Continuo, and folds Tenor Tuba into Tuba.');
    $planetsCatalogPiece = array_values(array_filter($planetsCatalog['pieces'], static fn(array $p): bool => $p['piece_id'] === 6))[0] ?? null;
    $planetsCatalogPartNames = array_column($planetsCatalogPiece['parts'] ?? [], 'instrument_name');
    checkLibrary(in_array('Tenor Tuba', $planetsCatalogPartNames, true)
        && in_array('Soprano Solo', $planetsCatalogPartNames, true)
        && in_array('Manuscript', $planetsCatalogPartNames, true)
        && in_array('Basso Continuo', $planetsCatalogPartNames, true),
        'Excluded or folded instruments remain present inside piece parts.');

    // Combined Cello/Bass instrument: migration, score order, part display label, and catalog filter folding.
    $celloBassMigration = file_get_contents($root . '/docs/migrations/2026-12-cello-bass-combined-part.sql');
    $db->query($celloBassMigration);
    checkLibrary($db->affected_rows === 1, 'Combined Cello/Bass migration inserts instrument ID 124.');
    $db->query($celloBassMigration);
    checkLibrary($db->affected_rows === 0, 'Combined Cello/Bass migration can be rerun.');
    $db->query("INSERT INTO pieces VALUES (8, 'Symphony No. 1', 1, 1, NULL)");
    $db->query("INSERT INTO metric_arr (metric_arr_id, piece_id, instrument_id) VALUES (801, 8, 50), (802, 8, 124), (803, 8, 3), (804, 8, 4), (805, 8, 5)");
    $sym1 = mwLibraryBuildPiece($db, 8, $fixture);
    checkLibrary(array_column($sym1['parts'], 'instrument_id') === [50, 3, 4, 124, 5]
        && array_column($sym1['parts'], 'displayText')[3] === 'Cello/Bass',
        'Cello/Bass sorts between Cello and Double Bass and displays as Cello/Bass.');
    $sym1Catalog = mwLibraryBuildCatalog($db);
    checkLibrary(!in_array('Cello/Bass', $sym1Catalog['instruments'], true)
        && in_array('Cello', $sym1Catalog['instruments'], true)
        && in_array('Double Bass', $sym1Catalog['instruments'], true),
        'Catalog folds Cello/Bass into Cello and Double Bass filters rather than adding a separate filter option.');
    $sym1CatalogPiece = array_values(array_filter($sym1Catalog['pieces'], static fn(array $p): bool => $p['piece_id'] === 8))[0] ?? null;
    checkLibrary(in_array('Cello/Bass', array_column($sym1CatalogPiece['parts'] ?? [], 'instrument_name'), true),
        'Cello/Bass remains present as the instrument label inside piece parts.');
    checkLibrary(mwLibraryCatalogFilterInstruments('Cello/Bass', 'Strings', false) === ['Cello', 'Double Bass'],
        'Cello/Bass maps to both Cello and Double Bass filter entries even without separate Cello/Bass parts.');

    // Movement links: unnamed-only marks omit piece.movements; named marks publish in creation order with jumps/score priority.
    checkLibrary(!isset($planetsPiece['movements']) && !isset($planetsPiece['movements_metric_arr_id']),
        'Pieces without named movements omit movement metadata to keep snapshot hashes stable.');
    $db->query("INSERT INTO pieces VALUES (7, 'Symphony No. 6', 1, 1, NULL)");
    $db->query("INSERT INTO metric_arr (metric_arr_id, piece_id, instrument_id, metric_arr_data) VALUES " .
        "(701, 7, 50, '[1000,{\"partJumps\":{\"version\":2,\"shape\":\"[]\",\"jumps\":[{\"jmp\":3,\"dst\":1}],\"movementStarts\":[0,2,5,8],\"movementMixes\":[0,2,8,11],\"movements\":[{\"start\":0,\"name\":\"I. Allegro\",\"mix\":0},{\"start\":5,\"name\":\"II. Andante\",\"mix\":8},{\"start\":2,\"name\":\"III. Scherzo\",\"mix\":2},{\"start\":8}]}}]'), " .
        "(702, 7, 2, '[1000,{\"partJumps\":{\"version\":2,\"shape\":\"[]\",\"jumps\":[],\"movementStarts\":[0,1],\"movements\":[{\"start\":0,\"name\":\"Part Fallback\"}]}}]')");
    $sym6 = mwLibraryBuildPiece($db, 7, $fixture);
    checkLibrary(($sym6['movements'] ?? null) === [
        ['name' => 'I. Allegro', 'mix' => 0],
        ['name' => 'II. Andante', 'mix' => 8],
        ['name' => 'III. Scherzo', 'mix' => 2],
    ], 'Piece snapshots publish named movements in creation order with resolved playback mixes and skip unnamed marks.');
    checkLibrary(($sym6['movements_metric_arr_id'] ?? null) === 701,
        'Score-ordered Full Score named movements take priority over orchestral parts.');
    checkLibrary(($sym6['movement_boundaries'] ?? null) === [0, 2, 8, 11],
        'Piece snapshots preserve all sorted movement playback boundaries (including unnamed starts).');

    // Piece landing & sitemap cache helpers: healthy cache hits, plus graceful null fallback on missing/corrupt files.
    $publicRoot = $fixture . '/public';
    mwLibraryRefresh($db, null, $publicRoot);
    $cacheIndexPath = MW_LIBRARY_CACHE_DIR . '/current.json';
    $savedIndex = file_get_contents($cacheIndexPath);
    $parsedIndex = json_decode($savedIndex, true, 512, JSON_THROW_ON_ERROR);

    $cacheCandidates = mwGetPieceLandingCandidatesFromCache($publicRoot);
    checkLibrary(is_array($cacheCandidates) && count($cacheCandidates) >= 1,
        'Healthy library cache yields piece landing candidates without SQL.');
    $cacheAvailable = false;
    $resolvedFromCache = mwResolvePieceLandingBySlugFromCache('dvorak-la-boheme', $publicRoot, $cacheAvailable);
    checkLibrary($cacheAvailable === true && $resolvedFromCache !== null && $resolvedFromCache['piece_id'] === 5,
        'Healthy library cache resolves known piece slug.');
    $cacheAvailable = false;
    $missingSlug = mwResolvePieceLandingBySlugFromCache('nonexistent-composer-piece', $publicRoot, $cacheAvailable);
    checkLibrary($cacheAvailable === true && $missingSlug === null,
        'Healthy library cache reports cacheAvailable=true for genuinely unknown slugs.');

    // Missing piece snapshot -> cacheAvailable=false so piece.php falls back to DB.
    $piece5Path = $publicRoot . '/' . $parsedIndex['pieces'][5];
    $savedPiece5 = file_get_contents($piece5Path);
    unlink($piece5Path);
    $cacheAvailable = true;
    $res = mwResolvePieceLandingBySlugFromCache('dvorak-la-boheme', $publicRoot, $cacheAvailable);
    checkLibrary($res === null && $cacheAvailable === false,
        'Missing piece snapshot returns null with cacheAvailable=false instead of throwing.');

    // Corrupt piece snapshot -> cacheAvailable=false so piece.php falls back to DB.
    file_put_contents($piece5Path, '{corrupt json');
    $cacheAvailable = true;
    $res = mwResolvePieceLandingBySlugFromCache('dvorak-la-boheme', $publicRoot, $cacheAvailable);
    checkLibrary($res === null && $cacheAvailable === false,
        'Corrupt piece snapshot returns null with cacheAvailable=false instead of throwing.');
    file_put_contents($piece5Path, $savedPiece5);

    // Missing and corrupt catalog snapshot -> null fallback for both sitemap and piece.php.
    $catalogPath = $publicRoot . '/' . $parsedIndex['catalog'];
    $savedCatalog = file_get_contents($catalogPath);
    unlink($catalogPath);
    checkLibrary(mwGetPieceLandingCandidatesFromCache($publicRoot) === null,
        'Missing catalog snapshot returns null instead of throwing.');
    file_put_contents($catalogPath, '{not json');
    checkLibrary(mwGetPieceLandingCandidatesFromCache($publicRoot) === null,
        'Corrupt catalog snapshot returns null instead of throwing.');
    file_put_contents($catalogPath, $savedCatalog);

    // Missing and corrupt current.json -> null fallback for both sitemap and piece.php.
    unlink($cacheIndexPath);
    $cacheAvailable = true;
    checkLibrary(mwGetPieceLandingCandidatesFromCache($publicRoot) === null
        && mwResolvePieceLandingBySlugFromCache('dvorak-la-boheme', $publicRoot, $cacheAvailable) === null
        && $cacheAvailable === false,
        'Missing current.json falls back cleanly without fatal error.');
    file_put_contents($cacheIndexPath, 'not-json');
    $cacheAvailable = true;
    checkLibrary(mwGetPieceLandingCandidatesFromCache($publicRoot) === null
        && mwResolvePieceLandingBySlugFromCache('dvorak-la-boheme', $publicRoot, $cacheAvailable) === null
        && $cacheAvailable === false,
        'Corrupt current.json falls back cleanly without fatal error.');
    file_put_contents($cacheIndexPath, $savedIndex);

    echo "Passed $checks library cache checks.\n";
} finally {
    if (is_resource($server)) { proc_terminate($server); proc_close($server); }
    if (isset($db)) $db->close();
    $admin->query("DROP DATABASE IF EXISTS `$database`");
    removeLibraryFixture($fixture);
}
