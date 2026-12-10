-- 004: Tutup akses Data API (PostgREST) Supabase.
-- Supabase mendedahkan jadual dalam skema public melalui REST dengan peranan anon/authenticated.
-- Aplikasi ini hanya mengakses data melalui Node API (/api) dengan sambungan pemilik database,
-- jadi semua jadual dikunci: RLS dihidupkan tanpa polisi (= tiada akses), dan hak dibuang.
-- Sambungan pemilik (postgres) tidak terkesan kerana pemilik jadual melangkaui RLS.

alter table akun            enable row level security;
alter table kelas           enable row level security;
alter table siswa           enable row level security;
alter table presensi_log    enable row level security;
alter table hari_libur      enable row level security;
alter table jadual          enable row level security;
alter table perangkat_ortu  enable row level security;
alter table percubaan_login enable row level security;

-- Peranan anon/authenticated hanya wujud di Supabase; langkau di Postgres local biasa.
do $$
declare
  peran text;
begin
  foreach peran in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = peran) then
      execute format('revoke all on all tables in schema public from %I', peran);
      execute format('revoke all on all sequences in schema public from %I', peran);
      execute format('revoke all on all functions in schema public from %I', peran);
      execute format('alter default privileges in schema public revoke all on tables from %I', peran);
      execute format('alter default privileges in schema public revoke all on sequences from %I', peran);
      execute format('alter default privileges in schema public revoke all on functions from %I', peran);
    end if;
  end loop;
end;
$$;
