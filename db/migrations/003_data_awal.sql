-- 003: Data awal jadual gerbang (sama dengan DEFAULT_SCHEDULE di src/utils/api.js).
-- Admin boleh menukarnya kemudian melalui halaman Pengaturan.
insert into jadual (jenis, masuk_buka, batas_tepat_waktu, masuk_tutup, pulang_buka, pulang_tutup) values
  ('senin_kamis', '06:00', '07:15', '13:00', '15:30', '18:00'),
  ('jumat',       '06:00', '07:00', '12:00', '11:30', '15:00')
on conflict (jenis) do nothing;
