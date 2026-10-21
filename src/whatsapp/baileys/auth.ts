import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

export function baileysAuthDirectory(env: NodeJS.ProcessEnv, workspace = process.cwd()) {
  const authDir = env.WHATSAPP_BAILEYS_AUTH_DIR?.trim() || resolve(homedir(), '.askhuman', 'whatsapp-baileys-dev');
  if (!isAbsolute(authDir)) throw new Error('WHATSAPP_BAILEYS_AUTH_DIR must be absolute');
  const within = relative(resolve(workspace), resolve(authDir));
  if (!within || (!within.startsWith(`..${sep}`) && within !== '..' && !isAbsolute(within)))
    throw new Error('WHATSAPP_BAILEYS_AUTH_DIR must stay outside the project');
  return resolve(authDir);
}

export function baileysTestConfig(env: NodeJS.ProcessEnv, workspace = process.cwd()) {
  const authDir = baileysAuthDirectory(env, workspace);
  const portText = env.WHATSAPP_BAILEYS_PORT ?? '3113';
  if (!/^\d{4,5}$/.test(portText) || Number(portText) < 1024 || Number(portText) > 65535)
    throw new Error('WHATSAPP_BAILEYS_PORT must be an integer from 1024 to 65535');
  return { authDir: resolve(authDir), port: Number(portText) };
}

/** Resolve existing ancestors before creating secrets, including Windows junctions. */
export async function checkAuthDirectory(authDir: string, workspace: string) {
  let ancestor = authDir;
  const missing: string[] = [];
  while (true) {
    try { ancestor = await realpath(ancestor); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = dirname(ancestor);
      if (parent === ancestor) throw new Error('BAILEYS_AUTH_DIRECTORY_UNRESOLVED', { cause: error });
      missing.unshift(relative(parent, ancestor)); ancestor = parent;
    }
  }
  const resolved = resolve(ancestor, ...missing);
  baileysAuthDirectory({ WHATSAPP_BAILEYS_AUTH_DIR: resolved }, await realpath(workspace));
  return resolved;
}
