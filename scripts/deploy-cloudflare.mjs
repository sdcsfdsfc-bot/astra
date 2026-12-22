import { execFileSync } from 'node:child_process';
import { readFile, unlink, writeFile } from 'node:fs/promises';

const config = JSON.parse(await readFile('wrangler.jsonc', 'utf8'));
const database = config.d1_databases.find(binding => binding.binding === 'DB');
const configPath = 'wrangler.deploy.json';

function wrangler(args, capture = false) {
  return execFileSync('npx', ['--yes', 'wrangler@4.92.0', ...args], {
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
  });
}

function findDatabase() {
  const databases = JSON.parse(wrangler(['d1', 'list', '--json'], true));
  return databases.find(candidate => candidate.name === database.database_name);
}

let existing = findDatabase();
if (!existing) {
  wrangler(['d1', 'create', database.database_name, '--no-update-config']);
  existing = findDatabase();
}
if (!existing?.uuid) throw new Error('The Cloudflare build token must be able to read the Astra D1 database.');
database.database_id = existing.uuid;

await writeFile(configPath, JSON.stringify(config, null, 2) + '\n', { flag: 'wx' });
try {
  wrangler(['d1', 'migrations', 'apply', 'DB', '--remote', '--force', '--config', configPath]);
  wrangler(['deploy', '--config', configPath]);
} finally {
  await unlink(configPath);
}
