/**
 * The only place that defines how much text a specialist may send. Migration 043 uses the same numbers in its CHECK constraints
 * (a test keeps both in step).
 */
/** The largest text message WhatsApp itself allows, so the channel never reaches a size discard. */
export const MAX_EXPERT_MESSAGE_CHARACTERS = 65_536;
/** The largest answer the specialist can confirm and the portal and the agent receive. */
export const MAX_EXPERT_ANSWER_CHARACTERS = 200_000;
