import type { z } from 'zod';
import type { InteractionLanguage } from '../channels/interaction-language.js';
import type { feedbackInputSchema } from './schema.js';

type Criteria = z.infer<typeof feedbackInputSchema>['criteria'];
const labels: Record<keyof Criteria, string> = {
  relevance: 'Relevância', completeness: 'Completude', clarity: 'Clareza', usefulness: 'Utilidade',
};
const assessment: Record<Criteria[keyof Criteria], string> = {
  met: 'Atendido', partially_met: 'Parcialmente atendido', not_met: 'Não atendido', not_assessed: 'Não avaliado',
};

export function feedbackText(criteria: Criteria, dimensions: (keyof Criteria)[], comment: string, language: InteractionLanguage) {
  const pt = language === 'pt-BR';
  const heading = pt ? 'Feedback sobre sua resposta à consulta' : 'Feedback on your consultation answer';
  const items = dimensions.map(dimension => pt
    ? `${labels[dimension]}: ${assessment[criteria[dimension]]}`
    : `${dimension}: ${criteria[dimension]}`);
  const closing = pt ? 'Você não precisa responder nem fazer nenhum trabalho adicional.' : 'No response or additional work is requested.';
  return `${heading}\n${items.join('\n')}\n${comment}\n\n${closing}`;
}
