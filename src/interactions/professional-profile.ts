import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import {
  professionalFields,
  professionalProfileSchema,
  publicProfessionalSchema,
  specializationTags,
  type ProfessionalProfile,
} from './schema.js';
import type { TelegramNoticeService } from '../telegram/notices.js';
export function presentProfessionalProfile(
  row:
    | {
        published: ProfessionalProfile | null;
        additional_information: string | null;
        version: number | null;
        updated_at: Date | null;
      }
    | undefined,
) {
  if (!row?.published || (!Object.keys(row.published).length && !row.additional_information)) return undefined;
  return publicProfessionalSchema.parse({
    ...professionalProfileSchema.parse(row.published),
    ...(row.additional_information ? { additionalInformation: row.additional_information } : {}),
    source: 'Self-declared' as const,
    version: row.version!,
    updatedAt: row.updated_at!.toISOString(),
  });
}

export async function readProfessionalProfile(
  client: DatabaseClient,
  expertId: string,
) {
  const row = (
    await client.query<{
      published: ProfessionalProfile;
      additional_information: string | null;
      version: number;
      updated_at: Date;
    }>(
      'SELECT published,additional_information,version,updated_at FROM expert_professional_profiles WHERE expert_id=$1',
      [expertId],
    )
  ).rows[0];
  // Reject corrupted storage, never project unknown keys or private registration data.
  return presentProfessionalProfile(row);
}

/** Only authenticated Telegram sender IDs can edit a profile. Publication is per value/version. */
export class ProfessionalProfileService {
  constructor(
    private readonly pool: DatabasePool,
    private readonly notices: TelegramNoticeService,
  ) {}
  async handle(input: {
    updateId: number;
    telegramUserId: string;
    privateChat: boolean;
    text: string;
    reply: boolean;
  }) {
    if (!/^\/professional(?:@[A-Za-z0-9_]+)?(?:\s|$)/.test(input.text))
      return false;
    if (!input.privateChat) return true;
    await withTransaction(this.pool, async (client) => {
      const expert = (
        await client.query<{ id: string }>(
          'SELECT id FROM experts WHERE telegram_user_id=$1 FOR UPDATE',
          [input.telegramUserId],
        )
      ).rows[0];
      if (!expert) return;
      const claimed = await client.query(
        'INSERT INTO telegram_updates(telegram_update_id) VALUES($1) ON CONFLICT DO NOTHING RETURNING telegram_update_id',
        [input.updateId],
      );
      if (!claimed.rowCount) return;
      const notice = (content: string) =>
        this.notices.enqueue(client, {
          key: `professional:${input.updateId}`,
          userId: input.telegramUserId,
          updateId: input.updateId,
          content,
        });
      if (input.reply)
        return notice(
          'Professional profile controls are global. Send /professional without Reply.',
        );
      await client.query(
        'INSERT INTO expert_professional_profiles(expert_id) VALUES($1) ON CONFLICT DO NOTHING',
        [expert.id],
      );
      const row = (
        await client.query<{
          draft: ProfessionalProfile;
          published: ProfessionalProfile;
          version: number;
          previewed_version: number | null;
        }>(
          'SELECT draft,published,version,previewed_version FROM expert_professional_profiles WHERE expert_id=$1 FOR UPDATE',
          [expert.id],
        )
      ).rows[0]!;
      const parts = input.text.trim().split(/\s+/);
      const action = parts[1] ?? 'preview';
      const field = parts[2] as (typeof professionalFields)[number];
      const usage = `Use /professional preview; /professional set <field> <value>; /professional publish <field> <preview version>; or /professional hide <field>. Fields: specializations, country, region, practiceContexts, publicEducation, languages. Separate list items with |. Specialization tags: ${specializationTags.join(', ')}. Free for every specialist; identity unlock is not required.`;
      if (action === 'preview') {
        await client.query(
          'UPDATE expert_professional_profiles SET previewed_version=version WHERE expert_id=$1',
          [expert.id],
        );
        const lines = professionalFields.map(
          (key) =>
            `${key}: ${row.draft[key] === undefined ? 'Not provided' : JSON.stringify(row.draft[key])} (${row.published[key] === undefined ? 'hidden' : 'published'})`,
        );
        return notice(
          [
            `Professional profile preview — version ${row.version}`,
            ...lines,
            'Self-declared. Detailed qualifications may make you identifiable. Review institutions, employers, graduation years and rare combinations; generalize unnecessary detail. Publishing does not unlock your name or contact.',
            'Each publish command explicitly authorizes only that field at this version. Changed values become hidden until authorized again. Private registration education is never copied.',
            usage,
          ].join('\n'),
        );
      }
      if (!professionalFields.includes(field)) return notice(usage);
      if (action === 'set') {
        const value = parts.slice(3).join(' ');
        const list = [
          'specializations',
          'practiceContexts',
          'languages',
        ].includes(field);
        const parsed = professionalProfileSchema.safeParse({
          [field]: list ? value.split('|').map((v) => v.trim()) : value,
        });
        if (!parsed.success || /[\p{Cc}\p{Cf}]/u.test(value))
          return notice(
            'Invalid professional field. Use one line within the profile limits.',
          );
        const draft = { ...row.draft, ...parsed.data };
        const published = { ...row.published };
        delete published[field];
        await client.query(
          'UPDATE expert_professional_profiles SET draft=$2,published=$3,version=version+1,updated_at=clock_timestamp() WHERE expert_id=$1',
          [expert.id, JSON.stringify(draft), JSON.stringify(published)],
        );
      } else if (action === 'publish') {
        if (
          parts.length !== 4 ||
          parts[3] !== String(row.version) ||
          row.previewed_version !== row.version ||
          row.draft[field] === undefined
        )
          return notice(
            'Publication requires the current preview version and a provided value. Review /professional preview first.',
          );
        await client.query(
          'UPDATE expert_professional_profiles SET published=published || $2::jsonb,version=version+1,updated_at=clock_timestamp() WHERE expert_id=$1',
          [expert.id, JSON.stringify({ [field]: row.draft[field] })],
        );
      } else if (action === 'hide' && parts.length === 3) {
        await client.query(
          'UPDATE expert_professional_profiles SET published=published - $2,version=version+1,updated_at=clock_timestamp() WHERE expert_id=$1',
          [expert.id, field],
        );
      } else return notice(usage);
      await client.query(
        'INSERT INTO professional_profile_events(expert_id,version,action,fields) VALUES($1,$2,$3,$4)',
        [expert.id, row.version + 1, action, [field]],
      );
      return notice(
        `Professional field ${field}: ${action === 'publish' ? 'published with your authorization' : action === 'hide' ? 'hidden from future reads' : 'saved as a hidden draft'}. Review /professional preview. Copies already received cannot be recalled.`,
      );
    });
    await this.notices.flush();
    return true;
  }
}
