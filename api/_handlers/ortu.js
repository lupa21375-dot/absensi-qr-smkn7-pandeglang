// Portal wali murid.
// loginOrtu (baru): dahulu disemak dalam browser terhadap students.js, dan had 2 peranti hanya
// disimpan di localStorage. Kini disemak di server, dengan had cubaan dan had peranti dalam database.
// getStatusOrtu: hanya untuk siswa dalam sesi (bukan sebarang kod yang dihantar).
import { buatSesi } from '../_lib/auth.js';
import { masaWib } from '../_lib/masa.js';
import { RalatApi } from '../_lib/respons.js';
import { catatCubaan, normKode, semakHadCubaan } from '../_lib/umum.js';
import { getKunciPush, hapusLanggananPush, kirimTesPush, simpanLanggananPush } from '../_lib/push.js';

export async function getKunciNotifikasi() {
  return getKunciPush();
}

export async function simpanNotifikasi(p, sesi, { sql }) {
  return simpanLanggananPush(sql, sesi, p.subscription);
}

export async function hapusNotifikasi(p, sesi, { sql }) {
  return hapusLanggananPush(sql, sesi, p.endpoint);
}

export async function tesNotifikasi(_p, sesi, { sql }) {
  return kirimTesPush(sql, sesi);
}

export async function loginOrtu(p, _sesi, { sql, ip }) {
  const nama = String(p.nama ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  const kode = normKode(p.kode);
  const deviceId = String(p.deviceId ?? '').trim();
  if (!nama || !kode) throw new RalatApi('Nama lengkap dan kode kartu siswa wajib diisi', 'LOGIN');
  if (deviceId.length < 8 || deviceId.length > 100) throw new RalatApi('Identitas perangkat tidak valid', 'LOGIN');

  const kunciIp = `ortu-ip:${ip}`;
  const kunciKode = `ortu-kode:${kode}`;
  const pesanKunci = 'Terlalu banyak percobaan gagal. Coba lagi 15 menit lagi';
  await semakHadCubaan(sql, kunciIp, 10, 15, pesanKunci);
  await semakHadCubaan(sql, kunciKode, 5, 15, pesanKunci);

  const [s] = await sql`
    select s.kode, s.nama, k.tingkat, k.jurusan, k.nama as kelas
    from siswa s join kelas k on k.id = s.kelas_id
    where s.kode = ${kode} and s.aktif and lower(regexp_replace(trim(s.nama), '\\s+', ' ', 'g')) = ${nama}`;
  if (!s) {
    await catatCubaan(sql, kunciIp, false);
    await catatCubaan(sql, kunciKode, false);
    throw new RalatApi('Identitas siswa atau kode kartu tidak cocok. Pastikan nama sesuai data sekolah.', 'LOGIN');
  }

  try {
    await sql`
      insert into perangkat_ortu (siswa_kode, device_id) values (${s.kode}, ${deviceId})
      on conflict (siswa_kode, device_id) do update set terakhir_dilihat = now()`;
  } catch (err) {
    if (err.hint === 'BATAS_PERANGKAT') {
      throw new RalatApi('Batas maksimal 2 perangkat wali murid untuk ananda ini telah tercapai.', 'BATAS_PERANGKAT', 403);
    }
    throw err;
  }
  await catatCubaan(sql, kunciKode, true);

  return {
    username: s.kode,
    nama: `Wali Murid (${s.nama})`,
    role: 'ortu',
    siswa: { ...s, aktif: true },
    sesi: await buatSesi({ sub: s.kode, role: 'ortu', device: deviceId })
  };
}

export async function getStatusOrtu(_p, sesi, { sql, now }) {
  const w = masaWib(now);
  const kode = sesi.sub;

  const hariIni = await sql`
    select tipe, keterangan, to_char(waktu at time zone 'Asia/Jakarta', 'HH24.MI') as jam
    from presensi_log where siswa_kode = ${kode} and tanggal = ${w.iso}`;
  const t = Object.fromEntries(hariIni.map((r) => [r.tipe, r]));

  let statusPresensi = 'BELUM_SCAN';
  if (t.IZIN) statusPresensi = 'IZIN';
  else if (t.PULANG) statusPresensi = 'PULANG';
  else if (t.MASUK) statusPresensi = 'MASUK';

  const [r] = await sql`
    select count(*) filter (where tipe = 'MASUK' and terlambat_menit = 0)::int as hadir,
           count(*) filter (where tipe = 'MASUK' and terlambat_menit > 0)::int as terlambat,
           count(*) filter (where tipe = 'IZIN')::int as izin
    from presensi_log
    where siswa_kode = ${kode} and date_trunc('month', tanggal) = date_trunc('month', ${w.iso}::date)`;

  return {
    tanggal: w.tanggal,
    statusPresensi,
    jamMasuk: t.MASUK?.jam || '-',
    jamPulang: t.PULANG?.jam || '-',
    jamIzin: t.IZIN?.jam || '-',
    keteranganIzin: t.IZIN?.keterangan || '',
    ringkasanBulanIni: r
  };
}
