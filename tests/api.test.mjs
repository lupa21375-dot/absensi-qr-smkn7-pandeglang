// Ujian API penuh terhadap Postgres LOCAL (skema dipadam dan dibina semula setiap kali).
//
//   TEST_DATABASE_URL=postgresql://postgres@localhost:5432/absensi_test npm run test:api
//
// Ujian ini enggan berjalan pada pangkalan data yang bukan localhost, supaya Supabase tidak terpadam.
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import bcrypt from 'bcryptjs';
import postgres from 'postgres';
const require = createRequire(import.meta.url);
const webpush = require('web-push');

const URL_UJI = process.env.TEST_DATABASE_URL;
if (!URL_UJI || !['localhost', '127.0.0.1'].includes(new URL(URL_UJI).hostname)) {
  console.error('TEST_DATABASE_URL mesti menunjuk ke Postgres localhost (skema akan dipadam).');
  process.exit(1);
}
process.env.DATABASE_URL = URL_UJI;
process.env.JWT_SECRET = 'rahsia-ujian-yang-panjang-sekurang-kurangnya-32-aksara';
process.env.LEGACY_PW_SALT = 'salt-ujian';
const kunciPushUjian = webpush.generateVAPIDKeys();
process.env.VAPID_PUBLIC_KEY = kunciPushUjian.publicKey;
process.env.VAPID_PRIVATE_KEY = kunciPushUjian.privateKey;
process.env.VAPID_SUBJECT = 'mailto:push-test@example.test';

const { jalankan, GET } = await import('../api/index.js');
const { db } = await import('../api/_lib/db.js');
let sql;

// Masa WIB → Date (WIB = UTC+7).
const wib = (iso, hhmmss) => new Date(`${iso}T${hhmmss.length === 5 ? `${hhmmss}:00` : hhmmss}+07:00`);
const SENIN = '2026-12-07';
const SELASA = '2026-12-08';
const JUMAT = '2026-12-11';
const SABTU = '2026-12-12';

async function api(action, params = {}, { sesi, now = wib(SENIN, '09:00'), headers = {} } = {}) {
  const h = { ...headers };
  if (sesi) h.authorization = `Bearer ${sesi}`;
  const res = await jalankan(new Request('http://localhost/api', { method: 'POST', headers: h, body: JSON.stringify({ action, ...params }) }), now);
  return { http: res.status, ...(await res.json()) };
}
const ok = (r) => assert.equal(r.status, 'success', `${r.kode}: ${r.pesan}`);
const ralat = (r, kode) => {
  assert.equal(r.status, 'error', `dijangka ralat ${kode}, dapat berjaya`);
  assert.equal(r.kode, kode, r.pesan);
};

let admin, guru;

before(async () => {
  const pentadbir = postgres(URL_UJI, { max: 1, onnotice: () => {} });
  await pentadbir`drop schema public cascade`;
  await pentadbir`create schema public`;
  await pentadbir.end();

  const m = spawnSync(process.execPath, ['scripts/migrate.mjs'], { env: { ...process.env, MIGRATION_DATABASE_URL: '' }, encoding: 'utf8' });
  assert.equal(m.status, 0, m.stderr || m.stdout);

  sql = db();
  await sql`insert into kelas (tingkat, jurusan, rombel) values ('X','AKL',1), ('XI','TKJ',2), ('XII','TP',null)`;
  const k = Object.fromEntries((await sql`select id, nama from kelas`).map((r) => [r.nama, r.id]));
  await sql`insert into siswa (kode, nama, kelas_id, aktif) values
    ('AAAA-1111', 'Aat Oktaviani', ${k['X AKL 1']}, true),
    ('BBBB-2222', 'Budi  Santoso', ${k['XI TKJ 2']}, true),
    ('CCCC-3333', 'Citra Lestari', ${k['XII TP']}, true),
    ('DDDD-4444', 'Dedi Nonaktif', ${k['X AKL 1']}, false)`;
  const lama = createHash('sha256').update('salt-ujian:guru1:guru-lama').digest('hex');
  await sql`insert into akun (username, nama, password_hash, role, aktif) values
    ('admin', 'Administrator', ${await bcrypt.hash('admin-rahsia', 4)}, 'admin', true),
    ('guru1', 'Guru Piket', ${`sha256:${lama}`}, 'guru', true),
    ('guru2', 'Guru Cuti', ${await bcrypt.hash('apa-apa', 4)}, 'guru', false)`;
});

after(async () => {
  await sql?.end();
});

// ── Login & sesi ──────────────────────────────────────────────────────────────
test('login: salah, akaun lama (sha256) dinaik taraf ke bcrypt, nonaktif ditolak', async () => {
  ralat(await api('login', { username: 'guru1', password: 'salah' }), 'LOGIN');
  ralat(await api('login', { username: 'tiada', password: 'x' }), 'LOGIN');

  const r = await api('login', { username: 'GURU1', password: 'guru-lama' });
  ok(r);
  assert.equal(r.role, 'guru');
  assert.equal(r.nama, 'Guru Piket');
  guru = r.sesi;
  const [{ password_hash }] = await sql`select password_hash from akun where username = 'guru1'`;
  assert.match(password_hash, /^\$2[aby]\$/, 'hash lama patut ditukar ke bcrypt');
  ok(await api('login', { username: 'guru1', password: 'guru-lama' }));

  ralat(await api('login', { username: 'guru2', password: 'apa-apa' }), 'LOGIN');
  const a = await api('login', { username: 'admin', password: 'admin-rahsia' });
  ok(a);
  admin = a.sesi;
});

test('login: dikunci selepas 5 cubaan gagal', async () => {
  for (let i = 0; i < 5; i++) ralat(await api('login', { username: 'guru2', password: 'salah' }), 'LOGIN');
  ralat(await api('login', { username: 'guru2', password: 'apa-apa' }), 'LOCK');
});

test('sesi: tiada / diubah / salah peranan / medan sesi dalam body (cara lama)', async () => {
  ralat(await api('scanMasuk', { kode: 'AAAA-1111' }), 'SESI');
  ralat(await api('scanMasuk', { kode: 'AAAA-1111' }, { sesi: `${guru}x` }), 'SESI');
  ralat(await api('kelolaAkun', { aksi: 'list' }, { sesi: guru }), 'AKSES');
  ralat(await api('simpanJadual', {}, { sesi: guru }), 'AKSES');
  ok(await api('getKelas', { sesi: guru }));
  ralat(await api('tidakWujud', {}, { sesi: guru }), 'ACTION');
});

// ── Scan ──────────────────────────────────────────────────────────────────────
test('scan masuk: hari, jendela, tepat waktu, lewat, berganda', async () => {
  ralat(await api('scanMasuk', { kode: 'AAAA-1111' }, { sesi: guru, now: wib(SABTU, '07:00') }), 'NONAKTIF');
  ralat(await api('scanMasuk', { kode: 'AAAA-1111' }, { sesi: guru, now: wib(SENIN, '05:59') }), 'BELUM_BUKA');
  ralat(await api('scanMasuk', { kode: 'AAAA-1111' }, { sesi: guru, now: wib(SENIN, '13:00') }), 'SUDAH_TUTUP');
  ralat(await api('scanMasuk', { kode: 'ZZZZ-0000' }, { sesi: guru, now: wib(SENIN, '07:00') }), 'KODE_TIDAK_ADA');
  const n = await api('scanMasuk', { kode: 'DDDD-4444' }, { sesi: guru, now: wib(SENIN, '07:00') });
  ralat(n, 'SISWA_NONAKTIF');
  assert.equal(n.siswa.kode, 'DDDD-4444');

  // Jam peranti yang dihantar (medan lama 'jam'/'tanggal') diabaikan: masa server dipakai.
  const r = await api('scanMasuk', { kode: ' aaaa-1111 ', jam: '06.00', tanggal: '01/01/2020' }, { sesi: guru, now: wib(SENIN, '07:17:59') });
  ok(r);
  assert.deepEqual([r.statusAbsen, r.menitTelat, r.jam, r.tanggal, r.hari, r.kelas], ['HADIR', 0, '07.17', '07/12/2026', 'Senin', 'X AKL 1']);

  const dua = await api('scanMasuk', { kode: 'AAAA-1111' }, { sesi: guru, now: wib(SENIN, '07:20') });
  ralat(dua, 'SUDAH_MASUK');
  assert.equal(dua.siswa.nama, 'Aat Oktaviani');

  const b = await api('scanMasuk', { kode: 'BBBB-2222' }, { sesi: guru, now: wib(SENIN, '07:18:00') });
  ok(b);
  assert.equal(b.statusAbsen, 'HADIR (TERLAMBAT 1 menit)'); // sama seperti Code.gs: minimum 1 minit
});

test('scan masuk: lewat dalam jam dan minit (seperti data sebenar 10.10 → 172 minit)', async () => {
  const r = await api('scanMasuk', { kode: 'BBBB-2222' }, { sesi: guru, now: wib(SELASA, '10:10') });
  ok(r);
  assert.equal(r.menitTelat, 172);
  assert.equal(r.statusAbsen, 'HADIR (TERLAMBAT 2 jam 52 menit)');
});

test('scan serentak: 8 permintaan untuk siswa sama → tepat satu berjaya', async () => {
  const hasil = await Promise.all(
    Array.from({ length: 8 }, () => api('scanMasuk', { kode: 'CCCC-3333' }, { sesi: guru, now: wib(SELASA, '07:00') }))
  );
  assert.equal(hasil.filter((r) => r.status === 'success').length, 1);
  assert.ok(hasil.filter((r) => r.status === 'error').every((r) => r.kode === 'SUDAH_MASUK'));
});

test('scan pulang dan izin: urutan peraturan Code.gs', async () => {
  const jadual = await api('cekHariAktif', {}, { now: wib(SENIN, '20:00') });
  ok(jadual);
  assert.deepEqual(jadual.jendela.izin, { buka: null, tutup: null, terbuka: true });
  const hujungMinggu = await api('cekHariAktif', {}, { now: wib(SABTU, '20:00') });
  ok(hujungMinggu);
  assert.equal(hujungMinggu.jendela.izin.terbuka, false);

  ralat(await api('scanPulang', { kode: 'AAAA-1111' }, { sesi: guru, now: wib(SENIN, '15:29') }), 'BELUM_BUKA');
  ralat(await api('scanPulang', { kode: 'CCCC-3333' }, { sesi: guru, now: wib(SENIN, '15:31') }), 'BELUM_MASUK');
  ok(await api('scanPulang', { kode: 'AAAA-1111' }, { sesi: guru, now: wib(SENIN, '15:45') }));
  ralat(await api('scanPulang', { kode: 'AAAA-1111' }, { sesi: guru, now: wib(SENIN, '15:50') }), 'SUDAH_PULANG');
  ralat(await api('scanIzin', { kode: 'AAAA-1111', keterangan: 'Sakit' }, { sesi: guru, now: wib(SENIN, '16:00') }), 'SUDAH_PULANG');

  ralat(await api('scanIzin', { kode: 'CCCC-3333', keterangan: 'Sakit' }, { sesi: guru, now: wib(SABTU, '20:00') }), 'NONAKTIF');
  ralat(await api('scanIzin', { kode: 'CCCC-3333', keterangan: '  ' }, { sesi: guru }), 'KETERANGAN');
  ralat(await api('scanIzin', { kode: 'CCCC-3333', keterangan: 'x'.repeat(101) }, { sesi: guru }), 'KETERANGAN');
  const iz = await api('scanIzin', { kode: 'CCCC-3333', keterangan: 'Sakit, surat dokter' }, { sesi: guru, now: wib(SENIN, '20:15') });
  ok(iz);
  assert.equal(iz.dicatatOleh, 'Guru Piket');
  ralat(await api('scanIzin', { kode: 'CCCC-3333', keterangan: 'lagi' }, { sesi: guru, now: wib(SENIN, '08:20') }), 'SUDAH_IZIN');
  ralat(await api('scanMasuk', { kode: 'CCCC-3333' }, { sesi: guru, now: wib(SENIN, '08:30') }), 'SUDAH_IZIN');
  ralat(await api('scanPulang', { kode: 'CCCC-3333' }, { sesi: guru, now: wib(SENIN, '15:40') }), 'SUDAH_IZIN');
});

// ── Laporan ───────────────────────────────────────────────────────────────────
test('dashboard: kiraan, alfa, riwayat terbaru dahulu, hari bukan sekolah', async () => {
  const d = await api('getDashboard', { tanggal: '07/12/2026' }, { sesi: guru, now: wib(SENIN, '17:00') });
  ok(d);
  // 3 siswa aktif: A hadir+pulang, B terlambat, C izin → alfa 0
  assert.deepEqual(
    [d.kondisi, d.hari, d.totalSiswa, d.hadir, d.terlambat, d.izin, d.pulang, d.alfa],
    ['AKTIF', 'Senin', 3, 1, 1, 1, 1, 0]
  );
  assert.deepEqual(
    [d.kegiatan.jenis, d.kegiatan.total, d.kegiatan.ikut, d.kegiatan.tidakIkut, d.kegiatan.persenIkut, d.kegiatan.sudahFinal],
    ['UPACARA', 3, 1, 2, 33, true]
  );
  assert.deepEqual(d.kegiatan.kelas.slice(0, 2).map((k) => [k.kelas, k.tidakIkut]), [['XI TKJ 2', 1], ['XII TP', 1]]);
  assert.deepEqual(d.riwayat.map((r) => r.tipe), ['PULANG', 'IZIN', 'MASUK', 'MASUK']);
  assert.equal(d.riwayat[0].jam, '15.45');
  assert.equal(d.riwayat[1].dicatatOleh, 'Guru Piket');

  const s = await api('getDashboard', { tanggal: SABTU }, { sesi: guru, now: wib(SABTU, '09:00') });
  assert.deepEqual([s.kondisi, s.totalSiswa, s.riwayat.length], ['NONAKTIF', 0, 0]);
  ralat(await api('getDashboard', { tanggal: '31/12/2026' }, { sesi: guru }), 'RANGE');
  ralat(await api('getDashboard', { tanggal: '31/02/2026' }, { sesi: guru }), 'FORMAT');
});

test('rekap: baris per siswa per hari aktif, status, penapis kelas, had julat', async () => {
  const r = await api('getRekap', { dari: SENIN, sampai: '2026-12-13' }, { sesi: guru, now: wib('2026-12-13', '09:00') });
  ok(r);
  assert.equal(r.jumlahHariAktif, 5); // Senin–Jumat
  assert.equal(r.data.length, 15); // 3 siswa aktif × 5 hari
  const baris = (kode, tgl) => r.data.find((x) => x.kode === kode && x.tanggal === tgl);
  assert.equal(baris('AAAA-1111', '07/12/2026').status, 'HADIR');
  assert.equal(baris('AAAA-1111', '07/12/2026').jamPulang, '15.45');
  assert.equal(baris('BBBB-2222', '08/12/2026').status, 'HADIR (TERLAMBAT 2 jam 52 menit)');
  assert.equal(baris('CCCC-3333', '07/12/2026').status, 'IZIN');
  assert.equal(baris('CCCC-3333', '07/12/2026').izinKeterangan, 'Sakit, surat dokter');
  assert.equal(baris('AAAA-1111', '09/12/2026').status, 'ALFA');
  assert.equal(r.ringkasan.alfa, 15 - 5);

  const k = await api('getRekap', { dari: SENIN, sampai: SENIN, kelas: 'x akl 1' }, { sesi: guru, now: wib(SENIN, '17:00') });
  assert.deepEqual(k.data.map((x) => x.kode), ['AAAA-1111']);
  const q = await api('getRekap', { dari: SENIN, q: 'citra' }, { sesi: guru, now: wib(SENIN, '17:00') });
  assert.deepEqual(q.data.map((x) => x.kode), ['CCCC-3333']);
  ralat(await api('getRekap', { dari: '2026-01-01', sampai: '2026-12-01' }, { sesi: guru }), 'RANGE');
  ralat(await api('getRekap', { dari: SELASA, sampai: SENIN }, { sesi: guru }), 'RANGE');
});

test('rekap bulanan: 12 bulan, Disember dikira', async () => {
  const r = await api('getRekapBulanan', { tahunAjaran: '2026/2027' }, { sesi: guru });
  ok(r);
  assert.equal(r.data.length, 12);
  const des = r.data.find((m) => m.bulan === 'Desember');
  assert.deepEqual([des.hadir, des.telat, des.izin, des.persen], [2, 2, 1, 50]);
});

// ── Hari libur & jadual ───────────────────────────────────────────────────────
test('hari libur: tambah, berganda, scan ditolak, senarai, hapus', async () => {
  ralat(await api('kelolaLibur', { aksi: 'tambah', tanggal: '2026-12-09' }, { sesi: guru }), 'AKSES');
  ok(await api('kelolaLibur', { aksi: 'tambah', tanggal: '2026-12-09', keterangan: 'Pilkada' }, { sesi: admin }));
  ralat(await api('kelolaLibur', { aksi: 'tambah', tanggal: '09/12/2026' }, { sesi: admin }), 'LIBUR');
  ralat(await api('scanMasuk', { kode: 'AAAA-1111' }, { sesi: guru, now: wib('2026-12-09', '07:00') }), 'LIBUR');
  const l = await api('kelolaLibur', {}, { sesi: guru });
  assert.deepEqual(l.data, [{ tanggal: '09/12/2026', hari: 'Rabu', bulan: 'Desember', tahun: '2026', keterangan: 'Pilkada' }]);
  ok(await api('kelolaLibur', { aksi: 'hapus', tanggal: '2026-12-09' }, { sesi: admin }));
  ralat(await api('kelolaLibur', { aksi: 'hapus', tanggal: '2026-12-09' }, { sesi: admin }), 'TANGGAL');
});

test('jadual: lalai ikut Code.gs, simpan disahkan, Jumat pulang awal berkuat kuasa', async () => {
  const j = await api('getJadual', {}, { sesi: guru });
  assert.deepEqual(j.jadual.seninKamis, { masukBuka: '06:00', batasTepatWaktu: '07:18', masukTutup: '13:00', pulangBuka: '15:30', pulangTutup: '18:00' });
  assert.deepEqual(j.jadual.jumat, j.jadual.seninKamis);

  ralat(await api('simpanJadual', { jadual: { seninKamis: j.jadual.seninKamis, jumat: { ...j.jadual.jumat, batasTepatWaktu: '05:00' } } }, { sesi: admin }), 'JADUAL');
  ralat(await api('simpanJadual', { jadual: { seninKamis: j.jadual.seninKamis } }, { sesi: admin }), 'JADUAL');
  const jumat = { masukBuka: '06:00', batasTepatWaktu: '07:00', masukTutup: '12:00', pulangBuka: '11:30', pulangTutup: '15:00' };
  ok(await api('simpanJadual', { jadual: { seninKamis: j.jadual.seninKamis, jumat } }, { sesi: admin }));

  const m = await api('scanMasuk', { kode: 'AAAA-1111' }, { sesi: guru, now: wib(JUMAT, '07:05') });
  assert.equal(m.statusAbsen, 'HADIR (TERLAMBAT 5 menit)');
  ok(await api('scanPulang', { kode: 'AAAA-1111' }, { sesi: guru, now: wib(JUMAT, '11:45') }));
  const c = await api('cekHariAktif', {}, { now: wib(JUMAT, '11:45') });
  assert.deepEqual([c.kondisi, c.jendela.pulang.terbuka, c.jendela.masuk.terbuka, c.batasTepatWaktu], ['AKTIF', true, true, '07:00']);
  const d = await api('getDashboard', { tanggal: JUMAT }, { sesi: guru, now: wib(JUMAT, '11:45') });
  assert.deepEqual([d.kegiatan.jenis, d.kegiatan.batasTepatWaktu, d.kegiatan.sudahFinal], ['JUMTAK', '07:00', true]);
});

// ── Portal wali murid ─────────────────────────────────────────────────────────
test('ortu: login nama+kode, had 2 peranti, status hanya siswa sendiri', async () => {
  const dev = (n) => ({ headers: { 'x-forwarded-for': `10.0.0.${n}` } });
  ralat(await api('loginOrtu', { nama: 'Orang Lain', kode: 'AAAA-1111', deviceId: 'dev_11111111' }, dev(1)), 'LOGIN');
  ralat(await api('loginOrtu', { nama: 'Dedi Nonaktif', kode: 'DDDD-4444', deviceId: 'dev_11111111' }, dev(1)), 'LOGIN');
  ralat(await api('loginOrtu', { nama: 'Budi Santoso', kode: 'BBBB-2222', deviceId: 'pendek' }, dev(1)), 'LOGIN');

  // Nama tidak peka huruf besar/kecil atau ruang berganda.
  const o1 = await api('loginOrtu', { nama: '  budi santoso ', kode: 'bbbb-2222', deviceId: 'dev_11111111' }, dev(2));
  ok(o1);
  assert.deepEqual([o1.role, o1.siswa.kelas], ['ortu', 'XI TKJ 2']);
  const kunciPush = await api('getKunciNotifikasi');
  ok(kunciPush);
  assert.equal(kunciPush.publicKey, kunciPushUjian.publicKey);
  const subscription = {
    endpoint: 'https://push.example.test/device-1',
    keys: { p256dh: 'test-public-key', auth: 'test-auth-key' }
  };
  ok(await api('simpanNotifikasiOrtu', { subscription }, { sesi: o1.sesi }));
  assert.equal(
    (await sql`select count(*)::int as n from langganan_push_ortu where siswa_kode = 'BBBB-2222' and device_id = 'dev_11111111'`)[0].n,
    1
  );
  ralat(
    await api('simpanNotifikasiOrtu', { subscription: { ...subscription, endpoint: 'http://push.example.test/device-2' } }, { sesi: o1.sesi }),
    'PUSH_DATA'
  );
  ok(await api('hapusNotifikasiOrtu', { endpoint: subscription.endpoint }, { sesi: o1.sesi }));
  assert.equal(
    (await sql`select count(*)::int as n from langganan_push_ortu where endpoint = ${subscription.endpoint}`)[0].n,
    0
  );
  ok(await api('loginOrtu', { nama: 'Budi Santoso', kode: 'BBBB-2222', deviceId: 'dev_22222222' }, dev(2)));
  ok(await api('loginOrtu', { nama: 'Budi Santoso', kode: 'BBBB-2222', deviceId: 'dev_11111111' }, dev(2))); // peranti sama: dibenarkan
  ralat(await api('loginOrtu', { nama: 'Budi Santoso', kode: 'BBBB-2222', deviceId: 'dev_33333333' }, dev(2)), 'BATAS_PERANGKAT');

  // Kod lain dalam permintaan diabaikan: hanya siswa dalam sesi.
  const s = await api('getStatusOrtu', { kode: 'AAAA-1111' }, { sesi: o1.sesi, now: wib(SELASA, '11:00') });
  ok(s);
  assert.deepEqual([s.statusPresensi, s.jamMasuk, s.jamPulang], ['MASUK', '10.10', '-']);
  assert.deepEqual(s.ringkasanBulanIni, { hadir: 0, terlambat: 2, izin: 0 });

  ralat(await api('scanMasuk', { kode: 'BBBB-2222' }, { sesi: o1.sesi }), 'AKSES');
  ralat(await api('getStatusOrtu', {}, { sesi: guru }), 'AKSES');

  // Peranti dibuang → sesi ortu itu ditolak.
  await sql`delete from perangkat_ortu where device_id = 'dev_11111111'`;
  ralat(await api('getStatusOrtu', {}, { sesi: o1.sesi }), 'SESI');
});

test('ortu: had cubaan per kod siswa', async () => {
  for (let i = 0; i < 5; i++) {
    ralat(await api('loginOrtu', { nama: 'Salah', kode: 'CCCC-3333', deviceId: 'dev_44444444' }, { headers: { 'x-forwarded-for': `10.1.0.${i}` } }), 'LOGIN');
  }
  ralat(await api('loginOrtu', { nama: 'Citra Lestari', kode: 'CCCC-3333', deviceId: 'dev_44444444' }, { headers: { 'x-forwarded-for': '10.9.9.9' } }), 'LOCK');
});

// ── Pengurusan akaun ──────────────────────────────────────────────────────────
test('kelolaAkun: tambah, berganda, reset, ganti, nyahaktif memutuskan sesi', async () => {
  ralat(await api('kelolaAkun', { aksi: 'tambah', username: 'A B', nama: 'x', password: '123456' }, { sesi: admin }), 'USERNAME');
  ralat(await api('kelolaAkun', { aksi: 'tambah', username: 'guru3', nama: 'Guru Tiga', password: '123' }, { sesi: admin }), 'PASSWORD');
  ok(await api('kelolaAkun', { aksi: 'tambah', username: 'guru3', nama: 'Guru Tiga', password: 'rahsia3', role: 'guru' }, { sesi: admin }));
  ralat(await api('kelolaAkun', { aksi: 'tambah', username: 'guru3', nama: 'Lagi', password: 'rahsia3' }, { sesi: admin }), 'USERNAME');

  const g3 = await api('login', { username: 'guru3', password: 'rahsia3' });
  ok(g3);
  ralat(await api('kelolaAkun', { aksi: 'gantiPassword', passwordLama: 'salah', passwordBaru: 'baru1234' }, { sesi: g3.sesi }), 'PASSWORD');
  ok(await api('kelolaAkun', { aksi: 'gantiPassword', passwordLama: 'rahsia3', passwordBaru: 'baru1234' }, { sesi: g3.sesi }));
  ok(await api('login', { username: 'guru3', password: 'baru1234' }));

  ok(await api('kelolaAkun', { aksi: 'resetPassword', username: 'guru3', passwordBaru: 'reset123' }, { sesi: admin }));
  const lepasReset = await api('login', { username: 'guru3', password: 'reset123' });
  assert.equal(lepasReset.harusGantiPassword, true);

  ralat(await api('kelolaAkun', { aksi: 'nonaktifkan', username: 'admin' }, { sesi: admin }), 'AKSES');
  ok(await api('kelolaAkun', { aksi: 'nonaktifkan', username: 'guru3' }, { sesi: admin }));
  ralat(await api('getKelas', {}, { sesi: g3.sesi }), 'SESI'); // sesi lama terus ditolak

  const l = await api('kelolaAkun', { aksi: 'list' }, { sesi: admin });
  assert.ok(l.data.every((a) => !('password_hash' in a)), 'hash tidak boleh dihantar');
});

// ── Siswa (terakhir, kerana naik kelas mengubah data) ─────────────────────────
test('kelolaSiswa: senarai, tambah, edit, nyahaktif, naik kelas massal', async () => {
  const aktif = await api('kelolaSiswa', { aksi: 'list' }, { sesi: guru });
  assert.equal(aktif.jumlah, 3);
  assert.equal((await api('kelolaSiswa', { aksi: 'list', semua: 1 }, { sesi: guru })).jumlah, 4);

  ralat(await api('kelolaSiswa', { aksi: 'tambah', nama: 'X', tingkat: 'X', jurusan: 'AKL', kelas: 'X AKL 1' }, { sesi: guru }), 'AKSES');
  ralat(await api('kelolaSiswa', { aksi: 'tambah', nama: 'Eka', tingkat: 'XI', jurusan: 'AKL', kelas: 'X AKL 1' }, { sesi: admin }), 'DATA');
  ralat(await api('kelolaSiswa', { aksi: 'tambah', nama: 'Eka', tingkat: 'X', jurusan: 'AKL', kelas: 'AKL-1' }, { sesi: admin }), 'DATA');
  ralat(await api('kelolaSiswa', { aksi: 'tambah', nama: 'Eka', tingkat: 'X', jurusan: 'AKL', kelas: 'X AKL 1', kode: 'AAAA-1111' }, { sesi: admin }), 'KODE');
  const t = await api('kelolaSiswa', { aksi: 'tambah', nama: 'Eka Putri', tingkat: 'X', jurusan: 'DKV', kelas: 'x dkv 2' }, { sesi: admin });
  ok(t);
  assert.match(t.kode, /^[A-HJ-KM-NP-Z2-9]{4}-[A-HJ-KM-NP-Z2-9]{4}$/);
  assert.ok((await api('getKelas', {}, { sesi: guru })).data.some((k) => k.kelas === 'X DKV 2' && k.jumlahAktif === 1));

  ok(await api('kelolaSiswa', { aksi: 'edit', kode: t.kode, nama: 'Eka Putri Ayu' }, { sesi: admin }));
  ok(await api('kelolaSiswa', { aksi: 'hapus', kode: t.kode }, { sesi: admin }));
  assert.equal((await api('kelolaSiswa', { aksi: 'list' }, { sesi: guru })).jumlah, 3);

  const n = await api('kelolaSiswa', { aksi: 'naikKelasMassal' }, { sesi: admin, now: wib('2027-06-30', '10:00') });
  ok(n);
  assert.deepEqual(n.detail, { naikX: 1, naikXI: 1, lulusXII: 1 });
  const lepas = Object.fromEntries((await api('kelolaSiswa', { aksi: 'list', semua: 1 }, { sesi: admin })).data.map((s) => [s.kode, [s.kelas, s.aktif]]));
  assert.deepEqual(lepas['AAAA-1111'], ['XI AKL 1', true]);
  assert.deepEqual(lepas['BBBB-2222'], ['XII TKJ 2', true]);
  assert.deepEqual(lepas['CCCC-3333'], ['XII TP', false]); // lulus
  assert.deepEqual(lepas['DDDD-4444'], ['X AKL 1', false]); // nonaktif: tidak dinaikkan
  // Rekod kehadiran lama kekal.
  assert.equal((await sql`select count(*)::int as n from presensi_log where siswa_kode = 'CCCC-3333'`)[0].n, 2);
  ralat(
    await api('kelolaSiswa', { aksi: 'naikKelasMassal' }, { sesi: admin, now: wib('2027-06-30', '10:00') }),
    'SUDAH_NAIK_KELAS'
  );
});

test('GET /api: semakan sambungan', async () => {
  const r = await (await GET()).json();
  assert.deepEqual([r.status, r.layanan, r.migrasi], ['success', 'Absensi QR SMKN 7 Pandeglang', '008_langganan_push_ortu.sql']);
});
