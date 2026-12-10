<?php
declare(strict_types=1);

final class TooManyAttempts extends RuntimeException
{
}

const LOGIN_MAX_FAILS = 5;
const LOGIN_WINDOW = 900;
const PERMISSIONS = ['view', 'view_ip', 'say', 'notice', 'warn', 'kick', 'tempban', 'ban', 'unban', 'disable',
                     'group', 'map', 'audit', 'users'];

function current_user(): ?array
{
    static $cache = null;
    if ($cache !== null && ($cache['id'] ?? 0) === ($_SESSION['uid'] ?? -1)) {
        return $cache;
    }
    if (empty($_SESSION['uid'])) {
        return null;
    }
    $st = db()->prepare('SELECT * FROM users WHERE id = ? AND disabled = 0');
    $st->execute([$_SESSION['uid']]);
    $u = $st->fetch();
    if (!$u) {
        unset($_SESSION['uid']);
        return null;
    }
    $u['id'] = (int)$u['id'];
    $cache = $u;
    return $u;
}

function role_of(array $user): array
{
    $roles = b3pyweb_config()['roles'];
    return $roles[$user['role']] ?? ['label' => $user['role'], 'perms' => []];
}

function user_perms(array $user): array
{
    $p = role_of($user)['perms'] ?? [];
    return in_array('*', $p, true) ? PERMISSIONS : array_values(array_intersect(PERMISSIONS, $p));
}

function can(string $perm, ?array $user = null): bool
{
    $user ??= current_user();
    return $user !== null && in_array($perm, user_perms($user), true);
}

/** Servers this user may access (id => server config) */
function user_servers(array $user): array
{
    $all = b3pyweb_config()['servers'];
    if ($user['servers'] === '*') {
        return $all;
    }
    $allowed = json_decode($user['servers'], true) ?: [];
    return array_intersect_key($all, array_flip($allowed));
}

function b3_id_for(array $user, string $server): int
{
    $ids = json_decode($user['b3_ids'], true) ?: [];
    return (int)($ids[$server] ?? 0);
}

/** '30m', '2h', '1d', '2w' or plain minutes -> minutes. Empty = null (no limit). */
function duration_minutes($value): ?float
{
    $value = trim((string)$value);
    if ($value === '') {
        return null;
    }
    if (!preg_match('/^(\d+(?:\.\d+)?)\s*([smhdw]?)$/i', $value, $m)) {
        throw new InvalidArgumentException('invalid duration');
    }
    $f = ['s' => 1 / 60, 'm' => 1, '' => 1, 'h' => 60, 'd' => 1440, 'w' => 10080][strtolower($m[2])];
    return (float)$m[1] * $f;
}

function login_blocked(string $ip): bool
{
    $st = db()->prepare('SELECT COUNT(*) FROM login_fail WHERE ip = ? AND time_add > ?');
    $st->execute([$ip, time() - LOGIN_WINDOW]);
    return (int)$st->fetchColumn() >= LOGIN_MAX_FAILS;
}

function try_login(string $username, string $password): ?array
{
    $ip = client_ip();
    if (login_blocked($ip)) {
        throw new TooManyAttempts('Too many failed logins. Try again in 15 minutes.');
    }
    $st = db()->prepare('SELECT * FROM users WHERE username = ?');
    $st->execute([$username]);
    $u = $st->fetch();
    // always run password_verify to keep the timing equal
    $hash = $u['pass_hash'] ?? password_hash('timing-dummy', PASSWORD_DEFAULT);
    $ok = password_verify($password, $hash) && $u && !(int)$u['disabled'];
    if (!$ok) {
        db()->prepare('INSERT INTO login_fail (ip, username, time_add) VALUES (?,?,?)')
            ->execute([$ip, mb_substr($username, 0, 64), time()]);
        db()->prepare('DELETE FROM login_fail WHERE time_add < ?')->execute([time() - 86400]);
        audit('login failed', '', $username, '', false, $username);
        return null;
    }
    if (password_needs_rehash($u['pass_hash'], PASSWORD_DEFAULT)) {
        db()->prepare('UPDATE users SET pass_hash = ? WHERE id = ?')
            ->execute([password_hash($password, PASSWORD_DEFAULT), $u['id']]);
    }
    session_regenerate_id(true);
    $_SESSION['uid'] = (int)$u['id'];
    $_SESSION['csrf'] = bin2hex(random_bytes(32));
    db()->prepare('UPDATE users SET last_login = ?, last_ip = ? WHERE id = ?')->execute([time(), $ip, $u['id']]);
    db()->prepare('DELETE FROM login_fail WHERE ip = ?')->execute([$ip]);
    audit('login', '', '', '', true, $u['username']);
    return $u;
}

function user_count(): int
{
    return (int)db()->query('SELECT COUNT(*) FROM users')->fetchColumn();
}

function validate_password(string $pw): void
{
    if (mb_strlen($pw) < 10) {
        throw new InvalidArgumentException('Password must have at least 10 characters');
    }
}

function validate_username(string $name): void
{
    if (!preg_match('/^[A-Za-z0-9_.\-]{3,32}$/', $name)) {
        throw new InvalidArgumentException('Username: 3-32 characters, letters, digits, _ . -');
    }
}
