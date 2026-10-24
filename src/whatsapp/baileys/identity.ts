import { randomUUID } from 'node:crypto';
import { open, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DatabaseClient } from '../../db/pool.js';
import type { ChannelAddress } from '../../channels/transport.js';

/** Only the device suffix is normalized. PN and LID are never inferred from each other. */
export function individualJid(value: string): string {
  const match = /^([0-9]+)(?::[0-9]+)?@(s\.whatsapp\.net|lid)$/.exec(value);
  if (!match || value.length > 256) throw new Error('BAILEYS_INDIVIDUAL_JID_REQUIRED');
  return `${match[1]}@${match[2]}`;
}

export interface BaileysAccount { namespace: string; accountJid: string }

export function validateAccount(binding: BaileysAccount): void {
  if (!/^baileys:[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(binding.namespace) ||
      individualJid(binding.accountJid) !== binding.accountJid) throw new Error('BAILEYS_ACCOUNT_BINDING_INVALID');
}

/** Invoke only while holding the session's exclusive process lock. Never replace this file on error. */
export async function pinBaileysAccount(authDir: string, authenticatedSelfJid: string): Promise<BaileysAccount> {
  const accountJid = individualJid(authenticatedSelfJid);
  const path = join(authDir, 'askhuman-account.json');
  let file;
  try { file = await open(path, 'wx', 0o600); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  if (file) {
    const binding = { namespace: `baileys:${randomUUID()}`, accountJid };
    try { await file.writeFile(JSON.stringify(binding), 'utf8'); await file.sync(); }
    finally { await file.close(); }
    return binding;
  }
  const binding = JSON.parse(await readFile(path, 'utf8')) as BaileysAccount;
  validateAccount(binding);
  if (binding.accountJid !== accountJid) throw new Error('BAILEYS_ACCOUNT_CHANGED');
  return binding;
}

/** Internal boundary: binding and self JID must come from the locked authenticated session, never HTTP/MCP. */
export async function bindBaileysAccount(client: DatabaseClient, binding: BaileysAccount, authenticatedSelfJid: string) {
  validateAccount(binding);
  if (binding.accountJid !== individualJid(authenticatedSelfJid)) throw new Error('BAILEYS_ACCOUNT_CHANGED');
  await client.query('INSERT INTO baileys_accounts(namespace,account_jid) VALUES($1,$2) ON CONFLICT DO NOTHING',
    [binding.namespace, binding.accountJid]);
  const row = (await client.query<{ account_jid: string }>('SELECT account_jid FROM baileys_accounts WHERE namespace=$1', [binding.namespace])).rows[0];
  if (row?.account_jid !== binding.accountJid) throw new Error('BAILEYS_ACCOUNT_CHANGED');
}

/** Input is the authenticated sender of a new individual session event. No phone/contact/profile lookup. */
export function baileysAddress(binding: BaileysAccount, authenticatedSelfJid: string, senderJid: string): ChannelAddress {
  validateAccount(binding);
  if (binding.accountJid !== individualJid(authenticatedSelfJid)) throw new Error('BAILEYS_ACCOUNT_CHANGED');
  return { channel: 'whatsapp', businessAccountId: binding.namespace, externalUserId: individualJid(senderJid) };
}
