-- Cegah kenaikan kelas massal dijalankan lebih dari sekali dalam satu tahun ajaran.
create table kenaikan_kelas (
  tahun_ajaran_mulai integer primary key check (tahun_ajaran_mulai between 2000 and 2100),
  dijalankan_oleh      text not null references akun (username),
  dijalankan_pada      timestamptz not null default now(),
  naik_x               integer not null default 0 check (naik_x >= 0),
  naik_xi              integer not null default 0 check (naik_xi >= 0),
  lulus_xii            integer not null default 0 check (lulus_xii >= 0)
);

alter table kenaikan_kelas enable row level security;
