<?php
declare(strict_types=1);

/**
 * Talks to the webapi plugin of one b3py bot. Every request is signed with HMAC-SHA256;
 * the key itself is never sent. Runs on the web server only - the browser never sees it.
 */
final class B3Client
{
    public function __construct(private array $server)
    {
    }

    /** @return array{0:int,1:array} HTTP status and decoded JSON */
    public function request(string $method, string $path, array $query = [], ?array $body = null): array
    {
        $method = strtoupper($method);
        $target = '/api/v1' . $path;
        $query = array_filter($query, static fn($v) => $v !== null && $v !== '');
        if ($query) {
            $target .= '?' . http_build_query($query, '', '&', PHP_QUERY_RFC3986);
        }
        $data = $body === null ? '' : json_encode($body, JSON_UNESCAPED_UNICODE);
        $ts = (string)time();
        $nonce = bin2hex(random_bytes(16));
        $msg = implode("\n", [$method, $target, $ts, $nonce, hash('sha256', $data)]);
        $sig = hash_hmac('sha256', $msg, (string)$this->server['key']);

        $scheme = $this->server['tls'] ? 'https' : 'http';
        $url = $scheme . '://' . $this->server['host'] . $target;
        $headers = [
            'X-B3-Time: ' . $ts,
            'X-B3-Nonce: ' . $nonce,
            'X-B3-Signature: ' . $sig,
            'Content-Type: application/json',
            'Expect:',
        ];
        $ch = curl_init($url);
        $opts = [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_CONNECTTIMEOUT => 4,
            CURLOPT_TIMEOUT => 10,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
        ];
        if ($data !== '') {
            $opts[CURLOPT_POSTFIELDS] = $data;
        }
        if ($this->server['tls']) {
            $opts[CURLOPT_SSL_VERIFYPEER] = (bool)$this->server['verify'];
            $opts[CURLOPT_SSL_VERIFYHOST] = $this->server['verify'] ? 2 : 0;
            if (!empty($this->server['ca'])) {
                $opts[CURLOPT_CAINFO] = $this->server['ca'];
            }
        }
        curl_setopt_array($ch, $opts);
        $raw = curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $err = curl_error($ch);
        curl_close($ch);
        if ($raw === false || $status === 0) {
            return [502, ['ok' => false, 'error' => 'bot not reachable: ' . ($err ?: 'no answer')]];
        }
        $json = json_decode((string)$raw, true);
        if (!is_array($json)) {
            return [502, ['ok' => false, 'error' => 'invalid answer from the bot']];
        }
        return [$status, $json];
    }
}
