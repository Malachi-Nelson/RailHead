// Packs the whole game into ONE file, dist-preview/index.html: practice mode only, no server,
// no Telegram, no other files needed. It opens by double-click and works offline, which makes it
// handy for trying changes or showing the game to someone. Needs the dev dependencies (esbuild).
//   node tools/build-preview.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const web = (f) => path.join(ROOT, 'webapp', f);
const out = path.join(ROOT, 'dist-preview');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const js = buildSync({ entryPoints: [web('js/main.js')], bundle: true, format: 'iife', minify: true, write: false, legalComments: 'none', target: ['es2020'] })
  .outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = (fs.readFileSync(web('css/fonts.css'), 'utf8') + fs.readFileSync(web('css/app.css'), 'utf8')).replace(/<\/style/gi, '<\\/style');
const html = fs.readFileSync(web('index.html'), 'utf8');
const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('<script src="config.js">'));

fs.writeFileSync(path.join(out, 'index.html'), `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="theme-color" content="#1b2530">
<title>RailHead (practice preview)</title>
<style>
${css}
</style>
</head>
<body>${body}<script>window.RAILHEAD = { server: null };</script>
<script>
/* RailHead practice preview, built from the project's webapp/ folder by tools/build-preview.mjs.
   Includes three.js (c) three.js authors, MIT License. */
${js}
</script>
</body>
</html>
`);
console.log('dist-preview/index.html', (fs.statSync(path.join(out, 'index.html')).size / 1024).toFixed(0) + ' KB');
