// Sambungan Postgres (Supabase) untuk Vercel Functions.
// Gunakan URL "Transaction pooler" Supabase (port 6543) di production:
// fungsi serverless membuka banyak sambungan pendek, dan pooler mengelak had sambungan.
import postgres from 'postgres';

let sql;

function perluSsl(url) {
  const host = new URL(url).hostname;
  return !['localhost', '127.0.0.1', '::1'].includes(host);
}

export function db() {
  if (sql) return sql;

  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL belum ditetapkan. Salin .env.example ke .env dan isi nilainya.');
  }

  sql = postgres(url, {
    // Pooler mod transaksi tidak menyokong prepared statement bernama.
    prepare: false,
    ssl: perluSsl(url) ? 'require' : false,
    max: 3,
    idle_timeout: 20,
    connect_timeout: 10,
    // Kembalikan DATE sebagai teks 'YYYY-MM-DD', bukan objek Date (elak anjakan zon waktu).
    types: {
      date: {
        to: 1082,
        from: [1082],
        serialize: (x) => x,
        parse: (x) => x
      }
    }
  });

  return sql;
}
