<?php
require_once __DIR__ . '/bootstrap.php';

header('Content-Type: application/json');

try {
    $mysqli = mwConnectDb();
} catch (Throwable $e) {
    error_log('composers-addnew DB error: ' . $e->getMessage());
    mwJsonError('Database connection failed', 500);
}

if ($_SERVER["REQUEST_METHOD"] === "POST") {
    // Collect form data
    $composer_last = $_POST['composer_last'] ?? '';
    $composer_first = $_POST['composer_first'] ?? '';

    // Validate the inputs
    if (empty($composer_last) || empty($composer_first)) {
        echo json_encode(['success' => false, 'message' => 'Both first and last name are required']);
        exit;
    }

    // SQL query to insert data into composers table
    $insertQuery = "INSERT INTO composers (composer_last, composer_first) VALUES (?, ?)";
    $stmt = $mysqli->prepare($insertQuery);
    $stmt->bind_param("ss", $composer_last, $composer_first);

    if ($stmt->execute()) {
        // Fetch the updated list of composers
        $result = $mysqli->query("SELECT composer_id AS id, CONCAT(composer_last, ', ', composer_first) AS name FROM composers ORDER BY composer_last ASC");

        if ($result) {
            $composers = $result->fetch_all(MYSQLI_ASSOC);

            // Return the success response with updated composers
            echo json_encode([
                'success' => true,
                'message' => 'Composer added successfully!',
                'composers' => $composers
            ]);
        } else {
            echo json_encode(['success' => false, 'message' => 'Failed to fetch updated composer list']);
        }
    } else {
        error_log('composers-addnew insert failed: ' . $stmt->error);
        http_response_code(500);
        echo json_encode(['success' => false, 'message' => 'Error inserting composer.']);
    }

    $stmt->close();
} else {
    echo json_encode(['success' => false, 'message' => 'Invalid request method']);
}

$mysqli->close();
?>
