<?php
header('Content-Type: application/xml; charset=utf-8');

require_once is_file(__DIR__ . '/../phpfiles/piece_landing_helpers.php')
    ? __DIR__ . '/../phpfiles/piece_landing_helpers.php'
    : __DIR__ . '/phpfiles/piece_landing_helpers.php';

$baseUrl = mwGetBaseUrl();
$urls = [
    $baseUrl . '/',
];

$candidates = mwGetPieceLandingCandidatesFromCache(__DIR__);
if ($candidates === null) {
    require_once is_file(__DIR__ . '/../phpfiles/bootstrap.php')
        ? __DIR__ . '/../phpfiles/bootstrap.php'
        : __DIR__ . '/phpfiles/bootstrap.php';

    mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
    try {
        $conn = mwConnectDb(true, __DIR__);
        $candidates = mwGetPieceLandingCandidates($conn);
        $conn->close();
    } catch (Throwable $e) {
        error_log('sitemap.php error: ' . $e->getMessage());
        $candidates = [];
    }
}

foreach ($candidates as $piece) {
    $urls[] = $baseUrl . $piece['piece_path'];
}

echo "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n";
echo "<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n";
foreach ($urls as $url) {
    echo "  <url><loc>" . htmlspecialchars($url, ENT_XML1) . "</loc></url>\n";
}
echo "</urlset>\n";
