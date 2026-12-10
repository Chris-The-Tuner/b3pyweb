<?php
/*
 * b3pyweb backend: the browser only talks to this file. It checks the login and the permissions of the
 * web user and forwards allowed requests - signed with the server key - to the b3py webapi plugin.
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
security_headers();

function out(array $data, int $status = 200): never
{
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function fail(string $msg, int $status = 400): never
{
    out(['ok' => false, 'error' => $msg], $status);
}

/** Bot read endpoints: action => [path, allowed query params, permission] */
const READS = [
    'status'      => ['/status', [], 'view'],
    'meta'        => ['/meta', [], 'view'],
    'players'     => ['/players', [], 'view'],
    'clients'     => ['/clients', ['q', 'by', 'limit', 'offset'], 'view'],
    'client'      => ['/clients/{id}', [], 'view'],
    'client_chat' => ['/clients/{id}/chat', ['limit', 'offset'], 'view'],
    'penalties'   => ['/penalties', ['type', 'active', 'client_id', 'admin_id', 'web', 'limit', 'offset'], 'view'],
    'admins'      => ['/admins', ['level'], 'view'],
    'chat'        => ['/chat', ['since'], 'view'],
    'chat_search' => ['/chat/search', ['q', 'client_id', 'limit', 'offset'], 'view'],
    'maps'        => ['/maps', ['refresh'], 'map'],
    'top'         => ['/stats/top', ['limit', 'offset'], 'view'],
];

/** Bot actions: action => [path, permission, allowed body fields] */
const ACTIONS = [
    'kick'    => ['/clients/{id}/kick', 'kick', ['reason', 'silent']],
    'tempban' => ['/clients/{id}/tempban', 'tempban', ['reason', 'duration', 'silent']],
    'ban'     => ['/clients/{id}/ban', 'ban', ['reason', 'silent']],
    'unban'   => ['/clients/{id}/unban', 'unban', ['reason', 'silent']],
    'warn'    => ['/clients/{id}/warn', 'warn', ['reason', 'duration']],
    'notice'  => ['/clients/{id}/notice', 'notice', ['text']],
    'group'   => ['/clients/{id}/group', 'group', ['level']],
    'disable' => ['/penalties/{id}/disable', 'disable', []],
    'say'     => ['/say', 'say', ['text']],
    'map'     => ['/map', 'map', ['map', 'cycle']],
];

/** Remove IP addresses for users without view_ip */
function strip_ips($data)
{
    if (!is_array($data)) {
        return $data;
    }
    foreach ($data as $k => $v) {
        if ($k === 'ip') {
            $data[$k] = '';
        } elseif ($k === 'ip_aliases') {
            $data[$k] = [];
        } elseif (is_array($v)) {
            $data[$k] = strip_ips($v);
        }
    }
    return $data;
}

function server_for(array $user, array $in): array
{
    $sid = (string)($in['server'] ?? '');
    $servers = user_servers($user);
    if (!isset($servers[$sid])) {
        fail('unknown server or no access', 403);
    }
    return $servers[$sid];
}

function build_path(string $tpl, array $in): string
{
    if (str_contains($tpl, '{id}')) {
        $id = (string)($in['id'] ?? '');
        if (!ctype_digit($id)) {
            fail('invalid id');
        }
        $tpl = str_replace('{id}', $id, $tpl);
    }
    return $tpl;
}

// ------------------------------------------------------------------------------------------------ request
try {
    $cfg = b3pyweb_config();
    start_session();
} catch (Throwable $e) {
    fail('setup error: ' . $e->getMessage(), 500);
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$a = (string)($_GET['a'] ?? '');
$in = $_GET;
if ($method === 'POST') {
    $token = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    if (!is_string($token) || !hash_equals($_SESSION['csrf'], $token)) {
        fail('session expired - please reload the page', 403);
    }
    $raw = file_get_contents('php://input', false, null, 0, 65536);
    $body = $raw !== '' ? json_decode((string)$raw, true) : [];
    if (!is_array($body)) {
        fail('invalid JSON');
    }
    $in = $body + $in;
} elseif ($method !== 'GET') {
    fail('method not allowed', 405);
}

try {
    // ---------------------------------------------------------------------------------------- public
    if ($a === 'session') {
        $u = current_user();
        $res = ['ok' => true, 'csrf' => $_SESSION['csrf'], 'title' => $cfg['title'], 'version' => B3PYWEB_VERSION,
                'setup' => user_count() === 0, 'setup_enabled' => $cfg['setup_key'] !== '', 'user' => null];
        if ($u) {
            $role = role_of($u);
            $res['user'] = ['username' => $u['username'], 'role' => $u['role'], 'role_label' => $role['label'] ?? $u['role'],
                            'perms' => user_perms($u), 'max_tempban' => (string)($role['max_tempban'] ?? '')];
            $res['servers'] = [];
            foreach (user_servers($u) as $s) {
                $res['servers'][] = ['id' => $s['id'], 'name' => $s['name'], 'b3_id' => b3_id_for($u, $s['id'])];
            }
            if (can('users', $u)) {
                $res['roles'] = array_map(fn($k, $r) => ['id' => $k, 'label' => $r['label'] ?? $k],
                                          array_keys($cfg['roles']), $cfg['roles']);
                $res['all_servers'] = array_values(array_map(fn($s) => ['id' => $s['id'], 'name' => $s['name']],
                                                             $cfg['servers']));
            }
        }
        out($res);
    }

    if ($a === 'login' && $method === 'POST') {
        $u = try_login(trim((string)($in['username'] ?? '')), (string)($in['password'] ?? ''));
        if (!$u) {
            fail('Wrong username or password', 401);
        }
        out(['ok' => true]);
    }

    if ($a === 'logout' && $method === 'POST') {
        audit('logout');
        $_SESSION = [];
        session_regenerate_id(true);
        out(['ok' => true]);
    }

    if ($a === 'setup' && $method === 'POST') {
        if (user_count() > 0) {
            fail('setup already done', 403);
        }
        if ($cfg['setup_key'] === '' || !hash_equals((string)$cfg['setup_key'], (string)($in['setup_key'] ?? ''))) {
            audit('setup failed', '', '', 'wrong setup key', false, (string)($in['username'] ?? ''));
            fail('Wrong setup key (setup_key in config.php)', 403);
        }
        $name = trim((string)($in['username'] ?? ''));
        validate_username($name);
        validate_password((string)($in['password'] ?? ''));
        db()->prepare("INSERT INTO users (username, pass_hash, role, servers, time_add) VALUES (?,?,?,?,?)")
            ->execute([$name, password_hash((string)$in['password'], PASSWORD_DEFAULT), 'superadmin', '*', time()]);
        audit('setup: first user created', '', $name, '', true, $name);
        try_login($name, (string)$in['password']);
        out(['ok' => true]);
    }

    // ---------------------------------------------------------------------------------------- logged in
    $user = current_user();
    if (!$user) {
        fail('not logged in', 401);
    }

    if (isset(READS[$a]) && $method === 'GET') {
        [$tpl, $params, $perm] = READS[$a];
        if (!can($perm)) {
            fail('no permission', 403);
        }
        $server = server_for($user, $in);
        $query = array_intersect_key($in, array_flip($params));
        if (!can('view_ip') && $a === 'clients') {
            $q = (string)($query['q'] ?? '');
            if (($query['by'] ?? '') === 'ip' || preg_match('/^\d{1,3}(\.\d{1,3}){1,3}\.?$/', $q)) {
                fail('no permission to search by IP', 403);
            }
        }
        [$st, $res] = (new B3Client($server))->request('GET', build_path($tpl, $in), $query);
        if (!can('view_ip')) {
            $res = strip_ips($res);
        }
        out($res, $st);
    }

    if (isset(ACTIONS[$a]) && $method === 'POST') {
        [$tpl, $perm, $fields] = ACTIONS[$a];
        if (!can($perm)) {
            fail('no permission', 403);
        }
        $server = server_for($user, $in);
        $body = array_intersect_key($in, array_flip($fields));
        if ($a === 'tempban' || ($a === 'warn' && ($body['duration'] ?? '') !== '')) {
            $max = duration_minutes(role_of($user)['max_tempban'] ?? '');
            $dur = duration_minutes($body['duration'] ?? '');
            if ($a === 'tempban' && $dur === null) {
                fail('duration missing');
            }
            if ($a === 'tempban' && $max !== null && $dur > $max) {
                fail('Your role allows tempbans of at most ' . role_of($user)['max_tempban'], 403);
            }
        }
        $body['admin'] = ['id' => b3_id_for($user, $server['id']), 'name' => $user['username']];
        [$st, $res] = (new B3Client($server))->request('POST', build_path($tpl, $in), [], $body);
        $target = isset($in['id']) ? '@' . $in['id'] . (isset($in['target_name']) ? ' ' . $in['target_name'] : '') : '';
        $detail = trim(implode(' ', array_map(fn($k) => is_scalar($body[$k] ?? null) ? "$k=" . $body[$k] : '',
                                                 $fields)));
        audit($a, $server['id'], (string)$target, $detail . ($res['ok'] ?? false ? '' : ' -> ' . ($res['error'] ?? '?')),
              (bool)($res['ok'] ?? false));
        out($res, $st);
    }

    // ---------------------------------------------------------------------------------------- account
    if ($a === 'password' && $method === 'POST') {
        $full = db()->prepare('SELECT pass_hash FROM users WHERE id = ?');
        $full->execute([$user['id']]);
        if (!password_verify((string)($in['current'] ?? ''), (string)$full->fetchColumn())) {
            fail('Current password is wrong', 403);
        }
        validate_password((string)($in['password'] ?? ''));
        db()->prepare('UPDATE users SET pass_hash = ? WHERE id = ?')
            ->execute([password_hash((string)$in['password'], PASSWORD_DEFAULT), $user['id']]);
        audit('password changed');
        out(['ok' => true]);
    }

    // ---------------------------------------------------------------------------------------- audit log
    if ($a === 'audit' && $method === 'GET') {
        if (!can('audit')) {
            fail('no permission', 403);
        }
        $limit = max(1, min(200, (int)($in['limit'] ?? 50)));
        $offset = max(0, (int)($in['offset'] ?? 0));
        $where = '1 = 1';
        $p = [];
        if (!empty($in['q'])) {
            $where = '(username LIKE ? OR action LIKE ? OR target LIKE ? OR detail LIKE ?)';
            $p = array_fill(0, 4, '%' . $in['q'] . '%');
        }
        $st = db()->prepare("SELECT COUNT(*) FROM audit WHERE $where");
        $st->execute($p);
        $total = (int)$st->fetchColumn();
        $st = db()->prepare("SELECT * FROM audit WHERE $where ORDER BY id DESC LIMIT $limit OFFSET $offset");
        $st->execute($p);
        $rows = $st->fetchAll();
        if (!can('view_ip')) {
            $rows = strip_ips($rows);
        }
        out(['ok' => true, 'total' => $total, 'audit' => $rows]);
    }

    // ---------------------------------------------------------------------------------------- web users
    if (str_starts_with($a, 'user')) {
        if (!can('users')) {
            fail('no permission', 403);
        }
        if ($a === 'users' && $method === 'GET') {
            $rows = db()->query('SELECT id, username, role, servers, b3_ids, disabled, time_add, last_login, last_ip
                                 FROM users ORDER BY username')->fetchAll();
            foreach ($rows as &$r) {
                $r['servers'] = $r['servers'] === '*' ? '*' : (json_decode($r['servers'], true) ?: []);
                $r['b3_ids'] = (object)(json_decode($r['b3_ids'], true) ?: []);
                $r['disabled'] = (bool)$r['disabled'];
            }
            out(['ok' => true, 'users' => $rows]);
        }
        if ($a === 'user_save' && $method === 'POST') {
            $id = (int)($in['id'] ?? 0);
            $name = trim((string)($in['username'] ?? ''));
            validate_username($name);
            $role = (string)($in['role'] ?? '');
            if (!isset($cfg['roles'][$role])) {
                fail('unknown role');
            }
            $servers = $in['servers'] ?? '*';
            if ($servers !== '*') {
                $servers = json_encode(array_values(array_intersect(array_keys($cfg['servers']),
                                                                    (array)$servers)));
            }
            $ids = [];
            foreach ((array)($in['b3_ids'] ?? []) as $sid => $cid) {
                if (isset($cfg['servers'][$sid]) && (int)$cid > 0) {
                    $ids[$sid] = (int)$cid;
                }
            }
            $disabled = !empty($in['disabled']) ? 1 : 0;
            $pw = (string)($in['password'] ?? '');
            if ($id === $user['id'] && ($disabled || $role !== $user['role'])) {
                fail('You cannot disable yourself or change your own role');
            }
            if ($id) {
                $old = db()->prepare('SELECT role FROM users WHERE id = ?');
                $old->execute([$id]);
                $oldRole = $old->fetchColumn();
                if ($oldRole === false) {
                    fail('user not found', 404);
                }
                db()->prepare('UPDATE users SET username = ?, role = ?, servers = ?, b3_ids = ?, disabled = ? WHERE id = ?')
                    ->execute([$name, $role, $servers, json_encode((object)$ids), $disabled, $id]);
                if ($pw !== '') {
                    validate_password($pw);
                    db()->prepare('UPDATE users SET pass_hash = ? WHERE id = ?')
                        ->execute([password_hash($pw, PASSWORD_DEFAULT), $id]);
                }
                audit('user changed', '', $name, "role=$role" . ($pw !== '' ? ' (new password)' : '') . ($disabled ? ' disabled' : ''));
            } else {
                validate_password($pw);
                db()->prepare('INSERT INTO users (username, pass_hash, role, servers, b3_ids, disabled, time_add)
                               VALUES (?,?,?,?,?,?,?)')
                    ->execute([$name, password_hash($pw, PASSWORD_DEFAULT), $role, $servers,
                               json_encode((object)$ids), $disabled, time()]);
                audit('user created', '', $name, "role=$role");
            }
            out(['ok' => true]);
        }
        if ($a === 'user_delete' && $method === 'POST') {
            $id = (int)($in['id'] ?? 0);
            if ($id === $user['id']) {
                fail('You cannot delete yourself');
            }
            $st = db()->prepare('SELECT username FROM users WHERE id = ?');
            $st->execute([$id]);
            $name = $st->fetchColumn();
            if ($name === false) {
                fail('user not found', 404);
            }
            db()->prepare('DELETE FROM users WHERE id = ?')->execute([$id]);
            audit('user deleted', '', (string)$name);
            out(['ok' => true]);
        }
    }

    fail('unknown action', 404);
} catch (InvalidArgumentException $e) {
    fail($e->getMessage());
} catch (PDOException $e) {
    error_log('b3pyweb: ' . $e->getMessage());
    fail(str_contains($e->getMessage(), 'UNIQUE') ? 'Username already exists' : 'database error', 500);
} catch (TooManyAttempts $e) {
    fail($e->getMessage(), 429);
} catch (RuntimeException $e) {
    fail($e->getMessage(), 500);
} catch (Throwable $e) {
    error_log('b3pyweb: ' . $e);
    fail('internal error', 500);
}
