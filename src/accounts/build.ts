import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/** Bundles the sign-in, consent, /app, /expert and /admin scripts (and the language picker alone, for the pages with no other script) and copies the stylesheet that the portal serves under /portal-assets. */
export async function buildAccountAssets(outDirectory = 'dist/accounts/assets'): Promise<void> {
  const source = (name: string) => fileURLToPath(new URL(name, import.meta.url));
  await mkdir(outDirectory, { recursive: true });
  for (const [entry, file] of [['browser.ts', 'sign-in.js'], ['consent-browser.ts', 'consent.js'], ['app-browser.ts', 'app.js'], ['../expert-portal/browser.ts', 'expert.js'], ['../admin/browser.ts', 'admin.js'], ['language-picker.ts', 'language.js']] as const) {
    await build({ entryPoints: [source(entry)], outfile: `${outDirectory}/${file}`,
      bundle: true, platform: 'browser', format: 'iife', target: 'es2022', minify: true, legalComments: 'none', logLevel: 'warning' });
  }
  await copyFile(source('accounts.css'), `${outDirectory}/accounts.css`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await buildAccountAssets();
