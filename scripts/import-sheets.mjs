// Import CSV export Google Sheets → Postgres (Supabase).
//
// 1. Di Google Sheets: File → Download → Comma-separated values (.csv), untuk setiap tab:
//    DATA_SISWA (wajib), ABSENSI, IZIN, HARI_LIBUR, AKUN (pilihan).
// 2. Simpan fail dalam folder data-import/ (nama fail mesti mengandungi nama tab,
//    contoh "Absensi SMKN7 - DATA_SISWA.csv").
// 3. Semak dahulu (tiada apa ditulis):   npm run db:import
//    Kemudian tulis ke database:         npm run db:import -- --tulis
//
// Import boleh diulang: siswa dikemas kini mengikut kod, rekod kehadiran yang sudah ada dilangkau.
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import postgres from 'postgres';

const args = process.argv.slice(2);
const TULIS = args.includes('--tulis');
const iFolder = args.indexOf('--folder');
const FOLDER = path.resolve(iFolder >= 0 ? args[iFolder + 1] : 'data-import');

// ── CSV ───────────────────────────────────────────────────────────────────────
function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

// Nama lajur yang diterima bagi setiap medan (selepas dibuang huruf besar/ruang/simbol).
const ALIAS = {
  kode: ['kode', 'kodeqr', 'kodesiswa', 'kodekartu', 'qr', 'qrcode', 'idsiswa', 'id'],
  nama: ['nama', 'namasiswa', 'namalengkap'],
  tingkat: ['tingkat'],
  jurusan: ['jurusan', 'kompetensikeahlian', 'prodi', 'program'],
  kelas: ['kelas', 'namakelas', 'rombel'],
  aktif: ['aktif', 'statusaktif', 'status'],
  tanggal: ['tanggal', 'tgl', 'date', 'hari/tanggal'],
  tipe: ['tipe', 'mode', 'jenis', 'aksi', 'jenisscan', 'tipescan'],
  jam: ['jam', 'waktu', 'time', 'jamscan', 'jamizin', 'timestamp'],
  jamMasuk: ['jammasuk', 'masuk', 'waktumasuk'],
  jamPulang: ['jampulang', 'pulang', 'waktupulang'],
  statusMasuk: ['status', 'statusmasuk', 'statuskehadiran', 'kehadiran'],
  terlambat: ['terlambat', 'terlambatmenit', 'menitterlambat', 'lambat'],
  keterangan: ['keterangan', 'ket', 'alasan', 'keteranganizin', 'namalibur', 'acara'],
  petugas: ['petugas', 'guru', 'gurupiket', 'dicatatoleh', 'operator', 'username', 'user', 'pencatat'],
  username: ['username', 'user', 'namapengguna'],
  password: ['password', 'katasandi', 'katalaluan', 'pw'],
  role: ['role', 'peran']
};

function petaLajur(header, medan) {
  const h = header.map(norm);
  const peta = {};
  for (const m of medan) {
    const i = h.findIndex((x) => ALIAS[m].map(norm).includes(x));
    if (i >= 0) peta[m] = i;
  }
  return peta;
}

async function bacaTab(fail, namaTab) {
  const f = fail.find((x) => norm(x).includes(norm(namaTab)));
  if (!f) return null;
  const rows = parseCsv(await readFile(path.join(FOLDER, f), 'utf8'));
  return { fail: f, header: rows[0] || [], data: rows.slice(1) };
}

// ── Penukar nilai ─────────────────────────────────────────────────────────────
const bersih = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

// Tentukan sama ada tarikh bertanda "/" ialah D/M/Y (lalai Indonesia) atau M/D/Y.
function kesanSusunanTarikh(nilai) {
  let dmy = 0;
  let mdy = 0;
  for (const v of nilai) {
    const m = String(v).match(/^\s*(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
    if (!m) continue;
    if (Number(m[1]) > 12) dmy++;
    if (Number(m[2]) > 12) mdy++;
  }
  return mdy > 0 && dmy === 0 ? 'MDY' : 'DMY';
}

// Pulangkan 'YYYY-MM-DD' hanya jika tarikh itu benar-benar wujud (tolak 31/02, 30/02, dsb.).
function tarikhSah(y, mo, d) {
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function keTarikh(v, susunan) {
  const s = bersih(v);
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return tarikhSah(Number(m[1]), Number(m[2]), Number(m[3]));
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (!m) return null;
  const [d, mo] = susunan === 'MDY' ? [m[2], m[1]] : [m[1], m[2]];
  return tarikhSah(Number(m[3]), Number(mo), Number(d));
}

// "07.12.33", "07:12", "07/12/2026 7:12:33" → "07:12:33"
function keJam(v) {
  const m = bersih(v).match(/(?:^|\s)(\d{1,2})[.:](\d{2})(?:[.:](\d{2}))?/);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${m[1].padStart(2, '0')}:${m[2]}:${m[3] || '00'}`;
}

function keTipe(v) {
  const s = norm(v);
  if (s.includes('masuk')) return 'MASUK';
  if (s.includes('pulang')) return 'PULANG';
  if (s.includes('izin')) return 'IZIN';
  return null;
}

function keAktif(v) {
  const s = norm(v);
  if (s === '') return true;
  return !['false', '0', 'tidak', 'tidakaktif', 'nonaktif', 'n', 'no', 'keluar', 'lulus', 'pindah'].includes(s);
}

function keTerlambat(nilai, status) {
  const n = Number(bersih(nilai).replace(/[^\d]/g, ''));
  if (bersih(nilai) && Number.isFinite(n)) return n;
  // "TERLAMBAT 7 menit", "TERLAMBAT 2 jam 52 menit", "TERLAMBAT 1 jam"
  const s = bersih(status);
  if (!/terlambat/i.test(s)) return 0;
  const jam = s.match(/(\d+)\s*jam/i);
  const menit = s.match(/(\d+)\s*menit/i);
  return (jam ? Number(jam[1]) * 60 : 0) + (menit ? Number(menit[1]) : 0);
}

function keKelas(v) {
  const m = bersih(v).toUpperCase().match(/^(XII|XI|X)\s+([A-Z]{2,6})(?:\s+(\d{1,2}))?$/);
  return m ? { tingkat: m[1], jurusan: m[2], rombel: m[3] ? Number(m[3]) : null, nama: bersih(v).toUpperCase() } : null;
}

// ── Laporan ───────────────────────────────────────────────────────────────────
const laporan = [];
function catat(tab, baris, pesan) {
  laporan.push({ tab, baris, pesan });
}

function tunjukTab(t, peta, wajib) {
  console.log(`\n▸ ${t.fail}: ${t.data.length} baris`);
  console.log(`  Lajur dalam fail : ${t.header.map((h) => `"${h}"`).join(', ')}`);
  console.log(
    `  Dipadankan       : ${Object.entries(peta).map(([k, i]) => `${k}←"${t.header[i]}"`).join(', ') || '(tiada)'}`
  );
  const hilang = wajib.filter((m) => peta[m] === undefined);
  if (hilang.length) console.log(`  ✘ Lajur wajib tidak dijumpai: ${hilang.join(', ')}`);
  return hilang.length === 0;
}

// ── Proses setiap tab ─────────────────────────────────────────────────────────
function prosesSiswa(t) {
  const peta = petaLajur(t.header, ['kode', 'nama', 'tingkat', 'jurusan', 'kelas', 'aktif']);
  if (!tunjukTab(t, peta, ['kode', 'nama', 'kelas'])) return null;

  const siswa = new Map();
  const kelas = new Map();
  t.data.forEach((r, i) => {
    const baris = i + 2;
    const kode = bersih(r[peta.kode]).toUpperCase();
    const nama = bersih(r[peta.nama]);
    if (!kode && !nama) return;
    if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(kode)) return catat('DATA_SISWA', baris, `kod tidak sah "${kode}"`);
    if (!nama) return catat('DATA_SISWA', baris, `nama kosong untuk ${kode}`);
    const k = keKelas(r[peta.kelas]);
    if (!k) return catat('DATA_SISWA', baris, `kelas tidak dikenal "${bersih(r[peta.kelas])}" (${kode})`);
    if (peta.tingkat !== undefined && bersih(r[peta.tingkat]) && bersih(r[peta.tingkat]).toUpperCase() !== k.tingkat) {
      catat('DATA_SISWA', baris, `tingkat "${bersih(r[peta.tingkat])}" tidak sepadan dengan kelas "${k.nama}" (${kode}); kelas digunakan`);
    }
    if (siswa.has(kode)) return catat('DATA_SISWA', baris, `kod berganda ${kode}; baris pertama digunakan`);
    kelas.set(k.nama, k);
    siswa.set(kode, { kode, nama, kelas: k.nama, aktif: peta.aktif === undefined ? true : keAktif(r[peta.aktif]) });
  });
  return { siswa: [...siswa.values()], kelas: [...kelas.values()] };
}

function prosesAbsensi(t, kodeSah) {
  const peta = petaLajur(t.header, ['tanggal', 'kode', 'tipe', 'jam', 'jamMasuk', 'jamPulang', 'statusMasuk', 'terlambat', 'keterangan', 'petugas']);
  const modTipe = peta.tipe !== undefined && peta.jam !== undefined;
  const modLajur = peta.jamMasuk !== undefined || peta.jamPulang !== undefined;
  if (!tunjukTab(t, peta, ['tanggal', 'kode'])) return [];
  if (!modTipe && !modLajur) {
    console.log('  ✘ Perlu sama ada lajur tipe + jam, atau lajur jam masuk / jam pulang.');
    return [];
  }
  console.log(`  Bentuk           : ${modTipe ? 'satu baris bagi setiap scan (tipe + jam)' : 'satu baris sehari (jam masuk & jam pulang)'}`);

  const susunan = kesanSusunanTarikh(t.data.map((r) => r[peta.tanggal]));
  console.log(`  Format tarikh    : ${susunan === 'DMY' ? 'hari/bulan/tahun' : 'bulan/hari/tahun'}`);

  const hasil = [];
  t.data.forEach((r, i) => {
    const baris = i + 2;
    const kode = bersih(r[peta.kode]).toUpperCase();
    const tanggal = keTarikh(r[peta.tanggal], susunan);
    if (!tanggal) return catat('ABSENSI', baris, `tarikh tidak sah "${bersih(r[peta.tanggal])}"`);
    if (!kodeSah.has(kode)) return catat('ABSENSI', baris, `siswa ${kode || '(kosong)'} tiada dalam DATA_SISWA`);
    const status = peta.statusMasuk !== undefined ? r[peta.statusMasuk] : '';
    const petugas = peta.petugas !== undefined ? bersih(r[peta.petugas]) : '';
    const ket = peta.keterangan !== undefined ? bersih(r[peta.keterangan]) : '';

    if (modTipe) {
      const tipe = keTipe(r[peta.tipe]);
      if (!tipe) return catat('ABSENSI', baris, `tipe tidak dikenal "${bersih(r[peta.tipe])}"`);
      const jam = keJam(r[peta.jam]);
      if (!jam) return catat('ABSENSI', baris, `jam tidak sah "${bersih(r[peta.jam])}"`);
      if (tipe === 'IZIN' && !ket) return catat('ABSENSI', baris, `izin tanpa keterangan (${kode})`);
      hasil.push({
        siswa_kode: kode, tanggal, tipe, jam,
        terlambat_menit: tipe === 'MASUK' ? keTerlambat(peta.terlambat !== undefined ? r[peta.terlambat] : '', `${status} ${ket}`) : 0,
        keterangan: ket || null, petugas
      });
      return;
    }

    const jamMasuk = peta.jamMasuk !== undefined ? keJam(r[peta.jamMasuk]) : null;
    const jamPulang = peta.jamPulang !== undefined ? keJam(r[peta.jamPulang]) : null;
    if (!jamMasuk && !jamPulang) return catat('ABSENSI', baris, `tiada jam masuk atau pulang (${kode}, ${tanggal})`);
    if (jamMasuk) {
      hasil.push({
        siswa_kode: kode, tanggal, tipe: 'MASUK', jam: jamMasuk,
        terlambat_menit: keTerlambat(peta.terlambat !== undefined ? r[peta.terlambat] : '', `${status} ${ket}`),
        keterangan: null, petugas
      });
    }
    if (jamPulang) {
      hasil.push({ siswa_kode: kode, tanggal, tipe: 'PULANG', jam: jamPulang, terlambat_menit: 0, keterangan: null, petugas });
    }
  });
  return hasil;
}

function prosesIzin(t, kodeSah) {
  const peta = petaLajur(t.header, ['tanggal', 'kode', 'jam', 'keterangan', 'petugas']);
  if (!tunjukTab(t, peta, ['tanggal', 'kode', 'keterangan'])) return [];
  const susunan = kesanSusunanTarikh(t.data.map((r) => r[peta.tanggal]));
  console.log(`  Format tarikh    : ${susunan === 'DMY' ? 'hari/bulan/tahun' : 'bulan/hari/tahun'}`);

  const hasil = [];
  t.data.forEach((r, i) => {
    const baris = i + 2;
    const kode = bersih(r[peta.kode]).toUpperCase();
    const tanggal = keTarikh(r[peta.tanggal], susunan);
    const ket = bersih(r[peta.keterangan]);
    if (!tanggal) return catat('IZIN', baris, `tarikh tidak sah "${bersih(r[peta.tanggal])}"`);
    if (!kodeSah.has(kode)) return catat('IZIN', baris, `siswa ${kode || '(kosong)'} tiada dalam DATA_SISWA`);
    if (!ket) return catat('IZIN', baris, `keterangan kosong (${kode}, ${tanggal})`);
    // Jam izin tidak wajib: jika tiada, masa direkod sebagai 00:00.
    const jam = (peta.jam !== undefined && keJam(r[peta.jam])) || '00:00:00';
    hasil.push({
      siswa_kode: kode, tanggal, tipe: 'IZIN', jam, terlambat_menit: 0, keterangan: ket,
      petugas: peta.petugas !== undefined ? bersih(r[peta.petugas]) : ''
    });
  });
  return hasil;
}

function prosesLibur(t) {
  const peta = petaLajur(t.header, ['tanggal', 'keterangan']);
  if (!tunjukTab(t, peta, ['tanggal'])) return [];
  const susunan = kesanSusunanTarikh(t.data.map((r) => r[peta.tanggal]));
  const hasil = new Map();
  t.data.forEach((r, i) => {
    const tanggal = keTarikh(r[peta.tanggal], susunan);
    if (!tanggal) return catat('HARI_LIBUR', i + 2, `tarikh tidak sah "${bersih(r[peta.tanggal])}"`);
    hasil.set(tanggal, { tanggal, keterangan: (peta.keterangan !== undefined && bersih(r[peta.keterangan])) || 'Libur' });
  });
  return [...hasil.values()];
}

// Kata laluan lalai yang dicipta oleh setupAwal() dalam Code.gs.
const PASSWORD_LALAI = ['admin123', 'guru123'];

async function prosesAkun(t) {
  const peta = petaLajur(t.header, ['username', 'password', 'role', 'nama', 'aktif']);
  if (!tunjukTab(t, peta, ['username', 'password', 'role', 'nama'])) return [];
  const salt = process.env.LEGACY_PW_SALT;
  if (!salt) console.log('  ⚠ LEGACY_PW_SALT tiada dalam .env: akaun lama tidak akan boleh log masuk.');

  const hasil = [];
  for (const [i, r] of t.data.entries()) {
    const baris = i + 2;
    const username = bersih(r[peta.username]).toLowerCase();
    const pw = String(r[peta.password] ?? '').trim();
    const role = bersih(r[peta.role]).toLowerCase();
    const nama = bersih(r[peta.nama]);
    if (!/^[a-z0-9._-]{3,50}$/.test(username)) { catat('AKUN', baris, `username tidak sah "${username}"`); continue; }
    if (!['admin', 'guru'].includes(role)) { catat('AKUN', baris, `role tidak dikenal "${role}" (${username})`); continue; }
    if (!pw) { catat('AKUN', baris, `password kosong (${username})`); continue; }

    // Code.gs menyimpan SHA-256 hex; teks biasa (diketik manual di sheet) juga diterimanya.
    const hex = /^[0-9a-f]{64}$/i.test(pw);
    const password_hash = hex ? `sha256:${pw.toLowerCase()}` : await bcrypt.hash(pw, 10);
    const lalai = hex && salt && PASSWORD_LALAI.some(
      (d) => createHash('sha256').update(`${salt}:${username}:${d}`, 'utf8').digest('hex') === pw.toLowerCase()
    );
    if (lalai) catat('AKUN', baris, `"${username}" masih memakai kata laluan lalai; ditanda wajib ganti`);
    if (!hex) catat('AKUN', baris, `"${username}" disimpan sebagai teks biasa di sheet; di-hash semasa import`);
    hasil.push({
      username, nama: nama || username, password_hash, role,
      aktif: peta.aktif === undefined ? true : keAktif(r[peta.aktif]),
      harus_ganti_password: Boolean(lalai)
    });
  }
  return hasil;
}

// ── Utama ─────────────────────────────────────────────────────────────────────
async function utama() {
  let fail;
  try {
    fail = (await readdir(FOLDER)).filter((f) => f.toLowerCase().endsWith('.csv'));
  } catch {
    fail = [];
  }
  if (!fail.length) {
    console.error(`Tiada fail .csv dalam ${FOLDER}. Lihat arahan di bahagian atas skrip ini.`);
    process.exit(1);
  }

  console.log(TULIS ? '◆ MOD TULIS: data akan ditulis ke database.' : '◆ MOD SEMAK: tiada apa ditulis. Tambah --tulis untuk import.');

  const tSiswa = await bacaTab(fail, 'DATA_SISWA');
  if (!tSiswa) {
    console.error('✘ Fail DATA_SISWA tidak dijumpai (nama fail mesti mengandungi "DATA_SISWA").');
    process.exit(1);
  }
  const ds = prosesSiswa(tSiswa);
  if (!ds) process.exit(1);
  const kodeSah = new Set(ds.siswa.map((s) => s.kode));

  const tAbsensi = await bacaTab(fail, 'ABSENSI');
  const tIzin = await bacaTab(fail, 'IZIN');
  const tLibur = await bacaTab(fail, 'HARI_LIBUR');
  const tAkun = await bacaTab(fail, 'AKUN');

  const presensi = [
    ...(tAbsensi ? prosesAbsensi(tAbsensi, kodeSah) : []),
    ...(tIzin ? prosesIzin(tIzin, kodeSah) : [])
  ];
  const libur = tLibur ? prosesLibur(tLibur) : [];
  const akunCsv = tAkun ? await prosesAkun(tAkun) : [];

  // Satu rekod bagi setiap siswa/tarikh/tipe (sama seperti kekangan database).
  const unik = new Map();
  for (const p of presensi) {
    const k = `${p.siswa_kode}|${p.tanggal}|${p.tipe}`;
    if (unik.has(k)) catat(p.tipe === 'IZIN' ? 'IZIN' : 'ABSENSI', '-', `rekod berganda ${k.replace(/\|/g, ' ')}; yang pertama digunakan`);
    else unik.set(k, p);
  }
  const presensiUnik = [...unik.values()];

  console.log('\n── Ringkasan ─────────────────────────────');
  console.log(`  Kelas      : ${ds.kelas.length}`);
  console.log(`  Siswa      : ${ds.siswa.length} (aktif ${ds.siswa.filter((s) => s.aktif).length})`);
  console.log(`  Kehadiran  : ${presensiUnik.length} (masuk ${presensiUnik.filter((p) => p.tipe === 'MASUK').length}, pulang ${presensiUnik.filter((p) => p.tipe === 'PULANG').length}, izin ${presensiUnik.filter((p) => p.tipe === 'IZIN').length})`);
  if (presensiUnik.length) {
    const t = presensiUnik.map((p) => p.tanggal).sort();
    console.log(`  Julat tarikh: ${t[0]} → ${t[t.length - 1]}`);
  }
  console.log(`  Hari libur : ${libur.length}`);
  console.log(`  Akun       : ${akunCsv.length}${akunCsv.length ? ` (${akunCsv.map((a) => a.username).join(', ')})` : ''}`);
  console.log(`  Amaran     : ${laporan.length}`);
  for (const l of laporan.slice(0, 25)) console.log(`    • ${l.tab} baris ${l.baris}: ${l.pesan}`);
  if (laporan.length > 25) console.log(`    … dan ${laporan.length - 25} lagi`);

  if (!TULIS) return;

  const url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL belum ditetapkan dalam .env');
  const local = ['localhost', '127.0.0.1', '::1'].includes(new URL(url).hostname);
  const sql = postgres(url, { ssl: local ? false : 'require', max: 1, prepare: false, onnotice: () => {} });

  try {
    const hasil = await sql.begin(async (tx) => {
      await tx`insert into kelas ${tx(ds.kelas, 'tingkat', 'jurusan', 'rombel')} on conflict (nama) do nothing`;
      const idKelas = new Map((await tx`select id, nama from kelas`).map((k) => [k.nama, k.id]));

      let siswaDitulis = 0;
      for (let i = 0; i < ds.siswa.length; i += 500) {
        const kumpulan = ds.siswa.slice(i, i + 500).map((s) => ({ kode: s.kode, nama: s.nama, kelas_id: idKelas.get(s.kelas), aktif: s.aktif }));
        const r = await tx`
          insert into siswa ${tx(kumpulan, 'kode', 'nama', 'kelas_id', 'aktif')}
          on conflict (kode) do update set nama = excluded.nama, kelas_id = excluded.kelas_id, aktif = excluded.aktif`;
        siswaDitulis += r.count;
      }

      // Akaun dahulu (supaya petugas boleh dipautkan). Akaun yang sudah ada dalam database tidak ditimpa.
      let akunBaru = [];
      if (akunCsv.length) {
        akunBaru = (await tx`
          insert into akun ${tx(akunCsv, 'username', 'nama', 'password_hash', 'role', 'aktif', 'harus_ganti_password')}
          on conflict (username) do nothing
          returning username`).map((a) => a.username);
      }

      // Petugas dipautkan jika sepadan dengan username, atau dengan nama akaun (IZIN menyimpan nama guru).
      const semuaAkun = await tx`select username, nama from akun`;
      const akun = new Set(semuaAkun.map((a) => a.username));
      const ikutNama = new Map(semuaAkun.map((a) => [a.nama.toLowerCase(), a.username]));
      const pautPetugas = (v) => {
        const x = String(v || '').trim().toLowerCase();
        return akun.has(x) ? x : ikutNama.get(x) || null;
      };
      let presensiBaru = 0;
      const kelasSiswa = new Map(
        ds.siswa.map((s) => [s.kode, idKelas.get(s.kelas)])
      );
      for (let i = 0; i < presensiUnik.length; i += 1000) {
        const kumpulan = presensiUnik.slice(i, i + 1000).map((p) => ({
          siswa_kode: p.siswa_kode,
          tanggal: p.tanggal,
          tipe: p.tipe,
          waktu: `${p.tanggal}T${p.jam}+07:00`,
          terlambat_menit: p.terlambat_menit,
          keterangan: p.keterangan,
          petugas: pautPetugas(p.petugas),
          kelas_id: kelasSiswa.get(p.siswa_kode) || null
        }));
        const r = await tx`
          insert into presensi_log ${tx(kumpulan, 'siswa_kode', 'tanggal', 'tipe', 'waktu', 'terlambat_menit', 'keterangan', 'petugas', 'kelas_id')}
          on conflict (siswa_kode, tanggal, tipe) do nothing`;
        presensiBaru += r.count;
      }

      let liburDitulis = 0;
      if (libur.length) {
        const r = await tx`
          insert into hari_libur ${tx(libur, 'tanggal', 'keterangan')}
          on conflict (tanggal) do update set keterangan = excluded.keterangan`;
        liburDitulis = r.count;
      }

      const [{ luar }] = await tx`select count(*)::int as luar from siswa where kode <> all(${[...kodeSah]})`;
      return { siswaDitulis, presensiBaru, liburDitulis, luar, akunBaru };
    });

    console.log('\n✔ Import selesai (satu transaksi).');
    console.log(`  Siswa ditulis/dikemas kini : ${hasil.siswaDitulis}`);
    console.log(`  Rekod kehadiran baru       : ${hasil.presensiBaru} (yang sudah ada dilangkau)`);
    console.log(`  Hari libur                 : ${hasil.liburDitulis}`);
    if (akunCsv.length) {
      const dilangkau = akunCsv.map((a) => a.username).filter((u) => !hasil.akunBaru.includes(u));
      console.log(`  Akun baru                  : ${hasil.akunBaru.join(', ') || '-'}${dilangkau.length ? ` (sudah ada, tidak ditimpa: ${dilangkau.join(', ')})` : ''}`);
    }
    if (hasil.luar) console.log(`  Nota: ${hasil.luar} siswa dalam database tiada dalam CSV ini (tidak diubah).`);
  } finally {
    await sql.end();
  }
}

utama().catch((err) => {
  console.error(`✘ Import gagal, tiada data ditulis: ${err.message}`);
  process.exitCode = 1;
});
