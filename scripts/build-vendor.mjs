import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const targets = [
  {
    entryPoint: '@supabase/supabase-js',
    outfile: path.join(rootDir, 'assets', 'vendor', 'supabase-js.esm.js')
  },
  {
    entryPoint: 'html2canvas',
    outfile: path.join(rootDir, 'assets', 'vendor', 'html2canvas.esm.js')
  }
];

for (const target of targets) {
  fs.mkdirSync(path.dirname(target.outfile), { recursive: true });
  await build({
    entryPoints: [target.entryPoint],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['es2022'],
    minify: true,
    legalComments: 'none',
    mainFields: ['browser', 'module', 'main'],
    define: {
      'process.env.NODE_ENV': '"production"'
    },
    outfile: target.outfile
  });
  const stat = fs.statSync(target.outfile);
  console.log(`Built ${path.relative(rootDir, target.outfile)} (${(stat.size / 1024).toFixed(1)} KB)`);
}
