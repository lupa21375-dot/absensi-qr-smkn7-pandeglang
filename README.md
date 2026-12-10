# 🎓 Absensi QR — SMKN 7 Pandeglang
Sistem Absensi Digital Berbasis QR Code untuk SMKN 7 Pandeglang.
Dibangun menggunakan **React (Vite)** sebagai frontend, **Node.js API di Vercel Functions** sebagai backend, dan **Supabase PostgreSQL** sebagai database.

---

## 🚀 Fitur Unggulan

1. **Scanner QR Multi-Mode**:
   - **Scan Masuk/Pulang**: jam buka, jam tutup, dan batas tepat waktu diatur admin dan berlaku untuk seluruh perangkat.
   - **Scan Izin**: tersedia sepanjang hari sekolah aktif (bukan akhir pekan atau hari libur); keterangan tetap wajib diisi.
2. **Audio & Sensory Feedback**:
   - Web Audio API dual-tone chime (sukses) & buzz tone (ditolak).
   - Haptic feedback vibration pada smartphone.
3. **Dashboard Real-Time**:
   - Bento grid statistik (Hadir, Terlambat, Izin, Pulang, Alfa).
   - Indikator status gerbang sekolah dengan pulsing live dot.
   - Perhitungan ALFA dinamis otomatis.
4. **Data Siswa & Kartu QR**:
   - 1.083 data siswa dalam 33 kelas (X, XI, XII).
   - Generator & pencetakan kartu pelajar ber-QR code standar ID-1 (85.6mm x 54mm).
5. **Rekapitulasi Lengkap**:
   - Filter periode (Hari ini, Minggu ini, Bulan ini, Kustom).
   - Filter kelas & pencarian nama.
   - Ekspor laporan ke **Excel (.xlsx)** dan **PDF Landscape**.
6. **Manajemen Admin**:
   - Kelola akun guru/petugas, reset password, tandai hari libur, tautan langsung ke database Google Sheets.

---

## 🛠️ Cara Menjalankan Secara Lokal

```bash
# 1. Masuk ke folder project
cd "C:\Users\User\Desktop\absensi-smkn7"

# 2. Jalankan development server
npm run dev

# 3. Atau jalankan hasil build produksi
npm run build
npm run preview
```

---

## 🌐 Deploy ke Vercel

### Opsi A: Deploy ke Vercel (Paling Cepat & Otomatis)
1. Import repositori project di [Vercel](https://vercel.com).
2. Tambahkan environment variables backend dari `.env.example` di **Project → Settings → Environment Variables**.
3. Jalankan migrasi database dengan `npm run db:migrate`, lalu deploy ulang.

GitHub menyimpan source code. GitHub Pages hanya menyajikan file web statis dan tidak menjalankan API backend project ini.

## 🔔 Push Notification Wali Murid

Push notification dikirim dari API setelah absensi berhasil tersimpan. Wali murid perlu mengaktifkannya sekali di setiap perangkat, menggunakan HTTPS dan browser yang mendukung Web Push.

1. Generate satu pasangan kunci dengan `npm run push:keys`; simpan pasangan itu dan jangan diganti-ganti.
2. Masukkan `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, dan `VAPID_SUBJECT` ke environment variables Vercel. Ganti subject contoh dengan email kontak sekolah yang aktif. Jangan masukkan private key ke kode frontend atau GitHub.
3. Jalankan `npm run db:migrate` agar tabel langganan notifikasi dibuat, lalu deploy ulang.
4. Wali murid login dari HP, tekan **Aktifkan Notifikasi**, lalu tekan **Tes Notifikasi** untuk memastikan push sampai.

Android umumnya mendukung push di Chrome. Di iPhone, gunakan PWA yang ditambahkan ke layar utama dan iOS 16.4 atau lebih baru. Push memerlukan koneksi internet; browser atau sistem operasi tetap dapat membatasi pengiriman jika perangkat offline atau notifikasi dimatikan.
