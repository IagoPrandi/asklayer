import { normalizeInteractionCommand } from '../channels/interaction-command.js';
import type { InteractionLanguage } from '../channels/interaction-language.js';
import { isAddress } from '@solana/kit';
import { randomUUID } from 'node:crypto';
import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { profileSummary, type SpecialistProfile } from '../channels/registration-profile.js';
import type { WhatsAppEvent } from './events.js';
import type { InboxRow, WhatsAppInboxExtension } from './inbox.js';
import type { BaileysAccount } from './baileys/identity.js';
import { queueControlNotice } from './control-notices.js';
import { isAnsweredRefusal } from './entry-notices.js';
import type { WhatsAppConsultationService } from './consultations.js';
import type { WhatsAppInvitationService } from './invitations.js';
import { feedbackChoice, hasAnnouncedFeedbackOffer, processFeedbackReply } from './feedback-offers.js';
import { PreferenceService } from '../preferences/service.js';
import { PARTICIPATION_NOTICE, PARTICIPATION_NOTICE_PT, WHATSAPP_CONSENT_VERSION } from './participation-notice.js';

export { WHATSAPP_CONSENT_VERSION };
const terms = PARTICIPATION_NOTICE;
const help = 'AskHuman specialist commands: PROFILE, CANCEL, SETTINGS, CHARGE OFF, CHARGE ON, WALLET <address>, START, STOP and HELP. Reply CONFIRM to the exact current review to opt in or choose free participation. Registration and your profile are managed only in the specialist portal at https://www.useaskhuman.com/expert. LINK <code> claims a link started in the portal or your authenticated Telegram account; review and confirm in the originating app. Send ACCEPT or DECLINE for a session invitation. Send your answer normally during a session, then YES to confirm or NO to edit it.';
const helpPt = 'Comandos de especialista AskHuman: PROFILE, CANCEL, SETTINGS, CHARGE OFF, CHARGE ON, WALLET <endereço>, INICIAR, PARAR e HELP. Responda CONFIRM à revisão atual para consentir ou escolher participação gratuita. O cadastro e o seu perfil são gerenciados somente no portal de especialistas https://www.useaskhuman.com/expert. LINK <código> conclui o vínculo iniciado no portal ou na sua conta autenticada do Telegram; revise e confirme no aplicativo de origem. Envie ACEITAR ou RECUSAR para um convite de sessão. Envie sua resposta normalmente durante a sessão e depois ENVIAR para confirmar ou EDITAR para editar.';
const emptyProfile = (): SpecialistProfile => ({ name: null, specialty: null, education: null, email: null, phone: null });
/** `registration` only names a draft left by the removed chat registration; it is cleared when it is next seen. */
interface Session { kind: 'registration' | 'consent' | 'charge' | 'charge_on'; step: number; profile: SpecialistProfile; revision: string; prompt_id: string | null }
interface Identity { id: string; expert_id: string; interaction_language: InteractionLanguage }
export function participationCommand(raw: string): string | undefined {
  const normalized = normalizeInteractionCommand(raw).replace(/^\//, '');
  const command = normalized === 'PARAR' ? 'STOP' : normalized === 'INICIAR' ? 'START' : normalized;
  if (/^WALLET(?:\s|$)/.test(command)) return 'WALLET';
  return ['CHARGE ON','HELP','PROFILE','CANCEL','CONFIRM','SETTINGS','CHARGE OFF','START','STOP'].includes(command) ? command : undefined;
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
    // A refused message (too long, not text) is answered like ordinary text: only an active, consenting specialist in a live session
      // (a call that is not closed and whose invitation was accepted: the state in which ExpertSessionService takes a draft).
    if (event.kind === 'unsupported' && event.userId && isAnsweredRefusal(event.reason)) {
      const live = await client.query(`SELECT 1 FROM expert_channel_identities i WHERE i.channel='whatsapp' AND i.business_account_id=$1
        AND i.external_user_id=$2 AND i.active AND i.invitation_consent_at IS NOT NULL
        AND EXISTS(SELECT 1 FROM calls c WHERE c.channel_identity_id=i.id AND c.status<>'closed' AND NOT c.invitation_pending)`, [this.account.namespace, event.userId]);
      return live.rowCount ? 'allow' : 'ignore';
    }
    if (event.kind !== 'text') return 'default';
    // Capability hashing/admission stays owned by the existing link workflow.
    if (/^LINK\s+[A-Za-z0-9_-]{32}$/.test(event.content?.trim() ?? '')) return 'default';
    const command = participationCommand(event.content ?? '');
    if (!event.replyTo && command === 'HELP') return 'allow';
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
      if (feedbackChoice(event.content ?? '') && await hasAnnouncedFeedbackOffer(client, this.account.namespace, event.userId!)) return 'allow';
    }
    return 'ignore';
  }
  async process(client: DatabaseClient, event: InboxRow): Promise<boolean> {
    if (event.business_account_id !== this.account.namespace || event.kind !== 'text' || event.link_code_hash) return false;
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
      [JSON.stringify(['whatsapp', event.business_account_id, event.external_user_id])]);
    const command = participationCommand(event.content ?? '');
    const identity = (await client.query<Identity>(`SELECT i.id,i.expert_id,e.interaction_language FROM expert_channel_identities i JOIN experts e ON e.id=i.expert_id WHERE i.channel='whatsapp'
      AND i.business_account_id=$1 AND i.external_user_id=$2 AND i.active`, [event.business_account_id, event.external_user_id])).rows[0];
    const language: InteractionLanguage = identity?.interaction_language ?? 'en';
    const t = (en: string, pt: string) => language === 'pt-BR' ? pt : en;
    if (!command && identity && this.consultations && await processFeedbackReply(client, this.account, event, identity)) return true;
    if (!command && await this.invitations.acceptReply(client, event)) return true;
    const session = (await client.query<Session>(`SELECT * FROM whatsapp_workflow_sessions WHERE business_account_id=$1
      AND external_user_id=$2 AND expires_at>clock_timestamp() FOR UPDATE`, [event.business_account_id, event.external_user_id])).rows[0];
    const notice = (content: string) => queueControlNotice(client, event, content);
    if (command === 'HELP') { await notice(t(help, helpPt)); return true; }
    // Global commands cannot be mistaken for call-scoped changes.
    if (event.reply_to_external_id && command && command !== 'CONFIRM') {
      await notice(t('Send this command without Reply. Use Reply only for a field, review confirmation or invitation acceptance.', 'Envie este comando sem usar Responder. Use Responder apenas para um campo, confirmação de revisão ou aceite de convite.')); return true;
    }
    if (command === 'STOP' && identity) {
      await this.lockIdentity(client, identity);
      await client.query('UPDATE expert_channel_identities SET invitation_consent_at=NULL,consent_version=NULL WHERE id=$1', [identity.id]);
      await this.invitations.cancelForIdentity(client, identity.id);
      await this.clearSession(client, event);
      await this.audit(client, event, identity.id, 'stop');
      await notice(t('Invitations paused and pending invitations/dispatches cancelled. An already claimed send may still arrive and cannot be recalled. Charging, history and existing financial obligations are unchanged. Send START to review participation again.', 'Convites pausados e convites e envios pendentes cancelados. Um envio já iniciado ainda pode chegar e não pode ser recolhido. Cobrança, histórico e obrigações financeiras existentes não mudam. Envie INICIAR para revisar a participação novamente.'));
      return true;
    }
    if (command === 'CANCEL') {
      await this.clearSession(client, event);
      if (identity) { await this.lockIdentity(client, identity); await this.invitations.cancelForIdentity(client, identity.id); }
      await notice(t('Draft/review and outstanding invitations cancelled. Your saved profile, consent and charging preferences are preserved.', 'Rascunho ou revisão e convites pendentes cancelados. Seu perfil salvo e suas preferências de consentimento e cobrança foram preservados.')); return true;
    }
    if (command === 'PROFILE' && identity) {
      const profile = (await client.query<SpecialistProfile>('SELECT name,specialty,education,email,phone FROM experts WHERE id=$1', [identity.expert_id])).rows[0]!;
      await notice(t(`Your private specialist profile:\n${profileSummary(profile, language)}\n\nUpdate it in the specialist portal at https://www.useaskhuman.com/expert.`, `Seu perfil privado de especialista:\n${profileSummary(profile, language)}\n\nAtualize-o no portal de especialistas em https://www.useaskhuman.com/expert.`)); return true;
    }
    if (command === 'SETTINGS' && identity) {
      const row = (await client.query<{ charges: boolean; consent_version: string | null; preferred_channel: string }>(`SELECT e.charges,e.preferred_channel,i.consent_version FROM experts e
        JOIN expert_channel_identities i ON i.expert_id=e.id WHERE i.id=$1`, [identity.id])).rows[0]!;
      await notice(t(`Specialist settings: charging ${row.charges ? 'on' : 'off (free)'}. Invitation consent: ${row.consent_version === WHATSAPP_CONSENT_VERSION ? 'active' : 'paused or requires review'}. Future channel: ${row.preferred_channel}.\nCHARGE OFF requires review and confirmation. START reviews invitation consent; STOP pauses it. Identity disclosure and any paid obligations keep their existing rules. Paid WhatsApp rounds require explicit payment capability and verified deposit. Identity-window checkout remains separate. ${help}`, `Configurações de especialista: cobrança ${row.charges ? 'ativada' : 'desativada (gratuita)'}. Consentimento para convites: ${row.consent_version === WHATSAPP_CONSENT_VERSION ? 'ativo' : 'pausado ou requer revisão'}. Canal futuro: ${row.preferred_channel}.\nCHARGE OFF exige revisão e confirmação. INICIAR revisa o consentimento para convites; PARAR o pausa. A divulgação de identidade e obrigações pagas mantêm suas regras atuais. Rodadas pagas no WhatsApp exigem pagamentos habilitados e depósito verificado. O pagamento para revelação de identidade continua separado. ${helpPt}`)); return true;
    }
    if (command === 'WALLET' && identity) {
      const parts=(event.content ?? '').trim().replace(/^\//,'').split(/\s+/);
      if (parts.length !== 2 || !isAddress(parts[1]!)) {
        await notice(t('Use WALLET <address> with one valid Solana public address. Never send a private key or seed phrase. Your wallet was not changed.', 'Use WALLET <endereço> com um endereço público Solana válido. Nunca envie uma chave privada ou frase-semente. Sua carteira não foi alterada.')); return true;
      }
      await this.lockIdentity(client,identity);
      await client.query('UPDATE experts SET wallet_address=$2,wallet_updated_at=clock_timestamp() WHERE id=$1',[identity.expert_id,parts[1]]);
      await this.audit(client,event,identity.id,'wallet_updated');
      await notice(t(`Wallet saved: ${parts[1]}. This public address applies only to future quotes. Existing rounds keep their quoted wallet. Charging is unchanged. Devnet test tokens only.`, `Carteira salva: ${parts[1]}. Este endereço público se aplica apenas a orçamentos futuros. Rodadas existentes mantêm a carteira informada no orçamento. A cobrança não mudou. Somente tokens de teste da Devnet.`));return true;
    }
    if (command === 'CHARGE ON' && identity) {
      if (!this.paidEnabled) { await notice(t('Paid WhatsApp capability is disabled. Your charging preference was not changed.', 'A função de pagamentos no WhatsApp está desativada. Sua preferência de cobrança não foi alterada.'));return true; }
      await this.saveSession(client,event,language,{kind:'charge_on',step:0,profile:emptyProfile()});return true;
    }
    if ((command === 'START' || command === 'CHARGE OFF') && identity) {
      await this.saveSession(client, event, language, { kind: command === 'START' ? 'consent' : 'charge', step: 0, profile: emptyProfile() }); return true;
    }
    if (session?.kind === 'registration') {
      await this.clearSession(client, event);
      await notice(t('Registration by chat is no longer available. Register and edit your profile in the specialist portal at https://www.useaskhuman.com/expert.', 'O cadastro pelo chat não está mais disponível. Cadastre-se e edite seu perfil no portal de especialistas em https://www.useaskhuman.com/expert.')); return true;
    }
    if (!session) {
      if (command) { await notice(t('No current review is available. Send START or CHARGE OFF, then use Reply on its current prompt.', 'Não há revisão em andamento. Envie INICIAR ou CHARGE OFF e use Responder na mensagem atual.')); return true; }
      return this.consultations ? this.consultations.processReply(client,event) : false;
    }
    const exact = event.reply_author_jid === this.account.accountJid && event.reply_chat_jid === event.external_user_id &&
      (await client.query(`SELECT 1 FROM whatsapp_control_notices WHERE id=$1 AND revision=$2 AND external_message_id=$3
        AND business_account_id=$4 AND external_user_id=$5 AND state IN ('sending','accepted','delivery_unknown') AND expires_at>clock_timestamp()`,
      [session.prompt_id, session.revision, event.reply_to_external_id, event.business_account_id, event.external_user_id])).rowCount;
    if (!exact) { await notice(t('Use Reply on the latest AskHuman prompt/review. An older, missing or foreign reference cannot update your profile or consent.', 'Use Responder na mensagem ou revisão mais recente do AskHuman. Uma referência antiga, ausente ou de outro chat não pode atualizar seu perfil ou consentimento.')); return true; }
    if (command === 'CONFIRM') {
      if (!identity) throw new Error('BAILEYS_PARTICIPATION_IDENTITY_REQUIRED');
      if (session.kind === 'consent') {
        await this.lockIdentity(client, identity);
        await client.query(`UPDATE expert_channel_identities SET invitation_consent_at=clock_timestamp(),consent_version=$2 WHERE id=$1`, [identity.id, WHATSAPP_CONSENT_VERSION]);
        await this.audit(client, event, identity.id, 'opt_in');
      } else {
        if (session.kind === 'charge_on' && !this.paidEnabled) { await notice(t('Paid WhatsApp capability is disabled. Your charging preference was not changed.', 'A função de pagamentos no WhatsApp está desativada. Sua preferência de cobrança não foi alterada.'));return true; }
        const outcome = await this.preferences.applyAuthenticatedChannel(client, identity.id, { setting: 'charges', value: session.kind === 'charge_on' ? 'on':'off' });
        if (outcome.status !== 'applied') { await notice(t('Charging could not be changed. A valid saved public wallet and enabled payment capability are required to charge.', 'Não foi possível alterar a cobrança. Para cobrar, é necessário ter uma carteira pública válida salva e pagamentos habilitados.'));return true; }
        await this.audit(client, event, identity.id, session.kind === 'charge_on' ? 'charge_on':'charge_off');
      }
      await this.clearSession(client, event);
      await notice(session.kind === 'consent' ? t('Invitation consent confirmed. STOP pauses it. Charging and channel preference are unchanged.', 'Consentimento para convites confirmado. PARAR o pausa. A cobrança e a preferência de canal não mudam.')
        : session.kind === 'charge_on' ? t('Charging confirmed for future quotes. Paid work still requires buyer authorization and a verified deposit. Existing quotes, obligations and invitation consent are unchanged.', 'Cobrança confirmada para orçamentos futuros. Trabalhos pagos ainda exigem autorização do solicitante e depósito verificado. Orçamentos, obrigações e consentimento para convites existentes não mudam.') : t('Free participation confirmed. Your global charging preference is off for future quotes. Existing paid obligations and wallet are unchanged. START separately enables invitations.', 'Participação gratuita confirmada. Sua preferência global de cobrança está desativada para orçamentos futuros. Obrigações pagas existentes e carteira não mudam. INICIAR habilita convites separadamente.')); return true;
    }
    await notice(t('Use Reply to send CONFIRM on the current review, or CANCEL to discard it.', 'Use Responder para enviar CONFIRM na revisão atual, ou CANCEL para descartá-la.')); return true;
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
  private async saveSession(client: DatabaseClient, event: InboxRow, language: InteractionLanguage, draft: Pick<Session, 'kind' | 'step' | 'profile'>) {
    await this.clearSession(client, event);
    const revision = randomUUID();
    const pt = language === 'pt-BR';
    const content = pt ? (draft.kind === 'consent' ? `${PARTICIPATION_NOTICE_PT}\n\nUse Responder nesta mensagem para enviar CONFIRM, ou envie CANCEL. A revisão expira em 30 minutos.`
      : draft.kind === 'charge_on' ? 'Revise a cobrança: ativar a cobrança para orçamentos futuros. São necessários uma carteira pública Solana salva, pagamentos habilitados, autorização do solicitante e depósito verificado. Orçamentos, depósitos e consentimento para convites existentes não mudam. Use Responder nesta revisão para enviar CONFIRM, ou CANCEL. A revisão expira em 30 minutos.'
      : 'Revise a participação gratuita: desativar sua preferência global de cobrança para orçamentos futuros. Carteira, configuração de pagamentos, orçamentos, depósitos e obrigações existentes não mudam. O consentimento para convites é separado. Use Responder nesta revisão para enviar CONFIRM, ou CANCEL. A revisão expira em 30 minutos.'
      ) : draft.kind === 'consent' ? `${terms}\n\nUse Reply on this exact notice to send CONFIRM, or send CANCEL. Review expires in 30 minutes.`
      : draft.kind === 'charge_on' ? 'Review charging: turn charging on for future quotes. A saved Solana public wallet, enabled paid capability, buyer authorization and verified deposit are required. Existing quotes, deposits and invitation consent are unchanged. Use Reply on this review to send CONFIRM, or CANCEL. Review expires in 30 minutes.'
      : 'Review free participation: turn your global charging preference off for future quotes. No wallet, platform payment setting, existing quote, deposit or obligation changes. Invitation consent is separate. Use Reply on this exact review to send CONFIRM, or CANCEL. Review expires in 30 minutes.';
    const promptId = await queueControlNotice(client, event, content, revision);
    await client.query(`INSERT INTO whatsapp_workflow_sessions(business_account_id,external_user_id,revision,kind,step,profile,prompt_id)
      VALUES($1,$2,$3,$4,$5,$6,$7)`, [event.business_account_id, event.external_user_id, revision, draft.kind, draft.step, JSON.stringify(draft.profile), promptId]);
  }
  private async audit(client: DatabaseClient, event: InboxRow, identityId: string, kind: string) {
    await client.query(`INSERT INTO whatsapp_participation_events(identity_id,input_event_id,kind,policy) VALUES($1,$2,$3,$4)`,
      [identityId, event.id, kind, WHATSAPP_CONSENT_VERSION]);
  }
}
