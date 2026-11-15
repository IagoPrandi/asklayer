import { describe, expect, it } from 'vitest';
import { PrivacyService, FREE_CONNECTION_POLICY_VERSION, digest } from '../src/interactions/privacy.js';

describe('Explicit first free connection content policy', () => {
  it('binds content without a reviewer verdict or automatic privacy/answer evaluation', async () => {
    const policy = PrivacyService.forFreeConnection();
    const text = 'User-selected example: example@example.invalid';
    expect(policy.configured).toBe(false);
    expect(policy.policyVersion).toBe(FREE_CONNECTION_POLICY_VERSION);
    const receipt = await policy.approve(text);
    expect(receipt).toMatchObject({ policy: FREE_CONNECTION_POLICY_VERSION, digest: digest(text) });
    expect(receipt.id).toMatch(/^[a-f0-9-]{36}$/);
    expect(receipt).not.toHaveProperty('verdict');
    expect((await policy.approveEnvelope(`${text}\nExact destination binding`, text)).digest).not.toBe(receipt.digest);
    expect(policy.warning).toContain('without contextual privacy review or automated answer validation');
  });
  it('keeps structural input validation and the separate reviewed policy unchanged', async () => {
    await expect(PrivacyService.forFreeConnection().approve('Invalid\u0000text')).rejects.toMatchObject({ code: 'CONTENT_INVALID' });
    await expect(new PrivacyService().approve('Compare methods')).rejects.toMatchObject({ code: 'PRIVACY_CHECK_UNAVAILABLE' });
  });
});
