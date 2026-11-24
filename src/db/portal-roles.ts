import type { DatabasePool } from './pool.js';

/** Runtime roles of the account portal functions and the operator CLI (PRD-21 §5.1, principle 3). */
export const PORTAL_ROLE = 'askhuman_portal';
export const ADMIN_WEB_ROLE = 'askhuman_admin_web';
export const ACCOUNT_OPERATOR_ROLE = 'askhuman_account_operator';
export type AccountRole = typeof PORTAL_ROLE | typeof ADMIN_WEB_ROLE | typeof ACCOUNT_OPERATOR_ROLE;

type Columns = '*' | readonly string[];
/** `usage` is for the sequence of a serial column (`<table>_id_seq`): without it an INSERT into the table fails. An identity column needs none. */
type TableAccess = { select?: Columns; insert?: Columns; update?: Columns; delete?: true; usage?: true };
type RoleGrants = Readonly<Record<string, TableAccess>>;

const allRows = { select: '*', insert: '*', update: '*', delete: true } as const;

/**
 * Single source for installation and startup verification, so the grants and the check cannot drift.
 * `user.role` is deliberately absent from every write list except the operator's: only the CLI changes it.
 * M21.4 added the self-service keys, the connected apps (consent deletion) and the activity list, each limited to the
 * columns it needs. M21.5 adds the specialist portal: the specialist's own columns, the participation and preference
 * events it records, the link challenge (the code is write-only, never read back) and the activity counts (no message text).
 * M21.6 gives `askhuman_admin_web` the review, audit, account-revocation and operation-count grants of /admin.
 */
export const ROLE_GRANTS: Readonly<Record<AccountRole, RoleGrants>> = {
  [PORTAL_ROLE]: {
    user: { select: '*', insert: ['id', 'name', 'email', 'emailVerified', 'image', 'createdAt', 'updatedAt'],
      update: ['name', 'image', 'emailVerified', 'updatedAt'] },
    session: allRows,
    account: allRows,
    verification: allRows,
    jwks: { select: '*', insert: '*' },
    // The OAuth provider seeds the MCP resource row at startup.
    oauthResource: { select: '*', insert: '*' },
    // OAuth provider (M21.3). Clients, links, consents and assertions are never deleted by the flows in use;
    // tokens are, because replay of a code or a refresh token revokes the whole family (RFC 9700 4.14).
    oauthClient: { select: '*', insert: '*', update: '*' },
    oauthClientResource: { select: '*', insert: '*' },
    oauthConsent: { select: '*', insert: '*', update: '*', delete: true },
    oauthClientAssertion: { select: '*', insert: '*' },
    oauthRefreshToken: allRows,
    oauthAccessToken: allRows,
    // Better Auth prunes expired buckets when it resets an existing bucket.
    rateLimit: allRows,
    // Deactivating the account is the only write to an owner row.
    public_owners: { select: '*', insert: ['domain_token', 'user_id'], update: ['disabled_at'] },
    // Self-service keys (M21.4.2): the digest is write-only (never read back), revocation is the only update.
    public_credentials: { select: ['id', 'owner_id', 'label', 'token_prefix', 'created_at', 'expires_at', 'revoked_at', 'last_used_at'],
      insert: ['owner_id', 'token_digest', 'expires_at', 'label', 'token_prefix'], update: ['revoked_at'] },
    // Activity (M21.4.3): the owner's own investigations, summarised; the dossier and the owner capability stay unread
    // except for the hash that scopes the list.
    investigations: { select: ['id', 'owner_hash', 'objective', 'state', 'created_at'] },
    // Specialist portal (M21.5.2). The profile and the free-mode and pause switches are the specialist's to change;
    // review_status and review_note are read-only here (the admin portal writes them in M21.6), and so are the
    // wallet, the alias and the identity settings, which the portal never reads.
    experts: {
      select: ['id', 'name', 'specialty', 'education', 'email', 'phone', 'linkedin_url', 'profile_updated_at', 'charges',
        'preferred_channel', 'review_status', 'review_note', 'self_paused_at', 'interaction_language'],
      update: ['name', 'specialty', 'education', 'email', 'phone', 'linkedin_url', 'profile_updated_at', 'charges',
        'preferences_updated_at', 'self_paused_at', 'interaction_language'],
    },
    // The destination of the identity is the specialist's own number (shown masked); only consent is writable.
    expert_channel_identities: {
      select: ['id', 'expert_id', 'channel', 'business_account_id', 'external_user_id', 'active', 'invitation_consent_at', 'consent_version'],
      update: ['invitation_consent_at', 'consent_version'],
    },
    expert_accounts: { select: ['id', 'user_id', 'expert_id'] },
    expert_review_events: { select: ['expert_id', 'kind', 'created_at'], insert: ['expert_id', 'kind', 'actor', 'from_status', 'to_status', 'note'] },
    // `code_hash` is write-only: the page shows the code once, at creation, and never reads it back.
    expert_web_link_challenges: { select: ['id', 'user_id', 'state', 'expires_at', 'attempts', 'outcome', 'conflict_code', 'created_at', 'resolved_at'],
      insert: ['user_id', 'code_hash', 'account_hint', 'interaction_language'], update: ['state', 'resolved_at'] },
    whatsapp_participation_events: { select: ['id', 'identity_id', 'kind', 'created_at'], insert: ['identity_id', 'kind', 'policy', 'origin'] },
    expert_preference_events: { insert: ['expert_id', 'setting', 'old_value', 'new_value', 'origin'] },
    expert_professional_profiles: { select: ['expert_id', 'draft', 'published', 'version', 'additional_information'], insert: ['expert_id'],
      update: ['draft', 'published', 'version', 'previewed_version', 'updated_at', 'additional_information'] },
    expert_privacy_settings: { select: '*', update: ['disclose_name', 'disclose_location', 'disclose_organization', 'public_organization', 'organization_generation', 'accept_documents', 'accept_images', 'accept_audio', 'name_generation', 'location_generation', 'disclose_email', 'disclose_linkedin', 'email_generation', 'linkedin_generation', 'version', 'updated_at'] },
    expert_privacy_events: { insert: ['expert_id', 'version', 'settings'] },
    professional_profile_events: { insert: ['expert_id', 'version', 'action', 'fields'], usage: true },
    // Activity counts: how many invitations and how many consultations the specialist answered, never their text.
    whatsapp_invitations: { select: ['expert_id', 'state'] },
    calls: { select: ['id', 'expert_id'] },
    messages: { select: ['call_id', 'author'] },
  },
  // /admin (M21.6). It reads identities to authorize the administrator, reviews specialists, searches accounts and revokes
  // their access, records every action in the audit and reads the counts of the WhatsApp operation. Each list is the
  // minimum that code needs, by column wherever it can be. `user.role` is read, never written: only the CLI grants it.
  [ADMIN_WEB_ROLE]: {
    user: { select: '*' },
    // Reading the session is how /admin knows who is signed in; deleting it is how a deactivated account is signed out
    // everywhere and how the administrator signs out.
    session: { select: '*', delete: true },
    // Deactivating an account and revoking its keys and apps: the same effects as the person's own page, by the administrator.
    // The owner capability (domain_token) and the key digest are never readable.
    public_owners: { select: ['id', 'user_id', 'created_at', 'disabled_at'], update: ['disabled_at'] },
    public_credentials: { select: ['id', 'owner_id', 'label', 'token_prefix', 'created_at', 'expires_at', 'revoked_at', 'last_used_at'],
      update: ['revoked_at'] },
    oauthConsent: { select: ['id', 'clientId', 'userId', 'scopes', 'createdAt'], delete: true },
    oauthClient: { select: ['clientId', 'name', 'redirectUris'] },
    // Deleting a token needs only the columns the WHERE reads; the token itself is never readable.
    oauthRefreshToken: { select: ['userId', 'clientId'], delete: true },
    oauthAccessToken: { select: ['userId', 'clientId'], delete: true },
    // Review: the profile the checklist is computed from (and the eligibility function reads), plus the two columns the
    // administrator writes. No wallet, alias or Telegram column.
    experts: {
      select: ['id', 'name', 'specialty', 'education', 'email', 'phone', 'linkedin_url', 'profile_updated_at', 'charges',
        'preferred_channel', 'review_status', 'review_note', 'self_paused_at'],
      update: ['review_status', 'review_note'],
    },
    expert_accounts: { select: ['id', 'user_id', 'expert_id'] },
    expert_channel_identities: {
      select: ['id', 'expert_id', 'channel', 'business_account_id', 'external_user_id', 'active', 'invitation_consent_at', 'consent_version'],
    },
    expert_review_events: { select: '*', insert: ['expert_id', 'kind', 'actor', 'from_status', 'to_status', 'note'] },
    admin_audit_events: { select: '*', insert: ['actor_user_id', 'action', 'target_type', 'target_id', 'justification', 'metadata'] },
    // Operation: the counts WhatsAppOperations.status() computes, by column, and the global intake switch. Nothing here
    // reads a destination, a message or a key.
    baileys_accounts: { select: ['namespace', 'account_jid'] },
    whatsapp_operations: { select: ['business_account_id', 'accepting_work', 'changed_at'], insert: ['business_account_id', 'accepting_work'],
      update: ['accepting_work', 'changed_at'] },
    calls: { select: ['id', 'status', 'channel_identity_id'] },
    whatsapp_invitations: { select: ['identity_id', 'state'] },
    channel_inbox_events: { select: ['business_account_id', 'state', 'received_at'] },
    channel_outbox: { select: ['identity_id', 'state'] },
    whatsapp_control_notices: { select: ['business_account_id', 'state'] },
    call_escrows: { select: ['id', 'call_id', 'status'] },
    budget_rounds: { select: ['escrow_id', 'state'] },
    whatsapp_consultation_outputs: { select: ['call_id', 'blocked_reason'] },
  },
  [ACCOUNT_OPERATOR_ROLE]: {
    user: { select: ['id', 'email', 'role'], update: ['role', 'updatedAt'] },
  },
};

/** Functions a role may call (EXECUTE is revoked from PUBLIC by the migration that creates them). */
export const ROLE_FUNCTIONS: Readonly<Record<AccountRole, readonly string[]>> = {
  // E26 M26.2: the history reads evaluations only through these functions; no role but the portal may execute them.
  [PORTAL_ROLE]: ['expert_is_eligible(uuid, text)', 'expert_can_participate(uuid, text)',
    'expert_history_list(text, text, timestamptz, text, text, int, int)', 'expert_history_summary(text, text, timestamptz, text)',
    'expert_history_session(text, uuid)'],
  [ADMIN_WEB_ROLE]: ['expert_is_eligible(uuid, text)', 'expert_can_participate(uuid, text)'],
  [ACCOUNT_OPERATOR_ROLE]: [],
};

const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;
const quote = (name: string): string => {
  if (!identifier.test(name)) throw new Error('ACCOUNT_ROLE_IDENTIFIER_INVALID');
  return `"${name}"`;
};
const columns = (list: readonly string[]): string => `(${list.map(quote).join(',')})`;

function grantStatements(role: AccountRole): string[] {
  const statements: string[] = [];
  for (const [table, access] of Object.entries(ROLE_GRANTS[role])) {
    for (const [privilege, scope] of [['SELECT', access.select], ['INSERT', access.insert], ['UPDATE', access.update]] as const) {
      if (!scope) continue;
      statements.push(scope === '*'
        ? `GRANT ${privilege} ON ${quote(table)} TO ${role}`
        : `GRANT ${privilege}${columns(scope)} ON ${quote(table)} TO ${role}`);
    }
    if (access.delete) statements.push(`GRANT DELETE ON ${quote(table)} TO ${role}`);
    if (access.usage) statements.push(`GRANT USAGE ON SEQUENCE ${quote(`${table}_id_seq`)} TO ${role}`);
  }
  for (const signature of ROLE_FUNCTIONS[role]) statements.push(`GRANT EXECUTE ON FUNCTION ${signature} TO ${role}`);
  return statements;
}

/** Owner-only, explicit setup after migrations; never called by a request-serving function. */
export async function installAccountDatabaseRoles(pool: Pick<DatabasePool, 'query'>): Promise<void> {
  const roles = Object.keys(ROLE_GRANTS) as AccountRole[];
  const list = roles.join(', ');
  for (const role of roles) {
    await pool.query(`DO $$ BEGIN
      IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='${role}') THEN CREATE ROLE ${role} NOLOGIN; END IF;
    END $$`);
  }
  await pool.query(`DO $$ BEGIN
    EXECUTE format('REVOKE CREATE, TEMPORARY ON DATABASE %I FROM PUBLIC, ${list}', current_database());
  END $$`);
  await pool.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
  await pool.query(`REVOKE CREATE ON SCHEMA public FROM ${list}`);
  await pool.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${list}`);
  await pool.query(`REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM ${list}`);
  await pool.query(`REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM ${list}`);
  await pool.query(`GRANT USAGE ON SCHEMA public TO ${list}`);
  // One round trip per role: the statements run as one implicit transaction (a failure leaves the role as it was), and the install
  // stays fast as the grant lists grow (the portal tests install the roles before each test).
  for (const role of roles) await pool.query(grantStatements(role).join(';\n'));
}

function allowed(role: AccountRole, table: string, column: string | null, privilege: string): boolean {
  // A sequence is allowed only as the identity sequence of a table granted `usage`.
  if (privilege === 'USAGE') return Object.entries(ROLE_GRANTS[role]).some(([name, grants]) => grants.usage === true && `${name}_id_seq` === table);
  const access = ROLE_GRANTS[role][table];
  if (!access) return false;
  if (column === null) return privilege === 'DELETE' && access.delete === true;
  const scope = ({ SELECT: access.select, INSERT: access.insert, UPDATE: access.update } as Record<string, Columns | undefined>)[privilege];
  return scope === '*' || (scope?.includes(column) ?? false);
}

/**
 * Startup guard: the connection must be exactly the expected runtime role, with no administrative
 * attribute, no inherited role and no privilege beyond ROLE_GRANTS. A function holding more than it needs
 * must not serve traffic (PRD-21 §4.3).
 */
export async function assertAccountDatabaseRole(pool: Pick<DatabasePool, 'query'>, role: AccountRole): Promise<void> {
  const identity = (await pool.query<{ user: string; privileged: boolean; memberships: number }>(`SELECT current_user AS user,
    (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolbypassrls OR r.rolreplication) AS privileged,
    (SELECT count(*)::int FROM pg_auth_members m WHERE m.member=r.oid) AS memberships
    FROM pg_roles r WHERE r.rolname=current_user`)).rows[0];
  if (identity?.user !== role) throw new Error('ACCOUNT_DATABASE_ROLE_MISMATCH');
  if (identity.privileged || identity.memberships > 0) throw new Error('ACCOUNT_DATABASE_ROLE_PRIVILEGED');
  const scope = (await pool.query<{ excess: boolean }>(`SELECT
    has_database_privilege(current_user, current_database(), 'CREATE') OR
    has_database_privilege(current_user, current_database(), 'TEMPORARY') OR
    has_schema_privilege(current_user, 'public', 'CREATE') AS excess`)).rows[0];
  if (scope?.excess !== false) throw new Error('ACCOUNT_DATABASE_ROLE_EXCESS_PRIVILEGE: database or schema');
  // Effective privileges (table-level, column-level and inherited from PUBLIC) of every relation in public.
  const held = await pool.query<{ rel: string; col: string | null; priv: string }>(`
    SELECT c.relname AS rel, a.attname AS col, p.priv
    FROM pg_class c
    JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname='public'
    JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
    CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('REFERENCES')) AS p(priv)
    WHERE c.relkind IN ('r','p','v','m','f')
      AND has_any_column_privilege(current_user, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES')
      AND has_column_privilege(current_user, c.oid, a.attnum, p.priv)
    UNION ALL
    SELECT c.relname, NULL, p.priv
    FROM pg_class c
    JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname='public'
    CROSS JOIN (VALUES ('DELETE'),('TRUNCATE'),('TRIGGER')) AS p(priv)
    WHERE c.relkind IN ('r','p','v','m','f') AND has_table_privilege(current_user, c.oid, p.priv)
    UNION ALL
    SELECT c.relname, NULL, p.priv
    FROM pg_class c
    JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname='public'
    CROSS JOIN (VALUES ('USAGE'),('SELECT'),('UPDATE')) AS p(priv)
    WHERE c.relkind='S' AND has_sequence_privilege(current_user, c.oid, p.priv)`);
  const excess = held.rows.filter(row => !allowed(role, row.rel, row.col, row.priv));
  if (excess.length > 0) {
    const first = excess.slice(0, 5).map(row => `${row.rel}${row.col ? `.${row.col}` : ''}:${row.priv}`).join(', ');
    throw new Error(`ACCOUNT_DATABASE_ROLE_EXCESS_PRIVILEGE: ${first}`);
  }
}
