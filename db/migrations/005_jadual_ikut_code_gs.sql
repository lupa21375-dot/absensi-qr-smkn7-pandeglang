-- 005: Samakan jadual dengan peraturan yang benar-benar berkuat kuasa dalam Code.gs.
-- Code.gs memakai satu jadual untuk semua hari sekolah (termasuk Jumat):
--   masuk 06:00–13:00, tepat waktu sebelum 07:18, pulang 15:30–18:00.
-- Jadual Jumat dalam aplikasi (07:00 / pulang 11:30) hanya disimpan di localStorage peranti
-- dan tidak pernah dipakai server, jadi ia tidak disalin. Admin boleh mengubahnya di Pengaturan.
update jadual set
  masuk_buka = '06:00', batas_tepat_waktu = '07:18', masuk_tutup = '13:00',
  pulang_buka = '15:30', pulang_tutup = '18:00'
where jenis in ('senin_kamis', 'jumat') and diubah_oleh is null;
