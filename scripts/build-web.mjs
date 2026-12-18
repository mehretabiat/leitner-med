// Builds www/vendor (import/export libraries) and copies the Persian font. Run: node scripts/build-web.mjs
import { build } from 'esbuild';
import { mkdirSync, copyFileSync } from 'node:fs';
mkdirSync('www/vendor', { recursive: true });
mkdirSync('www/fonts', { recursive: true });
await build({
  entryPoints: ['scripts/vendor-entry.js'], bundle: true, format: 'esm', minify: true,
  outfile: 'www/vendor/vendor.mjs', target: 'chrome80', platform: 'browser',
  define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
  external: ['canvas', 'fs', 'path', 'url'], logLevel: 'warning',
});
copyFileSync('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs', 'www/vendor/pdf.worker.min.mjs');
copyFileSync('node_modules/vazirmatn/fonts/webfonts/Vazirmatn[wght].woff2', 'www/fonts/Vazirmatn.woff2');
copyFileSync('node_modules/vazirmatn/OFL.txt', 'www/fonts/OFL.txt');
console.log('web assets ready');
