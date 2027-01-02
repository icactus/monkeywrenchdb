<?php
declare(strict_types=1);

/**
 * Shared PHP backend helpers for config loading, utf8mb4 DB connections,
 * phpfiles path resolution (local dev vs cPanel production), and JSON responses.
 */

if (!function_exists('mwPhpfilesPath')) {
    function mwPhpfilesPath(string $relative, ?string $callerDir = null): string
    {
        $relative = ltrim($relative, '/');
        $candidates = [__DIR__ . '/' . $relative];
        if ($callerDir !== null && $callerDir !== '') {
            $candidates[] = rtrim($callerDir, '/') . '/phpfiles/' . $relative;
            $candidates[] = rtrim($callerDir, '/') . '/../phpfiles/' . $relative;
            $candidates[] = rtrim($callerDir, '/') . '/../../phpfiles/' . $relative;
        }
        foreach ($candidates as $path) {
            if (is_file($path)) {
                return $path;
            }
        }
        return __DIR__ . '/' . $relative;
    }
}

if (!function_exists('mwLoadDbConfig')) {
    function mwLoadDbConfig(bool $readOnly = false, ?string $callerDir = null): void
    {
        if (defined('DB_HOST') && defined('DB_USER') && defined('DB_PASSWORD') && defined('DB_NAME')) {
            return;
        }
        $primary = $readOnly ? 'read_only_user_config.php' : 'config.php';
        $path = mwPhpfilesPath($primary, $callerDir);
        if (!is_file($path) && $readOnly) {
            $path = mwPhpfilesPath('config.php', $callerDir);
        }
        require_once $path;
    }
}

if (!function_exists('mwConnectDb')) {
    function mwConnectDb(bool $readOnly = false, ?string $callerDir = null): mysqli
    {
        mwLoadDbConfig($readOnly, $callerDir);
        $mysqli = new mysqli(DB_HOST, DB_USER, DB_PASSWORD, DB_NAME);
        if ($mysqli->connect_error) {
            throw new RuntimeException('Database connection failed: ' . $mysqli->connect_error);
        }
        $mysqli->set_charset('utf8mb4');
        return $mysqli;
    }
}

if (!function_exists('mwJsonResponse')) {
    function mwJsonResponse($payload, int $status = 200): void
    {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode($payload);
        exit;
    }
}

if (!function_exists('mwJsonError')) {
    function mwJsonError(string $message, int $status = 400): void
    {
        mwJsonResponse(['success' => false, 'message' => $message], $status);
    }
}
