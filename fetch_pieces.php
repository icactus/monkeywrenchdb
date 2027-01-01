<?php
ini_set('display_errors', 0);
ini_set('display_startup_errors', 0);
error_reporting(E_ALL);
ini_set('log_errors', 1);
ini_set('error_log', __DIR__ . '/api_debug.log');

$privateDir = is_file(__DIR__ . '/../phpfiles/read_only_user_config.php')
    ? __DIR__ . '/../phpfiles' : __DIR__ . '/phpfiles';
require_once $privateDir . '/read_only_user_config.php';
require_once $privateDir . '/metric-arr-functions.php';
header('Content-Type: application/json; charset=utf-8');

mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);

try {
    $conn = new mysqli(DB_HOST, DB_USER, DB_PASSWORD, DB_NAME);
    $conn->set_charset('utf8mb4');

    // Parse ?instrumentIds=11,12,13
    $instrumentIdsParam = $_GET['instrumentIds'] ?? '';
    $instrumentIds = array_values(array_filter(
        array_map('intval', preg_split('/[,\s]+/', $instrumentIdsParam)),
        fn($v) => $v > 0
    ));
    if (empty($instrumentIds)) {
        echo json_encode([]);
        $conn->close();
        exit;
    }

    if (array_intersect($instrumentIds, [4, 5])) {
        $cbRes = $conn->query("SELECT instrument_id FROM instruments WHERE LOWER(instrument_name) = 'cello/bass'");
        while ($cbRow = $cbRes->fetch_assoc()) {
            $cbId = (int) $cbRow['instrument_id'];
            if ($cbId > 0 && !in_array($cbId, $instrumentIds, true)) {
                $instrumentIds[] = $cbId;
            }
        }
    }

    $placeholders = implode(',', array_fill(0, count($instrumentIds), '?'));

    // Check if piece_solo_instruments table exists
    $soloTableExists = false;
    $tableCheck = $conn->query("SHOW TABLES LIKE 'piece_solo_instruments'");
    if ($tableCheck && $tableCheck->num_rows > 0) {
        $soloTableExists = true;
    }

    // Build the solo instruments subquery only if table exists
    $soloSubquery = $soloTableExists
        ? "(SELECT GROUP_CONCAT(psi.instrument_id) FROM piece_solo_instruments psi WHERE psi.piece_id = p.piece_id) AS solo_instrument_ids"
        : "NULL AS solo_instrument_ids";

    // Main query - uses GROUP_CONCAT for solo instruments from junction table
    $sql = "
    SELECT
        p.piece_id,
        p.piece_name,
        pc.category_name,
        c.composer_last,
        m.metric_arr_id,
        m.edition_label,
        i.instrument_id,
        i.instrument_name,
        i.part_number,
        COALESCE(rc.total_recordings_value, 0) AS total_recordings_value,
        $soloSubquery
    FROM pieces p
    JOIN composers        c  ON c.composer_id   = p.composer_id
    JOIN piece_categories pc ON pc.category_id  = p.category_id
    JOIN metric_arr       m  ON m.piece_id      = p.piece_id
    JOIN instruments      i  ON i.instrument_id = m.instrument_id
    LEFT JOIN (
        SELECT piece_id, COUNT(DISTINCT recording_id) AS total_recordings_value
        FROM recordings
        GROUP BY piece_id
    ) rc ON rc.piece_id = p.piece_id
    WHERE i.instrument_id IN ($placeholders)
      AND p.piece_name <> 'bachsuite1-tutorial'
    ORDER BY c.composer_last, p.piece_name, i.instrument_name, i.part_number
    ";

    $stmt = $conn->prepare($sql);
    $types = str_repeat('i', count($instrumentIds));
    $stmt->bind_param($types, ...$instrumentIds);

    if (!$stmt->execute()) {
        http_response_code(500);
        error_log('[fetch_pieces] Query execution failed: ' . $stmt->error);
        echo json_encode(["error" => "Server error"]);
        $stmt->close();
        $conn->close();
        exit;
    }

    $res = $stmt->get_result();

    // Assemble pieces
    $pieces = [];
    while ($row = $res->fetch_assoc()) {
        $pid = (int) $row['piece_id'];

        if (!isset($pieces[$pid])) {
            // Parse solo_instrument_ids from comma-separated string to array of ints
            $soloIds = [];
            if (!empty($row['solo_instrument_ids'])) {
                $soloIds = array_map('intval', explode(',', $row['solo_instrument_ids']));
            }

            $pieces[$pid] = [
                'piece_id' => $pid,
                'piece_name' => $row['piece_name'],
                'category_name' => $row['category_name'],
                'composer_last' => $row['composer_last'],
                'metric_arr_id' => (int) $row['metric_arr_id'],
                'total_recordings_value' => (int) $row['total_recordings_value'],
                'solo_instrument_ids' => $soloIds,
                'parts' => []
            ];
        } else {
            if ((int) $row['metric_arr_id'] < $pieces[$pid]['metric_arr_id']) {
                $pieces[$pid]['metric_arr_id'] = (int) $row['metric_arr_id'];
            }
        }

        $pieces[$pid]['parts'][] = [
            'metric_arr_id' => (int) $row['metric_arr_id'],
            'instrument_id' => (int) $row['instrument_id'],
            'instrument_name' => $row['instrument_name'],
            'part_number' => $row['part_number'],
            'edition_label' => $row['edition_label']
        ];
    }

    $stmt->close();
    $conn->close();

    foreach ($pieces as $id => $piece) {
        $pieces[$id]['parts'] = mwOrderPartsInScoreOrder($piece['parts']);
    }
    echo json_encode([
        'pieces' => array_values($pieces)
    ], JSON_UNESCAPED_UNICODE);
} catch (Throwable $e) {
    http_response_code(500);
    error_log(sprintf('[fetch_pieces] %s in %s:%d', $e->getMessage(), $e->getFile(), $e->getLine()));
    echo json_encode(['error' => 'Server error']);
}
