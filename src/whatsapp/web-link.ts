import type { InteractionLanguage } from '../channels/interaction-language.js';
import type { DatabaseClient } from '../db/pool.js';
import type { InboxRow } from './inbox.js';
import { queueControlNotice } from './control-notices.js';

/** A code shown on the web is tried at most this many times (the table checks it too). */
export const WEB_LINK_ATTEMPTS = 5;
/** Name the database gives a specialist created by the link until the portal profile is saved. */
export const PENDING_PROFILE = 'Pending profile';

type ConflictCode = 'number_linked_elsewhere' | 'account_already_linked' | 'identity_inactive';
type Challenge = {
  interaction_language: InteractionLanguage; id: string; user_id: string; state: string; attempts: number; valid: boolean; account_hint: string;
  destination_account_id: string | null; destination_user_id: string | null;
};

const refusals: Record<ConflictCode, string> = {
  number_linked_elsewhere: 'This WhatsApp number is already linked to another AskHuman web account. Nothing was changed.',
  account_already_linked: 'That AskHuman web account is already linked to a specialist. Nothing was changed.',
  identity_inactive: 'This WhatsApp destination has an inactive saved identity. A link cannot replace or reactivate it. Nothing was changed.',
};
const refusalsPt: Record<ConflictCode, string> = {
  number_linked_elsewhere: 'Este número do WhatsApp já está vinculado a outra conta web do AskHuman. Nada foi alterado.',
  account_already_linked: 'Essa conta web do AskHuman já está vinculada a um especialista. Nada foi alterado.',
  identity_inactive: 'Este destino do WhatsApp possui uma identidade salva inativa. O vínculo não pode substituí-la nem reativá-la. Nada foi alterado.',
};
const INVALID_PT = 'Este código de vínculo é inválido, expirou ou já foi usado. Acesse https://www.useaskhuman.com/expert, gere um novo código entre 09:00 e 21:00 (America/Sao_Paulo) e envie a mensagem LINK completa em até 10 minutos.';
const INVALID = 'This link code is invalid, expired or already used. Open https://www.useaskhuman.com/expert, generate a new code between 09:00 and 21:00 (America/Sao_Paulo), and send the full LINK message within 10 minutes.';

const SYSTEM_ERROR_PT = 'Não foi possível concluir seu vínculo por causa de um erro no sistema do AskHuman. Nada foi alterado. Envie a mensagem LINK novamente; se o código expirou, acesse https://www.useaskhuman.com/expert, gere um novo código entre 09:00 e 21:00 (America/Sao_Paulo) e envie a mensagem LINK completa em até 10 minutos.';
const SYSTEM_ERROR = 'We could not finish linking your number because of an AskHuman system error. Nothing was changed. Send the LINK message again; if the code has expired, open https://www.useaskhuman.com/expert, generate a new code between 09:00 and 21:00 (America/Sao_Paulo), and send the full LINK message within 10 minutes.';

/**
 * Text for a sender whose `LINK` message could not be processed because of a system error (its retries are spent). The portal code
 * carries the language; a code the portal did not create has none, so both languages are sent rather than guessing one.
 */
export async function linkSystemErrorNotice(client: DatabaseClient, row: Pick<InboxRow, 'link_code_hash'>): Promise<string> {
  const language = (await client.query<{ interaction_language: InteractionLanguage }>(
    'SELECT interaction_language FROM expert_web_link_challenges WHERE code_hash=$1', [row.link_code_hash])).rows[0]?.interaction_language;
  return language === 'pt-BR' ? SYSTEM_ERROR_PT : language === 'en' ? SYSTEM_ERROR : `${SYSTEM_ERROR_PT}\n\n${SYSTEM_ERROR}`;
}

/**
 * Resolves `LINK <code>` for a code that the portal created (`expert_web_link_challenges`). Runs inside the transaction of the
 * authenticated inbox event, so the sender is the WhatsApp number that holds the chat: it proves the number to the web account.
 * Returns `undefined` when the code is not a web code (the caller then tries the Telegram-started challenge), otherwise the
 * outcome, after queueing the explicit answer to the sender. A repeated code from the same number answers the same way and
 * changes nothing; every other reuse, an expired code or a conflict is refused and says so.
 */
export async function resolveWebLink(client: DatabaseClient, row: InboxRow): Promise<'claimed' | 'rejected' | undefined> {
  const challenge = (await client.query<Challenge>(`SELECT id,user_id,state,attempts,account_hint,destination_account_id,destination_user_id,interaction_language,
    expires_at>clock_timestamp() AS valid FROM expert_web_link_challenges WHERE code_hash=$1 FOR UPDATE`, [row.link_code_hash])).rows[0];
  if (!challenge) return undefined;
  const pt = challenge.interaction_language === 'pt-BR';
  const reply = (content: string) => queueControlNotice(client, row, content);
  // Lock order shared with the Telegram claim and the chat commands: challenge, then destination.
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
    [JSON.stringify(['whatsapp', row.business_account_id, row.external_user_id])]);
  if (challenge.attempts >= WEB_LINK_ATTEMPTS) return 'rejected';
  await client.query('UPDATE expert_web_link_challenges SET attempts=attempts+1 WHERE id=$1', [challenge.id]);
  if (!challenge.valid || !['pending', 'consumed'].includes(challenge.state)) {
    await reply(pt ? INVALID_PT : INVALID);
    return 'rejected';
  }
  if (challenge.state === 'consumed') {
    if (challenge.destination_account_id !== row.business_account_id || challenge.destination_user_id !== row.external_user_id) {
      await reply(pt ? INVALID_PT : INVALID);
      return 'rejected';
    }
    await reply(pt ? `Este número do WhatsApp já está vinculado à conta web do AskHuman ${challenge.account_hint}.` : `This WhatsApp number is already linked to the AskHuman web account ${challenge.account_hint}.`);
    return 'claimed';
  }

  const refuse = async (code: ConflictCode) => {
    await client.query(`UPDATE expert_web_link_challenges SET state='revoked',outcome='conflict',conflict_code=$2,
      destination_account_id=$3,destination_user_id=$4,resolved_at=clock_timestamp() WHERE id=$1`,
    [challenge.id, code, row.business_account_id, row.external_user_id]);
    await reply(pt ? refusalsPt[code] : refusals[code]);
    return 'rejected' as const;
  };
  if ((await client.query('SELECT 1 FROM expert_accounts WHERE user_id=$1', [challenge.user_id])).rowCount) return refuse('account_already_linked');

  const known = (await client.query<{ expert_id: string }>(`SELECT expert_id FROM expert_channel_identities
    WHERE channel='whatsapp' AND business_account_id=$1 AND external_user_id=$2`, [row.business_account_id, row.external_user_id])).rows[0];
  let expertId: string;
  let outcome: 'linked' | 'claimed';
  if (known) {
    // Same lock order as the chat commands: the specialist, then the identity.
    await client.query('SELECT id FROM experts WHERE id=$1 FOR UPDATE', [known.expert_id]);
    const identity = (await client.query<{ active: boolean; owner: string | null }>(`SELECT i.active,a.user_id AS owner
      FROM expert_channel_identities i LEFT JOIN expert_accounts a ON a.expert_id=i.expert_id
      WHERE i.channel='whatsapp' AND i.business_account_id=$1 AND i.external_user_id=$2 FOR UPDATE OF i`,
    [row.business_account_id, row.external_user_id])).rows[0]!;
    if (!identity.active) return refuse('identity_inactive');
    if (identity.owner !== null) return refuse('number_linked_elsewhere');
    expertId = known.expert_id;
    outcome = 'claimed';
  } else {
    // NOT NULL since the first migration: the name and specialty stay a placeholder until the profile is saved, and a
    // specialist with no saved profile is never eligible (expert_can_participate reads profile_updated_at).
    expertId = (await client.query<{ id: string }>(`INSERT INTO experts(name,specialty,preferred_channel,interaction_language)
      VALUES($1,$1,'whatsapp',$2) RETURNING id`, [PENDING_PROFILE, challenge.interaction_language])).rows[0]!.id;
    await client.query(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id)
      VALUES($1,'whatsapp',$2,$3)`, [expertId, row.business_account_id, row.external_user_id]);
    outcome = 'linked';
  }
  await client.query('INSERT INTO expert_accounts(user_id,expert_id) VALUES($1,$2)', [challenge.user_id, expertId]);
  await client.query(`INSERT INTO expert_review_events(expert_id,kind,actor) VALUES($1,$2,'expert')`, [expertId, outcome]);
  await client.query(`UPDATE expert_web_link_challenges SET state='consumed',outcome=$2,expert_id=$3,
    destination_account_id=$4,destination_user_id=$5,resolved_at=clock_timestamp() WHERE id=$1`,
  [challenge.id, outcome, expertId, row.business_account_id, row.external_user_id]);
  await reply(pt ? (outcome === 'linked'
    ? `Seu número do WhatsApp agora está vinculado à conta web do AskHuman ${challenge.account_hint}. Volte ao portal https://www.useaskhuman.com/expert para concluir seu perfil e os termos de participação. Se não foi você, entre em contato com o suporte do AskHuman.`
    : `Seu cadastro de especialista no AskHuman agora está vinculado à conta web ${challenge.account_hint}. Seu perfil e suas configurações de cobrança e consentimento não foram alterados. Volte ao portal https://www.useaskhuman.com/expert para revisar sua lista de etapas. Se não foi você, entre em contato com o suporte do AskHuman.`) : outcome === 'linked'
    ? `Your WhatsApp number is now linked to the AskHuman web account ${challenge.account_hint}. Return to the portal to finish your profile and the participation terms at https://www.useaskhuman.com/expert. If this was not you, contact AskHuman support.`
    : `Your existing AskHuman specialist registration is now linked to the web account ${challenge.account_hint}. Your profile, charging and consent settings were not changed. Return to the portal to review your checklist at https://www.useaskhuman.com/expert. If this was not you, contact AskHuman support.`);
  return 'claimed';
}
