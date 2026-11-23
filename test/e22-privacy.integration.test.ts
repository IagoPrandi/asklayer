import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { FREE_WORKER_ROLE, installFreeDatabaseRoles } from '../src/db/free-roles.js';
import { readOwnPrivacy, saveOwnPrivacy } from '../src/expert-portal/privacy.js';
import { readPublicExpert } from '../src/preferences/public-expert.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('Explicit loopback test database required');
let pool: DatabasePool;
const user = `privacy-${randomUUID()}`, other = `privacy-${randomUUID()}`;
let expert: string, otherExpert: string;
const settings = { discloseName: true, discloseLocation: false, discloseOrganization: false, publicOrganization: '', acceptDocuments: false, acceptImages: false, acceptAudio: false, discloseEmail: false, discloseLinkedin: false };
beforeAll(async () => {
  pool = createPool(url);
  await runMigrations(pool);
  await installFreeDatabaseRoles(pool);
  await pool.query('TRUNCATE "user",experts CASCADE');
  for (const id of [user, other]) await pool.query('INSERT INTO "user"(id,name,email,"emailVerified") VALUES($1,$2,$3,false)', [id, 'Synthetic', `${id}@example.test`]);
  expert = (await pool.query<{ id: string }>("INSERT INTO experts(name,specialty,telegram_user_id) VALUES('Synthetic One','Logistics',8001001) RETURNING id")).rows[0]!.id;
  otherExpert = (await pool.query<{ id: string }>("INSERT INTO experts(name,specialty,telegram_user_id) VALUES('Synthetic Two','Logistics',8001002) RETURNING id")).rows[0]!.id;
  await pool.query('INSERT INTO expert_accounts(user_id,expert_id) VALUES($1,$2),($3,$4)', [user,expert,other,otherExpert]);
}, 120_000);
afterAll(async () => { await pool?.end(); });

describe('specialist disclosure boundaries', () => {
  it('defaults new accounts to name and contact shared (D-E24-1) and scopes changes to the owner', async () => {
    expect(await readOwnPrivacy(pool,user)).toEqual({ discloseName:true, discloseLocation:false, discloseOrganization:false, publicOrganization:'', acceptDocuments:false, acceptImages:false, acceptAudio:false, discloseEmail:true, discloseLinkedin:true, version:1 });
    await saveOwnPrivacy(pool,user,settings);
    expect((await readOwnPrivacy(pool,user))).toMatchObject({ discloseName:true, discloseEmail:false, discloseLinkedin:false });
    expect((await readOwnPrivacy(pool,other))).toMatchObject({ discloseName:true, discloseEmail:true });
    expect((await pool.query('SELECT 1 FROM expert_privacy_events WHERE expert_id=$1 AND version=2', [expert])).rowCount).toBe(1);
    await expect(pool.query("UPDATE expert_privacy_events SET settings='{}' WHERE expert_id=$1", [expert])).rejects.toThrow(/append-only/);
  });
  it('keeps the call snapshot isolated and revokes it on later reads', async () => {
    const client = await pool.connect();
    const call = randomUUID(), message = randomUUID();
    try {
      await client.query('BEGIN');
      await client.query("INSERT INTO calls(id,expert_id,original_question,topic,original_message_id,pending_message_id) VALUES($1,$2,'Test question','Logistics',$3,$3)", [call,expert,message]);
      await client.query("INSERT INTO messages(id,call_id,author,content) VALUES($1,$2,'user','Test question')", [message,call]);
      await client.query('COMMIT');
      expect(await readPublicExpert(client,expert,call,undefined,true)).toMatchObject({ identity:'name', name:'Synthetic One' });
      expect(await readPublicExpert(client,expert,call,undefined,true)).not.toHaveProperty('contact');
      await saveOwnPrivacy(pool,user,{ ...settings, discloseName:false });
      expect(await readPublicExpert(client,expert,call,undefined,true)).toMatchObject({ identity:'hidden' });
      await saveOwnPrivacy(pool,user,settings);
      expect(await readPublicExpert(client,expert,call,undefined,true)).not.toHaveProperty('name');
    } finally { client.release(); }
  });
  it('shares only an explicitly authored organization and revokes the call snapshot when it changes', async () => {
    for (const invalid of ['private@example.test', '+55 11 99999-1234', 'https://example.test', 'hidden\u202etext'])
      await expect(saveOwnPrivacy(pool,user,{ ...settings, discloseOrganization:true, publicOrganization:invalid })).rejects.toThrow();
    await saveOwnPrivacy(pool,user,{ ...settings, discloseOrganization:true, publicOrganization:'Synthetic Cooperative' });
    await pool.query("UPDATE calls SET status='closed',pending_message_id=NULL WHERE expert_id=$1", [expert]);
    const client = await pool.connect(), call = randomUUID(), message = randomUUID();
    try {
      await client.query('BEGIN');
      await client.query("INSERT INTO calls(id,expert_id,original_question,topic,original_message_id,pending_message_id) VALUES($1,$2,'Test question','Logistics',$3,$3)", [call,expert,message]);
      await client.query("INSERT INTO messages(id,call_id,author,content) VALUES($1,$2,'user','Test question')", [message,call]);
      await client.query('COMMIT');
      expect(await readPublicExpert(client,expert,call,undefined,true)).toMatchObject({ organization:'Synthetic Cooperative' });
      await saveOwnPrivacy(pool,user,{ ...settings, discloseOrganization:true, publicOrganization:'Another Cooperative' });
      expect(await readPublicExpert(client,expert,call,undefined,true)).not.toHaveProperty('organization');
      expect(await readPublicExpert(client,otherExpert,call,undefined,true)).not.toHaveProperty('organization');
    } finally { client.release(); }
  });
  it('initializes and deletes a specialist under the real worker role', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL ROLE ${FREE_WORKER_ROLE}`);
      const id = (await client.query<{id:string}>("INSERT INTO experts(name,specialty,telegram_user_id) VALUES('Worker','Test',8001003) RETURNING id")).rows[0]!.id;
      expect((await client.query<{disclose_name:boolean}>('SELECT disclose_name FROM expert_privacy_settings WHERE expert_id=$1',[id])).rows[0]?.disclose_name).toBe(true);
      await client.query('DELETE FROM experts WHERE id=$1',[id]);
      expect((await client.query('SELECT 1 FROM expert_privacy_settings WHERE expert_id=$1',[id])).rowCount).toBe(0);
      await client.query('ROLLBACK');
    } finally { client.release(); }
  });
});
