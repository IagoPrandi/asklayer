import { mkdir, open, readFile, readdir, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { digest } from '../../interactions/privacy.js';
import { whatsappLinkHash, type WhatsAppEvent } from '../events.js';
import type { StagedWhatsAppLink } from '../inbox.js';
import { individualJid } from './identity.js';

const maxAge = 24 * 60 * 60 * 1000;
const maxEntries = 1024;
const filename = /^\d{13}-[a-f0-9]{64}\.link$/;
const record = z.object({ key: z.string().regex(/^message:[a-f0-9]{64}$/), messageId: z.string().min(1).max(256),
  userId: z.string().min(1).max(128), timestamp: z.iso.datetime().transform(value => new Date(value)),
  hash: z.string().regex(/^[a-f0-9]{64}$/) });

/** Under the paired account's private volume and exclusive runtime lock. Never stores message text or raw codes. */
export class BaileysLinkInbox {
  private readonly directory: string;

  constructor(authDirectory: string, namespace: string) {
    this.directory = join(authDirectory, `link-inbox-${digest(namespace)}`);
  }

  async initialize(): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    for (const name of await readdir(this.directory)) {
      if (name.endsWith('.tmp') && filename.test(name.slice(0, -4))) await unlink(join(this.directory, name));
    }
  }

  /** Called serially by verified socket ingress. Return only the events still needing the normal live path. */
  async stage(events: WhatsAppEvent[]): Promise<WhatsAppEvent[]> {
    const remaining: WhatsAppEvent[] = [];
    for (const event of events) {
      const hash = event.kind === 'text' && !event.replyTo ? whatsappLinkHash(event.content) : undefined;
      if (!hash) { remaining.push(event); continue; }
      if (!event.timestamp || !event.userId || !event.messageId) throw new Error('BAILEYS_LINK_EVENT_INVALID');
      const receivedAt = event.timestamp.getTime();
      const now = Date.now();
      if (receivedAt <= now - maxAge || receivedAt > now + 5 * 60 * 1000) continue;
      const name = `${receivedAt}-${digest(event.key)}.link`;
      const names = (await readdir(this.directory)).filter(entry => filename.test(entry));
      if (names.includes(name)) continue;
      if (names.length >= maxEntries) throw new Error('BAILEYS_LINK_INBOX_FULL');
      const temp = join(this.directory, `${name}.tmp`);
      const entry = { key: event.key, messageId: event.messageId, userId: event.userId, timestamp: event.timestamp, hash };
      const file = await open(temp, 'w', 0o600);
      try { await file.writeFile(JSON.stringify(entry)); await file.sync(); }
      finally { await file.close(); }
      await rename(temp, join(this.directory, name));
      if (process.platform === 'linux') {
        const directory = await open(this.directory, 'r');
        try { await directory.sync(); } finally { await directory.close(); }
      }
    }
    return remaining;
  }

  /** Only delete after database commit. If cleanup fails, the same provider event is deduplicated on retry. */
  async drain(persist: (entry: StagedWhatsAppLink) => Promise<void>): Promise<void> {
    const names = (await readdir(this.directory)).filter(name => filename.test(name)).sort();
    for (const name of names.slice(0, 50)) {
      const path = join(this.directory, name);
      if (Number(name.slice(0, 13)) > Date.now() - maxAge) {
        const entry = record.parse(JSON.parse(await readFile(path, 'utf8')));
        if (individualJid(entry.userId) !== entry.userId || name !== `${entry.timestamp.getTime()}-${digest(entry.key)}.link`)
          throw new Error('BAILEYS_LINK_INBOX_INVALID');
        await persist(entry);
      }
      await unlink(path);
    }
  }
}
