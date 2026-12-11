// scanMasuk, scanPulang, scanIzin — peraturan sama seperti Code.gs, tetapi:
//  - masa diambil dari perangkat petugas dalam WIB, bukan jam server;
//  - jendela masuk/pulang dan batas tepat waktu diambil dari jadual (Senin–Kamis / Jumat);
//  - satu transaksi + kunci per siswa menggantikan LockService, dan UNIQUE menyekat scan berganda.
import { formatDurasi, keMinit, masaWib } from '../_lib/masa.js';
import { RalatApi } from '../_lib/respons.js';
import { aturanHari, cariSiswa, infoSiswa, normKode, pastikanHariAktif, pastikanJendela } from '../_lib/umum.js';
import { kirimPushAbsensi } from '../_lib/push.js';

export function statusMasuk(terlambatMenit) {
  return terlambatMenit > 0 ? `HADIR (TERLAMBAT ${formatDurasi(terlambatMenit)})` : 'HADIR';
}

// Langkah sama bagi ketiga-tiga mod: hari aktif → jendela → siswa aktif (dalam transaksi berkunci).
async function denganSiswa(sql, p, now, mode, fn) {
  const w = masaWib(now);
  await pastikanHariAktif(sql, w);
  const aturan = await aturanHari(sql, w.dow);
  pastikanJendela(aturan, mode, w);

  const kode = normKode(p.kode);
  if (!kode) throw new RalatApi('Kode tidak terdaftar', 'KODE_TIDAK_ADA');

  return sql.begin(async (tx) => {
    // Kunci per siswa sehingga transaksi tamat: dua scan serentak bagi siswa sama diproses satu demi satu.
    await tx`select pg_advisory_xact_lock(hashtext(${kode}))`;
    const s = await cariSiswa(tx, kode);
    if (!s) throw new RalatApi('Kode tidak terdaftar', 'KODE_TIDAK_ADA');
    if (!s.aktif) throw new RalatApi('Siswa tidak aktif', 'SISWA_NONAKTIF', 400, { siswa: infoSiswa(s) });

    const log = await tx`select tipe from presensi_log where siswa_kode = ${kode} and tanggal = ${w.iso}`;
    const ada = new Set(log.map((r) => r.tipe));
    return fn(tx, s, ada, w, aturan);
  });
}

const tolak = (pesan, kode, s) => new RalatApi(pesan, kode, 409, { siswa: infoSiswa(s) });

export async function scanMasuk(p, sesi, { sql, now }) {
  const hasil = await denganSiswa(sql, p, now, 'MASUK', async (tx, s, ada, w, aturan) => {
    if (ada.has('MASUK')) throw tolak('Sudah absen masuk hari ini', 'SUDAH_MASUK', s);
    if (ada.has('IZIN')) throw tolak('Siswa sudah izin hari ini', 'SUDAH_IZIN', s);

    // Sama seperti Code.gs: tepat pada/selepas batas = terlambat, minimum 1 minit.
    const batas = keMinit(aturan.batas);
    const menitTelat = w.menit >= batas ? Math.max(1, Math.floor(w.menit - batas)) : 0;
    const statusAbsen = statusMasuk(menitTelat);

    await tx`
      insert into presensi_log (siswa_kode, tanggal, tipe, waktu, terlambat_menit, petugas, kelas_id)
      values (${s.kode}, ${w.iso}, 'MASUK', ${now}, ${menitTelat}, ${sesi.sub}, ${s.kelas_id})`;

    return {
      mode: 'MASUK', tanggal: w.tanggal, hari: w.hari, jam: w.jam,
      statusAbsen, menitTelat, terlambat: menitTelat, ...infoSiswa(s)
    };
  });
  const notifikasiPush = await kirimPushAbsensi(sql, hasil, 'MASUK', hasil.jam, { terlambat: hasil.terlambat });
  return { ...hasil, notifikasiPush };
}

export async function scanPulang(p, sesi, { sql, now }) {
  const hasil = await denganSiswa(sql, p, now, 'PULANG', async (tx, s, ada, w) => {
    if (ada.has('IZIN')) throw tolak('Siswa sudah izin hari ini', 'SUDAH_IZIN', s);
    if (!ada.has('MASUK')) throw tolak('Belum absen masuk', 'BELUM_MASUK', s);
    if (ada.has('PULANG')) throw tolak('Sudah absen pulang hari ini', 'SUDAH_PULANG', s);

    await tx`
      insert into presensi_log (siswa_kode, tanggal, tipe, waktu, petugas, kelas_id)
      values (${s.kode}, ${w.iso}, 'PULANG', ${now}, ${sesi.sub}, ${s.kelas_id})`;

    return { mode: 'PULANG', tanggal: w.tanggal, hari: w.hari, jam: w.jam, statusAbsen: 'PULANG', ...infoSiswa(s) };
  });
  const notifikasiPush = await kirimPushAbsensi(sql, hasil, 'PULANG', hasil.jam);
  return { ...hasil, notifikasiPush };
}

export async function scanIzin(p, sesi, { sql, now }) {
  const ket = String(p.keterangan ?? '').trim();
  if (!ket) throw new RalatApi('Keterangan izin wajib diisi', 'KETERANGAN');
  if (ket.length > 100) throw new RalatApi('Keterangan maksimal 100 karakter', 'KETERANGAN');

  const hasil = await denganSiswa(sql, p, now, 'IZIN', async (tx, s, ada, w) => {
    if (ada.has('IZIN')) throw tolak('Sudah izin hari ini', 'SUDAH_IZIN', s);
    if (ada.has('PULANG')) throw tolak('Sudah absen pulang, tidak bisa izin', 'SUDAH_PULANG', s);

    await tx`
      insert into presensi_log (siswa_kode, tanggal, tipe, waktu, keterangan, petugas, kelas_id)
      values (${s.kode}, ${w.iso}, 'IZIN', ${now}, ${ket}, ${sesi.sub}, ${s.kelas_id})`;

    return {
      mode: 'IZIN', tanggal: w.tanggal, hari: w.hari, jam: w.jam, keterangan: ket,
      statusAbsen: 'IZIN', dicatatOleh: sesi.nama, ...infoSiswa(s)
    };
  });
  const notifikasiPush = await kirimPushAbsensi(sql, hasil, 'IZIN', hasil.jam, { keterangan: hasil.keterangan });
  return { ...hasil, notifikasiPush };
}
