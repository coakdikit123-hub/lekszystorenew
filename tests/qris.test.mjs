import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDynamicQris } from '../lib/qris.js';

// CRC16 CCITT (poly 0x1021, init 0xFFFF) — untuk validasi payload.
function crc16(payload) {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
      crc &= 0xffff;
    }
  }
  return crc & 0xffff;
}

const STATIC = '00020101021126570011ID.DANA.WWW011893600915343293305502094329330550303UMI51440014ID.CO.QRIS.WWW0215ID10232595255830303UMI5204594553033605802ID5912Lekszy Store6014Kab. Tangerang6105155406304C092';

test('makeDynamicQris menyisipkan nominal & CRC valid', () => {
  const qr = makeDynamicQris(STATIC, 25000);
  // header "000201" + tag 01 "010212" (dinamis) = 12 char pertama
  assert.equal(qr.slice(0, 12), '000201010212');
  // ada tag 54 dengan nominal 25000 (5 digit) -> "540525000"
  assert.ok(qr.includes('540525000'));
  // CRC valid: crc16(payload tanpa 4 digit terakhir) === 4 digit terakhir
  const body = qr.slice(0, -4);
  const crc = crc16(body).toString(16).toUpperCase().padStart(4, '0');
  assert.equal(qr.slice(-4), crc);
});

test('makeDynamicQris menolak payload kosong', () => {
  assert.throws(() => makeDynamicQris('', 1000));
});
