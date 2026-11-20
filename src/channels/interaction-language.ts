export const INTERACTION_LANGUAGES = ['en', 'pt-BR'] as const;
export type InteractionLanguage = (typeof INTERACTION_LANGUAGES)[number];

export function isInteractionLanguage(value: unknown): value is InteractionLanguage {
  return value === 'en' || value === 'pt-BR';
}
