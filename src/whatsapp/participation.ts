import { isAddress } from '@solana/kit';
import { randomUUID } from 'node:crypto';
import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { profileFields, profileSummary, validateRegistrationField, type SpecialistProfile } from '../channels/registration-profile.js';
import type { WhatsAppEvent } from './events.js';
import type { InboxRow, WhatsAppInboxExtension } from './inbox.js';
import type { BaileysAccount } from './baileys/identity.js';
import { queueControlNotice } from './control-notices.js';
import type { WhatsAppConsultationService } from './consultations.js';
import type { WhatsAppInvitationService } from './invitations.js';
import { PreferenceService } from '../preferences/service.js';

export const WHATSAPP_CONSENT_VERSION = 'whatsapp-participation-1';
const terms = 'AskHuman participation notice (whatsapp-participation-1): Messages pass through WhatsApp/Meta and the locally linked AskHuman session. Your authorized consultation answers may be shared with the requesting agent and its user. External copies cannot be recalled. Your transport identifiers, education, email and phone stay private. Name and separately configured contact sharing follow your identity settings. You may receive generic consultation invitations. Use STOP to pause invitations and pending dispatches. START requires a new review and confirmation. Consent does not turn charging off.';
const help = 'AskHuman specialist commands: REGISTER, REGISTER RESTART, PROFILE, BACK, CANCEL, SETTINGS, CHARGE OFF, CHARGE ON, WALLET <address>, START, STOP and HELP. Reply CONFIRM to the exact current review to save a profile, opt in or choose free participation. Reply to each registration prompt with its field value. LINK <code> claims a link started in your authenticated Telegram account; review and confirm there. No Telegram account is needed to register here. Send ACCEPT or DECLINE for a session invitation. Send your answer normally during a session, then YES to confirm or NO to edit it.';
const prompts = ['Send your full name (1 to 120 characters).', 'Send your specialty (1 to 120 characters). Agents can see it.',
  'Send your education and qualifications (1 to 1,000 characters). These are self-declared, not verified.',
  'Send your contact email (up to 200 characters).', 'Send your contact phone with + and country code (8 to 15 digits).'];
const emptyProfile = (): SpecialistProfile => ({ name: null, specialty: null, education: null, email: null, phone: null });
interface Session { kind: 'registration' | 'consent' | 'charge' | 'charge_on'; step: number; profile: SpecialistProfile; revision: string; prompt_id: string | null }
interface Identity { id: string; expert_id: string }
export function participationCommand(raw: string): string | undefined {
  const command = raw.trim().replace(/^\//, '').toUpperCase();
  if (/^WALLET(?:\s|$)/.test(command)) return 'WALLET';
  return ['CHARGE ON','REGISTER','REGISTER RESTART','HELP','PROFILE','BACK','CANCEL','CONFIRM','SETTINGS','CHARGE OFF','START','STOP'].includes(command) ? command : undefined;
}

/** Only authenticated, normalized Baileys events reach this domain boundary. */
export class WhatsAppParticipationService implements WhatsAppInboxExtension {
  readonly reason = 'participation_processed';
  readonly clearProcessedContent = true;
  private readonly preferences: PreferenceService;
  constructor(pool: DatabasePool, private readonly account: BaileysAccount, private readonly invitations: WhatsAppInvitationService, private readonly consultations?: WhatsAppConsultationService, private readonly paidEnabled = false) {
    this.preferences = new PreferenceService(pool, { paymentsEnabled: true });
  }
  async processStatus(client: DatabaseClient, event: InboxRow): Promise<boolean> {
    const notice = (await client.query<{ id: string }>(`SELECT id FROM whatsapp_control_notices
      WHERE business_account_id=$1 AND external_user_id=$2 AND external_message_id=$3`,
    [event.business_account_id, event.external_user_id, event.external_message_id])).rows[0];
    if (!notice) { await this.consultations?.processStatus(client,event); return false; }
    await client.query(`INSERT INTO whatsapp_control_delivery_evidence(event_id,notice_id,status,provider_timestamp,observed_at)
      VALUES($1,$2,$3,$4,(SELECT received_at FROM channel_inbox_events WHERE id=$1)) ON CONFLICT DO NOTHING`,
    [event.id, notice.id, event.provider_status, event.provider_timestamp]);
    return true;
  }
  async admit(client: DatabaseClient, event: WhatsAppEvent): Promise<'allow' | 'ignore' | 'default'> {
    if (event.kind !== 'text') return 'default';
    // Capability hashing/admission stays owned by the existing link workflow.
    if (/^LINK\s+[A-Za-z0-9_-]{32}$/.test(event.content?.trim() ?? '')) return 'default';
    const command = participationCommand(event.content ?? '');
    if (!event.replyTo && ['REGISTER','REGISTER RESTART','HELP'].includes(command ?? '')) return 'allow';
    const identity = await client.query(`SELECT 1 FROM expert_channel_identities WHERE channel='whatsapp'
      AND business_account_id=$1 AND external_user_id=$2 AND active`, [this.account.namespace, event.userId]);
    if (command && identity.rowCount) return 'allow';
    const session = await client.query(`SELECT 1 FROM whatsapp_workflow_sessions WHERE business_account_id=$1
      AND external_user_id=$2 AND expires_at>clock_timestamp()`, [this.account.namespace, event.userId]);
    if (session.rowCount && (command || event.replyTo)) return 'allow';
    if (event.replyTo && identity.rowCount) {
      const known = await client.query(`SELECT 1 FROM channel_outbox o JOIN expert_channel_identities i ON i.id=o.identity_id
        WHERE i.business_account_id=$1 AND i.external_user_id=$2 AND o.external_message_id=$3`,
      [this.account.namespace, event.userId, event.replyTo]);
      if (known.rowCount) return 'allow';
    }
    if (this.consultations && identity.rowCount) {
      const active = await client.query(`SELECT 1 FROM calls c JOIN expert_channel_identities i ON i.id=c.channel_identity_id
        WHERE i.business_account_id=$1 AND i.external_user_id=$2 AND c.status<>'closed'`,[this.account.namespace,event.userId]);
      if (active.rowCount) return 'allow';
      const invitation=await client.query(`SELECT 1 FROM whatsapp_invitations v JOIN expert_channel_identities i ON i.id=v.identity_id
        WHERE i.business_account_id=$1 AND i.external_user_id=$2 AND v.state IN ('pending','accepted') AND v.expires_at>clock_timestamp()`,[this.account.namespace,event.userId]);
      if (invitation.rowCount) return 'allow';
    }
    return 'ignore';
  }
  async process(client: DatabaseClient, event: InboxRow): Promise<boolean> {
    if (event.business_account_id !== this.account.namespace || event.kind !== 'text' || event.link_code_hash) return false;
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
      [JSON.stringify(['whatsapp', event.business_account_id, event.external_user_id])]);
    const command = participationCommand(event.content ?? '');
    const identity = (await client.query<Identity>(`SELECT id,expert_id FROM expert_channel_identities WHERE channel='whatsapp'
      AND business_account_id=$1 AND external_user_id=$2 AND active`, [event.business_account_id, event.external_user_id])).rows[0];
    if (!command && await this.invitations.acceptReply(client, event)) return true;
    const session = (await client.query<Session>(`SELECT * FROM whatsapp_workflow_sessions WHERE business_account_id=$1
      AND external_user_id=$2 AND expires_at>clock_timestamp() FOR UPDATE`, [event.business_account_id, event.external_user_id])).rows[0];
    const notice = (content: string) => queueControlNotice(client, event, content);
    if (command === 'HELP') { await notice(help); return true; }
    // Global commands cannot be mistaken for call-scoped changes.
    if (event.reply_to_external_id && command && command !== 'CONFIRM') {
      await notice('Send this command without Reply. Use Reply only for a field, review confirmation or invitation acceptance.'); return true;
    }
    if (command === 'STOP' && identity) {
      await this.lockIdentity(client, identity);
      await client.query('UPDATE expert_channel_identities SET invitation_consent_at=NULL,consent_version=NULL WHERE id=$1', [identity.id]);
      await this.invitations.cancelForIdentity(client, identity.id);
      await this.clearSession(client, event);
      await this.audit(client, event, identity.id, 'stop');
      await notice('Invitations paused and pending invitations/dispatches cancelled. An already claimed send may still arrive and cannot be recalled. Charging, history and existing financial obligations are unchanged. Send START to review participation again.');
      return true;
    }
    if (command === 'CANCEL') {
      await this.clearSession(client, event);
      if (identity) { await this.lockIdentity(client, identity); await this.invitations.cancelForIdentity(client, identity.id); }
      await notice('Draft/review and outstanding invitations cancelled. Your saved profile, consent and charging preferences are preserved.'); return true;
    }
    if (command === 'PROFILE' && identity) {
      const profile = (await client.query<SpecialistProfile>('SELECT name,specialty,education,email,phone FROM experts WHERE id=$1', [identity.expert_id])).rows[0]!;
      await notice(`Your private specialist profile:\n${profileSummary(profile)}\n\nSend REGISTER to update it.`); return true;
    }
    if (command === 'SETTINGS' && identity) {
      const row = (await client.query<{ charges: boolean; consent_version: string | null; preferred_channel: string }>(`SELECT e.charges,e.preferred_channel,i.consent_version FROM experts e
        JOIN expert_channel_identities i ON i.expert_id=e.id WHERE i.id=$1`, [identity.id])).rows[0]!;
      await notice(`Specialist settings: charging ${row.charges ? 'on' : 'off (free)'}. Invitation consent: ${row.consent_version === WHATSAPP_CONSENT_VERSION ? 'active' : 'paused or requires review'}. Future channel: ${row.preferred_channel}.\nCHARGE OFF requires review and confirmation. START reviews invitation consent; STOP pauses it. Identity disclosure and any paid obligations keep their existing rules. Paid WhatsApp rounds require explicit payment capability and verified deposit. Identity-window checkout remains separate. ${help}`); return true;
    }
    if (command === 'WALLET' && identity) {
      const parts=(event.content ?? '').trim().replace(/^\//,'').split(/\s+/);
      if (parts.length !== 2 || !isAddress(parts[1]!)) {
        await notice('Use WALLET <address> with one valid Solana public address. Never send a private key or seed phrase. Your wallet was not changed.'); return true;
      }
      await this.lockIdentity(client,identity);
      await client.query('UPDATE experts SET wallet_address=$2,wallet_updated_at=clock_timestamp() WHERE id=$1',[identity.expert_id,parts[1]]);
      await this.audit(client,event,identity.id,'wallet_updated');
      await notice(`Wallet saved: ${parts[1]}. This public address applies only to future quotes. Existing rounds keep their quoted wallet. Charging is unchanged. Devnet test tokens only.`);return true;
    }
    if (command === 'CHARGE ON' && identity) {
      if (!this.paidEnabled) { await notice('Paid WhatsApp capability is disabled. Your charging preference was not changed.');return true; }
      await this.saveSession(client,event,{kind:'charge_on',step:0,profile:emptyProfile()});return true;
    }
    if ((command === 'START' || command === 'CHARGE OFF') && identity) {
      await this.saveSession(client, event, { kind: command === 'START' ? 'consent' : 'charge', step: 0, profile: emptyProfile() }); return true;
    }
    if (command === 'REGISTER' || command === 'REGISTER RESTART') {
      if (!identity && (await client.query(`SELECT 1 FROM expert_channel_identities WHERE channel='whatsapp'
        AND business_account_id=$1 AND external_user_id=$2 AND NOT active`, [event.business_account_id, event.external_user_id])).rowCount) {
        await notice('This WhatsApp destination has an inactive saved identity. Registration cannot replace or reactivate it. Review channel replacement from your authenticated linked account.'); return true;
      }
      await this.saveSession(client, event, command === 'REGISTER' && session?.kind === 'registration' ? session
        : { kind: 'registration', step: 0, profile: emptyProfile() }); return true;
    }
    if (command === 'BACK' && session?.kind === 'registration') {
      await this.saveSession(client, event, { ...session, step: Math.max(0, session.step - 1) }); return true;
    }
    if (!session) {
      if (command) { await notice('No current review is available. Send REGISTER, START or CHARGE OFF, then use Reply on its current prompt.'); return true; }
      return this.consultations ? this.consultations.processReply(client,event) : false;
    }
    const exact = event.reply_author_jid === this.account.accountJid && event.reply_chat_jid === event.external_user_id &&
      (await client.query(`SELECT 1 FROM whatsapp_control_notices WHERE id=$1 AND revision=$2 AND external_message_id=$3
        AND business_account_id=$4 AND external_user_id=$5 AND state IN ('sending','accepted','delivery_unknown') AND expires_at>clock_timestamp()`,
      [session.prompt_id, session.revision, event.reply_to_external_id, event.business_account_id, event.external_user_id])).rowCount;
    if (!exact) { await notice('Use Reply on the latest AskHuman prompt/review. An older, missing or foreign reference cannot update your profile or consent. Send REGISTER to resume registration.'); return true; }
    if (command === 'CONFIRM') {
      if (session.kind === 'registration') {
        if (session.step !== 5) { await notice('Complete all five profile fields before confirming.'); return true; }
        for (const field of profileFields) if ('error' in validateRegistrationField(field, session.profile[field] ?? ''))
          throw new Error('BAILEYS_REGISTRATION_DRAFT_INVALID');
        let current = identity;
        if (current) {
          await this.lockIdentity(client, current);
          await client.query(`UPDATE experts SET name=$2,specialty=$3,education=$4,email=$5,phone=$6,profile_updated_at=clock_timestamp()
            WHERE id=$1`, [current.expert_id, ...profileFields.map(field => session.profile[field])]);
        } else {
          // No account or routable identity exists before the exact review is confirmed.
          const expert = (await client.query<{ id: string }>(`INSERT INTO experts(name,specialty,education,email,phone,profile_updated_at,preferred_channel)
            VALUES($1,$2,$3,$4,$5,clock_timestamp(),'whatsapp') RETURNING id`, profileFields.map(field => session.profile[field]))).rows[0]!;
          current = (await client.query<Identity>(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id)
            VALUES($1,'whatsapp',$2,$3) RETURNING id,expert_id`, [expert.id, event.business_account_id, event.external_user_id])).rows[0]!;
        }
        await this.audit(client, event, current.id, identity ? 'profile_updated' : 'registered');
        await this.clearSession(client, event);
        await notice('Specialist profile saved. No Telegram account is required. Your identity is hidden by default for a new account. Charging stays on for a new account; CHARGE OFF lets you review free participation. START separately reviews invitation consent. Existing preferences and wallets are preserved.'); return true;
      }
      if (!identity) throw new Error('BAILEYS_PARTICIPATION_IDENTITY_REQUIRED');
      if (session.kind === 'consent') {
        await this.lockIdentity(client, identity);
        await client.query(`UPDATE expert_channel_identities SET invitation_consent_at=clock_timestamp(),consent_version=$2 WHERE id=$1`, [identity.id, WHATSAPP_CONSENT_VERSION]);
        await this.audit(client, event, identity.id, 'opt_in');
      } else {
        if (session.kind === 'charge_on' && !this.paidEnabled) { await notice('Paid WhatsApp capability is disabled. Your charging preference was not changed.');return true; }
        const outcome = await this.preferences.applyAuthenticatedChannel(client, identity.id, { setting: 'charges', value: session.kind === 'charge_on' ? 'on':'off' });
        if (outcome.status !== 'applied') { await notice('Charging could not be changed. A valid saved public wallet and enabled payment capability are required to charge.');return true; }
        await this.audit(client, event, identity.id, session.kind === 'charge_on' ? 'charge_on':'charge_off');
      }
      await this.clearSession(client, event);
      await notice(session.kind === 'consent' ? 'Invitation consent confirmed. STOP pauses it. Charging and channel preference are unchanged.'
        : session.kind === 'charge_on' ? 'Charging confirmed for future quotes. Paid work still requires buyer authorization and a verified deposit. Existing quotes, obligations and invitation consent are unchanged.' : 'Free participation confirmed. Your global charging preference is off for future quotes. Existing paid obligations and wallet are unchanged. START separately enables invitations.'); return true;
    }
    if (session.kind !== 'registration' || session.step >= 5) { await notice('Use Reply to send CONFIRM on the current review, or CANCEL to discard it.'); return true; }
    const field = profileFields[session.step]!;
    const value = validateRegistrationField(field, event.content ?? '');
    if ('error' in value) { await notice(`${value.error}\nReply to the same current field prompt to try again.`); return true; }
    await this.saveSession(client, event, { ...session, step: session.step + 1, profile: { ...session.profile, [field]: value.value } });
    return true;
  }
  private async lockIdentity(client: DatabaseClient, identity: Identity) {
    await client.query('SELECT id FROM experts WHERE id=$1 FOR UPDATE', [identity.expert_id]);
    if (!(await client.query('SELECT id FROM expert_channel_identities WHERE id=$1 AND active FOR UPDATE', [identity.id])).rowCount)
      throw new Error('BAILEYS_PARTICIPATION_IDENTITY_CHANGED');
  }
  private async clearSession(client: DatabaseClient, event: InboxRow) {
    await client.query(`UPDATE whatsapp_control_notices SET state='cancelled',content=NULL WHERE business_account_id=$1
      AND external_user_id=$2 AND revision IS NOT NULL AND state='pending'`, [event.business_account_id, event.external_user_id]);
    await client.query('DELETE FROM whatsapp_workflow_sessions WHERE business_account_id=$1 AND external_user_id=$2', [event.business_account_id, event.external_user_id]);
  }
  private async saveSession(client: DatabaseClient, event: InboxRow, draft: Pick<Session, 'kind' | 'step' | 'profile'>) {
    await this.clearSession(client, event);
    const revision = randomUUID();
    const content = draft.kind === 'consent' ? `${terms}\n\nUse Reply on this exact notice to send CONFIRM, or send CANCEL. Review expires in 30 minutes.`
      : draft.kind === 'charge_on' ? 'Review charging: turn charging on for future quotes. A saved Solana public wallet, enabled paid capability, buyer authorization and verified deposit are required. Existing quotes, deposits and invitation consent are unchanged. Use Reply on this review to send CONFIRM, or CANCEL. Review expires in 30 minutes.'
      : draft.kind === 'charge' ? 'Review free participation: turn your global charging preference off for future quotes. No wallet, platform payment setting, existing quote, deposit or obligation changes. Invitation consent is separate. Use Reply on this exact review to send CONFIRM, or CANCEL. Review expires in 30 minutes.'
      : draft.step === 5 ? `Review your specialist profile:\n${profileSummary(draft.profile)}\n\nEducation, email and phone remain private account data. Name sharing follows your identity settings; specialty is visible to agents. New accounts charge by default and start with identity hidden and invitations off. Your phone is contact data, not proof of a channel identity.\nUse Reply on this exact review to send CONFIRM, or BACK to revise. Nothing activates before confirmation. Review expires in 30 minutes.`
      : `Registration step ${draft.step + 1} of 5. ${prompts[draft.step]}\nUse Reply on this exact prompt to send your answer. BACK revises the previous field; CANCEL discards the draft; REGISTER resumes it. Draft expires after 30 minutes of inactivity. Your input is saved privately for onboarding.`;
    const promptId = await queueControlNotice(client, event, content, revision);
    await client.query(`INSERT INTO whatsapp_workflow_sessions(business_account_id,external_user_id,revision,kind,step,profile,prompt_id)
      VALUES($1,$2,$3,$4,$5,$6,$7)`, [event.business_account_id, event.external_user_id, revision, draft.kind, draft.step, JSON.stringify(draft.profile), promptId]);
  }
  private async audit(client: DatabaseClient, event: InboxRow, identityId: string, kind: string) {
    await client.query(`INSERT INTO whatsapp_participation_events(identity_id,input_event_id,kind,policy) VALUES($1,$2,$3,$4)`,
      [identityId, event.id, kind, WHATSAPP_CONSENT_VERSION]);
  }
}
