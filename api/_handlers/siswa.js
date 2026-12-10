// kelolaSiswa (sama seperti Code.gs) dan getKelas (baru: senarai kelas dari database,
// menggantikan senarai yang dahulu dikira daripada mock data students.js).
import { randomInt } from 'node:crypto';
import { masaWib } from '../_lib/masa.js';
import { RalatApi } from '../_lib/respons.js';
import { cariSiswa, normKode, URUTAN_KELAS, wajibAdmin } from '../_lib/umum.js';

const TINGKAT = ['X', 'XI', 'XII'];
const HURUF_KODE = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // tanpa 0/O, 1/I/L (sama seperti Code.gs)
const RE_KODE = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/;

// "XI TKJ 2" → { tingkat, jurusan, rombel }. Tingkat/jurusan mesti sepadan dengan nama kelas.
function huraiKelas(kelas, tingkat, jurusan) {
  const m = String(kelas ?? '').trim().toUpperCase().replace(/\s+/g, ' ').match(/^(XII|XI|X) ([A-Z]{2,6})(?: (\d{1,2}))?$/);
  if (!m) throw new RalatApi('Format kelas harus seperti "X AKL 1" atau "XII TP"', 'DATA');
  if (tingkat && m[1] !== tingkat) throw new RalatApi(`Tingkat ${tingkat} tidak sesuai dengan kelas ${m[0]}`, 'DATA');
  if (jurusan && m[2] !== jurusan) throw new RalatApi(`Jurusan ${jurusan} tidak sesuai dengan kelas ${m[0]}`, 'DATA');
  return { tingkat: m[1], jurusan: m[2], rombel: m[3] ? Number(m[3]) : null };
}

async function idKelas(sql, k) {
  await sql`insert into kelas (tingkat, jurusan, rombel) values (${k.tingkat}, ${k.jurusan}, ${k.rombel}) on conflict (nama) do nothing`;
  const [r] = await sql`
    select id from kelas
    where tingkat = ${k.tingkat} and jurusan = ${k.jurusan} and rombel is not distinct from ${k.rombel}`;
  return r.id;
}

async function kodeUnik(sql) {
  for (let n = 0; n < 50; n++) {
    let k = '';
    for (let i = 0; i < 8; i++) {
      k += HURUF_KODE[randomInt(HURUF_KODE.length)];
      if (i === 3) k += '-';
    }
    const [ada] = await sql`select 1 from siswa where kode = ${k}`;
    if (!ada) return k;
  }
  throw new RalatApi('Gagal membuat kode unik, coba lagi', 'KODE');
}

const norm = (x) => String(x ?? '').toUpperCase().replace(/\s+/g, '');

export async function kelolaSiswa(p, sesi, { sql, now }) {
  const aksi = String(p.aksi || 'list');

  if (aksi === 'list') {
    const q = String(p.q ?? '').trim().toLowerCase();
    const data = await sql.unsafe(
      `select s.kode, s.nama, k.tingkat, k.jurusan, k.nama as kelas, s.aktif
       from siswa s join kelas k on k.id = s.kelas_id
       where ($1 or s.aktif)
         and ($2 = '' or upper(k.tingkat) = $2)
         and ($3 = '' or upper(replace(k.jurusan, ' ', '')) = $3)
         and ($4 = '' or upper(replace(k.nama, ' ', '')) = $4)
         and ($5 = '' or position($5 in lower(s.nama)) > 0 or position($5 in lower(s.kode)) > 0)
       order by ${URUTAN_KELAS}, s.nama`,
      [Boolean(Number(p.semua) || p.semua === true), norm(p.tingkat), norm(p.jurusan), norm(p.kelas), q]
    );
    return { jumlah: data.length, data };
  }

  wajibAdmin(sesi);

  if (aksi === 'tambah') {
    const nama = String(p.nama ?? '').trim().replace(/\s+/g, ' ');
    const tingkat = String(p.tingkat ?? '').trim().toUpperCase();
    const jurusan = String(p.jurusan ?? '').trim().toUpperCase();
    if (!nama || !jurusan || !String(p.kelas ?? '').trim()) throw new RalatApi('Nama, jurusan, dan kelas wajib diisi', 'DATA');
    if (!TINGKAT.includes(tingkat)) throw new RalatApi('Tingkat harus X, XI, atau XII', 'DATA');
    const k = huraiKelas(p.kelas, tingkat, jurusan);

    return sql.begin(async (tx) => {
      let kode = normKode(p.kode);
      if (kode) {
        if (!RE_KODE.test(kode)) throw new RalatApi('Format kode harus XXXX-XXXX', 'KODE');
        const [ada] = await tx`select 1 from siswa where kode = ${kode}`;
        if (ada) throw new RalatApi('Kode sudah dipakai siswa lain', 'KODE');
      } else kode = await kodeUnik(tx);

      await tx`insert into siswa (kode, nama, kelas_id) values (${kode}, ${nama}, ${await idKelas(tx, k)})`;
      return { pesan: 'Siswa ditambahkan', kode };
    });
  }

  if (aksi === 'naikKelasMassal') {
    // Satu transaksi: XII aktif → lulus (nonaktif), kemudian XI → XII, kemudian X → XI.
    // Urutan ini penting supaya siswa tidak naik dua tingkat.
    const hariIni = masaWib(now).iso;
    const tahun = Number(hariIni.slice(0, 4));
    const bulan = Number(hariIni.slice(5, 7));
    const tahunAjaranMulai = bulan >= 7 ? tahun : tahun - 1;
    const tahunAjaran = `${tahunAjaranMulai}/${tahunAjaranMulai + 1}`;
    return sql.begin(async (tx) => {
      const [rekod] = await tx`
        insert into kenaikan_kelas (tahun_ajaran_mulai, dijalankan_oleh)
        values (${tahunAjaranMulai}, ${sesi.sub})
        on conflict (tahun_ajaran_mulai) do nothing
        returning tahun_ajaran_mulai`;
      if (!rekod) {
        throw new RalatApi(`Kenaikan kelas tahun ajaran ${tahunAjaran} sudah pernah dijalankan`, 'SUDAH_NAIK_KELAS');
      }

      const lulus = await tx`
        update siswa s set aktif = false, lulus_pada = ${hariIni}
        from kelas k where k.id = s.kelas_id and k.tingkat = 'XII' and s.aktif`;

      const naik = async (dari, ke) => {
        await tx`
          insert into kelas (tingkat, jurusan, rombel)
          select ${ke}, k.jurusan, k.rombel from kelas k where k.tingkat = ${dari}
          on conflict (nama) do nothing`;
        return tx`
          update siswa s set kelas_id = t.id
          from kelas k, kelas t
          where k.id = s.kelas_id and k.tingkat = ${dari} and s.aktif
            and t.tingkat = ${ke} and t.jurusan = k.jurusan and t.rombel is not distinct from k.rombel`;
      };
      const naikXI = await naik('XI', 'XII');
      const naikX = await naik('X', 'XI');

      await tx`
        update kenaikan_kelas
        set naik_x = ${naikX.count}, naik_xi = ${naikXI.count}, lulus_xii = ${lulus.count}
        where tahun_ajaran_mulai = ${tahunAjaranMulai}`;

      return {
        pesan: `Kenaikan kelas tahun ajaran ${tahunAjaran} berhasil! ${naikX.count} siswa kelas X naik ke XI, ${naikXI.count} siswa kelas XI naik ke XII, ${lulus.count} siswa kelas XII lulus/alumni.`,
        tahunAjaran,
        detail: { naikX: naikX.count, naikXI: naikXI.count, lulusXII: lulus.count }
      };
    });
  }

  const s = await cariSiswa(sql, normKode(p.kode));
  if (!s) throw new RalatApi('Kode siswa tidak ditemukan', 'KODE_TIDAK_ADA');

  if (aksi === 'edit') {
    // Kode tidak boleh diubah: sudah tercetak di kartu QR.
    const nama = p.nama !== undefined ? String(p.nama).trim().replace(/\s+/g, ' ') : s.nama;
    const tingkat = p.tingkat !== undefined ? String(p.tingkat).trim().toUpperCase() : s.tingkat;
    const jurusan = p.jurusan !== undefined ? String(p.jurusan).trim().toUpperCase() : s.jurusan;
    const kelas = p.kelas !== undefined ? p.kelas : s.kelas;
    if (!nama || !jurusan || !String(kelas).trim()) throw new RalatApi('Nama, jurusan, dan kelas tidak boleh kosong', 'DATA');
    if (!TINGKAT.includes(tingkat)) throw new RalatApi('Tingkat harus X, XI, atau XII', 'DATA');
    const k = huraiKelas(kelas, tingkat, jurusan);
    await sql.begin(async (tx) => {
      await tx`update siswa set nama = ${nama}, kelas_id = ${await idKelas(tx, k)} where kode = ${s.kode}`;
    });
    return { pesan: 'Data siswa diperbarui' };
  }

  if (aksi === 'hapus' || aksi === 'aktifkan') {
    // hapus = nonaktifkan (soft delete), riwayat tetap tersimpan.
    await sql`update siswa set aktif = ${aksi === 'aktifkan'} where kode = ${s.kode}`;
    return { pesan: aksi === 'aktifkan' ? 'Siswa diaktifkan' : 'Siswa dinonaktifkan (riwayat tetap tersimpan)' };
  }

  throw new RalatApi(`Aksi kelolaSiswa tidak dikenal: ${aksi}`, 'ACTION');
}

// Senarai kelas (untuk dropdown Rekap, Cetak QR, Siswa) dengan bilangan siswa aktif.
export async function getKelas(_p, _sesi, { sql }) {
  const data = await sql.unsafe(`
    select k.nama as kelas, k.tingkat, k.jurusan, count(s.kode) filter (where s.aktif)::int as "jumlahAktif"
    from kelas k left join siswa s on s.kelas_id = k.id
    group by k.id
    order by ${URUTAN_KELAS}`);
  return { data };
}
