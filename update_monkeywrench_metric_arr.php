<?php
// update_monkeywrench_metric_arr.php

// 1. Session & Auth Check
if (file_exists('session_config.php')) {
    require_once 'session_config.php';
} else {
    session_start();
}

// Ensure proper content type
header('Content-Type: application/json');

// Check Admin Role
if (!isset($_SESSION['user_role']) || $_SESSION['user_role'] !== 'admin') {
    http_response_code(403);
    echo json_encode(['success' => false, 'message' => 'Unauthorized access.']);
    exit;
}

// 2. Database Connection (Standardized)
if (file_exists(__DIR__ . '/phpfiles/config.php')) {
    require_once __DIR__ . '/phpfiles/config.php';
} elseif (file_exists(__DIR__ . '/../phpfiles/config.php')) {
    require_once __DIR__ . '/../phpfiles/config.php';
} else {
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'Database configuration missing.']);
    exit;
}

// YubSync correction tools are currently limited to the primary administrator.
if (($_POST['source'] ?? '') === 'yubsync' &&
    (int) ($_SESSION['user_id'] ?? 0) !== (defined('MW_SUPER_ADMIN_USER_ID') ? MW_SUPER_ADMIN_USER_ID : 1)) {
    http_response_code(403);
    echo json_encode(['success' => false, 'message' => 'Only the superuser can save score corrections from YubSync.']);
    exit;
}

require_once is_file(__DIR__ . '/phpfiles/library_cache.php')
    ? __DIR__ . '/phpfiles/library_cache.php' : __DIR__ . '/../phpfiles/library_cache.php';
require_once is_file(__DIR__ . '/phpfiles/metric-arr-functions.php')
    ? __DIR__ . '/phpfiles/metric-arr-functions.php' : __DIR__ . '/../phpfiles/metric-arr-functions.php';
$cloudflarePurgeFile = is_file(__DIR__ . '/phpfiles/cloudflare_purge.php')
    ? __DIR__ . '/phpfiles/cloudflare_purge.php'
    : (is_file(__DIR__ . '/../phpfiles/cloudflare_purge.php') ? __DIR__ . '/../phpfiles/cloudflare_purge.php' : null);
if ($cloudflarePurgeFile !== null) {
    require_once $cloudflarePurgeFile;
}

mysqli_report(MYSQLI_REPORT_OFF);

function normalizeMetricDataForStorage($jsonData)
{
    $data = json_decode($jsonData);
    if (json_last_error() !== JSON_ERROR_NONE) {
        throw new Exception('Invalid JSON data: ' . json_last_error_msg());
    }
    if (!isset($data[0]) || !is_numeric($data[0])) {
        throw new Exception('First entry is not a valid number.');
    }

    $originalFirstEntryValue = (float) $data[0];
    if ($originalFirstEntryValue == 0.0) {
        throw new Exception('First entry value is zero, cannot scale.');
    }

    $scaleFactor = 1000 / $originalFirstEntryValue;
    $data[0] = 1000;

    for ($i = 1; $i < count($data); $i++) {
        $data[$i] = normalizeMetricNodeForStorage($data[$i], $scaleFactor);
    }

    return json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
}

function normalizeMetricNodeForStorage($node, $scaleFactor)
{
    if (is_array($node)) {
        return array_map(function ($item) use ($scaleFactor) {
            return normalizeMetricNodeForStorage($item, $scaleFactor);
        }, $node);
    }

    if (is_object($node) && $node !== null) {
        if (property_exists($node, 'cs') && is_array($node->cs)) {
            if (count($node->cs) > 1) {
                $first = round($node->cs[0] * $scaleFactor, 1);
                $last = round($node->cs[count($node->cs) - 1] * $scaleFactor, 1);
                $node->cs = [$first, $last];
            } else {
                $node->cs = [round($node->cs[0] * $scaleFactor, 1)];
            }
        }

        foreach ($node as $key => $value) {
            // Reading order and CNN metadata are independent of the geometry width.
            if ($key === 'partJumps' || $key === 'cnnTraining' || $key === 'cnnCorrections') {
                continue;
            }
            if ($key === 'cs' && is_array($value)) {
                continue;
            }
            $node->$key = normalizeMetricNodeForStorage($value, $scaleFactor);
        }

        if (property_exists($node, 'xs') && is_object($node->xs)) {
            if (property_exists($node->xs, 'x1') && is_numeric($node->xs->x1)) {
                $node->xs->x1 = round($node->xs->x1, 1);
            }
            if (property_exists($node->xs, 'x2') && is_numeric($node->xs->x2)) {
                $node->xs->x2 = round($node->xs->x2, 1);
            }
        }

        return $node;
    }

    if (is_numeric($node)) {
        return round($node * $scaleFactor, 1);
    }

    return $node;
}

function mergeLiveCnnCorrections(string $metrics, array $part, array $corrections, string $webroot): array
{
    $data = json_decode($metrics);
    $previous = json_decode($part['metric_arr_data'] ?? '');
    $stored = $previous[1]->cnnCorrections ?? null;
    if (isset($data[1]->cnnCorrections)) unset($data[1]->cnnCorrections);
    $saved = 0;
    $message = null;
    if ($corrections) {
        if ((int) $part['instrument_id'] === 50 || $part['instrument_group_name'] === 'Scores' ||
            stripos($part['instrument_name'], 'score') !== false || strcasecmp($part['piece_name'], 'bachsuite1-tutorial') === 0) {
            $message = 'Saved changes. This part is outside single-staff CNN training.';
        } else {
            $filename = buildPdfFilename($part['piece_id'], $part['instrument_id'], $part['edition_label']);
            $pdf = $webroot . '/pdfs/' . $filename;
            $hash = is_file($pdf) ? hash_file('sha256', $pdf) : false;
            if (!$hash) throw new InvalidArgumentException('The published PDF is required to save CNN corrections.');

            $priorEvents = ($stored->pdfSha256 ?? null) === $hash ? ($stored->events ?? []) : [];
            $events = [];
            foreach (array_merge(is_array($priorEvents) ? $priorEvents : [], $corrections) as $event) {
                $page = $event->page ?? null;
                $x = $event->x ?? null;
                $y = $event->y ?? null;
                $label = $event->label ?? null;
                if (!is_int($page) || $page < 1 || (!is_float($x) && !is_int($x)) || !is_finite($x) || $x < 0 || $x > 1000 ||
                    (!is_float($y) && !is_int($y)) || !is_finite($y) || $y < 0 || !in_array($label, [0, 1], true)) {
                    throw new InvalidArgumentException('Invalid CNN correction coordinates or label.');
                }
                $key = $page . ':' . round($x, 1) . ':' . round($y, 1);
                $entry = ['page' => $page, 'x' => round($x, 1), 'y' => round($y, 1), 'label' => $label];
                if (!empty($event->divisi)) $entry['divisi'] = 1;
                $events[$key] = $entry;
            }
            if (!is_object($data[1] ?? null)) throw new InvalidArgumentException('Missing page geometry for the CNN corrections.');
            $stored = ['pdfSha256' => $hash, 'events' => array_values($events)];
            $saved = count($corrections);
        }
    }
    if ($stored && is_object($data[1] ?? null)) $data[1]->cnnCorrections = $stored;
    return [mwLibraryJson($data), $saved, $message];
}

try {
    $conn = new mysqli(DB_HOST, DB_USER, DB_PASSWORD, DB_NAME);
    if ($conn->connect_error) {
        error_log('update_monkeywrench_metric_arr DB connection failed: ' . $conn->connect_error);
        http_response_code(500);
        echo json_encode(['success' => false, 'message' => 'Database connection failed.']);
        exit;
    }
    mysqli_set_charset($conn, 'utf8mb4');

    // Re-verify live admin role against MySQL instead of trusting session role alone.
    $sessionUserId = (int) ($_SESSION['user_id'] ?? 0);
    $roleStmt = $conn->prepare('SELECT role FROM users WHERE id = ?');
    if (!$roleStmt || !$roleStmt->bind_param('i', $sessionUserId) || !$roleStmt->execute()) {
        throw new RuntimeException($conn->error ?: 'Role lookup failed');
    }
    $roleRow = $roleStmt->get_result()->fetch_assoc();
    $roleStmt->close();
    if (!$roleRow || $roleRow['role'] !== 'admin') {
        http_response_code(403);
        echo json_encode(['success' => false, 'message' => 'Unauthorized access.']);
        $conn->close();
        exit;
    }

    // 3. Process Request
    if ($_SERVER['REQUEST_METHOD'] === 'POST') {
        $expectedCsrf = $_SESSION['csrf_token'] ?? '';
        $providedCsrf = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? $_POST['csrf_token'] ?? '';
        if (!is_string($expectedCsrf) || $expectedCsrf === '' || !is_string($providedCsrf) || $providedCsrf === '' || !hash_equals($expectedCsrf, $providedCsrf)) {
            http_response_code(403);
            echo json_encode(['success' => false, 'message' => 'Invalid or missing CSRF token. Reload the page and try again.']);
            $conn->close();
            exit;
        }
        $metricArrId = filter_var($_POST['metric_arr_id'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
        $metricArrData = $_POST['metric_arr_data'] ?? null;

        if (!$metricArrId || !$metricArrData) {
            echo json_encode(['success' => false, 'message' => 'Missing ID or Data parameters.']);
            $conn->close();
            exit;
        }

        try {
            $metricArrDataProcessed = normalizeMetricDataForStorage($metricArrData);
            $rawCorrections = $_POST['cnn_corrections'] ?? '[]';
            if (!is_string($rawCorrections)) throw new InvalidArgumentException('Invalid CNN correction list.');
            $corrections = json_decode($rawCorrections, false, 512, JSON_THROW_ON_ERROR);
            if (!is_array($corrections)) throw new InvalidArgumentException('Invalid CNN correction list.');
        } catch (Exception $e) {
            echo json_encode(['success' => false, 'message' => $e->getMessage()]);
            $conn->close();
            exit;
        }

        $webroot = mwLibraryWebroot();
        if (!$conn->begin_transaction()) throw new RuntimeException($conn->error);
        try {
            $select = $conn->prepare('SELECT m.metric_arr_data, m.piece_id, m.instrument_id, m.edition_label,
                i.instrument_name, g.instrument_group_name, p.piece_name
                FROM metric_arr m JOIN pieces p ON p.piece_id = m.piece_id
                JOIN instruments i ON i.instrument_id = m.instrument_id
                LEFT JOIN instrument_group g ON g.instrument_group_id = i.instrument_group_id
                WHERE m.metric_arr_id = ? FOR UPDATE');
            if (!$select || !$select->bind_param('i', $metricArrId) || !$select->execute()) {
                throw new RuntimeException($conn->error);
            }
            $part = $select->get_result()->fetch_assoc();
            $select->close();
            if (!$part) throw new InvalidArgumentException('Part no longer exists.');
            [$metricArrDataProcessed, $correctionsSaved, $correctionMessage] =
                mergeLiveCnnCorrections($metricArrDataProcessed, $part, $corrections, $webroot);

            $stmt = $conn->prepare('UPDATE metric_arr SET metric_arr_data = ? WHERE metric_arr_id = ?');
            if (!$stmt || !$stmt->bind_param('si', $metricArrDataProcessed, $metricArrId) || !$stmt->execute() || !$conn->commit()) {
                throw new RuntimeException($conn->error);
            }
            $stmt->close();
        } catch (Throwable $error) {
            $conn->rollback();
            if (!$error instanceof InvalidArgumentException) throw $error;
            http_response_code(400);
            echo json_encode(['success' => false, 'message' => $error->getMessage()]);
            exit;
        }

        $result = [
            'success' => true,
            'message' => 'Updated successfully.',
            'metric_saved' => true,
            'cache_bust' => (string) round(microtime(true) * 1000),
            'cnn_corrections_saved' => $correctionsSaved,
            'cnn_corrections_message' => $correctionMessage,
        ];
        try {
            mwLibraryAtomicWrite($webroot . "/data/metrics/$metricArrId.json", $metricArrDataProcessed);
            mwLibraryRefresh($conn, (int) $part['piece_id'], $webroot);
        } catch (Throwable $publishError) {
            error_log('Metric snapshot publication failed: ' . $publishError->getMessage());
            http_response_code(500);
            $result['success'] = false;
            $result['message'] = 'DB updated but static file write failed.';
        }
        if (function_exists('purgeMetricJsonCache')) {
            try {
                $purgeResult = purgeMetricJsonCache($metricArrId);
                if (empty($purgeResult['success'])) {
                    error_log('Cloudflare metric JSON purge failed: ' . ($purgeResult['message'] ?? 'unknown error'));
                }
            } catch (Throwable $purgeError) {
                error_log('Cloudflare metric JSON purge error: ' . $purgeError->getMessage());
            }
        }
        echo json_encode($result);

    } else {
        http_response_code(405);
        echo json_encode(['success' => false, 'message' => 'Invalid Request Method.']);
    }

    $conn->close();
} catch (Throwable $error) {
    http_response_code(500);
    error_log('update_monkeywrench_metric_arr fatal: ' . $error->getMessage());
    echo json_encode([
        'success' => false,
        'message' => 'Server error.',
    ]);
}
?>
