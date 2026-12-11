// API client for Absensi QR - SMKN 7 Pandeglang
// Backend: Node API di /api (Vercel Functions) + Supabase Postgres.
export const CONFIG = {
  URL_API: import.meta.env.VITE_API_URL || '/api'
};

// Event yang dihantar apabila server menolak sesi (tamat / akaun dinonaktifkan).
// App.jsx mendengarnya dan log keluar pengguna.
export const EVENT_SESI_TAMAT = 'sabsensi:sesi-tamat';

// Jadual lalai = peraturan Code.gs (sama untuk semua hari sekolah).
// Jadual sebenar disimpan di server; nilai ini hanya dipakai sebelum jadual dimuat.
export const DEFAULT_SCHEDULE = {
  seninKamis: {
    masukBuka: '06:00',
    batasTepatWaktu: '07:18',
    masukTutup: '13:00',
    pulangBuka: '15:30',
    pulangTutup: '18:00'
  },
  jumat: {
    masukBuka: '06:00',
    batasTepatWaktu: '07:18',
    masukTutup: '13:00',
    pulangBuka: '15:30',
    pulangTutup: '18:00'
  }
};

export function getActiveSchedule() {
  const saved = LS.get('sabsensi_schedule');
  return saved || DEFAULT_SCHEDULE;
}

// Susun nama kelas mengikut tingkat (X, XI, XII) kemudian jurusan/rombel.
export function susunKelas(senarai) {
  const order = { X: 0, XI: 1, XII: 2 };
  return [...new Set(senarai.filter(Boolean))].sort((a, b) => {
    const oa = order[a.split(' ')[0]] ?? 99;
    const ob = order[b.split(' ')[0]] ?? 99;
    return oa - ob || a.localeCompare(b, 'id', { numeric: true });
  });
}

// Simpan jadual ke server (admin sahaja), kemudian ke cache peranti ini.
export async function saveActiveSchedule(newSched) {
  const res = await apiCall('simpanJadual', { jadual: newSched });
  LS.set('sabsensi_schedule', res.jadual);
  return res.jadual;
}

// Muat jadual dari server ke cache peranti ini, supaya status gerbang di semua peranti sama.
export async function syncJadual() {
  const res = await apiCall('getJadual');
  if (res.jadual?.seninKamis && res.jadual?.jumat) LS.set('sabsensi_schedule', res.jadual);
  return getActiveSchedule();
}

export function getTodayScheduleRules() {
  const sched = getActiveSchedule();
  const dow = new Date().getDay();
  return dow === 5 ? (sched.jumat || DEFAULT_SCHEDULE.jumat) : (sched.seninKamis || DEFAULT_SCHEDULE.seninKamis);
}

export const LS = {
  get(key) {
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch {
      return null;
    }
  },
  set(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (e) {
      console.warn('LocalStorage set error', e);
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {}
  }
};

const pad = (n) => String(n).padStart(2, '0');

export function getDeviceTime() {
  const d = new Date();
  const hari = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'][d.getDay()];
  const bulan = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'][d.getMonth()];
  return {
    jam: `${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}`,
    jamDisplay: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
    tgl: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`,
    iso: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    hari,
    bulan,
    tahun: d.getFullYear(),
    menit: d.getHours() * 60 + d.getMinutes()
  };
}

export function isGateOpen(mode) {
  const time = getDeviceTime();
  const dow = new Date().getDay();
  // Saturday (6) and Sunday (0) are closed
  if (dow === 0 || dow === 6) return false;

  const currentMinutes = time.menit;
  const toMin = (str) => {
    const [h, m] = str.split(':').map(Number);
    return h * 60 + m;
  };

  const todayRules = getTodayScheduleRules();

  if (mode === 'Masuk') {
    return currentMinutes >= toMin(todayRules.masukBuka) && currentMinutes < toMin(todayRules.masukTutup);
  }
  if (mode === 'Pulang') {
    return currentMinutes >= toMin(todayRules.pulangBuka) && currentMinutes < toMin(todayRules.pulangTutup);
  }
  if (mode === 'Izin') {
    return currentMinutes >= toMin('06:00') && currentMinutes < toMin('18:00');
  }
  return false;
}

// Panggil API. Sesi diambil daripada parameter, atau daripada sesi yang tersimpan selepas login.
// Masa dan tarikh scan ditentukan oleh server, jadi jam peranti tidak lagi dihantar.
export async function apiCall(action, params = {}, session = null) {
  const sesi = session || LS.get('absen_session');
  const headers = { 'Content-Type': 'application/json' };
  if (sesi) headers.Authorization = `Bearer ${sesi}`;
  const body = {
    action,
    ...params,
    _perangkat: getDeviceTime()
  };

  try {
    if (
      typeof window !== 'undefined'
      && window.location.hostname.endsWith('.github.io')
      && import.meta.env.VITE_API_URL === undefined
    ) {
      throw new Error('Aplikasi ini belum terhubung ke API Vercel. Atur VITE_API_URL di environment build.');
    }

    const res = await fetch(CONFIG.URL_API, {
      method: 'POST',
      headers,
      cache: 'no-store',
      body: JSON.stringify(body)
    });

    let data;
    try {
      data = await res.json();
    } catch {
      throw new Error('Server mengirim respons tidak valid. Coba muat ulang aplikasi.');
    }
    if (data.status !== 'success') {
      if (data.kode === 'SESI' && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(EVENT_SESI_TAMAT, { detail: data.pesan }));
      }
      const err = new Error(data.pesan || 'Terjadi kesalahan sistem');
      err.code = data.kode;
      err.data = data;
      throw err;
    }
    return data;
  } catch (err) {
    if (err.message === 'Failed to fetch') {
      // In case user or server is offline, provide helpful message
      const offlineErr = new Error('Tidak dapat terhubung ke server. Periksa koneksi internet.');
      offlineErr.code = 'OFFLINE';
      throw offlineErr;
    }
    throw err;
  }
}
