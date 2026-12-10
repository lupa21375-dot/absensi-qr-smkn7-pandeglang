// Kata laluan (bcrypt + hash lama Code.gs) dan sesi (JWT HS256).
import { createHash, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';

const ISSUER = 'sabsensi-smkn7';
const TEMPOH = { admin: '12h', guru: '12h', ortu: '180d' };

function kunci() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET belum ditetapkan atau kurang daripada 32 aksara.');
  }
  return new TextEncoder().encode(secret);
}

export function hashPassword(password) {
  return bcrypt.hash(password, 10);
}

// Hash lama Code.gs: SHA-256( SALT + ':' + username + ':' + password ), disimpan sebagai 'sha256:<hex>'.
function hashLama(username, password) {
  const salt = process.env.LEGACY_PW_SALT;
  if (!salt) throw new Error('LEGACY_PW_SALT belum ditetapkan, akaun lama tidak boleh disemak.');
  return createHash('sha256').update(`${salt}:${username.toLowerCase()}:${password}`, 'utf8').digest('hex');
}

// Pulangkan { sah, perluNaikTaraf }. perluNaikTaraf = hash lama yang patut ditukar ke bcrypt.
export async function semakPassword(username, password, simpanan) {
  if (!simpanan || typeof password !== 'string') return { sah: false, perluNaikTaraf: false };
  if (simpanan.startsWith('sha256:')) {
    const a = Buffer.from(simpanan.slice(7), 'hex');
    const b = Buffer.from(hashLama(username, password), 'hex');
    const sah = a.length === b.length && timingSafeEqual(a, b);
    return { sah, perluNaikTaraf: sah };
  }
  return { sah: await bcrypt.compare(password, simpanan), perluNaikTaraf: false };
}

// Staf: { sub: username, role: 'admin'|'guru' }
// Ortu: { sub: siswa_kode, role: 'ortu', device: device_id }
export async function buatSesi(claims) {
  const { sub, ...lain } = claims;
  return new SignJWT(lain)
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(sub)
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime(TEMPOH[claims.role] || '12h')
    .sign(kunci());
}

// Pulangkan payload sesi, atau null jika token tiada/tidak sah/tamat.
export async function bacaSesi(token) {
  if (!token || typeof token !== 'string') return null;
  try {
    const { payload } = await jwtVerify(token, kunci(), { issuer: ISSUER, algorithms: ['HS256'] });
    return payload;
  } catch {
    return null;
  }
}
