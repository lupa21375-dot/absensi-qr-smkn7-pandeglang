-- 002: View laporan.
-- v_rekap_harian: satu baris bagi setiap siswa yang ada rekod pada satu tarikh.
-- Siswa tanpa sebarang rekod (alfa) tidak muncul di sini; alfa dikira oleh API
-- (siswa aktif − yang ada rekod, pada hari sekolah sahaja).
-- Keutamaan status akan disemak semula dengan peraturan Code.gs dalam Fasa 2.

create view v_rekap_harian as
select
  p.tanggal,
  s.kode,
  s.nama,
  k.nama    as kelas,
  k.tingkat,
  k.jurusan,
  max(p.waktu)           filter (where p.tipe = 'MASUK')  as waktu_masuk,
  max(p.terlambat_menit) filter (where p.tipe = 'MASUK')  as terlambat_menit,
  max(p.waktu)           filter (where p.tipe = 'PULANG') as waktu_pulang,
  max(p.waktu)           filter (where p.tipe = 'IZIN')   as waktu_izin,
  max(p.keterangan)      filter (where p.tipe = 'IZIN')   as keterangan_izin,
  case
    when bool_or(p.tipe = 'MASUK')
         and coalesce(max(p.terlambat_menit) filter (where p.tipe = 'MASUK'), 0) > 0 then 'TERLAMBAT'
    when bool_or(p.tipe = 'MASUK') then 'HADIR'
    when bool_or(p.tipe = 'IZIN')  then 'IZIN'
    else 'TIDAK_LENGKAP' -- contoh: pulang tanpa masuk (data lama)
  end as status
from presensi_log p
join siswa s on s.kode = p.siswa_kode
join kelas k on k.id = s.kelas_id
group by p.tanggal, s.kode, s.nama, k.nama, k.tingkat, k.jurusan;
