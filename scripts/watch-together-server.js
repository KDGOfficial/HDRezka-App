#!/usr/bin/env node
/**
 * Standalone HDREZKA Watch Together Room Server.
 * Uses the exact same WatchTogetherHub as the desktop app, with zero external runtime deps.
 * Usage: node scripts/watch-together-server.js [port]
 */
const http = require('http');
const path = require('path');
const esbuild = require('esbuild');

const built = esbuild.buildSync({
  entryPoints: [path.resolve(__dirname, '../src/shared/watchTogetherHub.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false,
});

const mod = { exports: {} };
new Function('require', 'module', 'exports', built.outputFiles[0].text)(require, mod, mod.exports);
const { WatchTogetherHub } = mod.exports;

const port = Number(process.argv[2] || process.env.PORT || 48722);
const hub = new WatchTogetherHub();

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-WT-Participant, X-WT-Token');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
  if (req.method === 'GET' && reqUrl.pathname === '/api/ping') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, app: 'HDREZKA', watchTogether: true, standalone: true }));
    return;
  }

  if (hub.handleHttpRequest(req, res, reqUrl.pathname, reqUrl)) {
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: false, error: 'not_found' }));
});

server.listen(port, '0.0.0.0', () => {
  console.log(`[HDREZKA Watch Together] Server listening on http://0.0.0.0:${port}`);
});
