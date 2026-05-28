const esbuild = require('esbuild');
const path = require('path');

esbuild.build({
  entryPoints: [path.join(__dirname, 'renderer', 'cm6-entry.js')],
  outfile: path.join(__dirname, 'renderer', 'cm6.bundle.js'),
  bundle: true,
  format: 'iife',
  globalName: 'CM6',
  target: ['es2020'],
  minify: true,
  sourcemap: false,
  logLevel: 'info'
}).catch(() => process.exit(1));
