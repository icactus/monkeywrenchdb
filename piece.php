<?php
require_once is_file(__DIR__ . '/../phpfiles/piece_landing_helpers.php')
    ? __DIR__ . '/../phpfiles/piece_landing_helpers.php'
    : __DIR__ . '/phpfiles/piece_landing_helpers.php';

$pieceSlug = $_GET['piece'] ?? '';
$cacheAvailable = false;
$pieceLanding = mwResolvePieceLandingBySlugFromCache($pieceSlug, __DIR__, $cacheAvailable);

if ($pieceLanding === null && !$cacheAvailable) {
    require_once is_file(__DIR__ . '/../phpfiles/bootstrap.php')
        ? __DIR__ . '/../phpfiles/bootstrap.php'
        : __DIR__ . '/phpfiles/bootstrap.php';

    mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
    try {
        $conn = mwConnectDb(true, __DIR__);
        $pieceLanding = mwResolvePieceLandingBySlug($conn, $pieceSlug);
        $conn->close();
    } catch (Throwable $e) {
        error_log('piece.php error: ' . $e->getMessage());
    }
}

if (!$pieceLanding) {
    http_response_code(404);
    ?>
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Piece Not Found | Monkey Wrench Database</title>
</head>
<body>
    <h1>Piece not found</h1>
    <p><a href="/">Return to the homepage</a></p>
</body>
</html>
    <?php
    exit;
}

$pieceName = html_entity_decode($pieceLanding['piece_name'], ENT_QUOTES | ENT_HTML5, 'UTF-8');
$composerName = html_entity_decode($pieceLanding['composer_last'], ENT_QUOTES | ENT_HTML5, 'UTF-8');
$pageTitle = $composerName . ' - ' . $pieceName . ' | Monkey Wrench Database';
$metaDescription = 'Follow ' . $pieceName . ' by ' . $composerName
    . ' with sheet music synced to YouTube performances. Click any measure to jump to that point in the recording.';
$canonicalUrl = $pieceLanding['piece_url'];
$baseHref = '/';
$seoLandingConfig = [
    'pieceId' => $pieceLanding['piece_id'],
    'metricArrId' => $pieceLanding['metric_arr_id'],
    'instrumentId' => $pieceLanding['instrument_id'],
    'instrumentName' => $pieceLanding['instrument_name'],
    'editionLabel' => $pieceLanding['edition_label'],
    'recordingId' => $pieceLanding['recording_id'],
];

require __DIR__ . '/index.php';
