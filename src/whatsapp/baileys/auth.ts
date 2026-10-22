import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { proto, type AuthenticationCreds } from '@whiskeysockets/baileys';
import { individualJid } from './identity.js';

/** rc14 QR pairing saves me/account; registered is set only by the code-pairing notification.
 * This is a local readiness check; the live server handshake and pinned account remain mandatory.
 */
export function hasBaileysPairedCredentials(creds: Pick<AuthenticationCreds, 'me' | 'account'>): boolean {
  try {
    individualJid(creds.me?.id ?? '');
    if (!creds.account) return false;
    // Protobuf's toJSON persists these bytes as base64; use its matching decoder on restoration.
    const account = proto.ADVSignedDeviceIdentity.fromObject(creds.account);
    return [account.details, account.accountSignatureKey, account.accountSignature, account.deviceSignature]
      .every(value => value instanceof Uint8Array && value.length > 0);
  } catch { return false; }
}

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
