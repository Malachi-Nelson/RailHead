// Builds the copy of the game that GitHub Pages serves, into dist-pages/.
//   node tools/build-pages.mjs                 online play over public relays, no server (the default)
//   node tools/build-pages.mjs --practice      practice games only
//   node tools/build-pages.mjs --server=https://your-server.example.com
// The script and style sheet get a fingerprint in their file names, so a browser never mixes
// files from two different versions after an update. Needs the dev dependencies (esbuild).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const web = (f) => path.join(ROOT, 'webapp', f);
const out = path.join(ROOT, 'dist-pages');
const args = process.argv.slice(2);
const serverArg = args.find((a) => a.startsWith('--server='));
const server = serverArg ? serverArg.slice(9) : args.includes('--practice') ? null : 'relay';

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'assets'), { recursive: true });

// The game code: one file to start with, and the shootout (with the 3D library) in a second one
// that is fetched the first time a fight starts.
const result = await build({
  entryPoints: { app: web('js/main.js') },
  bundle: true, format: 'esm', splitting: true, minify: true, target: ['es2020'],
  outdir: path.join(out, 'assets'), entryNames: '[name]-[hash]', chunkNames: 'part-[hash]',
  legalComments: 'none', metafile: true,
  banner: { js: '/* RailHead. Includes three.js (c) 2010-2026 three.js authors, MIT License: see three.LICENSE.txt */' },
});
const entry = Object.entries(result.metafile.outputs).find(([, o]) => o.entryPoint && o.entryPoint.endsWith('js/main.js'))[0];
const entryFile = path.basename(entry);

const css = fs.readFileSync(web('css/fonts.css'), 'utf8') + fs.readFileSync(web('css/app.css'), 'utf8');
const cssFile = `app-${crypto.createHash('sha256').update(css).digest('hex').slice(0, 8).toUpperCase()}.css`;
fs.writeFileSync(path.join(out, 'assets', cssFile), css);
fs.copyFileSync(web('vendor/three.LICENSE.txt'), path.join(out, 'assets', 'three.LICENSE.txt'));

// Anything else the page loads by name at run time (the relay library, when it is there).
for (const f of ['vendor/mqtt.min.js', 'vendor/mqtt.LICENSE.txt']) {
  if (fs.existsSync(web(f))) { fs.mkdirSync(path.join(out, 'vendor'), { recursive: true }); fs.copyFileSync(web(f), path.join(out, f)); }
}

let html = fs.readFileSync(web('index.html'), 'utf8');
const swap = (from, to) => { if (!html.includes(from)) throw new Error('index.html no longer contains: ' + from); html = html.replace(from, to); };
swap('  <link rel="stylesheet" href="css/fonts.css">\n', '');
swap('<link rel="stylesheet" href="css/app.css">', `<link rel="stylesheet" href="assets/${cssFile}">`);
swap('<script src="config.js"></script>', `<script>window.RAILHEAD = ${JSON.stringify({ server })};</script>`);
swap('<script type="module" src="js/main.js"></script>', `<script type="module" src="assets/${entryFile}"></script>`);
fs.writeFileSync(path.join(out, 'index.html'), html);
fs.writeFileSync(path.join(out, '.nojekyll'), '');

const kb = (f) => (fs.statSync(f).size / 1024).toFixed(0) + ' KB';
for (const f of fs.readdirSync(path.join(out, 'assets')).sort()) console.log('assets/' + f, kb(path.join(out, 'assets', f)));
console.log('index.html', kb(path.join(out, 'index.html')), '  server:', JSON.stringify(server));
