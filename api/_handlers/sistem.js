import { masaWib } from '../_lib/masa.js';

// Semakan kesihatan: API hidup dan database boleh dicapai.
export async function ping(_p, _sesi, { sql, now }) {
  const [{ versi }] = await sql`select max(nama) as versi from schema_migrations`;
  return { server: 'ok', migrasi: versi, waktuServer: masaWib(now) };
}
