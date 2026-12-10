-- 006: Pembetulan had peranti wali murid.
-- Trigger BEFORE INSERT berjalan sebelum ON CONFLICT dikesan, jadi wali murid yang log masuk
-- semula pada peranti yang SUDAH berdaftar tersalah ditolak sebagai "peranti ke-3".
-- Kini peranti yang sudah berdaftar sentiasa dibenarkan; hanya peranti baru dikira.
create or replace function semak_had_perangkat() returns trigger
language plpgsql as $$
begin
  perform 1 from siswa where kode = new.siswa_kode for update;
  if exists (select 1 from perangkat_ortu where siswa_kode = new.siswa_kode and device_id = new.device_id) then
    return new; -- akan menjadi kemas kini melalui ON CONFLICT
  end if;
  if (select count(*) from perangkat_ortu where siswa_kode = new.siswa_kode) >= 2 then
    raise exception 'Batas maksimal 2 perangkat wali murid telah tercapai'
      using errcode = 'P0001', hint = 'BATAS_PERANGKAT';
  end if;
  return new;
end;
$$;
