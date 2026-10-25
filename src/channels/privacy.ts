import type { ChannelAddress } from './transport.js';
import { digest } from '../interactions/privacy.js';

/** Bind review to the exact route without disclosing its private provider IDs.
 * Recompute from the authenticated address at enqueue, acceptance and dispatch;
 * the actual address stays inside the transport boundary, never shared content.
 */
export function privacyDestination(destination: ChannelAddress) {
  return {
    version: 1 as const,
    channel: destination.channel,
    digest: digest(JSON.stringify([
      destination.channel,
      destination.businessAccountId,
      destination.externalUserId,
    ])),
  };
}
