<?php
declare(strict_types=1);

function db(): PDO
{
    static $pdo = null;
    if ($pdo !== null) {
        return $pdo;
    }
    $dir = rtrim((string)b3pyweb_config()['data_dir'], '/');
    if (!is_dir($dir) && !@mkdir($dir, 0770, true)) {
        throw new RuntimeException("data_dir $dir does not exist and cannot be created");
    }
    $pdo = new PDO('sqlite:' . $dir . '/b3pyweb.sqlite', null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $pdo->exec('PRAGMA journal_mode = WAL');
    $pdo->exec('PRAGMA busy_timeout = 3000');
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE COLLATE NOCASE,
            pass_hash TEXT NOT NULL,
            role TEXT NOT NULL,
            servers TEXT NOT NULL DEFAULT '*',      -- '*' or JSON list of server ids
            b3_ids TEXT NOT NULL DEFAULT '{}',      -- JSON {server_id: b3 client id}
            disabled INTEGER NOT NULL DEFAULT 0,
            time_add INTEGER NOT NULL DEFAULT 0,
            last_login INTEGER NOT NULL DEFAULT 0,
            last_ip TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS audit (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            time_add INTEGER NOT NULL,
            username TEXT NOT NULL DEFAULT '',
            server TEXT NOT NULL DEFAULT '',
            action TEXT NOT NULL,
            target TEXT NOT NULL DEFAULT '',
            detail TEXT NOT NULL DEFAULT '',
            ip TEXT NOT NULL DEFAULT '',
            ok INTEGER NOT NULL DEFAULT 1
        );
        CREATE INDEX IF NOT EXISTS idx_audit_time ON audit(time_add);
        CREATE TABLE IF NOT EXISTS login_fail (
            ip TEXT NOT NULL,
            username TEXT NOT NULL DEFAULT '',
            time_add INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_login_fail ON login_fail(ip, time_add);
    ");
    return $pdo;
}

function audit(string $action, string $server = '', string $target = '', string $detail = '', bool $ok = true,
               ?string $username = null): void
{
    $u = $username ?? (current_user()['username'] ?? '');
    $st = db()->prepare('INSERT INTO audit (time_add, username, server, action, target, detail, ip, ok)
                         VALUES (?,?,?,?,?,?,?,?)');
    $st->execute([time(), $u, $server, $action, mb_substr($target, 0, 200), mb_substr($detail, 0, 500),
                  client_ip(), $ok ? 1 : 0]);
}
