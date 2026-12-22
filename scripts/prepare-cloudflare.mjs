import { appendFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const databaseId = process.env.CLOUDFLARE_D1_DATABASE_ID?.trim();
const ownerEmail = process.env.PILGISIL_OWNER_EMAIL?.trim();

if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(databaseId ?? '') || databaseId === '00000000-0000-4000-8000-000000000000') {
  throw new Error('CLOUDFLARE_D1_DATABASE_ID must be the ID of the production D1 database.');
}
if (!ownerEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) {
  throw new Error('PILGISIL_OWNER_EMAIL must be the email used in Cloudflare Access.');
}
const actionsEnv = process.env.GITHUB_ENV;
const runnerTemp = process.env.RUNNER_TEMP;
if (!actionsEnv || !runnerTemp) throw new Error('Run inside GitHub Actions.');

const config = JSON.parse(await readFile('wrangler.jsonc', 'utf8'));
config.d1_databases.find(binding => binding.binding === 'DB').database_id = databaseId;
const configPath = 'wrangler.deploy.json';
await writeFile(configPath, JSON.stringify(config, null, 2) + '\n');

const directory = await mkdtemp(join(runnerTemp, 'astra-worker-'));
const secretsPath = join(directory, 'secrets.json');
await writeFile(secretsPath, JSON.stringify({ PILGISIL_OWNER_EMAIL: ownerEmail }), { mode: 0o600, flag: 'wx' });
await appendFile(actionsEnv, `ASTRA_WRANGLER_CONFIG=${configPath}\nASTRA_WORKER_SECRETS=${secretsPath}\n`);
