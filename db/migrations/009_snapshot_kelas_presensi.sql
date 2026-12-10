-- Simpan kelas siswa pada saat scan supaya rekap historis tidak berubah
-- ketika siswa naik kelas atau dinonaktifkan.
alter table presensi_log
  add column if not exists kelas_id smallint references kelas (id);

create index if not exists presensi_kelas_idx on presensi_log (kelas_id);

update presensi_log p
set kelas_id = s.kelas_id
from siswa s
where p.kelas_id is null and p.siswa_kode = s.kode;
