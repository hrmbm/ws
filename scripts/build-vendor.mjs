import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function createHtml2CanvasSubpixelPatchPlugin() {
  return {
    name: 'patch-html2canvas-subpixel-createpattern',
    setup(pluginBuild) {
      pluginBuild.onLoad({ filter: /html2canvas(?:\.esm|\.cjs)?\.js$/ }, async args => {
        let code = await fs.promises.readFile(args.path, 'utf8');
        let patchHits = 0;

        // 1. Guard URL background-image createPattern against 0-dimension images/ratios.
        const urlRe = /if\s*\(\s*image\s*\)\s*\{\s*_c\s*=\s*calculateBackgroundRendering\(container,\s*index,\s*\[\s*image\.width,\s*image\.height,\s*image\.width\s*\/\s*image\.height\s*\]\),\s*path\s*=\s*_c\[0\],\s*x\s*=\s*_c\[1\],\s*y\s*=\s*_c\[2\],\s*width\s*=\s*_c\[3\],\s*height\s*=\s*_c\[4\];\s*pattern\s*=\s*this_1\.ctx\.createPattern\(this_1\.resizeImage\(image,\s*width,\s*height\),\s*'repeat'\);\s*this_1\.renderRepeat\(path,\s*pattern,\s*x,\s*y\);\s*\}/;
        if (urlRe.test(code)) {
          patchHits++;
          code = code.replace(urlRe, `if (image && image.width > 0 && image.height > 0) {
  _c = calculateBackgroundRendering(container, index, [
    image.width,
    image.height,
    image.width / image.height
  ]), path = _c[0], x = _c[1], y = _c[2], width = _c[3], height = _c[4];
  if (width > 0 && height > 0) {
    var resizedImg = this_1.resizeImage(image, Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)));
    if (resizedImg && resizedImg.width > 0 && resizedImg.height > 0) {
      pattern = this_1.ctx.createPattern(resizedImg, 'repeat');
      if (pattern) this_1.renderRepeat(path, pattern, x, y);
    }
  }
}`);
        }

        // 2. Fix linear-gradient subpixel truncation (0 < width < 1 -> canvas.width === 0).
        const gradRe = /if\s*\(\s*isLinearGradient\(backgroundImage\)\s*\)\s*\{\s*_d\s*=\s*calculateBackgroundRendering\(container,\s*index,\s*\[null,\s*null,\s*null\]\),\s*path\s*=\s*_d\[0\],\s*x\s*=\s*_d\[1\],\s*y\s*=\s*_d\[2\],\s*width\s*=\s*_d\[3\],\s*height\s*=\s*_d\[4\];\s*_e\s*=\s*calculateGradientDirection\(backgroundImage\.angle,\s*width,\s*height\),\s*lineLength\s*=\s*_e\[0\],\s*x0\s*=\s*_e\[1\],\s*x1\s*=\s*_e\[2\],\s*y0\s*=\s*_e\[3\],\s*y1\s*=\s*_e\[4\];\s*canvas\s*=\s*document\.createElement\('canvas'\);\s*canvas\.width\s*=\s*width;\s*canvas\.height\s*=\s*height;\s*ctx\s*=\s*canvas\.getContext\('2d'\);\s*gradient_1\s*=\s*ctx\.createLinearGradient\(x0,\s*y0,\s*x1,\s*y1\);\s*processColorStops\(backgroundImage\.stops,\s*lineLength\)\.forEach\(function\s*\(colorStop\)\s*\{\s*return\s+gradient_1\.addColorStop\(colorStop\.stop,\s*asString\(colorStop\.color\)\);\s*\}\);\s*ctx\.fillStyle\s*=\s*gradient_1;\s*ctx\.fillRect\(0,\s*0,\s*width,\s*height\);\s*if\s*\(\s*width\s*>\s*0\s*&&\s*height\s*>\s*0\s*\)\s*\{\s*pattern\s*=\s*this_1\.ctx\.createPattern\(canvas,\s*'repeat'\);\s*this_1\.renderRepeat\(path,\s*pattern,\s*x,\s*y\);\s*\}\s*\}/;
        if (gradRe.test(code)) {
          patchHits++;
          code = code.replace(gradRe, `if (isLinearGradient(backgroundImage)) {
  _d = calculateBackgroundRendering(container, index, [null, null, null]), path = _d[0], x = _d[1], y = _d[2], width = _d[3], height = _d[4];
  if (width > 0 && height > 0) {
    _e = calculateGradientDirection(backgroundImage.angle, width, height), lineLength = _e[0], x0 = _e[1], x1 = _e[2], y0 = _e[3], y1 = _e[4];
    canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(width));
    canvas.height = Math.max(1, Math.ceil(height));
    ctx = canvas.getContext('2d');
    gradient_1 = ctx.createLinearGradient(x0, y0, x1, y1);
    processColorStops(backgroundImage.stops, lineLength).forEach(function (colorStop) {
      return gradient_1.addColorStop(colorStop.stop, asString(colorStop.color));
    });
    ctx.fillStyle = gradient_1;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (canvas.width > 0 && canvas.height > 0) {
      pattern = this_1.ctx.createPattern(canvas, 'repeat');
      if (pattern) this_1.renderRepeat(path, pattern, x, y);
    }
  }
}`);
        }

        if (patchHits !== 2) {
          throw new Error(`html2canvas subpixel patch expected 2 hits in ${args.path}, got ${patchHits}`);
        }
        return { contents: code, loader: 'js' };
      });
    }
  };
}

const targets = [
  {
    entryPoint: '@supabase/supabase-js',
    outfile: path.join(rootDir, 'assets', 'vendor', 'supabase-js.esm.js')
  },
  {
    entryPoint: 'html2canvas',
    outfile: path.join(rootDir, 'assets', 'vendor', 'html2canvas.esm.js'),
    plugins: [createHtml2CanvasSubpixelPatchPlugin()]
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
    plugins: target.plugins || [],
    outfile: target.outfile
  });
  const stat = fs.statSync(target.outfile);
  console.log(`Built ${path.relative(rootDir, target.outfile)} (${(stat.size / 1024).toFixed(1)} KB)`);
}
