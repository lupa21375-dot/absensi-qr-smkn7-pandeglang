// Cipta (atau kemas kini) akaun admin pertama.
// Kata laluan ditanya secara interaktif, tidak disimpan dalam fail atau sejarah shell.
//
//   npm run db:admin -- <username> "<Nama Penuh>"
//
// Akaun ditanda harus_ganti_password, supaya admin menukar kata laluan selepas log masuk pertama.
import { createInterface } from 'node:readline/promises';
import bcrypt from 'bcryptjs';
import postgres from 'postgres';

const [username, ...namaParts] = process.argv.slice(2);
const nama = namaParts.join(' ').trim();
const url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;

if (!url || !username || !nama) {
  console.error('Guna: npm run db:admin -- <username> "<Nama Penuh>"   (DATABASE_URL mesti ada dalam .env)');
  process.exit(1);
}

async function tanyaPassword(soalan) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  // Sembunyikan aksara yang ditaip.
  rl._writeToOutput = (s) => rl.output.write(s.includes(soalan) ? s : '');
  const jawapan = await rl.question(soalan);
  rl.close();
  process.stdout.write('\n');
  return jawapan;
}

const password = await tanyaPassword('Kata laluan baru (min. 8 aksara): ');
if (password.length < 8) {
  console.error('Kata laluan terlalu pendek.');
  process.exit(1);
}
if ((await tanyaPassword('Ulang kata laluan: ')) !== password) {
  console.error('Kata laluan tidak sama.');
  process.exit(1);
}

const local = ['localhost', '127.0.0.1', '::1'].includes(new URL(url).hostname);
const sql = postgres(url, { ssl: local ? false : 'require', max: 1, prepare: false });

try {
  const hash = await bcrypt.hash(password, 10);
  await sql`
    insert into akun (username, nama, password_hash, role, aktif, harus_ganti_password)
    values (${username.toLowerCase()}, ${nama}, ${hash}, 'admin', true, true)
    on conflict (username) do update
      set nama = excluded.nama, password_hash = excluded.password_hash,
          role = 'admin', aktif = true, harus_ganti_password = true`;
  console.log(`✔ Akaun admin "${username.toLowerCase()}" sedia.`);
} catch (err) {
  console.error(`✘ Gagal: ${err.message}`);
  process.exitCode = 1;
} finally {
  await sql.end();
}
