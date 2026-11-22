import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';

const require = createRequire(`${process.cwd()}/package.json`);
const { Client } = require('pg');
let client;
try {
  const { values } = parseArgs({ options: { database: { type: 'string' }, roles: { type: 'string' } } });
  const roles = values.roles?.split(',');
  const url = process.env.RELEASE_INSPECTION_DATABASE_URL;
  if (!url || !values.database || !roles?.length || roles.some(role => !/^[a-z_][a-z0-9_]*$/.test(role))) {
    throw new Error('Informe --database, --roles e RELEASE_INSPECTION_DATABASE_URL.');
  }
  client = new Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  await client.connect();
  await client.query('BEGIN READ ONLY');
  const identity = await client.query('SELECT current_database() AS name');
  if (identity.rows[0].name !== values.database) throw new Error('Banco selecionado difere do confirmado.');
  const found = await client.query('SELECT rolname FROM pg_roles WHERE rolname = ANY($1::text[]) ORDER BY rolname', [roles]);
  if (found.rows.length !== new Set(roles).size) throw new Error('Um ou mais papéis não existem.');
  const migrations = await client.query('SELECT name FROM schema_migrations ORDER BY name');
  const grants = await client.query(`SELECT grantee, table_schema, table_name, privilege_type, is_grantable,
    NULL::text AS column_name FROM information_schema.role_table_grants WHERE grantee = ANY($1::text[])
    UNION ALL SELECT grantee, table_schema, table_name, privilege_type, is_grantable, column_name
    FROM information_schema.column_privileges WHERE grantee = ANY($1::text[])
    ORDER BY 1,2,3,4,6`, [roles]);
  const functions = await client.query(`SELECT grantee, specific_schema, routine_name, privilege_type, is_grantable
    FROM information_schema.role_routine_grants WHERE grantee = ANY($1::text[]) ORDER BY 1,2,3,4`, [roles]);
  await client.query('COMMIT');
  console.log(JSON.stringify({ database: values.database, inspectedAt: new Date().toISOString(), roles,
    migrations: migrations.rows.map(row => row.name), grants: grants.rows, routines: functions.rows,
    visibility: 'information_schema exposes grants visible to the connected role; inherited and PUBLIC privileges require separate review' }, null, 2));
} catch (error) {
  console.error(error.message?.startsWith('Informe') || error.message?.startsWith('Banco selecionado') || error.message?.startsWith('Um ou') ? error.message : 'Inspeção de banco falhou. Verifique conexão, permissões e ledger.');
  process.exitCode = 1;
} finally {
  if (client) await client.end().catch(() => {});
}
