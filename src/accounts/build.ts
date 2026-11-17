import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/** Bundles the sign-in script and copies the stylesheet that the portal serves under /portal-assets. */
export async function buildAccountAssets(outDirectory = 'dist/accounts/assets'): Promise<void> {
  const source = (name: string) => fileURLToPath(new URL(name, import.meta.url));
  await mkdir(outDirectory, { recursive: true });
  await build({ entryPoints: [source('browser.ts')], outfile: `${outDirectory}/sign-in.js`,
    bundle: true, platform: 'browser', format: 'iife', target: 'es2022', minify: true, legalComments: 'none', logLevel: 'warning' });
  await copyFile(source('accounts.css'), `${outDirectory}/accounts.css`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await buildAccountAssets();
