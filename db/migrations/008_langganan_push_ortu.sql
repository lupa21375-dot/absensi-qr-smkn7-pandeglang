-- Simpan langganan Web Push mengikut akaun siswa dan peranti wali yang telah disahkan.
create table langganan_push_ortu (
  endpoint    text primary key check (endpoint like 'https://%'),
  siswa_kode  text not null,
  device_id   text not null,
  subscription jsonb not null,
  dibuat_pada timestamptz not null default now(),
  diubah_pada timestamptz not null default now(),
  foreign key (siswa_kode, device_id)
    references perangkat_ortu (siswa_kode, device_id) on delete cascade
);

create index langganan_push_ortu_siswa_idx on langganan_push_ortu (siswa_kode);
alter table langganan_push_ortu enable row level security;
