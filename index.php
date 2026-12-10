<?php
declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';
security_headers();
try {
    $title = b3pyweb_config()['title'];
} catch (Throwable $e) {
    http_response_code(500);
    header('Content-Type: text/plain; charset=utf-8');
    exit('b3pyweb: ' . $e->getMessage());
}
$v = B3PYWEB_VERSION;
?><!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title><?= htmlspecialchars($title) ?></title>
<link rel="icon" href="assets/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="assets/app.css?v=<?= $v ?>">
</head>
<body>
<div id="app"><div class="boot">Loading …</div></div>
<script src="assets/app.js?v=<?= $v ?>"></script>
</body>
</html>
