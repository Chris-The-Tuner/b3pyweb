<?php
/*
 * b3pyweb configuration. Copy this file to config.php and adjust it.
 * config.php is never served as text (it is PHP), but keep the key secret anyway.
 */
return [
    // Shown in the browser title and the header
    'title' => 'b3pyweb',

    // Folder for the SQLite database (web users, audit log). Best outside the web root,
    // e.g. '/var/www/vhosts/example.com/b3pyweb-data'. Must be writable by PHP.
    'data_dir' => __DIR__ . '/data',

    // Needed once to create the first web user (superadmin) on the login page.
    // Set a long random value, create your user, then empty it again.
    'setup_key' => '',

    // Log out after this many seconds without activity
    'session_timeout' => 3600,

    // Behind a reverse proxy/CDN: take the client IP from X-Forwarded-For (only if you trust that proxy)
    'trust_proxy' => false,

    // Your b3py bots. "id" is a short unique name (letters, digits, - and _), "host" is ip:port of the
    // webapi plugin, "key" the same value as settings.key in the bot's conf/plugin_webapi.json.
    'servers' => [
        [
            'id'   => 'main',
            'name' => 'My UrT Server',
            'host' => '203.0.113.10:8730',
            'key'  => 'PASTE-THE-KEY-FROM-plugin_webapi.json',
            'tls'    => false,   // true if the plugin has tls_cert/tls_key set
            'verify' => true,    // verify the certificate (false for a self-signed one without 'ca')
            'ca'     => '',      // path to the bot's certificate file to trust a self-signed cert
        ],
        // ['id' => 'cw', 'name' => 'Clanwar Server', 'host' => '203.0.113.10:8731', 'key' => '...'],
    ],

    // Roles for web users. Permissions:
    //   view      see players, clients, penalties, chat     view_ip   see IP addresses
    //   say       talk in the game chat                     notice    add notices (comments)
    //   warn      warn players                              kick      kick players
    //   tempban   temp ban (limited by max_tempban)         ban       permanent ban
    //   unban     lift bans                                 disable   disable single penalties
    //   group     change B3 groups (admin levels)           map       change the map
    //   audit     read the audit log                        users     manage web users
    //   '*'       everything
    // max_tempban: longest tempban for this role ('30m', '2h', '1d', '2w'); '' = no limit
    'roles' => [
        'viewer'      => ['label' => 'Viewer',       'perms' => ['view']],
        'moderator'   => ['label' => 'Moderator',    'perms' => ['view', 'say', 'notice', 'warn', 'kick', 'tempban'],
                          'max_tempban' => '1h'],
        'admin'       => ['label' => 'Admin',        'perms' => ['view', 'view_ip', 'say', 'notice', 'warn', 'kick',
                                                                 'tempban', 'map', 'audit'],
                          'max_tempban' => '1d'],
        'senioradmin' => ['label' => 'Senior Admin', 'perms' => ['view', 'view_ip', 'say', 'notice', 'warn', 'kick',
                                                                 'tempban', 'ban', 'unban', 'disable', 'group', 'map',
                                                                 'audit'],
                          'max_tempban' => ''],
        'superadmin'  => ['label' => 'Super Admin',  'perms' => ['*'], 'max_tempban' => ''],
    ],
];
