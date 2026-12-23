// Khởi động API trong Docker: chờ xong migration, nạp dữ liệu mẫu nếu CSDL còn trống, rồi chạy API.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

process.chdir('/app/apps/api');

// Khoá ký phiên đăng nhập: lấy từ apps/api/.env nếu có, không thì tự sinh một lần và giữ trong volume.
if (!process.env.JWT_ACCESS_SECRET) {
  const file = '/data/jwt-secret';
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 });
  process.env.JWT_ACCESS_SECRET = readFileSync(file, 'utf8').trim();
}

function run(title, command, args) {
  console.log(`> ${title}`);
  const { status } = spawnSync(`node_modules/.bin/${command}`, args, { stdio: 'inherit' });
  if (status !== 0) {
    console.error(`Lỗi ở bước: ${title}`);
    process.exit(1);
  }
}

async function countUsers() {
  const { Client } = createRequire('/app/apps/api/package.json')('pg');
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    return (await client.query('SELECT count(*)::int AS n FROM users')).rows[0].n;
  } finally {
    await client.end();
  }
}

run('Cập nhật cấu trúc CSDL', 'prisma', ['migrate', 'deploy']);
if ((await countUsers()) === 0) {
  run('Nạp dữ liệu nền', 'tsx', ['prisma/seed.ts']);
  if (process.env.SEED_DEMO !== 'false') run('Nạp dữ liệu demo', 'tsx', ['prisma/seed-demo.ts']);
}

await import('/app/apps/api/dist/main.js');
