/**
 * What an agent sees of the specialist, from the values on the form and the visibility choices. One rule for the card "How the
 * agent sees you" and the sentence of the last activation step, on the server (first render) and in the browser (every change).
 * It mirrors `readPublicExpert`: the name decides the contact, and a field without a value shares nothing.
 */
export type AgentViewInput = {
  name: string; specialty: string; organization: string; country: string; email: string; linkedin: string;
  shareName: boolean; shareOrganization: boolean; shareLocation: boolean; shareEmail: boolean; shareLinkedin: boolean;
};
export type Shared = 'specialty' | 'name' | 'organization' | 'country' | 'email' | 'linkedin';
export type AgentView = {
  /** Undefined: the name is not shared, the agent sees an anonymous specialist. Empty: shared, but not filled in yet. */
  name: string | undefined;
  /** Specialty, then organization and country when shared and filled in. */
  line: string[];
  email: string | undefined;
  /** The address without its scheme, as the card shows it. */
  linkedin: string | undefined;
  shared: Shared[];
};

const clean = (raw: string): string => raw.trim();

export function agentView(input: AgentViewInput): AgentView {
  const name = input.shareName ? clean(input.name) : '';
  const organization = input.shareOrganization ? clean(input.organization) : '';
  const country = input.shareLocation ? clean(input.country) : '';
  const email = input.shareName && input.shareEmail ? clean(input.email) : '';
  const linkedin = input.shareName && input.shareLinkedin ? clean(input.linkedin) : '';
  const shared: Shared[] = ['specialty'];
  if (name) shared.push('name');
  if (organization) shared.push('organization');
  if (country) shared.push('country');
  if (email) shared.push('email');
  if (linkedin) shared.push('linkedin');
  return {
    name: input.shareName ? name : undefined,
    line: [clean(input.specialty), organization, country].filter(part => part !== ''),
    email: email || undefined,
    linkedin: linkedin ? linkedin.replace(/^https?:\/\/(?:www\.)?/i, '') : undefined,
    shared,
  };
}

/** "a, b and c" in the language of the page (English without the serial comma, as the rest of the portal writes it). */
export const listOf = (language: string, items: readonly string[]): string =>
  new Intl.ListFormat(language === 'en' ? 'en-GB' : language, { style: 'long', type: 'conjunction' }).format(items);
