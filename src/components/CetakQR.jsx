import React, { useState, useEffect, useCallback } from 'react';
import QRCode from 'qrcode';
import { Printer, RefreshCw } from 'lucide-react';
import { apiCall, susunKelas } from '../utils/api';

export default function CetakQR({ addToast }) {
  const [selectedClass, setSelectedClass] = useState('');
  const [cards, setCards] = useState([]);
  const [generating, setGenerating] = useState(false);
  const [students, setStudents] = useState([]);
  const [loadError, setLoadError] = useState('');

  const loadStudents = useCallback(async () => {
    setGenerating(true);
    try {
      const res = await apiCall('kelolaSiswa', { aksi: 'list' });
      const data = res.data || [];
      setStudents(data);
      setLoadError('');
      setSelectedClass(susunKelas(data.map((s) => s.kelas))[0] || '');
    } catch (err) {
      setLoadError(err.message || 'Gagal memuat data siswa dari server.');
      addToast(err.message || 'Gagal memuat data siswa dari server', 'error');
    } finally {
      setGenerating(false);
    }
  }, [addToast]);

  // Siswa aktif dari database; kelas pertama dipilih secara lalai.
  useEffect(() => {
    loadStudents();
  }, [loadStudents]);

  const classList = susunKelas(students.map((s) => s.kelas));

  const generateCards = useCallback(async () => {
    if (!selectedClass) return;
    setGenerating(true);
    const targetStudents = selectedClass === 'SEMUA'
      ? students.filter((s) => s.aktif !== false)
      : students.filter((s) => s.kelas === selectedClass && s.aktif !== false);

    const generated = await Promise.all(
      targetStudents.map(async (student) => {
        try {
          const qrDataUrl = await QRCode.toDataURL(student.kode, {
            width: 300,
            margin: 1,
            color: {
              dark: '#172B4D',
              light: '#FFFFFF'
            }
          });
          return {
            ...student,
            qrUrl: qrDataUrl
          };
        } catch (err) {
          console.warn('QR generate error', err);
          return null;
        }
      })
    );

    const kartuBerhasil = generated.filter(Boolean);
    setCards(kartuBerhasil);
    setGenerating(false);
    const gagal = targetStudents.length - kartuBerhasil.length;
    if (gagal) {
      addToast(`${kartuBerhasil.length} kartu berhasil dibuat; ${gagal} gagal dibuat.`, 'error');
    } else {
      addToast(`${kartuBerhasil.length} kartu QR siap dicetak untuk ${selectedClass === 'SEMUA' ? 'Semua Siswa' : selectedClass}`, 'success');
    }
  }, [selectedClass, students, addToast]);

  useEffect(() => {
    generateCards();
  }, [generateCards]);

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="w-full min-w-0 max-w-full space-y-4 overflow-x-hidden print-page-wrapper">
      {loadError && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          Data kartu QR gagal dimuat dari server: {loadError}
        </div>
      )}

      {/* Control Bar (hidden during print) */}
      <div className="card p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 no-print min-w-0">
        <div className="flex items-center gap-2.5 w-full lg:w-auto min-w-0">
          <label className="text-xs font-semibold text-slate-500 whitespace-nowrap">Pilih Kelas:</label>
          <select
            value={selectedClass}
            onChange={(e) => setSelectedClass(e.target.value)}
            className="input-field text-xs font-bold w-full sm:w-56 cursor-pointer"
          >
            <option value="SEMUA">Semua Kelas ({students.filter((s) => s.aktif !== false).length} Siswa)</option>
            {classList.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </div>

        <p className="text-[11px] text-slate-500 lg:flex-1 lg:text-center">
          Pilih “Semua Kelas” untuk membuat seluruh kartu. Pemilihan per kelas lebih ringan untuk dicetak.
        </p>

        <div className="flex items-stretch sm:items-center gap-2 w-full sm:w-auto flex-wrap lg:flex-nowrap">
          <button
            onClick={loadError ? loadStudents : generateCards}
            disabled={generating}
            className="btn-secondary flex-1 sm:flex-none py-2 px-3.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${generating ? 'animate-spin' : ''}`} />
            <span>{loadError ? 'Coba Muat Data Lagi' : 'Generate Ulang'}</span>
          </button>
          <button
            onClick={handlePrint}
            disabled={generating || cards.length === 0}
            className="btn-primary flex-1 sm:flex-none py-2 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>Cetak Kartu ({cards.length})</span>
          </button>
        </div>
      </div>

      {/* Grid of Printable Student Cards */}
      <div className="grid w-full min-w-0 grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 justify-items-center cards-print-grid">
        {cards.map((student) => (
          <div
            key={student.kode}
            style={{ width: '85.6mm', height: '54mm' }}
            className="max-w-full rounded-[4mm] border border-[#172B4D] bg-white text-[#172B4D] p-[4mm] flex items-center gap-[4mm] shadow-md relative overflow-hidden select-none qr-card-item shrink-0"
          >
            {/* School Header Background Accent */}
            <div className="absolute top-0 left-0 right-0 h-[3mm] bg-[#172B4D]" />

            {/* Left QR Image */}
            <div className="w-[34mm] h-[34mm] border border-slate-200 rounded-lg p-1 bg-white shrink-0 flex items-center justify-center">
              {student.qrUrl && (
                <img src={student.qrUrl} alt={student.kode} className="w-full h-full object-contain" />
              )}
            </div>

            {/* Right Student Info */}
            <div className="flex-1 min-w-0 flex flex-col justify-between h-[36mm]">
              <div>
                <div className="flex items-center gap-1.5 mb-1">
                  <img src="./logo-sekolah.png" alt="Logo" className="w-4 h-4 object-contain" />
                  <span className="text-[8px] font-bold tracking-tight text-slate-500 uppercase">
                    SMKN 7 Pandeglang
                  </span>
                </div>
                <h4 className="font-heading font-extrabold text-[12px] leading-tight text-[#172B4D] line-clamp-2">
                  {student.nama}
                </h4>
                <p className="text-[10px] font-semibold text-slate-500 mt-0.5">
                  {student.kelas}
                </p>
              </div>

              <div className="pt-1 border-t border-slate-200">
                <span className="text-[8px] text-slate-400 block font-medium">KODE KARTU SISWA:</span>
                <code className="text-[11px] font-mono font-bold tracking-widest text-[#315E9E] block">
                  {student.kode}
                </code>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
