// Fungsi kongsi untuk handler: hari aktif, jadual gerbang, siswa, had cubaan login.
import { RalatApi } from './respons.js';
import { addDays, dowOfIso, isoToDmy, keMinit } from './masa.js';

export const STAF = ['admin', 'guru'];
export const ADMIN = ['admin'];

export function wajibAdmin(sesi) {
  if (sesi?.role !== 'admin') throw new RalatApi('Akses ditolak: khusus admin', 'AKSES', 403);
}

export const normKode = (k) => String(k ?? '').replace(/\s+/g, '').toUpperCase();

// ── Hari aktif ────────────────────────────────────────────────────────────────
// Peta libur { 'YYYY-MM-DD': keterangan } bagi julat tarikh.
export async function petaLibur(sql, dari, sampai = dari) {
  const rows = await sql`select tanggal, keterangan from hari_libur where tanggal between ${dari} and ${sampai}`;
  return Object.fromEntries(rows.map((r) => [r.tanggal, r.keterangan]));
}

export function statusHari(iso, libur) {
  const dow = dowOfIso(iso);
  if (dow === 0 || dow === 6) return { kondisi: 'NONAKTIF', keterangan: 'Akhir pekan' };
  if (libur[iso] !== undefined) return { kondisi: 'LIBUR', keterangan: libur[iso] };
  return { kondisi: 'AKTIF', keterangan: '' };
}

export async function pastikanHariAktif(sql, w) {
  const s = statusHari(w.iso, await petaLibur(sql, w.iso));
  if (s.kondisi === 'NONAKTIF') throw new RalatApi(`Tidak ada absensi hari ini (${w.hari})`, 'NONAKTIF');
  if (s.kondisi === 'LIBUR') throw new RalatApi(`Hari ini libur - ${s.keterangan}`, 'LIBUR');
}

export function hariAktifAntara(dari, sampai, libur, maks) {
  const out = [];
  let c = dari;
  let n = 0;
  while (c <= sampai) {
    if (statusHari(c, libur).kondisi === 'AKTIF') out.push(c);
    c = addDays(c, 1);
    if (++n > maks) throw new RalatApi(`Rentang maksimal ${maks} hari`, 'RANGE');
  }
  return out;
}

// ── Jadual gerbang ────────────────────────────────────────────────────────────
const hm = (t) => String(t).slice(0, 5); // '07:18:00' → '07:18'

export async function bacaJadual(sql) {
  const rows = await sql`select * from jadual`;
  const peta = Object.fromEntries(rows.map((r) => [r.jenis, r]));
  const bentuk = (r) =>
    r && {
      masukBuka: hm(r.masuk_buka),
      batasTepatWaktu: hm(r.batas_tepat_waktu),
      masukTutup: hm(r.masuk_tutup),
      pulangBuka: hm(r.pulang_buka),
      pulangTutup: hm(r.pulang_tutup)
    };
  return { seninKamis: bentuk(peta.senin_kamis), jumat: bentuk(peta.jumat) };
}

// Peraturan jendela bagi hari tertentu: { MASUK:{buka,tutup}, PULANG:{...}, IZIN:{...}, batas }
export async function aturanHari(sql, dow) {
  const j = await bacaJadual(sql);
  const r = dow === 5 ? j.jumat : j.seninKamis;
  if (!r) throw new Error('Jadual gerbang belum ada dalam database (jalankan migrasi 003).');
  return {
    MASUK: { buka: r.masukBuka, tutup: r.masukTutup },
    PULANG: { buka: r.pulangBuka, tutup: r.pulangTutup },
    IZIN: null,
    batas: r.batasTepatWaktu
  };
}

export function jendelaTerbuka(aturan, mode, w) {
  const j = aturan[mode];
  return w.menit >= keMinit(j.buka) && w.menit < keMinit(j.tutup);
}

export function pastikanJendela(aturan, mode, w) {
  if (mode === 'IZIN') return;
  const j = aturan[mode];
  const titik = (s) => s.replace(':', '.');
  if (w.menit < keMinit(j.buka)) {
    if (mode === 'PULANG') throw new RalatApi(`Belum waktunya pulang (dibuka ${titik(j.buka)})`, 'BELUM_BUKA');
    throw new RalatApi(`Scan ${mode.toLowerCase()} dibuka pukul ${titik(j.buka)}`, 'BELUM_BUKA');
  }
  if (w.menit >= keMinit(j.tutup)) {
    throw new RalatApi(`Waktu scan ${mode.toLowerCase()} sudah ditutup (${titik(j.tutup)})`, 'SUDAH_TUTUP');
  }
}

// ── Siswa ─────────────────────────────────────────────────────────────────────
export async function cariSiswa(sql, kode) {
  const [s] = await sql`
    select s.kode, s.nama, s.aktif, k.id as kelas_id, k.tingkat, k.jurusan, k.nama as kelas
    from siswa s join kelas k on k.id = s.kelas_id
    where s.kode = ${kode}`;
  return s || null;
}

export const infoSiswa = (s) => ({ kode: s.kode, nama: s.nama, kelas: s.kelas, jurusan: s.jurusan });

// Susunan kelas: X, XI, XII, kemudian jurusan dan rombel.
export const URUTAN_KELAS = `array_position(array['X','XI','XII'], k.tingkat), k.jurusan, k.rombel nulls first`;

// ── Had cubaan login ──────────────────────────────────────────────────────────
export async function semakHadCubaan(sql, kunci, maks, minit, pesan) {
  const [{ n }] = await sql`
    select count(*)::int as n from percubaan_login
    where kunci = ${kunci} and not berhasil and waktu > now() - make_interval(mins => ${minit})`;
  if (n >= maks) throw new RalatApi(pesan, 'LOCK', 429);
}

export async function catatCubaan(sql, kunci, berhasil) {
  if (berhasil) await sql`delete from percubaan_login where kunci = ${kunci}`;
  else await sql`insert into percubaan_login (kunci, berhasil) values (${kunci}, false)`;
  // Buang rekod lama supaya jadual kekal kecil.
  await sql`delete from percubaan_login where waktu < now() - interval '1 day'`;
}

export { isoToDmy };
