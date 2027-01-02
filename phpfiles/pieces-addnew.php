<?php
require_once 'config.php';

// Set the response header to JSON
header('Content-Type: application/json');

// Establish the database connection
$mysqli = new mysqli(DB_HOST, DB_USER, DB_PASSWORD, DB_NAME);
mysqli_set_charset($mysqli, 'utf8');

if ($mysqli->connect_error) {
    echo json_encode(['success' => false, 'message' => 'Database connection failed']);
    exit;
}

if ($_SERVER["REQUEST_METHOD"] === "POST") {
    // Collect form data
    $piece_name = is_string($_POST['piece_name'] ?? null) ? trim($_POST['piece_name']) : '';
    // Bach has composer ID 0, which PHP's empty() treats as missing.
    $composer_id = filter_var($_POST['composer_id'] ?? '', FILTER_VALIDATE_INT, ['options' => ['min_range' => 0]]);
    $category_id = filter_var($_POST['category_id'] ?? '', FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    $solo_instrument_id = isset($_POST['solo_instrument_id']) && $_POST['solo_instrument_id'] !== '' 
        ? (int)$_POST['solo_instrument_id'] 
        : null;

    if ($piece_name === '') {
        echo json_encode(['success' => false, 'message' => 'Enter a piece name.']);
        exit;
    }
    if ($composer_id === false) {
        echo json_encode(['success' => false, 'message' => 'Select a composer.']);
        exit;
    }
    if ($category_id === false) {
        echo json_encode(['success' => false, 'message' => 'Select a category.']);
        exit;
    }

    // Prepare a single SQL query
    $insertQuery = "INSERT INTO pieces (piece_name, composer_id, category_id, solo_instrument_id) VALUES (?, ?, ?, ?)";
    $stmt = $mysqli->prepare($insertQuery);

    if (!$stmt) {
        error_log('pieces-addnew prepare failed: ' . $mysqli->error);
        http_response_code(500);
        echo json_encode(['success' => false, 'message' => 'Database error while adding piece.']);
        exit;
    }

    // Bind all values, including NULL for solo_instrument_id if applicable
    $stmt->bind_param("siii", $piece_name, $composer_id, $category_id, $solo_instrument_id);

    // Execute the query
    if ($stmt->execute()) {
        // Fetch the updated list of pieces
        $result = $mysqli->query("
            SELECT p.piece_id, p.piece_name, c.composer_last 
            FROM pieces p
            LEFT JOIN composers c ON p.composer_id = c.composer_id
        ");

        if ($result) {
            $piecesArray = [];
            while ($row = $result->fetch_assoc()) {
                $piecesArray[] = [
                    'id' => $row['piece_id'],
                    'name' => $row['composer_last'] . " #" . $row['piece_id'] . " - " . $row['piece_name']
                ];
            }

            echo json_encode([
                'success' => true,
                'message' => 'Piece added successfully!',
                'pieces' => $piecesArray // Unsorted array
            ]);
        } else {
            echo json_encode(['success' => false, 'message' => 'Failed to fetch pieces']);
        }
    } else {
        error_log('pieces-addnew insert failed: ' . $stmt->error);
        http_response_code(500);
        echo json_encode(['success' => false, 'message' => 'Error inserting piece.']);
    }

    $stmt->close();
} else {
    echo json_encode(['success' => false, 'message' => 'Invalid request method']);
}

$mysqli->close();
?>
