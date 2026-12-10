// kelolaLibur — sama seperti Code.gs.
import { BULAN, dowOfIso, HARI, isoToDmy, keIso } from '../_lib/masa.js';
import { RalatApi } from '../_lib/respons.js';
import { wajibAdmin } from '../_lib/umum.js';

export async function kelolaLibur(p, sesi, { sql }) {
  const aksi = String(p.aksi || 'list');

  if (aksi === 'list') {
    const rows = await sql`select tanggal, keterangan from hari_libur order by tanggal`;
    const data = rows.map((r) => {
      const [y, m] = r.tanggal.split('-').map(Number);
      return { tanggal: isoToDmy(r.tanggal), hari: HARI[dowOfIso(r.tanggal)], bulan: BULAN[m - 1], tahun: String(y), keterangan: r.keterangan };
    });
    return { data };
  }

  wajibAdmin(sesi);
  const iso = keIso(p.tanggal);
  if (!iso) throw new RalatApi('Tanggal wajib diisi', 'TANGGAL');
  const dmy = isoToDmy(iso);

  if (aksi === 'tambah') {
    const ket = String(p.keterangan ?? '').trim() || 'Libur';
    const r = await sql`
      insert into hari_libur (tanggal, keterangan, dibuat_oleh) values (${iso}, ${ket}, ${sesi.sub})
      on conflict (tanggal) do nothing`;
    if (!r.count) throw new RalatApi('Tanggal itu sudah ditandai libur', 'LIBUR');
    return { pesan: `Libur ${dmy} ditambahkan` };
  }

  if (aksi === 'hapus') {
    const r = await sql`delete from hari_libur where tanggal = ${iso}`;
    if (!r.count) throw new RalatApi('Tanggal libur tidak ditemukan', 'TANGGAL');
    return { pesan: `Libur ${dmy} dihapus` };
  }

  throw new RalatApi(`Aksi kelolaLibur tidak dikenal: ${aksi}`, 'ACTION');
}
