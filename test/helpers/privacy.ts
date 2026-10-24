import { PrivacyService } from '../../src/interactions/privacy.js';
import { PaymentService } from '../../src/payments/service.js';

/** Contract fixture only. This is NOT a contextual detector or MTEST evidence. */
export const syntheticPrivacy = new PrivacyService({
  inspect: () => Promise.resolve({ status: 'approved', reasons: [] }),
});
export function createTestPaymentService(
  ...args: ConstructorParameters<typeof PaymentService>
) {
  const service = new PaymentService(...args);
  service.setPrivacyService(syntheticPrivacy);
  return service;
}
