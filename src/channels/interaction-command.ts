/** Normalize only command input; answer content remains unchanged. */
export function normalizeInteractionCommand(value: string): string {
  return value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
}

export function invitationCommand(value: string): 'ACCEPT' | 'DECLINE' | undefined {
  const command = normalizeInteractionCommand(value);
  if (['ACCEPT', 'ACEITAR', 'SIM', 'YES'].includes(command)) return 'ACCEPT';
  if (['DECLINE', 'RECUSAR', 'NAO', 'NO'].includes(command)) return 'DECLINE';
  return undefined;
}
