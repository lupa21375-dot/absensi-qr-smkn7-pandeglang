// Satu endpoint /api yang menggantikan Google Apps Script (Code.gs).
// Client menghantar POST { action, ...params } dan menerima bentuk JSON yang sama seperti dahulu:
//   berjaya: { status: 'success', ... }   gagal: { status: 'error', pesan, kode }
// Sesi dihantar melalui header "Authorization: Bearer <sesi>" (atau medan "sesi" dalam body).
import { bacaSesi } from './_lib/auth.js';
import { db } from './_lib/db.js';
import { masaDariPerangkat, masaWib } from './_lib/masa.js';
import { berjaya, gagal, RalatApi } from './_lib/respons.js';
import { ADMIN, STAF } from './_lib/umum.js';
import * as akun from './_handlers/akun.js';
import * as jadual from './_handlers/jadual.js';
import * as laporan from './_handlers/laporan.js';
import * as libur from './_handlers/libur.js';
import * as ortu from './_handlers/ortu.js';
import * as scan from './_handlers/scan.js';
import * as siswa from './_handlers/siswa.js';
import * as sistem from './_handlers/sistem.js';

const AWAM = null;
const ORTU = ['ortu'];

// action → [siapa dibenarkan, handler(params, sesi, ctx)]
// Semakan admin yang lebih halus (contoh kelolaSiswa 'tambah') dibuat dalam handler.
const AKSI = {
  ping: [AWAM, sistem.ping],
  login: [AWAM, akun.login],
  loginOrtu: [AWAM, ortu.loginOrtu],
  cekHariAktif: [AWAM, jadual.cekHariAktif],
  getKunciNotifikasi: [AWAM, ortu.getKunciNotifikasi],

  scanMasuk: [STAF, scan.scanMasuk],
  scanPulang: [STAF, scan.scanPulang],
  scanIzin: [STAF, scan.scanIzin],
  getDashboard: [STAF, laporan.getDashboard],
  getRekap: [STAF, laporan.getRekap],
  getRekapBulanan: [STAF, laporan.getRekapBulanan],
  kelolaAkun: [STAF, akun.kelolaAkun],
  kelolaSiswa: [STAF, siswa.kelolaSiswa],
  kelolaLibur: [STAF, libur.kelolaLibur],
  getKelas: [STAF, siswa.getKelas],
  getJadual: [STAF, jadual.getJadual],
  simpanJadual: [ADMIN, jadual.simpanJadual],

  getStatusOrtu: [ORTU, ortu.getStatusOrtu],
  simpanNotifikasiOrtu: [ORTU, ortu.simpanNotifikasi],
  hapusNotifikasiOrtu: [ORTU, ortu.hapusNotifikasi],
  tesNotifikasiOrtu: [ORTU, ortu.tesNotifikasi]
};

async function bacaBody(request) {
  // Frontend lama menghantar Content-Type text/plain, jadi body dibaca sebagai teks.
  const teks = await request.text();
  if (!teks) return {};
  try {
    const data = JSON.parse(teks);
    return data && typeof data === 'object' ? data : {};
  } catch {
    throw new RalatApi('Format permintaan tidak sah.', 'FORMAT');
  }
}

// Sahkan sesi, kemudian semak akaun/peranti masih sah dalam database
// (akaun yang dinyahaktifkan atau peranti yang dibuang terus ditolak).
async function sahkanSesi(request, sesiBody, sql) {
  const header = request.headers.get('authorization') || '';
  const sesi = await bacaSesi(header.startsWith('Bearer ') ? header.slice(7) : sesiBody);
  if (!sesi) throw new RalatApi('Sesi habis, silakan login ulang', 'SESI', 401);

  if (sesi.role === 'ortu') {
    const r = await sql`
      update perangkat_ortu set terakhir_dilihat = now()
      where siswa_kode = ${sesi.sub} and device_id = ${sesi.device}`;
    if (!r.count) throw new RalatApi('Perangkat ini tidak lagi terdaftar, silakan login ulang', 'SESI', 401);
    return sesi;
  }

  const [a] = await sql`select username, nama, role, aktif from akun where username = ${sesi.sub}`;
  if (!a || !a.aktif) throw new RalatApi('Akun tidak aktif', 'SESI', 401);
  return { ...sesi, role: a.role, nama: a.nama };
}

function ipDari(request) {
  return (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'tidak-diketahui';
}

// Dipisahkan daripada POST supaya ujian boleh menetapkan "sekarang".
export async function jalankan(request, now = new Date()) {
  try {
    const body = await bacaBody(request);
    const { action, sesi: sesiBody, _perangkat, ...params } = body;
    // Medan lama yang tidak digunakan lagi: token tetap, dan jam/tanggal dari peranti.
    delete params.token;
    delete params.jam;

    const nowPerangkat = masaDariPerangkat(_perangkat, now);

    const entri = AKSI[action];
    if (!entri) throw new RalatApi(`Action tidak dikenal: ${action || '(kosong)'}`, 'ACTION', 404);
    const [peran, handler] = entri;

    const sql = db();
    let sesi = null;
    if (peran) {
      sesi = await sahkanSesi(request, sesiBody, sql);
      if (!peran.includes(sesi.role)) {
        throw new RalatApi(`Akses ditolak: khusus ${peran.join(' / ')}`, 'AKSES', 403);
      }
    }

    return berjaya(await handler(params, sesi, { sql, now: nowPerangkat, ip: ipDari(request) }));
  } catch (err) {
    if (err instanceof RalatApi) return gagal(err.message, err.kode, err.httpStatus, err.data);
    console.error('[api] ralat tidak dijangka:', err);
    return gagal('Terjadi kesalahan pada server. Coba lagi sebentar.', 'SERVER', 500);
  }
}

export function POST(request) {
  return jalankan(request);
}

// Semakan sambungan (butang "Tes Koneksi" di halaman login).
export async function GET() {
  try {
    return berjaya({ layanan: 'Absensi QR SMKN 7 Pandeglang', ...(await sistem.ping({}, null, { sql: db(), now: new Date() })) });
  } catch (err) {
    console.error('[api] ping gagal:', err);
    return gagal('Database tidak dapat dihubungi.', 'SERVER', 503, { waktuServer: masaWib() });
  }
}
