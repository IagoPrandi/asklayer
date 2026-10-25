import { describe, expect, it } from 'vitest';
import { privacyDestination } from '../src/channels/privacy.js';
import { channelTextEnvelope } from '../src/channels/outbox.js';
import { PrivacyService } from '../src/interactions/privacy.js';
import type { ChannelAddress } from '../src/channels/transport.js';

const destination: ChannelAddress = {
  channel: 'whatsapp', businessAccountId: 'baileys:synthetic-private-account',
  externalUserId: '15550001111@s.whatsapp.net',
};
const row = {identityId:'8cecf56c-4b51-4c90-8c1c-e1084f92081c',sourceKey:'synthetic-question',purpose:'question' as const,
  content:'Compare forecast receipts with actual receipts and explain uncertainty.'};

describe('privacy-bound channel routing', () => {
  it('keeps private route IDs out of contextual review while retaining exact shared content', () => {
    const text = channelTextEnvelope(row,destination);
    const envelope = JSON.parse(text) as Record<string,unknown>;
    expect(envelope.content).toBe(row.content);
    expect(envelope.identityId).toBe(row.identityId);
    expect(envelope.sourceKey).toBe(row.sourceKey);
    expect(envelope.destination).toBeUndefined();
    expect(envelope.destinationBinding).toEqual(privacyDestination(destination));
    expect(text).not.toContain(destination.businessAccountId);
    expect(text).not.toContain(destination.externalUserId);
    expect(text).not.toContain('15550001111');
  });

  it.each([
    {channel:'telegram' as const},
    {businessAccountId:'baileys:another-private-account'},
    {externalUserId:'15550002222@s.whatsapp.net'},
    {externalUserId:'778899@lid'},
  ])('binds every route component so a changed destination cannot reuse approval: %j', change => {
    const changed = {...destination,...change};
    expect(privacyDestination(changed).digest).not.toBe(privacyDestination(destination).digest);
    expect(channelTextEnvelope(row,changed)).not.toBe(channelTextEnvelope(row,destination));
  });

  it('uses a canonical route tuple independent of object property order', () => {
    expect(privacyDestination({externalUserId:destination.externalUserId,channel:destination.channel,
      businessAccountId:destination.businessAccountId})).toEqual(privacyDestination(destination));
  });

  it('never strips identifying shared text or exempts it from the privacy gate', async () => {
    let reviews = 0;
    const privacy = new PrivacyService({inspect:()=>{reviews++;return Promise.resolve({status:'approved' as const,reasons:[]});}});
    const content = 'Compare the forecast. Contact me at +15550003333 for the account details.';
    const text = channelTextEnvelope({...row,content},destination);
    expect((JSON.parse(text) as Record<string,unknown>).content).toBe(content);
    await expect(privacy.approveEnvelope(text,content)).rejects.toMatchObject({code:'PRIVACY_BLOCKED'});
    expect(reviews).toBe(0);
  });
});
