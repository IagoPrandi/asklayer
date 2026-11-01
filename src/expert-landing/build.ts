import { build } from 'esbuild';
import { copyFile, mkdir, readdir } from 'node:fs/promises';

await mkdir('dist/expert-landing/assets', { recursive: true });
await build({ entryPoints: ['src/expert-landing/browser.ts'], outfile: 'dist/expert-landing/assets/landing.js',
  bundle: true, platform: 'browser', format: 'iife', target: 'es2022', minify: true, legalComments: 'none' });
await build({ entryPoints: ['src/expert-landing/language.ts'], outfile: 'dist/expert-landing/assets/language.js',
  bundle: true, platform: 'browser', format: 'iife', target: 'es2022', minify: true, legalComments: 'none' });
await build({ entryPoints: ['src/expert-landing/conversation.ts'], outfile: 'dist/expert-landing/assets/institutional.js',
  bundle: true, platform: 'browser', format: 'iife', target: 'es2022', minify: true, legalComments: 'none' });
await build({ entryPoints: ['src/expert-landing/mcp-waitlist.ts'], outfile: 'dist/expert-landing/assets/mcp-waitlist.js',
  bundle: true, platform: 'browser', format: 'iife', target: 'es2022', minify: true, legalComments: 'none' });
await copyFile('src/expert-landing/landing.css', 'dist/expert-landing/assets/landing.css');
await copyFile('src/expert-landing/institutional.css', 'dist/expert-landing/assets/institutional.css');
for (const logo of ['askhuman-monogram.svg', 'askhuman-wordmark.svg', 'askhuman-logo.svg']) await copyFile(`src/expert-landing/brand/${logo}`, `dist/expert-landing/assets/${logo}`);
for (const file of await readdir('src/expert-landing/artwork')) {
  if (file.endsWith('.avif') || file.endsWith('.webp')) await copyFile(`src/expert-landing/artwork/${file}`, `dist/expert-landing/assets/${file}`);
}
