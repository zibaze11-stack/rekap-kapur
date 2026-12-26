const { Readable } = require('stream');
const server = require('../../server');
const handler = server.listeners('request')[0];
exports.handler = function (event) {
  return new Promise(function (resolve) {
    let url = event.path || '/';
    if (event.rawUrl) { try { const u = new URL(event.rawUrl); url = u.pathname + u.search; } catch (e) {} }
    url = url.replace('/.netlify/functions/api', '/api');
    const body = event.body ? Buffer.from(event.body, event.isBase64Encoded ? 'base64' : 'utf8') : Buffer.alloc(0);
    const req = Readable.from(body.length ? [body] : []);
    req.method = event.httpMethod; req.url = url; req.headers = {};
    Object.keys(event.headers || {}).forEach(function (k) { req.headers[k.toLowerCase()] = event.headers[k]; });
    const chunks = []; let status = 200; let headers = {};
    const res = {
      writeHead: function (kode, h) { status = kode; headers = h || {}; return this; },
      end: function (data) {
        if (data) chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(String(data)));
        resolve({ statusCode: status, headers: headers, body: Buffer.concat(chunks).toString('base64'), isBase64Encoded: true });
      }
    };
    handler(req, res);
  });
};
