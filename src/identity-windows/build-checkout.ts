import { build } from 'esbuild';

await build({
  entryPoints: ['src/identity-windows/checkout-browser.ts'],
  outfile: 'dist/identity-windows/checkout.js',
  bundle: true, platform: 'browser', format: 'iife', target: 'es2022',
  minify: true, legalComments: 'none',
});
