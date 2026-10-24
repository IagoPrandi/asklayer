import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createPool } from '../src/db/pool.js';
import { WhatsAppOperations } from '../src/whatsapp/operations.js';
import { checkAuthDirectory, hasBaileysPairedCredentials } from '../src/whatsapp/baileys/auth.js';
import { validateAccount, type BaileysAccount } from '../src/whatsapp/baileys/identity.js';

// No socket, migration, send, financial action or automatic production selection.
try {
  const url = process.env.WHATSAPP_OPERATIONS_DATABASE_URL?.trim();
  const path = process.env.WHATSAPP_BAILEYS_AUTH_DIR?.trim();
  if (!url || !path) throw new Error('BAILEYS_OPERATIONS_EXPLICIT_ENVIRONMENT_REQUIRED');
  const [command,...args] = process.argv.slice(2);
  if (!['status','pause','resume','prune'].includes(command ?? '')) throw new Error('BAILEYS_OPERATIONS_COMMAND_INVALID');
  if (command !== 'status' && !args.includes('--apply')) throw new Error('BAILEYS_OPERATIONS_APPLY_REQUIRED');
  const directory = await checkAuthDirectory(path,process.cwd());
  const account = JSON.parse(await readFile(resolve(directory,'askhuman-account.json'),'utf8')) as BaileysAccount;
  validateAccount(account);
  const pool = createPool(url);
  try {
    const binding = await pool.query('SELECT 1 FROM baileys_accounts WHERE namespace=$1 AND account_jid=$2',[account.namespace,account.accountJid]);
    if (!binding.rowCount) throw new Error('BAILEYS_ACCOUNT_CHANGED');
    const operations = new WhatsAppOperations(pool,account);
    const credentials=JSON.parse(await readFile(resolve(directory,'creds.json'),'utf8')) as Parameters<typeof hasBaileysPairedCredentials>[0];
    let sessionOwnerAlive=false;
    try {
      const lock=await stat(resolve(directory,'askhuman-session.lock'));
      if (!lock.isFile()) throw new Error('BAILEYS_SESSION_LOCK_INVALID');
      const owner=Number(await readFile(resolve(directory,'askhuman-session.lock'),'utf8'));
      if (!Number.isSafeInteger(owner)||owner<1) throw new Error('BAILEYS_SESSION_LOCK_INVALID');
      try {process.kill(owner,0);sessionOwnerAlive=true;}
      catch(error) {if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;}
    } catch(error) {if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;}
    const result = command === 'status' ? await operations.status() : command === 'prune'
      ? await operations.prune(new Date(args.find(arg=>arg.startsWith('--before='))?.slice('--before='.length) ?? ''))
      : await operations.admission(command === 'resume');
    console.log(JSON.stringify({...result,session:{pairedCredentials:hasBaileysPairedCredentials(credentials),accountBindingMatches:true,sessionOwnerAlive,connectionVerified:false}}));
  } finally { await pool.end(); }
} catch (error) {
  console.error(error instanceof Error && /^BAILEYS_[A-Z_]+$/.test(error.message) ? error.message:'BAILEYS_OPERATIONS_FAILED');
  process.exitCode=1;
}
