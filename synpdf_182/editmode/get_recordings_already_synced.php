<?php
ini_set('display_errors', 0);
ini_set('display_startup_errors', 0);
ini_set('log_errors', 1);
error_reporting(E_ALL);
header('Cache-Control: private, no-store, max-age=0');

require_once __DIR__ . '/../../phpfiles/yubsync_access.php';
mwEditmodeRequireAccess(__DIR__, true, true);

// Function to send JSON responses
function sendResponse($status, $data)
{
    header('Content-Type: application/json; charset=utf-8'); // Ensure UTF-8 charset
    echo json_encode(['status' => $status, 'data' => $data], JSON_UNESCAPED_UNICODE); // Preserve Unicode characters
    exit;
}

// Check if piece_id is set and is a valid integer
if (!isset($_GET['piece_id']) || !filter_var($_GET['piece_id'], FILTER_VALIDATE_INT)) {
    sendResponse('error', 'Invalid or missing piece_id.');
}

$piece_id = (int)$_GET['piece_id'];

// Establish the database connection using mysqli with error handling
$conn = new mysqli(DB_HOST, DB_USER, DB_PASSWORD, DB_NAME);
mysqli_set_charset($conn, 'utf8mb4'); // Use 'utf8mb4' for full Unicode support

// Check the connection
if ($conn->connect_error) {
    error_log('get_recordings_already_synced DB connection failed: ' . $conn->connect_error);
    http_response_code(500);
    sendResponse('error', 'Database connection failed.');
}

// Prepare the SQL query to fetch recordings for the given piece_id
$sql = "SELECT conductor_name, ensemble_name, year, youtube_id
        FROM recordings
        WHERE piece_id = ?
        ORDER BY year DESC";

// Prepare the statement
$stmt = $conn->prepare($sql);

if (!$stmt) {
    error_log('get_recordings_already_synced prepare failed: ' . $conn->error);
    http_response_code(500);
    sendResponse('error', 'Failed to query recordings.');
}

// Bind the piece_id parameter
$stmt->bind_param('i', $piece_id);

// Execute the statement
if (!$stmt->execute()) {
    error_log('get_recordings_already_synced execute failed: ' . $stmt->error);
    http_response_code(500);
    sendResponse('error', 'Failed to query recordings.');
}

// Get the result
$result = $stmt->get_result();

// Fetch all recordings
$recordings = [];

while ($row = $result->fetch_assoc()) {
    $recordings[] = [
        'year' => $row['year'],
        'conductor_name' => $row['conductor_name'],
        'ensemble_name' => $row['ensemble_name'],
        'youtube_id' => $row['youtube_id']
    ];
}

// Close the statement and connection
$stmt->close();
$conn->close();

// Check if recordings were found
if (count($recordings) > 0) {
    sendResponse('success', $recordings);
} else {
    sendResponse('success', []); // Return empty array if no recordings found
}
