// Jalankan fail SQL dalam db/migrations/ mengikut urutan, setiap satu dalam transaksi sendiri.
// Fail yang sudah dijalankan direkod dalam jadual schema_migrations dan tidak dijalankan semula.
//
//   npm run db:migrate
//
// Guna MIGRATION_DATABASE_URL (sambungan terus Supabase, port 5432) jika ada,
// jika tidak DATABASE_URL.
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import postgres from 'postgres';

const url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
if (!url) {
  console.error('Tetapkan DATABASE_URL (atau MIGRATION_DATABASE_URL) dalam .env dahulu.');
  process.exit(1);
}

const local = ['localhost', '127.0.0.1', '::1'].includes(new URL(url).hostname);
const sql = postgres(url, { ssl: local ? false : 'require', max: 1, onnotice: () => {} });
const folder = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');

try {
  await sql`
    create table if not exists schema_migrations (
      nama            text primary key,
      dijalankan_pada timestamptz not null default now()
    )`;
  // Jadual dalaman: kunci daripada Data API Supabase juga.
  await sql`alter table schema_migrations enable row level security`;

  const sudah = new Set((await sql`select nama from schema_migrations`).map((r) => r.nama));
  const fail = (await readdir(folder)).filter((f) => f.endsWith('.sql')).sort();

  let dijalankan = 0;
  for (const f of fail) {
    if (sudah.has(f)) continue;
    const isi = await readFile(path.join(folder, f), 'utf8');
    await sql.begin(async (tx) => {
      await tx.unsafe(isi);
      await tx`insert into schema_migrations (nama) values (${f})`;
    });
    console.log(`✔ ${f}`);
    dijalankan++;
  }

  console.log(dijalankan ? `Selesai: ${dijalankan} migrasi dijalankan.` : 'Tiada migrasi baru.');
} catch (err) {
  console.error(`✘ Migrasi gagal: ${err.message}`);
  process.exitCode = 1;
} finally {
  await sql.end();
}
