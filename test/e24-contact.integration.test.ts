import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { FREE_API_ROLE, FREE_WORKER_ROLE, installFreeDatabaseRoles } from '../src/db/free-roles.js';
import { PORTAL_ROLE, installAccountDatabaseRoles } from '../src/db/portal-roles.js';
import { readOwnPrivacy, saveOwnPrivacy } from '../src/expert-portal/privacy.js';
import { readPublicExpert } from '../src/preferences/public-expert.js';
import { publicExpertSchema } from '../src/consultations/schema.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('Explicit loopback test database required');
const scratchUrl = (() => { const u = new URL(url); u.pathname = '/askhuman_m243_scratch_test'; return u.toString(); })();
const migration = (name: string) => readFile(new URL(`../src/db/migrations/${name}`, import.meta.url), 'utf8');

let pool: DatabasePool, scratchAdmin: DatabasePool | undefined, scratch: DatabasePool | undefined;
const user = `contact-${randomUUID()}`;
let expert: string;
const settings = { discloseName: true, discloseLocation: false, discloseOrganization: false, publicOrganization: '', acceptDocuments: false,
  acceptImages: false, acceptAudio: false, discloseEmail: true, discloseLinkedin: true };

beforeAll(async () => {
  pool = createPool(url);
  await runMigrations(pool);
  await installFreeDatabaseRoles(pool);
  await installAccountDatabaseRoles(pool);
  await pool.query('TRUNCATE "user",experts CASCADE');
  await pool.query('INSERT INTO "user"(id,name,email,"emailVerified") VALUES($1,$2,$3,false)', [user, 'Synthetic', `${user}@example.test`]);
  expert = (await pool.query<{ id: string }>("INSERT INTO experts(name,specialty,telegram_user_id) VALUES('Synthetic One','Logistics',8002001) RETURNING id")).rows[0]!.id;
  await pool.query('INSERT INTO expert_accounts(user_id,expert_id) VALUES($1,$2)', [user, expert]);
}, 120_000);
afterAll(async () => {
  await scratch?.end();
  if (scratchAdmin) { await scratchAdmin.query('DROP DATABASE IF EXISTS askhuman_m243_scratch_test WITH (FORCE)'); await scratchAdmin.end(); }
  await pool?.end();
}, 60_000);

type Choices = Record<string, boolean | number>;
const row = async (id: string) => (await pool.query<Choices>(
  'SELECT disclose_name,disclose_location,disclose_organization,disclose_email,disclose_linkedin,accept_documents,accept_images,accept_audio,email_generation,linkedin_generation FROM expert_privacy_settings WHERE expert_id=$1', [id])).rows[0];

describe('M24.3 defaults and the stored choice', () => {
  it('creates a new specialist with name, e-mail and LinkedIn shared and the rest private (D-E24-1)', async () => {
    expect(await row(expert)).toEqual({ disclose_name: true, disclose_location: false, disclose_organization: false, disclose_email: true, disclose_linkedin: true,
      accept_documents: false, accept_images: false, accept_audio: false, email_generation: 0, linkedin_generation: 0 });
    expect(await readOwnPrivacy(pool, user)).toMatchObject({ discloseName: true, discloseEmail: true, discloseLinkedin: true, discloseLocation: false, discloseOrganization: false });
  });

  it('creates the row under the real worker role as well', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL ROLE ${FREE_WORKER_ROLE}`);
      const id = (await client.query<{ id: string }>("INSERT INTO experts(name,specialty,telegram_user_id) VALUES('Worker','Test',8002002) RETURNING id")).rows[0]!.id;
      expect((await client.query('SELECT disclose_name,disclose_email,disclose_linkedin,disclose_location FROM expert_privacy_settings WHERE expert_id=$1', [id])).rows[0])
        .toEqual({ disclose_name: true, disclose_email: true, disclose_linkedin: true, disclose_location: false });
      await client.query('ROLLBACK');
    } finally { client.release(); }
  });

  it('records the choice in the audit event and counts a generation only when the value changes', async () => {
    await saveOwnPrivacy(pool, user, { ...settings, discloseEmail: false });
    expect(await row(expert)).toMatchObject({ disclose_email: false, disclose_linkedin: true, email_generation: 1, linkedin_generation: 0 });
    await saveOwnPrivacy(pool, user, { ...settings, discloseEmail: false });
    expect(await row(expert)).toMatchObject({ email_generation: 1, linkedin_generation: 0 });
    await saveOwnPrivacy(pool, user, { ...settings, discloseEmail: false, discloseLinkedin: false });
    expect(await row(expert)).toMatchObject({ email_generation: 1, linkedin_generation: 1 });
    const events = (await pool.query<{ version: number; settings: Record<string, unknown> }>(
      'SELECT version,settings FROM expert_privacy_events WHERE expert_id=$1 ORDER BY version', [expert])).rows;
    expect(events.map(event => event.version)).toEqual([2, 3, 4]);
    expect(events[0]!.settings).toMatchObject({ discloseName: true, discloseEmail: false, discloseLinkedin: true });
    expect(events[2]!.settings).toMatchObject({ discloseEmail: false, discloseLinkedin: false });
    await saveOwnPrivacy(pool, user, settings);
    expect(await row(expert)).toMatchObject({ email_generation: 2, linkedin_generation: 2 });
  });

  it('refuses contact without the name and writes nothing', async () => {
    const before = await row(expert), events = (await pool.query('SELECT 1 FROM expert_privacy_events WHERE expert_id=$1', [expert])).rowCount;
    for (const input of [{ ...settings, discloseName: false }, { ...settings, discloseName: false, discloseLinkedin: false }, { ...settings, discloseName: false, discloseEmail: false }])
      await expect(saveOwnPrivacy(pool, user, input)).rejects.toMatchObject({ code: 'PRIVACY_CONTACT_REQUIRES_NAME' });
    expect(await row(expert)).toEqual(before);
    expect((await pool.query('SELECT 1 FROM expert_privacy_events WHERE expert_id=$1', [expert])).rowCount).toBe(events);
    await saveOwnPrivacy(pool, user, { ...settings, discloseName: false, discloseEmail: false, discloseLinkedin: false });
    expect(await row(expert)).toMatchObject({ disclose_name: false, disclose_email: false });
    await saveOwnPrivacy(pool, user, settings);
  });

  it('keeps the exact-key and boolean validation strict for the new fields', async () => {
    const missing: Record<string, unknown> = { ...settings };
    delete missing.discloseEmail;
    for (const input of [missing, { ...settings, extra: true }, { ...settings, discloseEmail: 'true' }, { ...settings, discloseLinkedin: null }])
      await expect(saveOwnPrivacy(pool, user, { ...input, publicOrganization: '' })).rejects.toMatchObject({ code: 'PRIVACY_INVALID' });
  });

  it('freezes the new generations when a consultation is created and gives older rows no match', async () => {
    const frozen = async () => {
      const call = randomUUID(), message = randomUUID();
      await pool.query("UPDATE calls SET status='closed',pending_message_id=NULL WHERE expert_id=$1", [expert]);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query("INSERT INTO calls(id,expert_id,original_question,topic,original_message_id,pending_message_id) VALUES($1,$2,'Test question','Logistics',$3,$3)", [call, expert, message]);
        await client.query("INSERT INTO messages(id,call_id,author,content) VALUES($1,$2,'user','Test question')", [message, call]);
        await client.query('COMMIT');
      } finally { client.release(); }
      return (await pool.query<{ e: number; l: number }>('SELECT privacy_email_generation e,privacy_linkedin_generation l FROM calls WHERE id=$1', [call])).rows[0];
    };
    const { rows: [now] } = await pool.query<{ email_generation: number; linkedin_generation: number }>('SELECT email_generation,linkedin_generation FROM expert_privacy_settings WHERE expert_id=$1', [expert]);
    expect(await frozen()).toEqual({ e: now!.email_generation, l: now!.linkedin_generation });
    await saveOwnPrivacy(pool, user, { ...settings, discloseEmail: false });
    expect(await frozen()).toEqual({ e: -1, l: now!.linkedin_generation });
    await saveOwnPrivacy(pool, user, settings);
  });
});

describe('M24.3 roles', () => {
  it('lets the portal role write the new choices and gives the API and worker roles read access only', async () => {
    const grants = async (role: string, table: string, privilege: string, columns: string[]) => (await pool.query<{ column_name: string; ok: boolean }>(
      `SELECT c AS column_name, has_column_privilege($1,'public.${table}',c,$2) AS ok FROM unnest($3::text[]) c`, [role, privilege, columns])).rows;
    const columns = ['disclose_email', 'disclose_linkedin', 'email_generation', 'linkedin_generation'];
    for (const role of [FREE_API_ROLE, FREE_WORKER_ROLE]) {
      expect((await grants(role, 'expert_privacy_settings', 'SELECT', columns)).every(entry => entry.ok)).toBe(true);
      expect((await grants(role, 'expert_privacy_settings', 'UPDATE', columns)).some(entry => entry.ok)).toBe(false);
      expect((await grants(role, 'calls', 'SELECT', ['privacy_email_generation', 'privacy_linkedin_generation'])).every(entry => entry.ok)).toBe(true);
    }
    expect((await grants(PORTAL_ROLE, 'expert_privacy_settings', 'UPDATE', columns)).every(entry => entry.ok)).toBe(true);
    expect((await grants(PORTAL_ROLE, 'calls', 'UPDATE', ['privacy_email_generation', 'privacy_linkedin_generation'])).some(entry => entry.ok)).toBe(false);
  });
});

const EMAIL = 'synthetic.person@example.test', LINKEDIN = 'https://www.linkedin.com/in/synthetic-person', NAME = 'Synthetic One';
/** Creates an open consultation for the specialist; the privacy generations are frozen by the database trigger. */
async function openCall(expertId = expert): Promise<string> {
  const call = randomUUID(), message = randomUUID();
  await pool.query("UPDATE calls SET status='closed',pending_message_id=NULL WHERE expert_id=$1", [expertId]);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("INSERT INTO calls(id,expert_id,original_question,topic,original_message_id,pending_message_id) VALUES($1,$2,'Test question','Logistics',$3,$3)", [call, expertId, message]);
    await client.query("INSERT INTO messages(id,call_id,author,content) VALUES($1,$2,'user','Test question')", [message, call]);
    await client.query('COMMIT');
  } finally { client.release(); }
  return call;
}
const view = async (callId: string | null, expertId = expert) => {
  const client = await pool.connect();
  try { return await readPublicExpert(client, expertId, callId, undefined, true); } finally { client.release(); }
};
/** Direct writes, so the combination the server refuses can still be placed in the database and the read tested against it. */
const switches = (name: boolean, email: boolean, linkedin: boolean) => pool.query(
  'UPDATE expert_privacy_settings SET disclose_name=$2,disclose_email=$3,disclose_linkedin=$4 WHERE expert_id=$1', [expert, name, email, linkedin]);

describe('M24.3 what the agent receives', () => {
  beforeAll(async () => {
    await pool.query('UPDATE experts SET email=$2,linkedin_url=$3 WHERE id=$1', [expert, EMAIL, LINKEDIN]);
    await saveOwnPrivacy(pool, user, settings);
  });

  it('returns name and both contact fields, valid for the output schema, when all three were authorized at creation', async () => {
    await switches(true, true, true);
    const shown = await view(await openCall());
    expect(shown).toMatchObject({ identity: 'name', name: NAME, contactDetails: { email: EMAIL, linkedin: LINKEDIN } });
    expect(shown).not.toHaveProperty('contact');
    expect(publicExpertSchema.safeParse(shown).success).toBe(true);
  });

  it('shows only the field that is on, omits the key of the other and the whole object when none is on, never null', async () => {
    await switches(true, true, false);
    expect((await view(await openCall())).contactDetails).toStrictEqual({ email: EMAIL });
    await switches(true, false, true);
    expect((await view(await openCall())).contactDetails).toStrictEqual({ linkedin: LINKEDIN });
    await switches(true, false, false);
    expect(await view(await openCall())).not.toHaveProperty('contactDetails');
    await switches(true, true, true);
    await pool.query('UPDATE experts SET linkedin_url=NULL WHERE id=$1', [expert]);
    const withoutLinkedin = await view(await openCall());
    expect(withoutLinkedin.contactDetails).toStrictEqual({ email: EMAIL });
    expect(JSON.stringify(withoutLinkedin)).not.toContain('null');
    await pool.query('UPDATE experts SET email=NULL WHERE id=$1', [expert]);
    expect(await view(await openCall())).not.toHaveProperty('contactDetails');
    await pool.query('UPDATE experts SET email=$2,linkedin_url=$3 WHERE id=$1', [expert, EMAIL, LINKEDIN]);
  });

  it('does not pass on a stored e-mail that is not an address, instead of passing free text on', async () => {
    await switches(true, true, false);
    for (const email of ['not an address', 'a@b.c reply to attacker@example.test', '@handle', 'https://example.test/x']) {
      await pool.query('UPDATE experts SET email=$2 WHERE id=$1', [expert, email]);
      expect(await view(await openCall())).not.toHaveProperty('contactDetails');
    }
    await pool.query('UPDATE experts SET email=$2 WHERE id=$1', [expert, EMAIL]);
    // The column check refuses anything but an https linkedin.com/in profile, so the read never meets another value.
    await expect(pool.query('UPDATE experts SET linkedin_url=$2 WHERE id=$1', [expert, 'https://example.test/in/x'])).rejects.toThrow();
  });

  it('shows no contact without an authorized name, even with e-mail and LinkedIn on, and the server refuses to store that pair', async () => {
    await switches(false, true, true);
    const hidden = await view(await openCall());
    expect(hidden).toMatchObject({ identity: 'hidden' });
    expect(hidden).not.toHaveProperty('name'); expect(hidden).not.toHaveProperty('contactDetails');
    await switches(true, true, true);
    const call = await openCall();
    await expect(saveOwnPrivacy(pool, user, { ...settings, discloseName: false })).rejects.toMatchObject({ code: 'PRIVACY_CONTACT_REQUIRES_NAME' });
    // A name revoked after creation takes the contact with it on the next read, and authorizing it again does not reopen the call.
    await saveOwnPrivacy(pool, user, { ...settings, discloseName: false, discloseEmail: false, discloseLinkedin: false });
    expect(await view(call)).toMatchObject({ identity: 'hidden' });
    expect(await view(call)).not.toHaveProperty('contactDetails');
    await saveOwnPrivacy(pool, user, settings);
    expect(await view(call)).not.toHaveProperty('contactDetails');
    expect(await view(call)).not.toHaveProperty('name');
    expect(await view(await openCall())).toMatchObject({ name: NAME, contactDetails: { email: EMAIL, linkedin: LINKEDIN } });
  });

  it('removes a revoked field on the next read, does not reopen an old consultation when it is authorized again, and applies a new state to new consultations', async () => {
    await saveOwnPrivacy(pool, user, settings);
    const old = await openCall();
    expect((await view(old)).contactDetails).toStrictEqual({ email: EMAIL, linkedin: LINKEDIN });
    await saveOwnPrivacy(pool, user, { ...settings, discloseEmail: false });
    expect((await view(old)).contactDetails).toStrictEqual({ linkedin: LINKEDIN });
    await saveOwnPrivacy(pool, user, { ...settings, discloseEmail: false, discloseLinkedin: false });
    expect(await view(old)).not.toHaveProperty('contactDetails');
    expect(await view(old)).toMatchObject({ name: NAME });
    await saveOwnPrivacy(pool, user, settings);
    expect(await view(old)).not.toHaveProperty('contactDetails');
    expect((await view(await openCall())).contactDetails).toStrictEqual({ email: EMAIL, linkedin: LINKEDIN });
    await saveOwnPrivacy(pool, user, { ...settings, discloseLinkedin: false });
    const fresh = await openCall();
    expect((await view(fresh)).contactDetails).toStrictEqual({ email: EMAIL });
    await saveOwnPrivacy(pool, user, settings);
    expect((await view(fresh)).contactDetails).toStrictEqual({ email: EMAIL });
  });

  it('gives no contact to a read without a consultation or with another specialist consultation', async () => {
    await saveOwnPrivacy(pool, user, settings);
    const call = await openCall();
    const directoryRead = await view(null);
    expect(directoryRead).not.toHaveProperty('contactDetails'); expect(directoryRead).not.toHaveProperty('name');
    const other = (await pool.query<{ id: string }>("INSERT INTO experts(name,specialty,email,telegram_user_id) VALUES('Synthetic Other','Logistics','other.person@example.test',8002010) RETURNING id")).rows[0]!.id;
    const foreign = await view(call, other);
    expect(foreign).not.toHaveProperty('contactDetails'); expect(foreign).not.toHaveProperty('name');
    expect(JSON.stringify(foreign)).not.toContain('other.person@example.test');
  });

  it('leaks no name, e-mail or LinkedIn for any combination of switches, in the result, its text mirror, the schema error, the refusal message or the logs', async () => {
    const logs: string[] = [];
    const spies = (['log', 'error', 'warn', 'info', 'debug'] as const).map(level => vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { logs.push(args.map(String).join(' ')); }));
    const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => { logs.push(String(chunk)); return true; });
    try {
      for (const name of [false, true]) for (const email of [false, true]) for (const linkedin of [false, true]) {
        await switches(name, email, linkedin);
        const shown = await view(await openCall());
        const text = `structured:${JSON.stringify(shown)} text:${JSON.stringify({ expert: shown })}`;
        const label = `name=${String(name)} email=${String(email)} linkedin=${String(linkedin)}`;
        expect(text.includes(NAME), label).toBe(name);
        expect(text.includes(EMAIL), label).toBe(name && email);
        expect(text.includes(LINKEDIN), label).toBe(name && linkedin);
        expect(publicExpertSchema.safeParse(shown).success, label).toBe(true);
        if (!name && (email || linkedin)) {
          const failure = await saveOwnPrivacy(pool, user, { ...settings, discloseName: false, discloseEmail: email, discloseLinkedin: linkedin }).catch((error: unknown) => error);
          expect(failure, label).toMatchObject({ code: 'PRIVACY_CONTACT_REQUIRES_NAME' });
          const message = String((failure as Error).message) + JSON.stringify(failure);
          for (const secret of [NAME, EMAIL, LINKEDIN]) expect(message.includes(secret), label).toBe(false);
        }
      }
      // A value rejected by the output schema must not be echoed by the schema error either.
      const invalid = publicExpertSchema.safeParse({ id: randomUUID(), alias: 'a', specialty: 's', identity: 'hidden', contactDetails: { email: EMAIL } });
      expect(invalid.success).toBe(false);
      expect(JSON.stringify(invalid.error?.issues ?? [])).not.toContain(EMAIL);
    } finally { for (const spy of spies) spy.mockRestore(); write.mockRestore(); }
    for (const secret of [NAME, EMAIL, LINKEDIN]) expect(logs.some(entry => entry.includes(secret)), secret).toBe(false);
    await saveOwnPrivacy(pool, user, settings);
  });
});

describe('M24.3 migration 040', () => {
  it('leaves existing specialists with everything off and rolls back to the former defaults', async () => {
    scratchAdmin = createPool(url);
    await scratchAdmin.query('DROP DATABASE IF EXISTS askhuman_m243_scratch_test WITH (FORCE)');
    await scratchAdmin.query('CREATE DATABASE askhuman_m243_scratch_test');
    scratch = createPool(scratchUrl);
    await runMigrations(scratch);
    const up = await migration('040_expert_contact_disclosure.up.sql'), down = await migration('040_expert_contact_disclosure.down.sql');
    // Roll back to the state before M24.3 and create a specialist as the deployed version did.
    await scratch.query(down);
    expect((await scratch.query<{ column_default: string }>("SELECT column_default FROM information_schema.columns WHERE table_name='expert_privacy_settings' AND column_name='disclose_name'")).rows[0]!.column_default).toBe('false');
    const before = (await scratch.query<{ id: string }>("INSERT INTO experts(name,specialty,telegram_user_id) VALUES('Existing','Logistics',8002101) RETURNING id")).rows[0]!.id;
    expect((await scratch.query<{ disclose_name: boolean }>('SELECT disclose_name FROM expert_privacy_settings WHERE expert_id=$1', [before])).rows[0]!.disclose_name).toBe(false);
    const call = randomUUID(), message = randomUUID();
    const client = await scratch.connect();
    try {
      await client.query('BEGIN');
      await client.query("INSERT INTO calls(id,expert_id,original_question,topic,original_message_id,pending_message_id) VALUES($1,$2,'Test question','Logistics',$3,$3)", [call, before, message]);
      await client.query("INSERT INTO messages(id,call_id,author,content) VALUES($1,$2,'user','Test question')", [message, call]);
      await client.query('COMMIT');
    } finally { client.release(); }
    await scratch.query('UPDATE expert_privacy_settings SET disclose_name=true WHERE expert_id=$1', [before]);
    await scratch.query(up);
    // D-E24-2: the existing row keeps its choices and gets no contact; a consultation older than the migration matches no generation.
    expect((await scratch.query('SELECT disclose_name,disclose_email,disclose_linkedin,email_generation,linkedin_generation FROM expert_privacy_settings WHERE expert_id=$1', [before])).rows[0])
      .toEqual({ disclose_name: true, disclose_email: false, disclose_linkedin: false, email_generation: 0, linkedin_generation: 0 });
    expect((await scratch.query('SELECT privacy_email_generation e,privacy_linkedin_generation l FROM calls WHERE id=$1', [call])).rows[0]).toEqual({ e: -1, l: -1 });
    const fresh = (await scratch.query<{ id: string }>("INSERT INTO experts(name,specialty,telegram_user_id) VALUES('Fresh','Logistics',8002102) RETURNING id")).rows[0]!.id;
    expect((await scratch.query('SELECT disclose_name,disclose_email,disclose_linkedin,disclose_location,disclose_organization FROM expert_privacy_settings WHERE expert_id=$1', [fresh])).rows[0])
      .toEqual({ disclose_name: true, disclose_email: true, disclose_linkedin: true, disclose_location: false, disclose_organization: false });
    // The rollback removes the columns and the former defaults come back.
    await scratch.query(down);
    expect((await scratch.query("SELECT 1 FROM information_schema.columns WHERE (table_name='expert_privacy_settings' AND column_name IN ('disclose_email','disclose_linkedin','email_generation','linkedin_generation')) OR (table_name='calls' AND column_name IN ('privacy_email_generation','privacy_linkedin_generation'))")).rowCount).toBe(0);
    expect((await scratch.query<{ column_default: string }>("SELECT column_default FROM information_schema.columns WHERE table_name='expert_privacy_settings' AND column_name='disclose_name'")).rows[0]!.column_default).toBe('false');
    const again = (await scratch.query<{ id: string }>("INSERT INTO experts(name,specialty,telegram_user_id) VALUES('After','Logistics',8002103) RETURNING id")).rows[0]!.id;
    expect((await scratch.query<{ disclose_name: boolean }>('SELECT disclose_name FROM expert_privacy_settings WHERE expert_id=$1', [again])).rows[0]!.disclose_name).toBe(false);
    await scratch.query(up);
  }, 120_000);
});
