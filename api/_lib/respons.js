// Bentuk respons sama seperti Apps Script lama:
//   berjaya: { status: 'success', ...data }
//   gagal:   { status: 'error', pesan, kode }
// supaya apiCall() di frontend tidak perlu diubah.

export class RalatApi extends Error {
  constructor(pesan, kode = 'RALAT', httpStatus = 400, data = {}) {
    super(pesan);
    this.kode = kode;
    this.httpStatus = httpStatus;
    this.data = data;
  }
}

const HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store'
};

export function berjaya(data = {}) {
  return new Response(JSON.stringify({ status: 'success', ...data }), { status: 200, headers: HEADERS });
}

export function gagal(pesan, kode = 'RALAT', httpStatus = 400, data = {}) {
  return new Response(JSON.stringify({ ...data, status: 'error', pesan, kode }), {
    status: httpStatus,
    headers: HEADERS
  });
}
