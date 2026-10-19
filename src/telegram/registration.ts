import { z } from 'zod';
import type { DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import type { TelegramNoticeService } from './notices.js';

const fields = ['name', 'specialty', 'education', 'email', 'phone'] as const;
type Field = typeof fields[number];
type Profile = Record<Field, string | null>;
interface Draft extends Profile { step: number; last_message_id: string }
interface Context {
  updateId: number;
  messageId: number;
  telegramUserId: string;
  privateChat: boolean;
  text?: string;
  replyToMessageId?: number;
}

const prompts = [
  'Step 1 of 5: Send your full name (1 to 120 characters).',
  'Step 2 of 5: Send your specialty (1 to 120 characters). It is visible to agents and used to route questions to you.',
  'Step 3 of 5: Send your education and qualifications (1 to 1,000 characters). Describe your training, degree or practical experience. These details are self-declared, not verified.',
  'Step 4 of 5: Send your contact email (up to 200 characters).',
  'Step 5 of 5: Send your contact phone with country code, starting with + (8 to 15 digits).',
];
const controls = 'Use /back to revise the previous step, /register to resume, /register restart to start again, or /cancel to discard the draft.';
const registrationWelcome = 'Welcome to AskHuman. Register as a specialist with /register. We will ask for your full name, specialty, education, contact email and phone. Your draft is saved after each step; only /confirm activates your account.';

/** Validate before trimming so control characters cannot silently disappear. */
export function validateRegistrationField(field: Field, raw: string): { value: string } | { error: string } {
  if (/[\p{Cc}\p{Cf}]/u.test(raw)) return { error: 'Send a single line without control or invisible characters.' };
  const value = raw.trim();
  const max = field === 'education' ? 1000 : field === 'email' ? 200 : field === 'phone' ? 50 : 120;
  if (!value || [...value].length > max) return { error: `This field requires 1 to ${max.toLocaleString('en-US')} characters.` };
  if (field === 'email' && !z.email().safeParse(value).success)
    return { error: 'Invalid email. Send an address such as name@example.com.' };
  if (field === 'phone') {
    if (!/^\+[0-9 ().-]+$/.test(value)) return { error: 'Invalid phone. Include + and the country code, followed by 8 to 15 digits.' };
    const phone = value.replace(/[ ().-]/g, '');
    if (!/^\+[1-9][0-9]{7,14}$/.test(phone)) return { error: 'Invalid phone. Include + and the country code, followed by 8 to 15 digits.' };
    return { value: phone };
  }
  return { value };
}

function summary(profile: Profile): string {
  return [
    `Full name: ${profile.name ?? 'not provided'}`,
    `Specialty: ${profile.specialty ?? 'not provided'}`,
    `Education and qualifications: ${profile.education ?? 'not provided'}`,
    `Contact email: ${profile.email ?? 'not provided'}`,
    `Contact phone: ${profile.phone ?? 'not provided'}`,
  ].join('\n');
}

function prompt(draft: Draft): string {
  return draft.step === 5
    ? ['Review your specialist profile:', summary(draft),
      'Your education, email and phone are private account data and are never included in agent outputs. Your name follows your identity settings. Contact sharing is configured separately with /contact.',
      'New accounts default to charging on; a wallet is required for paid questions. You can choose free answers with /charge off after registration.',
      'Send /confirm to save this profile. No account is activated until you confirm.', controls].join('\n\n')
    : `${prompts[draft.step]}\nSend your answer as text in this private chat.\n${controls}`;
}

/** Authenticated private-chat onboarding; draft, update, audit and notice commit together. */
export class TelegramRegistrationService {
  constructor(private readonly pool: DatabasePool, private readonly notices: TelegramNoticeService) {}

  /** null leaves the update to existing settings, wallet or call Reply handling. */
  async handle(context: Context): Promise<string | null> {
    const text = context.text ?? '';
    const command = /^\/(start|register|profile|back|cancel|confirm)(?:@[A-Za-z0-9_]+)?(?=$|\s)([\s\S]*)$/.exec(text.trim());
    // Never collect or echo account details outside the sender's private chat.
    if (!context.privateChat) return command ? 'ignored_registration_nonprivate' : null;

    const outcome = await withTransaction(this.pool, async client => {
      // Serialize first registrations as well as drafts that do not yet exist.
      await client.query('SELECT pg_advisory_xact_lock(1984021113, hashtext($1))', [context.telegramUserId]);
      const draft = (await client.query<Draft>(
        'SELECT step,name,specialty,education,email,phone,last_message_id FROM expert_registration_drafts WHERE telegram_user_id=$1 FOR UPDATE',
        [context.telegramUserId])).rows[0];
      let inviteToRegister = false;
      if (!command && !draft) {
        const registered = await client.query('SELECT 1 FROM experts WHERE telegram_user_id=$1', [context.telegramUserId]);
        if (registered.rowCount) return null;
        inviteToRegister = true;
      } else if (!command && /^\/(unlock|wallet|settings|identity|charge|contact|professional)(?:@[A-Za-z0-9_]+)?(?=$|\s)/.test(text.trimStart())) return null;

      // A Reply to a consultation stays an answer even during profile editing.
      if (context.replyToMessageId !== undefined) {
        const callReply = await client.query(
          `SELECT 1 FROM telegram_messages m JOIN experts e ON e.id=m.expert_id
           WHERE e.telegram_user_id=$1 AND m.telegram_message_id=$2`,
          [context.telegramUserId, context.replyToMessageId]);
        if (!command && callReply.rowCount) return null;
      }
      const claimed = await client.query(
        'INSERT INTO telegram_updates(telegram_update_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING telegram_update_id',
        [context.updateId]);
      if (!claimed.rowCount) return 'registration_duplicate';

      const notice = async (content: string, result = 'registration_progress') => {
        await this.notices.enqueue(client, { key: `registration:${context.updateId}`,
          updateId: context.updateId, userId: context.telegramUserId, content });
        return result;
      };
      if (inviteToRegister) return notice(registrationWelcome, 'registration_invited');
      if (command && context.replyToMessageId !== undefined)
        return notice('Profile commands are global. Send the command without Reply in your private chat.', 'registration_invalid');
      if (draft && context.messageId <= Number(draft.last_message_id))
        return notice(`An older message was ignored. Please answer the current step again.\n\n${prompt(draft)}`, 'registration_stale');
      if (draft) await client.query(
        'UPDATE expert_registration_drafts SET last_message_id=$2,updated_at=now() WHERE telegram_user_id=$1',
        [context.telegramUserId, context.messageId]);
      if (!command && text.trimStart().startsWith('/'))
        return notice(`Unknown registration command.\n${controls}\n\n${prompt(draft!)}`, 'registration_invalid');

      const name = command?.[1];
      const args = command?.[2]?.trim() ?? '';
      if (command && (name === 'register' ? args !== '' && args !== 'restart' : name !== 'start' && args !== ''))
        return notice('Use /start, /register, /register restart, /profile, /back, /cancel or /confirm.', 'registration_invalid');

      if (name === 'profile' || name === 'start' && !draft) {
        const expert = (await client.query<Profile>(
          'SELECT name,specialty,education,email,phone FROM experts WHERE telegram_user_id=$1', [context.telegramUserId])).rows[0];
        if (name === 'profile') return notice(expert
          ? `Your private specialist profile:\n${summary(expert)}\n\nUse /register to update your profile. Identity and charging controls are available in /settings.`
          : 'You do not have a specialist profile yet. Send /register to begin.', 'registration_profile');
        return notice(expert
          ? 'Welcome to AskHuman. Use /profile to view your private profile, /register to complete or update it, or /settings for identity and charging controls.'
          : registrationWelcome, 'registration_welcome');
      }
      if (name === 'cancel') {
        await client.query('DELETE FROM expert_registration_drafts WHERE telegram_user_id=$1', [context.telegramUserId]);
        return notice('Registration draft discarded. Any existing specialist profile remains saved. Use /register to begin again.', 'registration_cancelled');
      }
      if (name === 'register' && (!draft || args === 'restart')) {
        await client.query(`INSERT INTO expert_registration_drafts(telegram_user_id,last_message_id) VALUES ($1,$2)
          ON CONFLICT (telegram_user_id) DO UPDATE SET step=0,name=NULL,specialty=NULL,education=NULL,email=NULL,
            phone=NULL,last_message_id=$2,updated_at=now()`, [context.telegramUserId, context.messageId]);
        return notice(prompt({ step: 0, last_message_id: String(context.messageId), name: null,
          specialty: null, education: null, email: null, phone: null }));
      }
      if (!draft) return notice('No registration draft is active. Send /register to begin.', 'registration_invalid');
      if (name === 'confirm') {
        if (draft.step !== 5) return notice(`Complete all five fields before confirming.\n\n${prompt(draft)}`, 'registration_invalid');
        // Revalidate the complete draft at the activation boundary, including revised values.
        for (const field of fields) {
          const validation = validateRegistrationField(field, draft[field] ?? '');
          if ('error' in validation) return notice(`Please revise ${field}: ${validation.error}\nUse /register restart.`, 'registration_invalid');
        }
        const existing = (await client.query<{ id: string }>('SELECT id FROM experts WHERE telegram_user_id=$1', [context.telegramUserId])).rows[0];
        // Updating an existing expert must not invoke the new-account alias generator.
        const writeProfile = existing
          ? `UPDATE experts SET name=$2,specialty=$3,education=$4,email=$5,phone=$6,
             profile_updated_at=now() WHERE telegram_user_id=$1 RETURNING id`
          : `INSERT INTO experts(telegram_user_id,name,specialty,education,email,phone,profile_updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,now()) ON CONFLICT (telegram_user_id) DO UPDATE SET
           name=EXCLUDED.name,specialty=EXCLUDED.specialty,education=EXCLUDED.education,
           email=EXCLUDED.email,phone=EXCLUDED.phone,profile_updated_at=now() RETURNING id`;
        const expert = (await client.query<{ id: string }>(writeProfile,
          [context.telegramUserId, ...fields.map(field => draft[field])])).rows[0]!;
        await client.query('INSERT INTO expert_profile_events(expert_id,telegram_update_id,action) VALUES ($1,$2,$3)',
          [expert.id, context.updateId, existing ? 'updated' : 'created']);
        await client.query('DELETE FROM expert_registration_drafts WHERE telegram_user_id=$1', [context.telegramUserId]);
        return notice(existing
          ? 'Specialist profile updated. Your identity settings, wallet and charging preferences are preserved. Use /profile to view it.'
          : 'Specialist registration complete. Your identity is hidden by default. Charging is on; add your wallet with /wallet <address> for paid questions, or use /charge off to answer for free. Use /profile to view your profile and /settings for your preferences.', 'registration_saved');
      }
      if (name === 'back') {
        draft.step = Math.max(0, draft.step - 1);
      } else if (name !== 'register' && name !== 'start') {
        if (draft.step === 5) return notice(prompt(draft), 'registration_review');
        const field = fields[draft.step]!;
        const validation = validateRegistrationField(field, text);
        if ('error' in validation) return notice(`${validation.error}\n\n${prompt(draft)}`, 'registration_invalid');
        draft[field] = validation.value;
        draft.step++;
      }
      await client.query(`UPDATE expert_registration_drafts SET step=$2,name=$3,specialty=$4,education=$5,email=$6,
        phone=$7,last_message_id=$8,updated_at=now() WHERE telegram_user_id=$1`,
        [context.telegramUserId, draft.step, ...fields.map(field => draft[field]), context.messageId]);
      return notice(prompt(draft));
    });
    if (outcome !== null) await this.notices.flush();
    return outcome;
  }
}
