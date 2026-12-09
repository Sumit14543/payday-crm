const MAX_DRAIN_BYTES = 25 * 1024 * 1024;

/**
 * Consumes unread request body bytes before sending an early error response
 * (400/410/429) so reverse proxies (Apache/LiteSpeed) do not convert early
 * responses on streaming multipart uploads into 502 Bad Gateway.
 */
function drainRequest(req, timeoutMs = 20000) {
  if (!req || req.readableEnded || req.complete) return Promise.resolve();
  if (!['POST', 'PUT', 'PATCH'].includes(String(req.method || '').toUpperCase())) return Promise.resolve();

  return new Promise((resolve) => {
    let settled = false;
    let bytes = 0;

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (typeof req.off === 'function') {
        req.off('data', onData);
        req.off('end', finish);
        req.off('close', finish);
        req.off('error', finish);
      } else {
        req.removeListener('data', onData);
        req.removeListener('end', finish);
        req.removeListener('close', finish);
        req.removeListener('error', finish);
      }
      resolve();
    };

    const onData = (chunk) => {
      bytes += chunk ? chunk.length : 0;
      if (bytes > MAX_DRAIN_BYTES) finish();
    };

    const timer = setTimeout(finish, timeoutMs);
    req.on('data', onData);
    req.on('end', finish);
    req.on('close', finish);
    req.on('error', finish);
    if (typeof req.resume === 'function') req.resume();
  });
}

module.exports = { drainRequest };
