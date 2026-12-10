-- 001: Skema asas S-Absensi QR (menggantikan tab Google Sheets).
-- DATA_SISWA → kelas + siswa, ABSENSI + IZIN → presensi_log, AKUN → akun, HARI_LIBUR → hari_libur.
-- Baru: jadual (dahulu localStorage), perangkat_ortu (dahulu localStorage), percubaan_login.

-- Kemas kini lajur diubah_pada secara automatik.
create function set_diubah_pada() returns trigger
language plpgsql as $$
begin
  new.diubah_pada := now();
  return new;
end;
$$;

-- ── Akaun staf ────────────────────────────────────────────────────────────────
create type peran_akun as enum ('admin', 'guru');

create table akun (
  username             text primary key
                       check (username = lower(username) and username ~ '^[a-z0-9._-]{3,50}$'),
  nama                 text not null check (length(trim(nama)) > 0),
  password_hash        text not null,
  role                 peran_akun not null default 'guru',
  aktif                boolean not null default true,
  harus_ganti_password boolean not null default false,
  dibuat_pada          timestamptz not null default now(),
  diubah_pada          timestamptz not null default now()
);

create trigger akun_diubah_pada before update on akun
  for each row execute function set_diubah_pada();

-- ── Kelas ─────────────────────────────────────────────────────────────────────
-- Nama kelas dibina daripada tingkat + jurusan + rombel ("X AKL 1", "XII TP"),
-- supaya naik kelas massal hanya perlu menukar tingkat.
create table kelas (
  id       smallint generated always as identity primary key,
  tingkat  text not null check (tingkat in ('X', 'XI', 'XII')),
  jurusan  text not null check (jurusan ~ '^[A-Z]{2,6}$'),
  rombel   smallint check (rombel between 1 and 20),
  nama     text generated always as (
             tingkat || ' ' || jurusan || coalesce(' ' || rombel::text, '')
           ) stored,
  constraint kelas_nama_unik unique (nama)
);

-- ── Siswa ─────────────────────────────────────────────────────────────────────
create table siswa (
  kode        text primary key check (kode ~ '^[A-Z0-9]{4}-[A-Z0-9]{4}$'), -- isi kod QR kad
  nama        text not null check (length(trim(nama)) > 0),
  kelas_id    smallint not null references kelas (id),
  aktif       boolean not null default true,
  lulus_pada  date,                                                       -- diisi semasa naik kelas massal (XII)
  dibuat_pada timestamptz not null default now(),
  diubah_pada timestamptz not null default now()
);

create index siswa_kelas_idx on siswa (kelas_id);
create index siswa_nama_idx on siswa (lower(nama));

create trigger siswa_diubah_pada before update on siswa
  for each row execute function set_diubah_pada();

-- ── Log kehadiran (Masuk / Pulang / Izin) ────────────────────────────────────
-- Satu baris bagi setiap scan. UNIQUE menyekat scan berganda walaupun dua peranti scan serentak.
create type tipe_presensi as enum ('MASUK', 'PULANG', 'IZIN');

create table presensi_log (
  id              bigint generated always as identity primary key,
  siswa_kode      text not null references siswa (kode) on update cascade,
  tanggal         date not null,                         -- tarikh WIB, ditetapkan oleh server
  tipe            tipe_presensi not null,
  waktu           timestamptz not null default now(),    -- masa server, bukan masa peranti
  terlambat_menit smallint not null default 0 check (terlambat_menit >= 0),
  keterangan      text,
  petugas         text references akun (username) on update cascade on delete set null,
  dibuat_pada     timestamptz not null default now(),
  constraint presensi_sekali_sehari unique (siswa_kode, tanggal, tipe),
  constraint izin_wajib_keterangan check (tipe <> 'IZIN' or length(trim(coalesce(keterangan, ''))) > 0)
);

create index presensi_tanggal_idx on presensi_log (tanggal, tipe);
create index presensi_waktu_idx on presensi_log (waktu desc);

-- ── Hari libur ────────────────────────────────────────────────────────────────
create table hari_libur (
  tanggal     date primary key,
  keterangan  text not null check (length(trim(keterangan)) > 0),
  dibuat_oleh text references akun (username) on update cascade on delete set null,
  dibuat_pada timestamptz not null default now()
);

-- ── Jadual gerbang (dahulu disimpan dalam localStorage setiap peranti) ───────
create table jadual (
  jenis             text primary key check (jenis in ('senin_kamis', 'jumat')),
  masuk_buka        time not null,
  batas_tepat_waktu time not null,
  masuk_tutup       time not null,
  pulang_buka       time not null,
  pulang_tutup      time not null,
  diubah_oleh       text references akun (username) on update cascade on delete set null,
  diubah_pada       timestamptz not null default now(),
  constraint jadual_masuk_berurutan check (masuk_buka <= batas_tepat_waktu and batas_tepat_waktu <= masuk_tutup),
  constraint jadual_pulang_berurutan check (pulang_buka < pulang_tutup)
);

create trigger jadual_diubah_pada before update on jadual
  for each row execute function set_diubah_pada();

-- ── Peranti wali murid (maksimum 2 bagi setiap siswa) ────────────────────────
create table perangkat_ortu (
  siswa_kode       text not null references siswa (kode) on update cascade on delete cascade,
  device_id        text not null check (length(device_id) between 8 and 100),
  didaftar_pada    timestamptz not null default now(),
  terakhir_dilihat timestamptz not null default now(),
  primary key (siswa_kode, device_id)
);

-- Kunci baris siswa dahulu supaya dua pendaftaran serentak tidak melepasi had.
create function semak_had_perangkat() returns trigger
language plpgsql as $$
begin
  perform 1 from siswa where kode = new.siswa_kode for update;
  if (select count(*) from perangkat_ortu where siswa_kode = new.siswa_kode) >= 2 then
    raise exception 'Batas maksimal 2 perangkat wali murid telah tercapai'
      using errcode = 'P0001', hint = 'BATAS_PERANGKAT';
  end if;
  return new;
end;
$$;

create trigger perangkat_ortu_had before insert on perangkat_ortu
  for each row execute function semak_had_perangkat();

-- ── Percubaan login (had cubaan untuk login guru dan wali murid) ─────────────
create table percubaan_login (
  id       bigint generated always as identity primary key,
  kunci    text not null,          -- contoh: 'staf:<username>', 'ortu:<ip>'
  berhasil boolean not null,
  waktu    timestamptz not null default now()
);

create index percubaan_login_kunci_idx on percubaan_login (kunci, waktu desc);
