// Semua masa dikira di server dalam zon Asia/Jakarta (WIB).
// Jam peranti client tidak lagi dipercayai untuk rekod kehadiran
// (Code.gs lama memakai jam HP guru, yang boleh diubah).
import { RalatApi } from './respons.js';

export const ZON = 'Asia/Jakarta';
export const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
export const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZON,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23'
});

const pad = (n) => String(n).padStart(2, '0');

// Bahagian tarikh/masa WIB bagi satu Date (lalai: sekarang).
export function masaWib(date = new Date()) {
  const p = Object.fromEntries(fmt.formatToParts(date).map((x) => [x.type, x.value]));
  const H = Number(p.hour);
  const M = Number(p.minute);
  const S = Number(p.second);
  const iso = `${p.year}-${p.month}-${p.day}`;
  const dow = dowOfIso(iso);
  return {
    iso, // 'YYYY-MM-DD' untuk lajur DATE
    tanggal: isoToDmy(iso), // 'dd/MM/yyyy' seperti Code.gs
    tgl: isoToDmy(iso),
    dow,
    hari: HARI[dow],
    jam: `${pad(H)}.${pad(M)}`, // 'HH.mm' seperti Code.gs
    jamDisplay: `${pad(H)}:${pad(M)}`,
    menit: H * 60 + M + S / 60 // termasuk saat, untuk kiraan lewat yang sama dengan Code.gs
  };
}

// Ambil waktu/tanggal dari perangkat klien. Nilai server hanya dipakai sebagai fallback
// ketika permintaan lama tidak mengirim metadata perangkat.
export function masaDariPerangkat(perangkat, fallbackNow = new Date()) {
  const iso = String(perangkat?.iso ?? '').trim();
  const jam = String(perangkat?.jam ?? '').replace(/\./g, ':');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !/^\d{1,2}:\d{2}(?::\d{2})?$/.test(jam)) {
    return fallbackNow;
  }
  const [h, m, s = '0'] = jam.split(':');
  const date = new Date(`${iso}T${h.padStart(2, '0')}:${m.padStart(2, '0')}:${s.padStart(2, '0')}+07:00`);
  return Number.isNaN(date.getTime()) ? fallbackNow : date;
}

// '07:15' atau '07:15:00' → minit sejak tengah malam.
export function keMinit(waktu) {
  const [h, m] = String(waktu).split(':').map(Number);
  return h * 60 + m;
}

export function isoToDmy(iso) {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export function dowOfIso(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

// Terima 'yyyy-MM-dd' atau 'dd/MM/yyyy' → 'yyyy-MM-dd'. Kosong → null. Tarikh mustahil → ralat.
export function keIso(s) {
  s = String(s ?? '').trim();
  if (!s) return null;
  let y, mo, da;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) [y, mo, da] = [+m[1], +m[2], +m[3]];
  else {
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!m) throw new RalatApi('Format tanggal tidak dikenali, pakai dd/MM/yyyy', 'FORMAT');
    [da, mo, y] = [+m[1], +m[2], +m[3]];
  }
  const t = new Date(Date.UTC(y, mo - 1, da));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== da) {
    throw new RalatApi('Tanggal tidak valid', 'FORMAT');
  }
  return `${y}-${pad(mo)}-${pad(da)}`;
}

export function formatDurasi(menit) {
  if (menit < 60) return `${menit} menit`;
  const j = Math.floor(menit / 60);
  const m = menit % 60;
  return `${j} jam${m ? ` ${m} menit` : ''}`;
}
