'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');

const directory = __dirname;
const routes = new Set(['/', '/jam-edit', '/jam-edit/', '/all-songs', '/all-songs/']);

function replaceOnce(source, before, after) {
  if (!source.includes(before) || source.indexOf(before) !== source.lastIndexOf(before)) {
    throw new Error('The portal template changed; update the local preview renderer.');
  }
  return source.replace(before, after);
}

async function page() {
  let html = (await fs.readFile(path.join(directory, 'portal.html'), 'utf8')).replace(/\r\n/g, '\n');
  const recommendations = await fs.readFile(path.join(directory, 'recommendations.js'), 'utf8');
  html = replaceOnce(html, '/*__RECOMMENDATIONS__*/', recommendations);
  html = replaceOnce(html, '{% if user %}', '');
  html = replaceOnce(html, '{{ user.id }}', 'preview-user');
  html = replaceOnce(html, "{{ user.roles | join: '|' | escape }}", '');
  html = replaceOnce(html, "{% if user.roles contains 'Administrators' %}true{% else %}false{% endif %}", 'true');
  html = replaceOnce(html, '{% else %}\n  <p><a href="/SignIn">Sign in</a> to access the jam organizer.</p>\n  {% endif %}', '');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Random Rockers local preview</title>
<style>
body { margin: 0; background: #f5f7f8; font-family: Arial, sans-serif; }
.preview-banner { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: .75rem; padding: .6rem; color: white; background: #193449; font-size: .9rem; }
.preview-banner button { padding: .35rem .65rem; cursor: pointer; }
.preview-header { padding: .35rem 1rem; background: #fff; border-bottom: 1px solid #d7e0e6; }
.preview-header .custom-container { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: .5rem; }
.preview-header .navbar-brand { min-width: 0; }
.preview-header .navbar-collapse ul { display: flex; align-items: center; gap: 1rem; list-style: none; margin: 0; padding: 0; }
.preview-header .navbar-collapse a { color: white; text-decoration: none; }
.preview-brand { display: inline-flex; align-items: center; gap: .65rem; color: #173c50; text-decoration: none; }
.preview-brand img { width: 3rem; height: 3rem; }
.preview-brand strong, .preview-brand small { display: block; }
.preview-brand strong { font-size: 1.25rem; line-height: 1.1; }
.preview-brand small { color: #526977; font-size: .65rem; font-weight: bold; letter-spacing: .12em; }
</style><script src="/__preview.js"></script></head><body>
<div class="preview-banner"><strong>LOCAL PREVIEW</strong><span>Sample data only. Changes stay in this browser; production is not connected.</span><button type="button" id="preview-reset">Reset sample data</button></div>
<div class="navbar preview-header" role="banner"><div class="custom-container"><div class="navbar-brand"><div class="xrm-attribute-value"><a class="preview-brand" href="/"><img src="/__brand.svg" alt=""><span><strong>Random Rockers</strong><small>JAM SESSIONS</small></span></a></div></div><div class="navbar-collapse"><nav><ul><li><a href="/">Home</a></li><li><a href="#">Preview user</a></li></ul></nav></div></div></div>
${html}
</body></html>`;
}

function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (req.method !== 'GET') {
        res.writeHead(405, { Allow: 'GET' });
        return res.end();
      }
      let body, type;
      if (routes.has(url.pathname)) {
        body = await page();
        type = 'text/html; charset=utf-8';
      } else if (url.pathname === '/__preview.js') {
        body = await fs.readFile(path.join(directory, 'preview-data.js'), 'utf8');
        type = 'text/javascript; charset=utf-8';
      } else if (url.pathname === '/__brand.svg') {
        body = await fs.readFile(path.join(directory, 'brand.svg'), 'utf8');
        type = 'image/svg+xml';
      } else {
        res.writeHead(404);
        return res.end('Not found');
      }
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(body);
    } catch (error) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Local preview error: ' + error.message);
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || 4173);
  createServer().listen(port, '127.0.0.1', () => {
    console.log(`Local sample-data preview: http://127.0.0.1:${port}/`);
  });
}

module.exports = { createServer, page };
