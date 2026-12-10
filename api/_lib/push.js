import { createRequire } from 'node:module';
import { RalatApi } from './respons.js';

const require = createRequire(import.meta.url);
const webpush = require('web-push');

function vapidConfig() {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject) {
    throw new RalatApi('Push notification belum dikonfigurasi di server.', 'PUSH_TIDAK_SIAP', 503);
  }
  return { publicKey, privateKey, subject };
}

function siapkanWebPush() {
  const config = vapidConfig();
  webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
  return config;
}

export function getKunciPush() {
  return { publicKey: siapkanWebPush().publicKey };
}

export function sahkanLanggananPush(subscription) {
  if (!subscription || typeof subscription !== 'object' || Array.isArray(subscription)) {
    throw new RalatApi('Data langganan notifikasi tidak valid.', 'PUSH_DATA');
  }
  let endpoint;
  try {
    endpoint = new URL(subscription.endpoint);
  } catch {
    throw new RalatApi('Alamat langganan notifikasi tidak valid.', 'PUSH_DATA');
  }
  if (endpoint.protocol !== 'https:' || endpoint.href.length > 2048) {
    throw new RalatApi('Alamat langganan notifikasi tidak valid.', 'PUSH_DATA');
  }
  const keys = subscription.keys;
  if (
    !keys ||
    typeof keys.p256dh !== 'string' ||
    typeof keys.auth !== 'string' ||
    keys.p256dh.length > 256 ||
    keys.auth.length > 256 ||
    !/^[A-Za-z0-9_-]+$/.test(keys.p256dh) ||
    !/^[A-Za-z0-9_-]+$/.test(keys.auth)
  ) {
    throw new RalatApi('Kunci langganan notifikasi tidak valid.', 'PUSH_DATA');
  }
  const json = JSON.stringify(subscription);
  if (json.length > 5000) throw new RalatApi('Data langganan notifikasi terlalu besar.', 'PUSH_DATA');
  return { endpoint: endpoint.href, subscription: json };
}

export async function simpanLanggananPush(sql, sesi, subscription) {
  siapkanWebPush();
  const langganan = sahkanLanggananPush(subscription);
  await sql`
    insert into langganan_push_ortu (endpoint, siswa_kode, device_id, subscription)
    values (${langganan.endpoint}, ${sesi.sub}, ${sesi.device}, ${langganan.subscription}::jsonb)
    on conflict (endpoint) do update
      set siswa_kode = excluded.siswa_kode,
          device_id = excluded.device_id,
          subscription = excluded.subscription,
          diubah_pada = now()`;
  return { pesan: 'Notifikasi push berhasil diaktifkan di perangkat ini.' };
}

export async function hapusLanggananPush(sql, sesi, endpoint) {
  if (endpoint !== undefined && typeof endpoint !== 'string') {
    throw new RalatApi('Alamat langganan notifikasi tidak valid.', 'PUSH_DATA');
  }
  const result = endpoint
    ? await sql`
        delete from langganan_push_ortu
        where siswa_kode = ${sesi.sub} and device_id = ${sesi.device} and endpoint = ${endpoint}`
    : await sql`
        delete from langganan_push_ortu
        where siswa_kode = ${sesi.sub} and device_id = ${sesi.device}`;
  return { pesan: 'Notifikasi push dinonaktifkan.', dihapus: result.count };
}

async function kirimKeBaris(sql, rows, payload) {
  const hasil = await Promise.all(rows.map(async (row) => {
    try {
      await webpush.sendNotification(row.subscription, JSON.stringify(payload), { TTL: 3600 });
      return true;
    } catch (err) {
      const status = Number(err.statusCode) || 0;
      if (status === 404 || status === 410) {
        try {
          await sql`delete from langganan_push_ortu where endpoint = ${row.endpoint}`;
        } catch (deleteError) {
          console.error('[push] Gagal membersihkan langganan kedaluwarsa:', deleteError.message);
        }
      } else {
        console.error('[push] Pengiriman gagal:', { status, message: err.message });
      }
      return false;
    }
  }));
  return { terkirim: hasil.filter(Boolean).length, gagal: hasil.length - hasil.filter(Boolean).length };
}

export async function kirimPushAbsensi(sql, siswa, mode, waktu, detail = {}) {
  try {
    siapkanWebPush();
  } catch (err) {
    console.warn('[push] Notifikasi absensi tidak dikirim:', err.message);
    return { aktif: false, terkirim: 0, gagal: 0 };
  }

  try {
    const rows = await sql`
      select endpoint, subscription from langganan_push_ortu where siswa_kode = ${siswa.kode}`;
    if (!rows.length) return { aktif: true, terkirim: 0, gagal: 0 };

    const nama = siswa.nama || 'Ananda';
    const kelas = siswa.kelas ? ` (${siswa.kelas})` : '';
    let body;
    if (mode === 'MASUK') {
      body = Number(detail.terlambat) > 0
        ? `Ananda ${nama}${kelas} tiba pukul ${waktu}, terlambat ${detail.terlambat} menit.`
        : `Ananda ${nama}${kelas} tiba di sekolah pukul ${waktu}.`;
    } else if (mode === 'PULANG') {
      body = `Ananda ${nama}${kelas} scan pulang pukul ${waktu}.`;
    } else {
      body = `Izin Ananda ${nama}${kelas} tercatat pukul ${waktu}: ${detail.keterangan || 'Izin'}.`;
    }

    const hasil = await kirimKeBaris(sql, rows, {
      title: 'Absensi siswa — SMKN 7 Pandeglang',
      body,
      tag: `absensi-${siswa.kode}-${mode}-${Date.now()}`,
      url: './'
    });
    return { aktif: true, ...hasil };
  } catch (err) {
    console.error('[push] Notifikasi absensi gagal:', err.message);
    return { aktif: true, terkirim: 0, gagal: 1 };
  }
}

export async function kirimTesPush(sql, sesi) {
  siapkanWebPush();
  const rows = await sql`
    select endpoint, subscription from langganan_push_ortu
    where siswa_kode = ${sesi.sub} and device_id = ${sesi.device}`;
  if (!rows.length) {
    throw new RalatApi('Aktifkan notifikasi terlebih dahulu di perangkat ini.', 'PUSH_BELUM_AKTIF', 409);
  }
  const hasil = await kirimKeBaris(sql, rows, {
    title: 'Tes notifikasi — SMKN 7 Pandeglang',
    body: 'Push notification berhasil sampai ke perangkat ini.',
    tag: `tes-push-${Date.now()}`,
    url: './'
  });
  if (!hasil.terkirim) {
    throw new RalatApi('Server belum berhasil mengirim tes notifikasi. Coba aktifkan ulang notifikasi.', 'PUSH_GAGAL', 502);
  }
  return { pesan: 'Tes push notification berhasil dikirim.' };
}
