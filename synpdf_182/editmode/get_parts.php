<?php
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: private, no-store, max-age=0');
ini_set('display_errors', 0);
ini_set('display_startup_errors', 0);
ini_set('log_errors', 1);
error_reporting(E_ALL);

require_once __DIR__ . '/../../phpfiles/yubsync_access.php';
mwEditmodeRequireAccess(__DIR__, true, true);
require_once __DIR__ . '/../../phpfiles/metric-arr-functions.php';

// Helper: Convert edition label to filename-safe slug
function getPartsSlugifyEdition($text)
{
  if (empty($text))
    return '';
  $text = mb_strtolower(trim($text), 'UTF-8');
  $replacements = [
    'ä' => 'a',
    'à' => 'a',
    'á' => 'a',
    'â' => 'a',
    'ã' => 'a',
    'å' => 'a',
    'é' => 'e',
    'è' => 'e',
    'ê' => 'e',
    'ë' => 'e',
    'í' => 'i',
    'ì' => 'i',
    'î' => 'i',
    'ï' => 'i',
    'ö' => 'o',
    'ò' => 'o',
    'ó' => 'o',
    'ô' => 'o',
    'õ' => 'o',
    'ø' => 'o',
    'ü' => 'u',
    'ù' => 'u',
    'ú' => 'u',
    'û' => 'u',
    'ñ' => 'n',
    'ç' => 'c',
    'ß' => 'ss'
  ];
  $text = strtr($text, $replacements);
  $text = preg_replace('/[^a-z0-9]+/', '_', $text);
  $text = trim($text, '_');
  $text = preg_replace('/_+/', '_', $text);
  return $text;
}

// Helper: Build PDF filename with optional edition label
function getPartsBuildPdfFilename($pieceId, $instrumentId, $editionLabel = null)
{
  $base = "{$pieceId}-{$instrumentId}";
  if (!empty($editionLabel)) {
    $slug = getPartsSlugifyEdition($editionLabel);
    return $slug ? "{$base}-{$slug}.pdf" : "{$base}.pdf";
  }
  return "{$base}.pdf";
}

$conn = new mysqli(DB_HOST, DB_USER, DB_PASSWORD, DB_NAME);
if ($conn->connect_error) {
  http_response_code(500);
  echo json_encode(['error' => 'DB connection failed']);
  exit;
}
mysqli_set_charset($conn, 'utf8mb4');

$piece_id = filter_input(INPUT_GET, 'piece_id', FILTER_VALIDATE_INT);
if (!$piece_id) {
  http_response_code(400);
  echo json_encode(['error' => 'Missing or invalid piece_id']);
  exit;
}

/*
  metric_arr: metric_arr_id, piece_id, instrument_id, metric_arr_data, edition_label
  instruments: instrument_id, instrument_name, part_number
  We get all metric_arr entries for this piece (including different editions).
*/
$sql = "
  SELECT
         m.metric_arr_id,
         i.instrument_id AS part_id,
         i.instrument_name,
         i.part_number,
         i.instrument_key,
         g.instrument_group_name,
         m.edition_label
  FROM metric_arr m
  JOIN instruments i ON i.instrument_id = m.instrument_id
  LEFT JOIN instrument_group g ON g.instrument_group_id = i.instrument_group_id
  WHERE m.piece_id = ?
  ORDER BY i.instrument_id ASC, m.metric_arr_id ASC
";
$stmt = $conn->prepare($sql);
$stmt->bind_param('i', $piece_id);
$stmt->execute();
$res = $stmt->get_result();

$parts = [];
while ($row = $res->fetch_assoc()) {
  $label = $row['instrument_name'];

  // Append part_number only if non-null and not zero
  $pn = $row['part_number'];
  if ($pn !== null && $pn !== '' && (int) $pn !== 0) {
    $label .= ' ' . $pn;
  }

  // Append edition label if present
  $edition = $row['edition_label'];
  if (!empty($edition)) {
    $label .= ' (' . $edition . ')';
  }

  $parts[] = [
    'part_id' => (int) $row['part_id'],
    'metric_arr_id' => (int) $row['metric_arr_id'],
    'instrument_name' => $row['instrument_name'],
    'part_number' => $pn,
    'instrument_key' => $row['instrument_key'],
    'instrument_group_name' => $row['instrument_group_name'],
    'label' => $label,
    'edition_label' => $edition,
    'suggested_pdf' => getPartsBuildPdfFilename($piece_id, $row['part_id'], $edition),
    'has_metric' => true
  ];
}
$stmt->close();
$conn->close();

if (!$parts) {
  http_response_code(404);
  echo json_encode(['error' => 'No parts with metric_arr found for this piece', 'parts' => []]);
  exit;
}

$parts = array_map(static function (array $part): array {
  unset($part['instrument_name'], $part['part_number'], $part['instrument_key'], $part['instrument_group_name']);
  return $part;
}, mwOrderPartsInScoreOrder($parts));

echo json_encode($parts, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
