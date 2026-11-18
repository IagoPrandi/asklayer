import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Mailer, OutgoingEmail } from '../../src/accounts/mailer.js';

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/**
 * Preview tool declared by `PORTAL_PREVIEW_MAILER=file`: the sign-in e-mail is written to a file instead of being sent, so a
 * person can open the magic link without a mail provider. It is not a fallback of the portal, which always builds its mailer
 * from configuration: the preview script refuses to start without the explicit variable, and this class refuses any origin that
 * is not loopback, so a link that grants a session can never be written for a real deployment.
 */
export class FileMailer implements Mailer {
  private sequence = 0;

  constructor(private readonly origin: string, private readonly directory: string) {
    let url: URL;
    try { url = new URL(origin); } catch { throw new Error('PORTAL_PREVIEW_MAILER_ORIGIN_INVALID'); }
    if (url.origin !== origin || url.protocol !== 'http:' || !LOOPBACK_HOSTS.includes(url.hostname))
      throw new Error('PORTAL_PREVIEW_MAILER_REQUIRES_LOOPBACK_ORIGIN');
  }

  async send(email: OutgoingEmail): Promise<void> {
    // The link carries the session of whoever opens it: it may only point at the loopback preview.
    if (!email.text.includes(this.origin)) throw new Error('PORTAL_PREVIEW_MAILER_REQUIRES_LOOPBACK_ORIGIN');
    await mkdir(this.directory, { recursive: true });
    const name = `${new Date().toISOString().replace(/[:.]/g, '-')}-${String(++this.sequence).padStart(3, '0')}.txt`;
    const file = join(this.directory, name);
    await writeFile(file, `To: ${email.to}\nSubject: ${email.subject}\n\n${email.text}\n`, { encoding: 'utf8', flag: 'wx' });
    process.stdout.write(`Preview e-mail written to ${file}\n`);
  }
}
