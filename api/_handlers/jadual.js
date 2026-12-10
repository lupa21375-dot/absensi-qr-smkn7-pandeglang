// Jadual gerbang (dahulu localStorage setiap peranti, kini satu untuk semua) dan cekHariAktif.
import { keMinit, masaWib } from '../_lib/masa.js';
import { RalatApi } from '../_lib/respons.js';
import { aturanHari, bacaJadual, jendelaTerbuka, petaLibur, statusHari } from '../_lib/umum.js';

const MEDAN = ['masukBuka', 'batasTepatWaktu', 'masukTutup', 'pulangBuka', 'pulangTutup'];
const RE_JAM = /^([01]\d|2[0-3]):[0-5]\d$/;

// Bentuk sama dengan DEFAULT_SCHEDULE di frontend: { seninKamis: {...}, jumat: {...} }
export async function getJadual(_p, _sesi, { sql }) {
  return { jadual: await bacaJadual(sql) };
}

function sahkan(label, j) {
  if (!j || typeof j !== 'object') throw new RalatApi(`Jadual ${label} wajib diisi`, 'JADUAL');
  for (const m of MEDAN) {
    if (!RE_JAM.test(String(j[m] ?? ''))) throw new RalatApi(`Jam ${m} (${label}) harus HH:mm`, 'JADUAL');
  }
  if (!(keMinit(j.masukBuka) <= keMinit(j.batasTepatWaktu) && keMinit(j.batasTepatWaktu) <= keMinit(j.masukTutup))) {
    throw new RalatApi(`Jadual ${label}: urutan harus buka ≤ batas tepat waktu ≤ tutup masuk`, 'JADUAL');
  }
  if (keMinit(j.pulangBuka) >= keMinit(j.pulangTutup)) {
    throw new RalatApi(`Jadual ${label}: jam buka pulang harus sebelum jam tutup pulang`, 'JADUAL');
  }
}

export async function simpanJadual(p, sesi, { sql }) {
  const j = p.jadual || p;
  sahkan('Senin–Kamis', j.seninKamis);
  sahkan('Jumat', j.jumat);
  await sql.begin(async (tx) => {
    for (const [jenis, r] of [['senin_kamis', j.seninKamis], ['jumat', j.jumat]]) {
      await tx`
        update jadual set masuk_buka = ${r.masukBuka}, batas_tepat_waktu = ${r.batasTepatWaktu},
          masuk_tutup = ${r.masukTutup}, pulang_buka = ${r.pulangBuka}, pulang_tutup = ${r.pulangTutup},
          diubah_oleh = ${sesi.sub}
        where jenis = ${jenis}`;
    }
  });
  return { pesan: 'Jadwal berhasil disimpan', jadual: await bacaJadual(sql) };
}

// Awam (seperti Code.gs): status hari ini dan jendela yang sedang terbuka.
export async function cekHariAktif(_p, _sesi, { sql, now }) {
  const w = masaWib(now);
  const s = statusHari(w.iso, await petaLibur(sql, w.iso));
  const a = await aturanHari(sql, w.dow);
  const aktif = s.kondisi === 'AKTIF';
  const jendela = (mode) => mode === 'IZIN'
    ? { buka: null, tutup: null, terbuka: aktif }
    : { buka: a[mode].buka, tutup: a[mode].tutup, terbuka: aktif && jendelaTerbuka(a, mode, w) };
  return {
    kondisi: s.kondisi,
    keterangan: s.keterangan,
    waktuServer: w,
    jendela: { masuk: jendela('MASUK'), pulang: jendela('PULANG'), izin: jendela('IZIN') },
    batasTepatWaktu: a.batas
  };
}
