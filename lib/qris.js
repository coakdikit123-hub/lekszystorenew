// Konversi QRIS statis -> dinamis (nominal tertanam) tanpa API eksternal.
// Menambah tag 54 (amount), set tag 01 = "12", hitung ulang CRC16 (EMVCo).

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

function buildTLV(tag, value) {
  const len = String(value.length).padStart(2, '0');
  return `${tag}${len}${value}`;
}

// amount: nominal rupiah bulat positif (integer).
export function makeDynamicQris(staticQris, amount) {
  const qris = String(staticQris || '').trim();
  if (!qris) throw new Error('QRIS statis belum dikonfigurasi.');

  const base = qris.slice(0, -4); // buang CRC 4 digit terakhir
  const amountTag = buildTLV('54', String(Math.round(Number(amount) || 0)));

  // Set tag 01 -> "12" (dinamis). Struktur: "000201" (header 6 char) + "010211" (tag 01, 6 char).
  let body = base;
  if (body.startsWith('000201') && body.slice(6, 12) === '010211') {
    body = '000201' + '010212' + body.slice(12);
  }

  // Hapus tag 54 lama bila ada, lalu sisipkan setelah tag 01 (posisi 12).
  body = body.replace(/54\d{2}\d+/, '');
  body = body.slice(0, 12) + amountTag + body.slice(12);

  const payload = body + '6304';
  const crc = crc16(payload).toString(16).toUpperCase().padStart(4, '0');
  return payload + crc;
}
