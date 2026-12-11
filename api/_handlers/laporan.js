// getRekap, getDashboard, getRekapBulanan — bentuk respons sama seperti Code.gs.
// ALFA tidak disimpan: dikira sebagai siswa aktif tanpa rekod masuk dan tanpa izin pada hari aktif.
import { BULAN, dowOfIso, HARI, isoToDmy, keIso, keMinit, masaWib } from '../_lib/masa.js';
import { RalatApi } from '../_lib/respons.js';
import { aturanHari, hariAktifAntara, petaLibur, statusHari, URUTAN_KELAS } from '../_lib/umum.js';
import { statusMasuk } from './scan.js';

const MAKS_HARI_REKAP = 93;
const MAKS_BARIS_REKAP = 30000;
const RINGKASAN_KOSONG = { total: 0, hadir: 0, terlambat: 0, izin: 0, pulang: 0, alfa: 0 };

const norm = (x) => String(x ?? '').toUpperCase().replace(/\s+/g, '');

// Siswa aktif mengikut penapis { tingkat, jurusan, kelas, q } (sama seperti ambilSiswa di Code.gs).
async function siswaDitapis(sql, f, hariList) {
  const q = String(f.q ?? '').trim().toLowerCase();
  return sql.unsafe(
    `select s.kode, s.nama, k.tingkat, k.jurusan, k.nama as kelas
     from siswa s join kelas k on k.id = s.kelas_id
     where (s.aktif or exists (
       select 1 from presensi_log p
       where p.siswa_kode = s.kode
         and p.tanggal = any($5::date[])
     ))
       and ($1 = '' or upper(k.tingkat) = $1)
       and ($2 = '' or upper(replace(k.jurusan, ' ', '')) = $2)
       and ($3 = '' or upper(replace(k.nama, ' ', '')) = $3)
       and ($4 = '' or position($4 in lower(s.nama)) > 0 or position($4 in lower(s.kode)) > 0)
     order by ${URUTAN_KELAS}, s.nama`,
    [norm(f.tingkat), norm(f.jurusan), norm(f.kelas), q, hariList]
  );
}

async function hitungRekap(sql, hariList, filter) {
  const ring = { ...RINGKASAN_KOSONG };
  const rows = [];
  const riwayat = [];
  if (!hariList.length) return { rows, ringkasan: ring, riwayat };

  const siswa = await siswaDitapis(sql, filter, hariList);
  if (!siswa.length) return { rows, ringkasan: ring, riwayat };
  if (siswa.length * hariList.length > MAKS_BARIS_REKAP) {
    throw new RalatApi(
      `Data terlalu besar (${siswa.length * hariList.length} baris). Persempit rentang atau filter kelas/jurusan`,
      'RANGE'
    );
  }

  const log = await sql`
    select p.siswa_kode, p.tanggal, p.tipe, p.waktu, p.terlambat_menit, p.keterangan,
           to_char(p.waktu at time zone 'Asia/Jakarta', 'HH24.MI') as jam,
           coalesce(a.nama, p.petugas, '') as petugas_nama,
           coalesce(pk.nama, lk.nama) as kelas,
           coalesce(pk.tingkat, lk.tingkat) as tingkat,
           coalesce(pk.jurusan, lk.jurusan) as jurusan
    from presensi_log p
    left join akun a on a.username = p.petugas
    left join siswa ls on ls.kode = p.siswa_kode
    left join kelas lk on lk.id = ls.kelas_id
    left join kelas pk on pk.id = p.kelas_id
    where p.tanggal = any(${hariList}::date[])
      and p.siswa_kode = any(${siswa.map((s) => s.kode)})`;

  const peta = new Map();
  for (const r of log) peta.set(`${r.tanggal}|${r.siswa_kode}|${r.tipe}`, r);

  for (const iso of hariList) {
    const tanggal = isoToDmy(iso);
    const hari = HARI[dowOfIso(iso)];
    for (const s of siswa) {
      const masuk = peta.get(`${iso}|${s.kode}|MASUK`);
      const pulang = peta.get(`${iso}|${s.kode}|PULANG`);
      const izin = peta.get(`${iso}|${s.kode}|IZIN`);
      const snapshot = masuk || pulang || izin;
      const kelasSnapshot = snapshot?.kelas || s.kelas;
      const jurusanSnapshot = snapshot?.jurusan || s.jurusan;
      const status = masuk ? statusMasuk(masuk.terlambat_menit) : izin ? 'IZIN' : 'ALFA';

      rows.push({
        tanggal, hari, kode: s.kode, nama: s.nama, kelas: kelasSnapshot, jurusan: jurusanSnapshot,
        jamMasuk: masuk ? masuk.jam : '-',
        jamPulang: pulang ? pulang.jam : '-',
        statusPulang: pulang ? 'PULANG' : '-',
        status,
        izinKeterangan: izin ? izin.keterangan : '',
        jamIzin: izin ? izin.jam : '',
        dicatatOleh: izin ? izin.petugas_nama : ''
      });

      if (masuk) {
        if (masuk.terlambat_menit > 0) ring.terlambat++;
        else ring.hadir++;
        riwayat.push({ waktu: masuk.waktu, jam: masuk.jam, tipe: 'MASUK', nama: s.nama, kelas: masuk.kelas || s.kelas, status });
      }
      if (pulang) {
        ring.pulang++;
        riwayat.push({ waktu: pulang.waktu, jam: pulang.jam, tipe: 'PULANG', nama: s.nama, kelas: pulang.kelas || s.kelas, status: 'PULANG' });
      }
      if (izin) {
        ring.izin++;
        riwayat.push({
          waktu: izin.waktu, jam: izin.jam, tipe: 'IZIN', nama: s.nama, kelas: izin.kelas || s.kelas, status: 'IZIN',
          keterangan: izin.keterangan, dicatatOleh: izin.petugas_nama
        });
      }
      if (!masuk && !izin) ring.alfa++;
    }
  }
  ring.total = rows.length;
  return { rows, ringkasan: ring, riwayat };
}

const penapis = (p) => ({ tingkat: p.tingkat, jurusan: p.jurusan, kelas: p.kelas, q: p.q });

export async function getRekap(p, _sesi, { sql, now }) {
  const w = masaWib(now);
  const dari = keIso(p.dari) || w.iso;
  let sampai = keIso(p.sampai) || dari;
  if (dari > sampai) throw new RalatApi('Tanggal awal tidak boleh setelah tanggal akhir', 'RANGE');
  if (sampai > w.iso) sampai = w.iso;
  if (dari > w.iso) {
    return { dari: isoToDmy(dari), sampai: isoToDmy(sampai), jumlahHariAktif: 0, data: [], ringkasan: { ...RINGKASAN_KOSONG } };
  }

  const hariList = hariAktifAntara(dari, sampai, await petaLibur(sql, dari, sampai), MAKS_HARI_REKAP);
  const h = await hitungRekap(sql, hariList, penapis(p));
  return { dari: isoToDmy(dari), sampai: isoToDmy(sampai), jumlahHariAktif: hariList.length, ringkasan: h.ringkasan, data: h.rows };
}

export async function getDashboard(p, _sesi, { sql, now }) {
  const w = masaWib(now);
  const iso = keIso(p.tanggal) || w.iso;
  if (iso > w.iso) throw new RalatApi('Tanggal belum tiba', 'RANGE');

  const sh = statusHari(iso, await petaLibur(sql, iso));
  const asas = { tanggal: isoToDmy(iso), hari: HARI[dowOfIso(iso)], kondisi: sh.kondisi, keterangan: sh.keterangan };
  const aturan = await aturanHari(sql, dowOfIso(iso));
  const hari = dowOfIso(iso);
  const jenisKegiatan = hari === 1 ? 'UPACARA' : hari === 5 ? 'JUMTAK' : null;
  if (sh.kondisi !== 'AKTIF') {
    return {
      ...asas,
      batasTepatWaktu: aturan.batas,
      masukTutup: aturan.MASUK.tutup,
      menitServer: w.menit,
      menitPerangkat: w.menit,
      kegiatan: null,
      totalSiswa: 0, hadir: 0, terlambat: 0, izin: 0, pulang: 0, alfa: 0, riwayat: []
    };
  }

  const h = await hitungRekap(sql, [iso], penapis(p));
  const had = Math.min(Number(p.limitRiwayat) || 30, 200);
  const riwayat = h.riwayat
    .sort((a, b) => b.waktu - a.waktu)
    .slice(0, had)
    .map((r) => {
      const salinan = { ...r };
      delete salinan.waktu;
      return salinan;
    });

  const r = h.ringkasan;
  let kegiatan = null;
  if (jenisKegiatan) {
    const kelasRows = await sql`
      select k.nama as kelas, count(s.kode)::int as total,
             count(p.id) filter (where p.id is not null and p.terlambat_menit = 0)::int as ikut
      from siswa s
      join kelas k on k.id = s.kelas_id
      left join presensi_log p
        on p.siswa_kode = s.kode and p.tanggal = ${iso} and p.tipe = 'MASUK'
      where s.aktif
      group by k.id, k.nama`;
    const kelas = kelasRows.map((row) => {
      const total = Number(row.total);
      const ikut = Number(row.ikut);
      const tidakIkut = Math.max(0, total - ikut);
      return {
        kelas: row.kelas,
        total,
        ikut,
        tidakIkut,
        persenTidakIkut: total ? Math.round((tidakIkut / total) * 100) : 0
      };
    });
    const total = kelas.reduce((sum, row) => sum + row.total, 0);
    const ikut = kelas.reduce((sum, row) => sum + row.ikut, 0);
    const tidakIkut = Math.max(0, total - ikut);
    kelas.sort((a, b) => b.tidakIkut - a.tidakIkut || b.persenTidakIkut - a.persenTidakIkut || a.kelas.localeCompare(b.kelas, 'id'));
    kegiatan = {
      jenis: jenisKegiatan,
      batasTepatWaktu: aturan.batas,
      sudahFinal: iso < w.iso || w.menit >= keMinit(aturan.batas),
      total,
      ikut,
      tidakIkut,
      persenIkut: total ? Math.round((ikut / total) * 100) : 0,
      persenTidakIkut: total ? Math.round((tidakIkut / total) * 100) : 0,
      kelas
    };
  }

  return {
    ...asas,
    batasTepatWaktu: aturan.batas,
    masukTutup: aturan.MASUK.tutup,
    menitServer: w.menit,
    menitPerangkat: w.menit,
    kegiatan,
    totalSiswa: r.total, hadir: r.hadir, terlambat: r.terlambat, izin: r.izin, pulang: r.pulang, alfa: r.alfa,
    riwayat
  };
}

// Rekap 12 bulan bagi satu tahun ajaran (Juli–Juni). tahunAjaran '2026/2027'; lalai: tahun ajaran semasa.
export async function getRekapBulanan(p, _sesi, { sql, now }) {
  const w = masaWib(now);
  let mula = Number(String(p.tahunAjaran ?? '').split('/')[0]);
  if (!Number.isInteger(mula) || mula < 2000 || mula > 2100) {
    const [y, m] = w.iso.split('-').map(Number);
    mula = m >= 7 ? y : y - 1;
  }

  const rows = await sql`
    select extract(month from tanggal)::int as bulan,
           count(*) filter (where tipe = 'MASUK' and terlambat_menit = 0)::int as hadir,
           count(*) filter (where tipe = 'MASUK' and terlambat_menit > 0)::int as telat,
           count(*) filter (where tipe = 'IZIN')::int as izin
    from presensi_log
    where tanggal between ${`${mula}-07-01`} and ${`${mula + 1}-06-30`}
    group by 1`;
  const peta = new Map(rows.map((r) => [r.bulan, r]));

  const data = BULAN.map((bulan, i) => {
    const r = peta.get(i + 1) || { hadir: 0, telat: 0, izin: 0 };
    const jumlahMasuk = r.hadir + r.telat;
    // Sama seperti Code.gs: peratus = tepat waktu ÷ semua yang masuk.
    const persen = jumlahMasuk > 0 ? Math.round((r.hadir / jumlahMasuk) * 100) : 0;
    return { bulan, persen, hadir: r.hadir, telat: r.telat, izin: r.izin };
  });

  return { tahunAjaran: `${mula}/${mula + 1}`, data };
}

