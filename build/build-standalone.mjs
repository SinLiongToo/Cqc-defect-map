// Builds ONE self-contained, shareable HTML file: dist/CQC_Defect_Map_<version>.html
//
//   npm install      (once)
//   npm run build
//
// What goes in, and what's done to it:
//   - index.html markup + inline CSS  -> HTML comments stripped, whitespace
//     collapsed, CSS minified; Google Fonts links dropped (no outside
//     requests -- falls back to the system UI / monospace fonts).
//   - js/app.js                       -> minified with terser, then
//     obfuscated with javascript-obfuscator (renamed identifiers, strings
//     moved into an encoded array), inlined as <script id="appScript">.
//   - PapaParse + SheetJS             -> inlined (from node_modules, pinned to
//     the same versions the dev page loads from the CDN), so loading new
//     CSV/XLSX files also works with no internet.
// No README, comments, sample files or repository links are included.
//
// Obfuscation only makes the code hard to read -- anything a browser can
// run can, with effort, be read back. It deters casual copying; it isn't a
// lock.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { minify } from 'terser';
import JavaScriptObfuscator from 'javascript-obfuscator';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const read = (p) => readFileSync(p, 'utf8');

const html = read(join(root, 'index.html'));
const appSrc = read(join(root, 'js', 'app.js'));
const libs = [
  ['papaparse', read(require.resolve('papaparse/papaparse.min.js'))],
  ['xlsx', read(require.resolve('xlsx/dist/xlsx.full.min.js'))],
];

const version = (appSrc.match(/const APP_VERSION = '([^']+)'/) || [])[1] || 'dev';

// Text placed inside <script> must not contain "</script" (it would end the
// element early), and must not contain "<!--" followed later by "<script"
// (HTML's "script data escaped" states would then swallow our </script>).
function assertScriptSafe(name, code) {
  if (/<\/script/i.test(code)) throw new Error(`${name}: contains "</script" -- cannot inline safely`);
  if (/<!--/.test(code) && /<script/i.test(code)) throw new Error(`${name}: contains "<!--" and "<script" -- cannot inline safely`);
  return code;
}

function minifyCss(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{};,>])\s*/g, '$1')
    .replace(/;}/g, '}')
    .trim();
}

function minifyMarkup(markup) {
  return markup
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\s+/g, ' ')
    .replace(/>\s+</g, (m) => (m.includes('\n') ? '><' : '> <'))
    .trim();
}

// 1. Split the page into head / style / body around the pieces we replace.
const styleMatch = html.match(/<style id="appStyles">([\s\S]*?)<\/style>/);
if (!styleMatch) throw new Error('index.html: <style id="appStyles"> not found');
const bodyMatch = html.match(/<body>([\s\S]*)<\/body>/);
if (!bodyMatch) throw new Error('index.html: <body> not found');
const title = (html.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || 'CQC Defect Map';
// Match the quoted href as a whole: the inline SVG favicon contains '>'.
const icon = (html.match(/<link rel="icon" href="[^"]*"\s*\/?>/) || [])[0] || '';
if (!icon) console.warn('warning: favicon <link rel="icon"> not found in index.html');

// Body without its <script> tags (they're re-added inline below).
const bodyMarkup = minifyMarkup(bodyMatch[1].replace(/<script\b[\s\S]*?<\/script>/g, ''));
if (/<script/i.test(bodyMarkup)) throw new Error('body still contains a <script> after stripping');

// 2. Minify, then obfuscate, the app.
const terserOut = await minify(appSrc, {
  ecma: 2020,
  compress: { passes: 2 },
  mangle: true,
  format: { comments: false },
});
if (!terserOut.code) throw new Error('terser produced no output');
const obfuscated = JavaScriptObfuscator.obfuscate(terserOut.code, {
  compact: true,
  target: 'browser',
  identifierNamesGenerator: 'hexadecimal',
  renameGlobals: false,
  stringArray: true,
  stringArrayEncoding: ['base64'],
  stringArrayThreshold: 0.75,
  stringArrayRotate: true,
  stringArrayShuffle: true,
  splitStrings: false,
  // Off on purpose: these slow down rendering of thousands of dies and add
  // size for little extra protection.
  controlFlowFlattening: false,
  deadCodeInjection: false,
  selfDefending: false,
  debugProtection: false,
  disableConsoleOutput: false,
  transformObjectKeys: false,
  unicodeEscapeSequence: false,
}).getObfuscatedCode()
  // The generator prints string literals like '</script>' unescaped; "<\/" is
  // the same text inside a JS string, template or regex literal.
  .replace(/<\/(script)/gi, '<\\/$1');

// 3. Assemble.
const out = [
  '<!DOCTYPE html>',
  '<html lang="en" data-theme="dark">',
  '<head>',
  '<meta charset="UTF-8" />',
  '<meta name="viewport" content="width=device-width, initial-scale=1.0" />',
  '<meta name="author" content="Masa Tu" />',
  `<title>${title}</title>`,
  icon,
  `<style id="appStyles">${minifyCss(styleMatch[1])}</style>`,
  '</head>',
  '<body>',
  bodyMarkup,
  ...libs.map(([name, code]) => `<script data-lib="${name}">${assertScriptSafe(name, code)}</script>`),
  `<script id="appScript">${assertScriptSafe('app', obfuscated)}</script>`,
  '</body>',
  '</html>',
  '',
].join('\n');

const distDir = join(root, 'dist');
mkdirSync(distDir, { recursive: true });
const outPath = join(distDir, `CQC_Defect_Map_${version}.html`);
writeFileSync(outPath, out, 'utf8');
const kb = (n) => `${Math.round(n / 1024)} KB`;
console.log(`Built ${outPath}`);
console.log(`  total ${kb(Buffer.byteLength(out))} (app ${kb(obfuscated.length)}, libs ${kb(libs.reduce((n, [, c]) => n + c.length, 0))})`);
