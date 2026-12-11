-- Admin dapat mengatur setiap batas waktu secara bebas.
-- Tidak ada urutan silang antar bidang yang membatasi konfigurasi operasional sekolah.
alter table jadual drop constraint if exists jadwal_masuk_berurutan;
alter table jadual drop constraint if exists jadwal_pulang_berurutan;
