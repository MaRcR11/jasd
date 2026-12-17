'use strict';

const PROXY_RE = /^(https?|socks4a?|socks5h?):\/\/\S+$/i;

function isValidProxy(value) {
  return typeof value === 'string' && PROXY_RE.test(value);
}

// Hides credentials in a proxy URL before it is written to the log.
function redactProxy(value) {
  if (!isValidProxy(value)) return value;
  return value.replace(/^([a-z0-9]+:\/\/)[^@/]+@/i, '$1***@');
}

module.exports = { isValidProxy, redactProxy };
