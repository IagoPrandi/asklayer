import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';

await mkdir('dist/expert-landing/assets', { recursive: true });
await build({ entryPoints: ['src/expert-landing/browser.ts'], outfile: 'dist/expert-landing/assets/landing.js',
  bundle: true, platform: 'browser', format: 'iife', target: 'es2022', minify: true, legalComments: 'none' });
await copyFile('src/expert-landing/landing.css', 'dist/expert-landing/assets/landing.css');
for (const logo of ['askhuman-wordmark.svg', 'askhuman-logo.svg']) await copyFile(`src/expert-landing/brand/${logo}`, `dist/expert-landing/assets/${logo}`);
