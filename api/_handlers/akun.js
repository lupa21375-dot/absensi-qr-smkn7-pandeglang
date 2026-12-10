// login dan kelolaAkun (sama seperti Code.gs: aksiLogin, aksiKelolaAkun).
import { buatSesi, hashPassword, semakPassword } from '../_lib/auth.js';
import { masaWib } from '../_lib/masa.js';
import { RalatApi } from '../_lib/respons.js';
import { catatCubaan, semakHadCubaan, wajibAdmin } from '../_lib/umum.js';

const RE_USERNAME = /^[a-z0-9._-]{3,30}$/;

export async function login(p, _sesi, { sql, now }) {
  const username = String(p.username ?? '').trim().toLowerCase();
  const password = String(p.password ?? '');
  if (!username || !password) throw new RalatApi('Username dan password wajib diisi', 'LOGIN');

  const kunci = `staf:${username}`;
  await semakHadCubaan(sql, kunci, 5, 5, 'Terlalu banyak percobaan gagal. Coba lagi 5 menit lagi');

  const [a] = await sql`select * from akun where username = ${username}`;
  const semak = a ? await semakPassword(a.username, password, a.password_hash) : { sah: false };
  if (!semak.sah) {
    await catatCubaan(sql, kunci, false);
    // Mesej sama untuk username/password salah, supaya username tidak boleh diteka.
    throw new RalatApi('Username atau password salah', 'LOGIN');
  }
  if (!a.aktif) throw new RalatApi('Akun tidak aktif', 'LOGIN');

  await catatCubaan(sql, kunci, true);
  if (semak.perluNaikTaraf) {
    await sql`update akun set password_hash = ${await hashPassword(password)} where username = ${a.username}`;
  }

  const out = {
    username: a.username,
    nama: a.nama,
    role: a.role,
    sesi: await buatSesi({ sub: a.username, role: a.role }),
    harusGantiPassword: a.harus_ganti_password,
    waktuServer: masaWib(now)
  };
  if (a.role === 'admin') out.dbUrl = process.env.DATABASE_DASHBOARD_URL || '';
  return out;
}

export async function kelolaAkun(p, sesi, { sql }) {
  const aksi = String(p.aksi || 'list');

  if (aksi === 'gantiPassword') {
    const baru = String(p.passwordBaru ?? '');
    if (baru.length < 6) throw new RalatApi('Password baru minimal 6 karakter', 'PASSWORD');
    const [a] = await sql`select * from akun where username = ${sesi.sub}`;
    const semak = await semakPassword(a.username, String(p.passwordLama ?? ''), a.password_hash);
    if (!semak.sah) throw new RalatApi('Password lama salah', 'PASSWORD');
    await sql`
      update akun set password_hash = ${await hashPassword(baru)}, harus_ganti_password = false
      where username = ${a.username}`;
    return { pesan: 'Password berhasil diganti' };
  }

  wajibAdmin(sesi);

  if (aksi === 'list') {
    const data = await sql`
      select username, nama, role, aktif from akun
      order by role, username`;
    return { data };
  }

  if (aksi === 'tambah') {
    const username = String(p.username ?? '').trim().toLowerCase();
    const nama = String(p.nama ?? '').trim();
    const role = String(p.role || 'guru').trim().toLowerCase();
    const pw = String(p.password ?? '');
    if (!RE_USERNAME.test(username)) throw new RalatApi('Username 3-30 karakter: huruf kecil, angka, titik, strip', 'USERNAME');
    if (!nama) throw new RalatApi('Nama wajib diisi', 'NAMA');
    if (role !== 'guru' && role !== 'admin') throw new RalatApi('Role harus guru atau admin', 'ROLE');
    if (pw.length < 6) throw new RalatApi('Password minimal 6 karakter', 'PASSWORD');
    const r = await sql`
      insert into akun (username, nama, password_hash, role)
      values (${username}, ${nama}, ${await hashPassword(pw)}, ${role})
      on conflict (username) do nothing`;
    if (!r.count) throw new RalatApi('Username sudah dipakai', 'USERNAME');
    return { pesan: `Akun ${username} dibuat` };
  }

  const username = String(p.username ?? '').trim().toLowerCase();
  const [a] = await sql`select username from akun where username = ${username}`;
  if (!a) throw new RalatApi('Username tidak ditemukan', 'USERNAME');

  if (aksi === 'resetPassword') {
    const baru = String(p.passwordBaru ?? '');
    if (baru.length < 6) throw new RalatApi('Password baru minimal 6 karakter', 'PASSWORD');
    await sql`
      update akun set password_hash = ${await hashPassword(baru)}, harus_ganti_password = true
      where username = ${username}`;
    return { pesan: `Password ${username} direset` };
  }

  if (aksi === 'nonaktifkan' || aksi === 'aktifkan') {
    if (aksi === 'nonaktifkan' && username === sesi.sub) {
      throw new RalatApi('Tidak bisa menonaktifkan akun sendiri', 'AKSES');
    }
    await sql`update akun set aktif = ${aksi === 'aktifkan'} where username = ${username}`;
    return { pesan: `Akun ${username}${aksi === 'aktifkan' ? ' diaktifkan' : ' dinonaktifkan'}` };
  }

  throw new RalatApi(`Aksi kelolaAkun tidak dikenal: ${aksi}`, 'ACTION');
}
