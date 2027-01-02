<?php

function mwGetBaseUrl(): string
{
    $host = $_SERVER['HTTP_HOST'] ?? 'monkeywrenchdb.org';
    // Both public hostnames serve the same site; use one canonical origin for
    // page metadata and the sitemap, regardless of the requested alias.
    if (in_array(strtolower((string) $host), ['monkeywrenchdb.org', 'www.monkeywrenchdb.org'], true)) {
        return 'https://monkeywrenchdb.org';
    }
    $forwardedProto = $_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '';
    $scheme = 'https';
    if (strtolower((string) $forwardedProto) === 'http') {
        $scheme = 'http';
    } elseif (
        (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (isset($_SERVER['SERVER_PORT']) && (string) $_SERVER['SERVER_PORT'] === '443')
        || strtolower((string) $forwardedProto) === 'https'
    ) {
        $scheme = 'https';
    }
    return $scheme . '://' . $host;
}

function mwSlugifyPieceText(string $text): string
{
    $text = trim($text);
    if ($text === '') {
        return '';
    }

    if (function_exists('iconv')) {
        $converted = @iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $text);
        if ($converted !== false) {
            $text = $converted;
        }
    }

    $text = strtolower($text);
    $text = preg_replace('/&/', ' and ', $text);
    $text = preg_replace('/[^a-z0-9]+/', '-', $text);
    $text = trim($text, '-');

    return $text;
}

function mwBuildPieceSlug(string $composerLast, string $pieceName): string
{
    $composerSlug = mwSlugifyPieceText($composerLast);
    $pieceSlug = mwSlugifyPieceText($pieceName);

    if ($composerSlug === '') {
        return $pieceSlug;
    }
    if ($pieceSlug === '') {
        return $composerSlug;
    }

    return $composerSlug . '-' . $pieceSlug;
}

function mwBuildPiecePath(string $composerLast, string $pieceName): string
{
    return '/piece/' . mwBuildPieceSlug($composerLast, $pieceName);
}

function mwGetPieceLandingCandidates(mysqli $conn): array
{
    $sql = "
        SELECT DISTINCT
            p.piece_id,
            p.piece_name,
            c.composer_last
        FROM pieces p
        JOIN composers c ON c.composer_id = p.composer_id
        WHERE p.piece_name <> 'bachsuite1-tutorial'
        AND EXISTS (
            SELECT 1 FROM metric_arr m WHERE m.piece_id = p.piece_id
        )
        AND EXISTS (
            SELECT 1 FROM recordings r WHERE r.piece_id = p.piece_id
        )
        ORDER BY c.composer_last, p.piece_name, p.piece_id
    ";

    $result = $conn->query($sql);
    $rows = [];
    while ($row = $result->fetch_assoc()) {
        $rows[] = [
            'piece_id' => (int) $row['piece_id'],
            'piece_name' => $row['piece_name'],
            'composer_last' => $row['composer_last'],
            'piece_slug' => mwBuildPieceSlug($row['composer_last'], $row['piece_name']),
            'piece_path' => mwBuildPiecePath($row['composer_last'], $row['piece_name']),
        ];
    }

    return $rows;
}

function mwResolvePieceLandingBySlug(mysqli $conn, string $slug): ?array
{
    $slug = trim($slug, "/ \t\n\r\0\x0B");
    if ($slug === '') {
        return null;
    }

    foreach (mwGetPieceLandingCandidates($conn) as $piece) {
        if ($piece['piece_slug'] !== $slug) {
            continue;
        }

        require_once __DIR__ . '/metric-arr-functions.php';

        $metricStmt = $conn->prepare("
            SELECT
                m.metric_arr_id,
                m.instrument_id,
                m.edition_label,
                i.instrument_name,
                i.part_number,
                i.instrument_key,
                g.instrument_group_name
            FROM metric_arr m
            JOIN instruments i ON m.instrument_id = i.instrument_id
            LEFT JOIN instrument_group g ON i.instrument_group_id = g.instrument_group_id
            WHERE m.piece_id = ?
            ORDER BY m.metric_arr_id ASC
        ");
        $metricStmt->bind_param('i', $piece['piece_id']);
        $metricStmt->execute();
        $metricRows = $metricStmt->get_result()->fetch_all(MYSQLI_ASSOC);
        $metricStmt->close();
        $orderedMetrics = mwOrderPartsInScoreOrder($metricRows);
        $metricRow = $orderedMetrics[0] ?? null;

        $recordingStmt = $conn->prepare("
            SELECT recording_id
            FROM recordings
            WHERE piece_id = ?
            ORDER BY recording_id ASC
            LIMIT 1
        ");
        $recordingStmt->bind_param('i', $piece['piece_id']);
        $recordingStmt->execute();
        $recordingResult = $recordingStmt->get_result();
        $recordingRow = $recordingResult->fetch_assoc();
        $recordingStmt->close();

        if (!$metricRow || !$recordingRow) {
            return null;
        }

        return [
            'piece_id' => $piece['piece_id'],
            'piece_name' => $piece['piece_name'],
            'composer_last' => $piece['composer_last'],
            'piece_slug' => $piece['piece_slug'],
            'piece_path' => $piece['piece_path'],
            'piece_url' => mwGetBaseUrl() . $piece['piece_path'],
            'metric_arr_id' => (int) $metricRow['metric_arr_id'],
            'instrument_id' => (int) $metricRow['instrument_id'],
            'instrument_name' => $metricRow['instrument_name'],
            'edition_label' => $metricRow['edition_label'],
            'recording_id' => (int) $recordingRow['recording_id'],
        ];
    }

    return null;
}

function mwGetPieceLandingCandidatesFromCache(?string $webRoot = null): ?array
{
    require_once __DIR__ . '/library_cache.php';
    try {
        $manifest = mwLibraryManifest([]);
        if (empty($manifest['url'])) {
            return null;
        }
        $catalog = mwLibraryReadSnapshot($manifest['url'], $webRoot);
    } catch (Throwable $e) {
        return null;
    }
    if (!isset($catalog['pieces']) || !is_array($catalog['pieces'])) {
        return null;
    }

    $rows = [];
    foreach ($catalog['pieces'] as $piece) {
        if (empty($piece['parts']) || (int) ($piece['recording_count'] ?? 0) <= 0) {
            continue;
        }
        $pieceName = (string) ($piece['piece_name'] ?? '');
        if (strcasecmp($pieceName, 'bachsuite1-tutorial') === 0) {
            continue;
        }
        $composerLast = (string) ($piece['composer_last'] ?? '');
        $rows[] = [
            'piece_id' => (int) $piece['piece_id'],
            'piece_name' => $pieceName,
            'composer_last' => $composerLast,
            'piece_slug' => mwBuildPieceSlug($composerLast, $pieceName),
            'piece_path' => mwBuildPiecePath($composerLast, $pieceName),
        ];
    }

    usort($rows, static function (array $a, array $b): int {
        return strcasecmp($a['composer_last'], $b['composer_last'])
            ?: strcasecmp($a['piece_name'], $b['piece_name'])
            ?: ($a['piece_id'] <=> $b['piece_id']);
    });

    return $rows;
}

function mwResolvePieceLandingBySlugFromCache(string $slug, ?string $webRoot = null, ?bool &$cacheAvailable = null): ?array
{
    $cacheAvailable = false;
    $slug = trim($slug, "/ \t\n\r\0\x0B");
    if ($slug === '') {
        $cacheAvailable = true;
        return null;
    }
    $candidates = mwGetPieceLandingCandidatesFromCache($webRoot);
    if ($candidates === null) {
        return null;
    }

    foreach ($candidates as $piece) {
        if ($piece['piece_slug'] !== $slug) {
            continue;
        }
        try {
            $manifest = mwLibraryManifest(['pieceId' => $piece['piece_id']]);
            if (empty($manifest['url'])) {
                return null;
            }
            $snapshot = mwLibraryReadSnapshot($manifest['url'], $webRoot);
        } catch (Throwable $e) {
            return null;
        }
        if (empty($snapshot['parts']) || empty($snapshot['recordings'])
            || !is_array($snapshot['parts']) || !is_array($snapshot['recordings'])) {
            return null;
        }
        $metricRow = $snapshot['parts'][0];
        $recordings = $snapshot['recordings'];
        usort($recordings, static fn(array $a, array $b): int => ((int) $a['recording_id']) <=> ((int) $b['recording_id']));
        $recordingRow = $recordings[0];

        $cacheAvailable = true;
        return [
            'piece_id' => $piece['piece_id'],
            'piece_name' => $piece['piece_name'],
            'composer_last' => $piece['composer_last'],
            'piece_slug' => $piece['piece_slug'],
            'piece_path' => $piece['piece_path'],
            'piece_url' => mwGetBaseUrl() . $piece['piece_path'],
            'metric_arr_id' => (int) $metricRow['metric_arr_id'],
            'instrument_id' => (int) $metricRow['instrument_id'],
            'instrument_name' => (string) ($metricRow['instrument_name'] ?? ''),
            'edition_label' => $metricRow['edition_label'] ?? null,
            'recording_id' => (int) $recordingRow['recording_id'],
        ];
    }

    $cacheAvailable = true;
    return null;
}
