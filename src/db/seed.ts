import { fileURLToPath } from 'node:url';
import { createPool, type DatabasePool } from './pool.js';

interface SeedExpert {
  name: string;
  specialty: string;
  telegramUserId: string;
}

function getSeedExperts(env: NodeJS.ProcessEnv): SeedExpert[] {
  return [
    {
      name: 'Alex Morgan',
      specialty: 'B2B SaaS',
      telegramUserId: env.SEED_EXPERT_1_TELEGRAM_ID ?? '100000001',
    },
    {
      name: 'Jordan Lee',
      specialty: 'Retail Operations',
      telegramUserId: env.SEED_EXPERT_2_TELEGRAM_ID ?? '100000002',
    },
    {
      name: 'Taylor Kim',
      specialty: 'Logistics',
      telegramUserId: env.SEED_EXPERT_3_TELEGRAM_ID ?? '100000003',
    },
  ];
}

export async function seedExperts(
  pool: DatabasePool,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const experts = getSeedExperts(env);
  const telegramUserIds = experts.map(({ telegramUserId }) => telegramUserId);
  if (new Set(telegramUserIds).size !== telegramUserIds.length) {
    throw new Error('Seed expert Telegram user IDs must be unique');
  }

  for (const [index, expert] of experts.entries()) {
    // Errors name the configuration slot, never the expert (privacy PRD, section 10).
    if (!/^\d{1,19}$/.test(expert.telegramUserId)) {
      throw new Error(`Invalid Telegram user ID configured for SEED_EXPERT_${index + 1}_TELEGRAM_ID`);
    }

    await pool.query(
      `
        INSERT INTO experts (name, specialty, telegram_user_id)
        VALUES ($1, $2, $3)
        ON CONFLICT (telegram_user_id) DO UPDATE
        SET name = EXCLUDED.name, specialty = EXCLUDED.specialty
        WHERE experts.profile_updated_at IS NULL
      `,
      [expert.name, expert.specialty, expert.telegramUserId],
    );
  }
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) throw new Error('DATABASE_URL is required');

  const pool = createPool(databaseUrl);
  try {
    await seedExperts(pool);
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}
