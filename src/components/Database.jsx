import React from 'react';
import { Database as DbIcon, ExternalLink, ShieldCheck, AlertCircle, Table } from 'lucide-react';

export default function Database({ user, addToast }) {
  // Pautan dashboard database diatur di server (env DATABASE_DASHBOARD_URL), hanya untuk admin.
  const targetUrl = user?.dbUrl || '';

  const handleOpenDatabase = () => {
    if (!targetUrl) {
      addToast('Link dashboard database belum diatur di server (DATABASE_DASHBOARD_URL).', 'error');
      return;
    }
    window.open(targetUrl, '_blank', 'noopener');
  };

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <div className="card p-6 sm:p-8 space-y-5">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-blue-100 text-blue-900 flex items-center justify-center shrink-0">
            <DbIcon className="w-6 h-6" />
          </div>
          <div>
            <h2 className="font-heading font-extrabold text-xl text-[#172B4D]">
              Database Supabase (PostgreSQL)
            </h2>
            <p className="text-xs text-slate-500 font-medium">
              Akses langsung ke pusat data absensi siswa SMKN 7 Pandeglang
            </p>
          </div>
        </div>

        <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
          Semua transaksi absensi (Masuk, Pulang, Izin), data siswa, akun guru, dan hari libur tersimpan secara otomatis di database PostgreSQL (Supabase). Data hanya dapat diakses melalui server aplikasi, tidak langsung dari browser.
        </p>

        {/* 5 Tab Structure Guide */}
        <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-bold text-[#172B4D]">
            <Table className="w-4 h-4 text-blue-600" />
            <span>Tabel Utama Database:</span>
          </div>
          <ul className="text-xs text-slate-600 space-y-1.5 pl-5 list-disc">
            <li><strong>siswa</strong> &amp; <strong>kelas</strong>: Data siswa, kelas, jurusan, dan kode QR unik.</li>
            <li><strong>presensi_log</strong>: Log kehadiran harian siswa (Masuk, Pulang, dan Izin beserta petugas pencatat).</li>
            <li><strong>akun</strong>: Username, password terenkripsi (bcrypt), dan role akun.</li>
            <li><strong>hari_libur</strong>: Kalender tanggal libur sekolah resmi.</li>
            <li><strong>jadual</strong>: Jam buka/tutup gerbang absensi (diatur di menu Pengaturan).</li>
          </ul>
        </div>

        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-900 text-xs flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <strong className="block font-bold">Catatan Penting Operator:</strong>
            Kelola data melalui aplikasi ini. Jangan mengubah atau menghapus baris langsung di dashboard database kecuali untuk pemulihan data, karena aturan absensi (satu scan per hari, batas perangkat wali murid) dijaga oleh server.
          </div>
        </div>

        <button
          onClick={handleOpenDatabase}
          className="btn-primary w-full py-3 px-6 rounded-xl font-heading font-bold text-sm flex items-center justify-center gap-2 cursor-pointer shadow-lg"
        >
          <span>Buka Dashboard Database</span>
          <ExternalLink className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
