<?php
declare(strict_types=1);

const B3PYWEB_VERSION = '1.0.0';

require __DIR__ . '/db.php';
require __DIR__ . '/b3client.php';
require __DIR__ . '/auth.php';

function b3pyweb_config(): array
{
    static $cfg = null;
    if ($cfg !== null) {
        return $cfg;
    }
    $file = dirname(__DIR__) . '/config.php';
    if (!is_file($file)) {
        throw new RuntimeException('config.php is missing - copy config.sample.php to config.php');
    }
    $cfg = require $file;
    $cfg += ['title' => 'b3pyweb', 'data_dir' => dirname(__DIR__) . '/data', 'setup_key' => '',
             'session_timeout' => 3600, 'trust_proxy' => false, 'servers' => [], 'roles' => []];
    $servers = [];
    foreach ($cfg['servers'] as $s) {
        if (!isset($s['id'], $s['host'], $s['key']) || !preg_match('/^[A-Za-z0-9_-]{1,32}$/', (string)$s['id'])) {
            continue;
        }
        $s += ['name' => $s['id'], 'tls' => false, 'verify' => true, 'ca' => ''];
        $servers[$s['id']] = $s;
    }
    $cfg['servers'] = $servers;
    if (!isset($cfg['roles']['superadmin'])) {
        $cfg['roles']['superadmin'] = ['label' => 'Super Admin', 'perms' => ['*']];
    }
    return $cfg;
}

function client_ip(): string
{
    $cfg = b3pyweb_config();
    if ($cfg['trust_proxy'] && !empty($_SERVER['HTTP_X_FORWARDED_FOR'])) {
        return trim(explode(',', $_SERVER['HTTP_X_FORWARDED_FOR'])[0]);
    }
    return $_SERVER['REMOTE_ADDR'] ?? '?';
}

function is_https(): bool
{
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https' && b3pyweb_config()['trust_proxy']);
}

function security_headers(): void
{
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: DENY');
    header('Referrer-Policy: same-origin');
    header("Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
         . "script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
}

function start_session(): void
{
    $cfg = b3pyweb_config();
    session_name('b3pyweb');
    session_set_cookie_params([
        'lifetime' => 0,
        'path' => rtrim(dirname($_SERVER['SCRIPT_NAME'] ?? '/'), '/') . '/',
        'secure' => is_https(),
        'httponly' => true,
        'samesite' => 'Strict',
    ]);
    session_start();
    $now = time();
    if (isset($_SESSION['uid'], $_SESSION['seen']) && $now - $_SESSION['seen'] > (int)$cfg['session_timeout']) {
        $_SESSION = [];
        session_regenerate_id(true);
    }
    $_SESSION['seen'] = $now;
    if (empty($_SESSION['csrf'])) {
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
    }
}
