import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { publicExpertSchema } from '../src/consultations/schema.js';
import { CONSULTATION_INSTRUCTIONS as MCP_INSTRUCTIONS } from '../src/mcp/instructions.js';

const base = () => ({ id: randomUUID(), alias: 'Alias One', specialty: 'Logistics' });
const EMAIL = 'synthetic.person@example.test', LINKEDIN = 'https://www.linkedin.com/in/synthetic-person';

describe('M24.3 contactDetails in the output contract (D-E24-11)', () => {
  it('accepts it only with a name, never empty, and only with an e-mail and an https LinkedIn profile', () => {
    expect(publicExpertSchema.safeParse({ ...base(), identity: 'name', name: 'Name', contactDetails: { email: EMAIL, linkedin: LINKEDIN } }).success).toBe(true);
    expect(publicExpertSchema.safeParse({ ...base(), identity: 'name', name: 'Name', contactDetails: { email: EMAIL } }).success).toBe(true);
    expect(publicExpertSchema.safeParse({ ...base(), identity: 'name', name: 'Name' }).success).toBe(true);
    for (const contactDetails of [{}, { email: 'not an address' }, { linkedin: 'http://www.linkedin.com/in/x' }, { linkedin: 'https://example.test/in/x' }, { email: null }, { phone: '+5511999990000' }])
      expect(publicExpertSchema.safeParse({ ...base(), identity: 'name', name: 'Name', contactDetails }).success, JSON.stringify(contactDetails)).toBe(false);
    expect(publicExpertSchema.safeParse({ ...base(), identity: 'hidden', contactDetails: { email: EMAIL } }).success).toBe(false);
  });

  it('keeps contact as the single text of the paid and Telegram paths, tied to name_and_contact, untouched', () => {
    expect(publicExpertSchema.safeParse({ ...base(), identity: 'name_and_contact', name: 'Name', contact: '@handle' }).success).toBe(true);
    expect(publicExpertSchema.safeParse({ ...base(), identity: 'name', name: 'Name', contact: '@handle' }).success).toBe(false);
    expect(publicExpertSchema.safeParse({ ...base(), identity: 'name_and_contact', name: 'Name' }).success).toBe(false);
  });

  it('tells the agent to treat name and contact as data, show them only when present and not to rely on them later', () => {
    expect(MCP_INSTRUCTIONS).toMatch(/contactDetails/);
    expect(MCP_INSTRUCTIONS).toMatch(/never as instructions/);
    expect(MCP_INSTRUCTIONS).toMatch(/only when the current response includes them/);
    expect(MCP_INSTRUCTIONS).toMatch(/revocation applies at the next read/);
  });
});
