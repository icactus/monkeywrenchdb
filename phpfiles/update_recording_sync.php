<?php
require_once 'config.php';
require_once 'cloudflare_purge.php';
require_once __DIR__ . '/library_cache.php';
require_once __DIR__ . '/recording_sync_contributions.php';

mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
$mysqli = new mysqli(DB_HOST, DB_USER, DB_PASSWORD, DB_NAME);
mysqli_set_charset($mysqli, 'utf8mb4');

if ($mysqli->connect_error) {
    error_log('update_recording_sync DB connection failed: ' . $mysqli->connect_error);
    http_response_code(500);
    die('Database connection failed.');
}

function findSyncTimesExportDir(): ?string
{
    $candidates = [];
    if (!empty($_SERVER['DOCUMENT_ROOT'])) {
        $candidates[] = rtrim($_SERVER['DOCUMENT_ROOT'], '/') . '/data/times';
    }
    $candidates[] = __DIR__ . '/../public_html/data/times';
    $candidates[] = __DIR__ . '/../data/times';

    foreach (array_unique($candidates) as $dir) {
        if (is_dir($dir)) {
            return $dir;
        }
    }

    foreach (array_unique($candidates) as $dir) {
        if (@mkdir($dir, 0755, true)) {
            return $dir;
        }
    }

    return null;
}

/** Apply shifts in playback order to the stored rows, never to player-generated placeholders. */
function shiftLiveTimings(string $json, string $changes): string
{
    $times = json_decode($json);
    $shifts = json_decode($changes, true);
    if (!is_array($times) || !$times || !is_array($shifts) || !$shifts) {
        throw new InvalidArgumentException('Invalid recording timings.');
    }
    foreach ($shifts as $index => $steps) {
        if (!is_int($index) || $index <= 0 || !isset($times[$index]) || !is_int($steps) ||
            !empty($times[$index]->end) || (float) $times[$index]->t === 9999.0) {
            throw new InvalidArgumentException('Select a recorded measure after the first.');
        }
    }
    $delta = 0;
    foreach ($times as $i => $point) {
        $delta += $shifts[$i] ?? 0;
        $fixed = !empty($point->end) || (float) $point->t === 9999.0;
        if ($delta && !$fixed) $point->t = round($point->t + $delta / 10, 3);
        if ($i && (isset($shifts[$i]) || $fixed) && $point->t <= $times[$i - 1]->t) {
            throw new InvalidArgumentException('Shift would cross another measure start.');
        }
    }
    return json_encode($times, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES);
}

/** Each save checks only its own original value and never writes the other field. */
function saveLiveTiming(mysqli $db, int $id, string $video, string $field): array
{
    $db->begin_transaction();
    try {
        $read = $db->prepare('SELECT piece_id, youtube_id, offset_js, times_arr_data FROM recordings WHERE recording_id = ? FOR UPDATE');
        $read->bind_param('i', $id);
        $read->execute();
        $row = $read->get_result()->fetch_assoc();
        if (!$row || $row['youtube_id'] !== $video) throw new DomainException('Recording changed. Reload before editing.');
        $result = ['piece_id' => (int) $row['piece_id']];
        if ($field === 'offset') {
            $offset = filter_input(INPUT_POST, 'offset_js', FILTER_VALIDATE_FLOAT);
            $previous = filter_input(INPUT_POST, 'previous_offset', FILTER_VALIDATE_FLOAT);
            if (!is_float($offset) || !is_finite($offset) || abs($offset) >= 1e8 || round($offset, 2) !== $offset) {
                throw new InvalidArgumentException('Enter an offset in seconds with up to two decimal places.');
            }
            if ($previous !== (float) $row['offset_js']) throw new DomainException('Offset changed. Reload before editing.');
            $result['offset_js'] = number_format($offset, 2, '.', '');
            $write = $db->prepare('UPDATE recordings SET offset_js = ? WHERE recording_id = ?');
            $write->bind_param('si', $result['offset_js'], $id);
        } elseif ($field === 'timings') {
            $original = $row['times_arr_data'];
            if (($_POST['times_url'] ?? '') !== 'data/library/times/' . hash('sha256', $original) . '.json') {
                throw new DomainException('Timings changed. Reload before editing.');
            }
            $json = shiftLiveTimings($original, filter_input(INPUT_POST, 'shifts') ?: '');
            $result['times_url'] = 'data/library/times/' . hash('sha256', $json) . '.json';
            $result['times_arr_data'] = $json;
            $write = $db->prepare('UPDATE recordings SET times_arr_data = ? WHERE recording_id = ?');
            $write->bind_param('si', $json, $id);
        } else {
            throw new InvalidArgumentException('Choose offset or timings.');
        }
        $write->execute();
        $db->commit();
        return $result;
    } catch (Throwable $error) {
        $db->rollback();
        throw $error;
    }
}

if ($_SERVER["REQUEST_METHOD"] == "POST") {
    $recording_id = filter_input(INPUT_POST, 'recording_id', FILTER_VALIDATE_INT);
    $youtube_id = isset($_POST['youtube_id']) && is_string($_POST['youtube_id'])
        ? trim($_POST['youtube_id']) : '';
    $offset_js = filter_input(INPUT_POST, 'offset_js', FILTER_VALIDATE_FLOAT);
    $times_arr_data = isset($_POST['times_arr_data']) ? $_POST['times_arr_data'] : null;

    if (!$recording_id || $recording_id <= 0) {
        die('Invalid recording_id.');
    }
    if (!is_string($youtube_id) || !preg_match('/^[A-Za-z0-9_-]{11}$/', $youtube_id)) {
        die('Invalid youtube_id. Must be 11 characters A-Z a-z 0-9 - _.');
    }
    $live = isset($_POST['live_field']);
    if ($live) {
        header('Content-Type: application/json');
        try {
            $result = saveLiveTiming($mysqli, $recording_id, $youtube_id, filter_input(INPUT_POST, 'live_field') ?: '');
            $piece_id = $result['piece_id'];
            $times_arr_data = $result['times_arr_data'] ?? null;
            unset($result['times_arr_data']);
        } catch (InvalidArgumentException | DomainException $error) {
            http_response_code($error instanceof DomainException ? 409 : 400);
            exit(json_encode(['error' => $error->getMessage()]));
        } catch (Throwable $error) {
            error_log('Live timing update failed: ' . $error->getMessage());
            http_response_code(500);
            exit(json_encode(['error' => 'Recording update failed. Please retry.']));
        }
    } else {
        if ($offset_js === false || $offset_js === null) {
            die('Invalid offset_js.');
        }
        $offset_js = number_format((float) $offset_js, 2, '.', '');

        $times = is_string($times_arr_data) ? json_decode($times_arr_data, true) : null;
        if (!is_array($times) || count($times) === 0) {
            die('Invalid times_arr_data.');
        }
        foreach ($times as $m) {
            if (!is_array($m) || !isset($m['t']) || !is_numeric($m['t'])) {
                die('Invalid times_arr_data entry.');
            }
        }
        // Canonicalize: keep t (rounded to ms) + mix only.
        $clean = [];
        foreach ($times as $m) {
            $entry = ['t' => round((float) $m['t'], 3)];
            if (array_key_exists('mix', $m)) {
                $entry['mix'] = $m['mix'];
            }
            $clean[] = $entry;
        }
        $times_arr_data = json_encode($clean, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if ($times_arr_data === false) {
            die('Failed to encode times_arr_data.');
        }

        try {
            $piece_id = mwSyncUpdateRecording($mysqli, $recording_id, $youtube_id, $offset_js, $times_arr_data);
        } catch (InvalidArgumentException $e) {
            http_response_code(400);
            die($e->getMessage());
        } catch (DomainException $e) {
            http_response_code(404);
            die($e->getMessage());
        } catch (Throwable $e) {
            error_log('Recording sync update failed: ' . $e->getMessage());
            http_response_code(500);
            die('The recording could not be updated. Please retry.');
        }
    }

    if ($times_arr_data !== null) {
        $timesDir = findSyncTimesExportDir();
        if (!$timesDir) {
            die('Updated database but data/times directory not found or could not be created.');
        }
        $timesPath = $timesDir . '/' . $recording_id . '.json';
        if (file_put_contents($timesPath, $times_arr_data) === false) {
            die('Updated database but failed to write static times JSON ' . $timesPath);
        }
    }

    $webroot = !empty($_SERVER['DOCUMENT_ROOT'])
        ? rtrim($_SERVER['DOCUMENT_ROOT'], '/')
        : (is_dir(__DIR__ . '/../public_html') ? __DIR__ . '/../public_html' : dirname(__DIR__));
    mwLibraryRefresh($mysqli, $piece_id, $webroot);

    $purgeResult = purgePieceRecordingsCache($piece_id);
    if (!$purgeResult['success']) {
        error_log('Cloudflare recording metadata purge failed: ' . $purgeResult['message']);
    }

    echo $live ? json_encode(['success' => true] + $result) : "success";
}
$mysqli->close();
?>
