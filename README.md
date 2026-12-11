<p align="center"><img src="assets/favicon.svg" width="96" height="96" alt="b3pyweb logo"></p>

# b3pyweb – web admin for b3py

An Echelon-like web admin for [b3py](https://github.com/Chris-The-Tuner/b3py) bots.
One b3pyweb installation manages **any number of bots**: each bot runs the `webapi` plugin, b3pyweb runs on a normal
PHP web space and talks to the bots server-to-server.

```
 Browser ──(login, session)──▶ b3pyweb (PHP, your web space) ──(signed requests)──▶ b3py webapi plugin (each bot)
```

* The browser only ever talks to b3pyweb. Server addresses and keys stay in `config.php` on the web server.
* Each request to a bot is signed with HMAC-SHA256 (timestamp + one-time nonce). The key itself never travels
  over the network, and a recorded request cannot be replayed.
* b3pyweb has its own users with roles (viewer, moderator, admin, ...), per-server access and an audit log.

## Features

| Page | What it does |
|---|---|
| Dashboard | Server status, players online (team, group, K/D, ping, IP), live chat with "say", map change, quick actions |
| Players | Search by name/alias, IP, GUID or @id, recently seen players |
| Player profile | Details, aliases, IP aliases (with "other players on this IP"), penalties, chat history, XLRstats |
| Actions | Warn (with the warn reasons of the bot), kick, tempban, ban, unban, notice, change B3 group, disable a penalty |
| Penalties | All bans/warnings/kicks/notices, filter active only or only those given via the web |
| Admins / Chat log / Top stats | Admin list, searchable chat log, XLRstats ranking |
| Audit log | Who did what, when and from which IP in b3pyweb |
| Web users | Create users, assign role and servers, link them to their B3 player per server |

Server switcher in the top bar when the user has access to more than one bot.

## Requirements

* PHP 8.1+ with `pdo_sqlite` and `curl` (standard on Plesk)
* Each bot: b3py 1.4.0+ with the `webapi` plugin enabled
* Both machines with a correct clock (NTP) – requests older than 60 s are rejected

## Installation

Overview: **(1)** enable the `webapi` plugin on every bot, **(2)** put b3pyweb on a PHP web space,
**(3)** enter the bots in `config.php`, **(4)** create the first user in the browser.

### 1. Bot side (on each game server)

Update b3py to 1.4.0 or newer (`./update.sh`). Then generate a key:

```bash
openssl rand -hex 32
```

Enable the plugin in **your** `conf/b3.json` (only this entry is needed, it is merged with the shipped defaults):

```json
{ "plugins": [ {"name": "webapi", "enabled": true} ] }
```

Create `conf/plugin_webapi.json`:

```json
{
  "settings": {
    "bind": "0.0.0.0",
    "port": 8730,
    "key": "<the key from openssl>",
    "allow_ips": ["<public IP of your web server>"]
  }
}
```

Restart the bot. The log must show `webapi listening on http://0.0.0.0:8730`.

* Open port 8730/TCP in the firewall **only for the web server's IP**, e.g. `ufw allow from 203.0.113.5 to any port 8730 proto tcp`.
* Bot and web space on the same machine? Keep `"bind": "127.0.0.1"`, leave `allow_ips` empty and open nothing.
* Several bots on one machine: give each its own `port` (8730, 8731, ...) and its own key.

All plugin settings (TLS, chat log, blocking, ...) are described in `CONFIG.md` of b3py.

### 2. Web side – get the files

Requirements: PHP 8.1+ with `pdo_sqlite` and `curl` (both standard on Plesk and most hosters), HTTPS recommended.
Choose one way:

**a) git (recommended, easy updates)**

```bash
cd /var/www/vhosts/example.com/httpdocs
git clone https://github.com/Chris-The-Tuner/b3pyweb.git
```

**b) Plesk Git extension** – *Websites & Domains → Git → Add repository*: remote repository
`https://github.com/Chris-The-Tuner/b3pyweb.git`, deployment path e.g. `httpdocs/b3pyweb`, deployment mode
"automatic" or "manual".

**c) ZIP** – download the ZIP from GitHub (*Code → Download ZIP* or a release), unpack it and upload the folder
`b3pyweb` with FTP / the Plesk file manager.

A subdomain such as `admin.example.com` pointing to the folder works just as well.

### 3. Web side – configuration

```bash
cp config.sample.php config.php
```

Edit `config.php`:

```php
'setup_key' => 'any-long-random-text',          // only for the first login, empty it afterwards
'data_dir'  => '/var/www/vhosts/example.com/b3pyweb-data',   // outside httpdocs, writable by PHP
'servers' => [
    ['id' => 'main', 'name' => 'My UrT Server', 'host' => '198.51.100.20:8730', 'key' => '<same key as on the bot>'],
    ['id' => 'cw',   'name' => 'Clanwar Server', 'host' => '198.51.100.20:8731', 'key' => '<key of the 2nd bot>'],
],
```

* `id`: short and unique (letters, digits, `-`, `_`). Don't change it later – web users' server access refers to it.
* `data_dir`: create the folder first if PHP may not create it. In Plesk the PHP user is the subscription's system
  user, so a folder next to `httpdocs` works. The default (`data/` inside b3pyweb) works too and is protected by `.htaccess`.
* `config.php` and the database are never part of git – updates don't touch them.

### 4. First login

1. Open `https://example.com/b3pyweb/` in the browser.
2. Enter the `setup_key`, a user name and a password (at least 10 characters). This user becomes **super admin**.
3. Set `'setup_key' => ''` in `config.php` again.
4. *Web users → New user*: create accounts for your admins, choose role and servers and optionally link
   them to their B3 player (`@id`, shown on the player profile – see below).

Enable **HTTPS** for the domain (Plesk: Let's Encrypt with one click). The session cookie is then marked `secure`.

### Updating

| Installed with | Update |
|---|---|
| git | `cd b3pyweb && git pull` |
| Plesk Git | *Git → Pull updates* (or automatic on every push) |
| ZIP | unpack the new ZIP and upload it over the old folder – `config.php` and `data/` are not in the ZIP |

The database is upgraded automatically. Check the release notes whether a newer b3py version is required.

### Protecting files

`.htaccess` files block `config.php`, `lib/` and `data/` on Apache (Plesk default). With **nginx only**
add to the nginx directives (Plesk: *Apache & nginx Settings → Additional nginx directives*):

```nginx
location ~ ^/b3pyweb/(lib|data)/ { deny all; }
location ~ ^/b3pyweb/config(\.sample)?\.php$ { deny all; }
```

`config.php` produces no output anyway, but defence in depth does not hurt. Best: `data_dir` outside the web root.

### Troubleshooting

| Message | Cause |
|---|---|
| `config.php is missing` | Copy `config.sample.php` to `config.php` |
| `data_dir ... cannot be created` | Create the folder and make it writable for the PHP user |
| `bot not reachable: ... Couldn't connect` | Bot not running, wrong `host`/port, plugin not enabled, or firewall closed |
| `unauthorized` | `key` in `config.php` differs from the bot's `plugin_webapi.json`, or the web server's IP is not in `allow_ips` (then the bot log says so) |
| `timestamp out of range` | Clock of web server or game server is wrong – enable NTP (`timedatectl set-ntp true`) |
| `too many failed requests` | Too many wrong keys from this IP – fix the key and wait `block_duration` (15 min) or restart the bot |
| `forbidden` | Web server IP not in `allow_ips` |
| Log says `no key set ... API NOT started` | Key missing or shorter than 32 characters |

## Roles and permissions

Roles are defined in `config.php` (`roles`). Defaults:

| Role | Permissions |
|---|---|
| Viewer | view |
| Moderator | view, say, notice, warn, kick, tempban (max. 1h) – **no IPs** |
| Admin | + view IPs, tempban up to 1d, map, audit log |
| Senior Admin | + ban, unban, disable penalties, change B3 groups, unlimited tempban |
| Super Admin | everything incl. web user management |

Permissions: `view`, `view_ip`, `say`, `notice`, `warn`, `kick`, `tempban`, `ban`, `unban`, `disable`, `group`, `map`,
`audit`, `users` or `*`. Without `view_ip` all IP addresses are removed before they reach the browser, and IP searches are blocked.

### Linking web users to B3 players

Per server a web user can be linked to his B3 player id (`@id`, shown on the player profile). Then:

* penalties are stored with him as admin (as with `!ban` in the game, "was banned by Chris"),
* the bot checks his B3 level: nobody can punish a player with the same or a higher level.

Without a link penalties are stored without an admin and marked `web:<username>`. Players with a level of
`protect_level` (default 100 = superadmin) or higher can never be punished via the web.

## Security summary

* HMAC-SHA256 signed requests with timestamp and nonce (no replay), constant-time comparison
* Bot side: optional IP allow list, blocking after repeated bad signatures, optional TLS (`tls_cert`/`tls_key`)
* Web side: password hashes (bcrypt/argon via `password_hash`), login lock after 5 failures per IP for 15 min,
  session cookies `HttpOnly` + `SameSite=Strict` (+ `Secure` on HTTPS), CSRF token on every change,
  Content-Security-Policy, idle timeout, audit log of every action
* Without TLS between web server and bot the data (names, IPs, chat) is plain text on that path –
  enable TLS in the plugin or use a VPN/WireGuard tunnel if the path crosses untrusted networks.
  The key and the ability to send commands are protected either way.

## Files

```
index.php          page shell
api.php            JSON backend for the browser (login, permissions, forwarding to the bots)
config.sample.php  example configuration
lib/               PHP code (bootstrap, database, auth, bot client)
assets/            app.js (single page app), app.css (dark theme), favicon
data/              SQLite database (if data_dir is not changed)
```

## License

GPL-2.0, like b3py.
