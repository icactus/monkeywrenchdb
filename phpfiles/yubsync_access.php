<?php

function mwYubSyncTesterHasLiveAccess(int $userId): bool
{
    if ($userId <= 0) return false;

    try {
        require_once __DIR__ . '/config.php';
        $db = new mysqli(DB_HOST, DB_USER, DB_PASSWORD, DB_NAME);
        $db->set_charset('utf8mb4');
        $stmt = $db->prepare("SELECT yubsync_enabled FROM users WHERE id = ? AND role = 'tester'");
        $stmt->bind_param('i', $userId);
        $stmt->execute();
        $user = $stmt->get_result()->fetch_assoc();
        $stmt->close();
        $db->close();
        return (int) ($user['yubsync_enabled'] ?? 0) === 1;
    } catch (Throwable $error) {
        error_log('YuBSync access lookup failed: ' . $error->getMessage());
        return false;
    }
}

function mwEditmodeStartSession(string $callerDir): void
{
    if (session_status() === PHP_SESSION_ACTIVE) return;
    foreach ([
        $callerDir . '/session_config.php',
        $callerDir . '/../session_config.php',
        $callerDir . '/../../session_config.php',
    ] as $path) {
        if (is_file($path)) {
            require_once $path;
            return;
        }
    }
    session_start();
}

function mwEditmodeCanAccess(int $userId, bool $allowLiveTester = false): bool
{
    if ($userId <= 0) return false;

    try {
        require_once __DIR__ . '/config.php';
        $db = new mysqli(DB_HOST, DB_USER, DB_PASSWORD, DB_NAME);
        $db->set_charset('utf8mb4');
        $stmt = $db->prepare('SELECT role FROM users WHERE id = ?');
        $stmt->bind_param('i', $userId);
        $stmt->execute();
        $user = $stmt->get_result()->fetch_assoc();
        $stmt->close();
        $db->close();
        if (!$user) return false;
        if ($user['role'] === 'admin') return true;
        if ($allowLiveTester && $user['role'] === 'tester') {
            return mwYubSyncTesterHasLiveAccess($userId);
        }
        return false;
    } catch (Throwable $error) {
        error_log('Editmode access lookup failed: ' . $error->getMessage());
        return false;
    }
}

function mwCsrfToken(): string
{
    if (empty($_SESSION['csrf_token']) || !is_string($_SESSION['csrf_token'])) {
        $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    }
    return $_SESSION['csrf_token'];
}

function mwVerifyCsrfToken(): bool
{
    $expected = $_SESSION['csrf_token'] ?? '';
    if (!is_string($expected) || $expected === '') return false;
    $provided = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? $_POST['csrf_token'] ?? '';
    return is_string($provided) && $provided !== '' && hash_equals($expected, $provided);
}

function mwRequireCsrf(bool $jsonResponse = true): void
{
    if (!mwVerifyCsrfToken()) {
        http_response_code(403);
        if ($jsonResponse) {
            header('Content-Type: application/json; charset=utf-8');
            echo json_encode(['success' => false, 'error' => 'Invalid or missing CSRF token. Reload the page and try again.']);
        } else {
            echo 'Invalid or missing CSRF token. Reload the page and try again.';
        }
        exit;
    }
}

function mwEditmodeRequireAccess(string $callerDir, bool $allowLiveTester = false, bool $jsonResponse = true): void
{
    mwEditmodeStartSession($callerDir);
    $userId = (int) ($_SESSION['user_id'] ?? 0);
    if (!mwEditmodeCanAccess($userId, $allowLiveTester)) {
        http_response_code(403);
        if ($jsonResponse) {
            header('Content-Type: application/json; charset=utf-8');
            echo json_encode(['error' => 'Access denied']);
        } else {
            echo 'Access Denied';
        }
        exit;
    }
}
