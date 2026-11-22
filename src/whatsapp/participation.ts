import { normalizeInteractionCommand } from '../channels/interaction-command.js';
import type { InteractionLanguage } from '../channels/interaction-language.js';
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
import { feedbackChoice, hasAnnouncedFeedbackOffer, processFeedbackReply } from './feedback-offers.js';
import { PreferenceService } from '../preferences/service.js';
import { PARTICIPATION_NOTICE, PARTICIPATION_NOTICE_PT, WHATSAPP_CONSENT_VERSION } from './participation-notice.js';

export { WHATSAPP_CONSENT_VERSION };
const terms = PARTICIPATION_NOTICE;
const help = 'AskHuman specialist commands: REGISTER, REGISTER RESTART, PROFILE, BACK, CANCEL, SETTINGS, CHARGE OFF, CHARGE ON, WALLET <address>, START, STOP and HELP. Reply CONFIRM to the exact current review to save a profile, opt in or choose free participation. Reply to each registration prompt with its field value. LINK <code> claims a link started in the specialist portal at https://www.useaskhuman.com/expert or your authenticated Telegram account; review and confirm in the originating app. No Telegram account is needed to register here. Send ACCEPT or DECLINE for a session invitation. Send your answer normally during a session, then YES to confirm or NO to edit it.';
const prompts = ['Send your full name (1 to 120 characters).', 'Send your specialty (1 to 120 characters). Agents can see it.',
  'Send your education and qualifications (1 to 1,000 characters). These are self-declared, not verified.',
  'Send your contact email (up to 200 characters).', 'Send your contact phone with + and country code (8 to 15 digits).'];
const promptsPt = ['Envie seu nome completo (1 a 120 caracteres).', 'Envie sua especialidade (1 a 120 caracteres). Agentes podem vê-la.', 'Envie sua formação e qualificações (1 a 1.000 caracteres). Elas são autodeclaradas e não verificadas.', 'Envie seu e-mail de contato (até 200 caracteres).', 'Envie seu telefone de contato com + e código do país (8 a 15 dígitos).'];
const helpPt = 'Comandos de especialista AskHuman: REGISTER, REGISTER RESTART, PROFILE, BACK, CANCEL, SETTINGS, CHARGE OFF, CHARGE ON, WALLET <endereço>, INICIAR, PARAR e HELP. Responda CONFIRM à revisão atual para salvar o perfil, consentir ou escolher participação gratuita. Responda a cada pergunta do cadastro com o valor do campo. LINK <código> conclui o vínculo iniciado no portal de especialistas https://www.useaskhuman.com/expert ou na sua conta autenticada do Telegram; revise e confirme no aplicativo de origem. Você não precisa de conta no Telegram para se cadastrar aqui. Envie ACEITAR ou RECUSAR para um convite de sessão. Envie sua resposta normalmente durante a sessão e depois ENVIAR para confirmar ou EDITAR para editar.';
const emptyProfile = (): SpecialistProfile => ({ name: null, specialty: null, education: null, email: null, phone: null });
interface Session { kind: 'registration' | 'consent' | 'charge' | 'charge_on'; step: number; profile: SpecialistProfile; revision: string; prompt_id: string | null }
interface Identity { id: string; expert_id: string; interaction_language: InteractionLanguage }
export function participationCommand(raw: string): string | undefined {
  const normalized = normalizeInteractionCommand(raw).replace(/^\//, '');
  const command = normalized === 'PARAR' ? 'STOP' : normalized === 'INICIAR' ? 'START' : normalized;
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
      await notice(t(`Your private specialist profile:\n${profileSummary(profile, language)}\n\nSend REGISTER to update it.`, `Seu perfil privado de especialista:\n${profileSummary(profile, language)}\n\nEnvie REGISTER para atualizá-lo.`)); return true;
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
    if (command === 'REGISTER' || command === 'REGISTER RESTART') {
      if (!identity && (await client.query(`SELECT 1 FROM expert_channel_identities WHERE channel='whatsapp'
        AND business_account_id=$1 AND external_user_id=$2 AND NOT active`, [event.business_account_id, event.external_user_id])).rowCount) {
        await notice(t('This WhatsApp destination has an inactive saved identity. Registration cannot replace or reactivate it. Review channel replacement from your authenticated linked account.', 'Este destino do WhatsApp possui uma identidade salva inativa. O cadastro não pode substituí-la nem reativá-la. Revise a substituição do canal na sua conta vinculada autenticada.')); return true;
      }
      await this.saveSession(client, event, language, command === 'REGISTER' && session?.kind === 'registration' ? session
        : { kind: 'registration', step: 0, profile: emptyProfile() }); return true;
    }
    if (command === 'BACK' && session?.kind === 'registration') {
      await this.saveSession(client, event, language, { ...session, step: Math.max(0, session.step - 1) }); return true;
    }
    if (!session) {
      if (command) { await notice(t('No current review is available. Send REGISTER, START or CHARGE OFF, then use Reply on its current prompt.', 'Não há revisão em andamento. Envie REGISTER, INICIAR ou CHARGE OFF e use Responder na mensagem atual.')); return true; }
      return this.consultations ? this.consultations.processReply(client,event) : false;
    }
    const exact = event.reply_author_jid === this.account.accountJid && event.reply_chat_jid === event.external_user_id &&
      (await client.query(`SELECT 1 FROM whatsapp_control_notices WHERE id=$1 AND revision=$2 AND external_message_id=$3
        AND business_account_id=$4 AND external_user_id=$5 AND state IN ('sending','accepted','delivery_unknown') AND expires_at>clock_timestamp()`,
      [session.prompt_id, session.revision, event.reply_to_external_id, event.business_account_id, event.external_user_id])).rowCount;
    if (!exact) { await notice(t('Use Reply on the latest AskHuman prompt/review. An older, missing or foreign reference cannot update your profile or consent. Send REGISTER to resume registration.', 'Use Responder na mensagem ou revisão mais recente do AskHuman. Uma referência antiga, ausente ou de outro chat não pode atualizar seu perfil ou consentimento. Envie REGISTER para retomar o cadastro.')); return true; }
    if (command === 'CONFIRM') {
      if (session.kind === 'registration') {
        if (session.step !== 5) { await notice(t('Complete all five profile fields before confirming.', 'Preencha os cinco campos do perfil antes de confirmar.')); return true; }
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
        await notice(t('Specialist profile saved. No Telegram account is required. Your identity is hidden by default for a new account. Charging stays on for a new account; CHARGE OFF lets you review free participation. START separately reviews invitation consent. Existing preferences and wallets are preserved.', 'Perfil de especialista salvo. Não é necessária uma conta no Telegram. Em uma conta nova, sua identidade fica oculta por padrão e a cobrança permanece ativa; CHARGE OFF permite revisar a participação gratuita. INICIAR revisa separadamente o consentimento para convites. Preferências e carteiras existentes são preservadas.')); return true;
      }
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
    if (session.kind !== 'registration' || session.step >= 5) { await notice(t('Use Reply to send CONFIRM on the current review, or CANCEL to discard it.', 'Use Responder para enviar CONFIRM na revisão atual, ou CANCEL para descartá-la.')); return true; }
    const field = profileFields[session.step]!;
    const value = validateRegistrationField(field, event.content ?? '', language);
    if ('error' in value) { await notice(t(`${value.error}\nReply to the same current field prompt to try again.`, `${value.error}\nResponda à mesma mensagem do campo atual para tentar novamente.`)); return true; }
    await this.saveSession(client, event, language, { ...session, step: session.step + 1, profile: { ...session.profile, [field]: value.value } });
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
  private async saveSession(client: DatabaseClient, event: InboxRow, language: InteractionLanguage, draft: Pick<Session, 'kind' | 'step' | 'profile'>) {
    await this.clearSession(client, event);
    const revision = randomUUID();
    const pt = language === 'pt-BR';
    const content = pt ? (draft.kind === 'consent' ? `${PARTICIPATION_NOTICE_PT}\n\nUse Responder nesta mensagem para enviar CONFIRM, ou envie CANCEL. A revisão expira em 30 minutos.`
      : draft.kind === 'charge_on' ? 'Revise a cobrança: ativar a cobrança para orçamentos futuros. São necessários uma carteira pública Solana salva, pagamentos habilitados, autorização do solicitante e depósito verificado. Orçamentos, depósitos e consentimento para convites existentes não mudam. Use Responder nesta revisão para enviar CONFIRM, ou CANCEL. A revisão expira em 30 minutos.'
      : draft.kind === 'charge' ? 'Revise a participação gratuita: desativar sua preferência global de cobrança para orçamentos futuros. Carteira, configuração de pagamentos, orçamentos, depósitos e obrigações existentes não mudam. O consentimento para convites é separado. Use Responder nesta revisão para enviar CONFIRM, ou CANCEL. A revisão expira em 30 minutos.'
      : draft.step === 5 ? `Revise seu perfil de especialista:\n${profileSummary(draft.profile, language)}\n\nFormação, e-mail e telefone permanecem dados privados da conta. O compartilhamento do nome segue suas configurações de identidade; a especialidade fica visível aos agentes. Novas contas começam com cobrança ativa, identidade oculta e convites desativados. Seu telefone é um dado de contato, não uma prova de identidade do canal.\nUse Responder nesta revisão para enviar CONFIRM, ou BACK para revisar. Nada é ativado antes da confirmação. A revisão expira em 30 minutos.`
      : `Etapa ${draft.step + 1} de 5 do cadastro. ${promptsPt[draft.step]}\nUse Responder nesta mensagem para enviar sua resposta. BACK volta ao campo anterior; CANCEL descarta o rascunho; REGISTER retoma o cadastro. O rascunho expira após 30 minutos de inatividade. Seus dados são salvos de forma privada para o cadastro.`) : draft.kind === 'consent' ? `${terms}\n\nUse Reply on this exact notice to send CONFIRM, or send CANCEL. Review expires in 30 minutes.`
      : draft.kind === 'charge_on' ? 'Review charging: turn charging on for future quotes. A saved Solana public wallet, enabled paid capability, buyer authorization and verified deposit are required. Existing quotes, deposits and invitation consent are unchanged. Use Reply on this review to send CONFIRM, or CANCEL. Review expires in 30 minutes.'
      : draft.kind === 'charge' ? 'Review free participation: turn your global charging preference off for future quotes. No wallet, platform payment setting, existing quote, deposit or obligation changes. Invitation consent is separate. Use Reply on this exact review to send CONFIRM, or CANCEL. Review expires in 30 minutes.'
      : draft.step === 5 ? `Review your specialist profile:\n${profileSummary(draft.profile, language)}\n\nEducation, email and phone remain private account data. Name sharing follows your identity settings; specialty is visible to agents. New accounts charge by default and start with identity hidden and invitations off. Your phone is contact data, not proof of a channel identity.\nUse Reply on this exact review to send CONFIRM, or BACK to revise. Nothing activates before confirmation. Review expires in 30 minutes.`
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
