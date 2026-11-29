# LekszyStore

Toko digital berbasis HTML/Tailwind CDN, Vercel Serverless Functions, dan MongoDB.

## Alur pesanan

1. Pembeli memilih produk dan mengisi nama, email, serta WhatsApp.
2. Checkout membuat transaksi `awaiting_payment`, menghitung harga dari MongoDB, dan mereservasi stok.
3. Pembeli membayar QRIS lalu mengunggah bukti JPG/PNG/WebP maksimal 2 MB, atau mengirimnya melalui WhatsApp admin.
4. Admin membuka detail pesanan, memeriksa bukti, lalu memilih **Setujui**, **Tolak**, atau **Batalkan**.
5. Pesanan `completed` dihitung dalam laporan. Pesanan batal/ditolak/kedaluwarsa mengembalikan stok hanya sekali.
6. Pesanan tanpa bukti selama 24 jam ditandai kedaluwarsa ketika daftar pesanan/status diperiksa.

## Pengiriman akun melalui WhatsApp admin

Akun **tidak dikirim otomatis ke pembeli** dan tidak muncul di API publik.

1. Di menu **Produk**, klik tombol kunci pada produk.
2. Tambahkan akun satu per baris. Format bebas, misalnya `email | password | catatan`.
3. Setelah pembayaran disetujui, buka detail pesanan.
4. Pilih akun sesuai jumlah pesanan dan klik **Simpan Pilihan Akun**.
5. Klik **Salin Akun & Buka WhatsApp Pembeli**. Pesan tidak terkirim otomatis.
6. Periksa pesan lalu kirim sendiri melalui WhatsApp. Setelah benar-benar terkirim, klik **Saya Sudah Mengirim Pesan**. Akun tetap tersimpan untuk kebutuhan garansi dan tidak dapat dialihkan ke pesanan lain.

Stok angka produk dan inventaris akun tidak dihubungkan otomatis. Admin tetap mengatur stok produk sesuai jumlah barang yang dapat dijual.

## Cek status pembeli

Buka `/order-status`, lalu masukkan ID transaksi dan nomor WhatsApp yang sama dengan pesanan. Pesanan baru menggunakan token akses yang tersimpan otomatis di browser pembeli; gunakan browser yang sama untuk melihat status atau mengunggah bukti. Pesanan lama tetap dapat diperiksa dengan ID dan WhatsApp. Halaman ini tidak menampilkan gambar bukti, harga modal, maupun kredensial akun.

Jika pesanan masih menunggu pembayaran, halaman status menampilkan tombol **Bayar / Unggah Bukti** untuk melanjutkan pembayaran tanpa membuat pesanan baru.

## Testimoni otomatis

Setelah pesanan berstatus `completed`, pembeli dapat mengirim testimoni melalui form **Beri Testimoni** di halaman cek pesanan (atau tautan footer). Testimoni diverifikasi berdasarkan ID transaksi + nomor WhatsApp, dan hanya bisa dikirim sekali per pesanan. Ulasan masuk sebagai `pending` dan baru tampil di beranda setelah disetujui melalui menu **Testimoni** di panel admin.

## Konfigurasi Vercel

Environment variable:

```text
MONGODB_URI=<connection string MongoDB>
ADMIN_API_TOKEN=<token rahasia panel admin>
TELEGRAM_BOT_TOKEN=<token bot Telegram>
ADMIN_ID=<ID numerik admin Telegram>
DB_NAME=lekszystore
```

Gunakan nilai environment yang sama dengan deployment sebelumnya. Jangan menyimpan rahasia di file HTML atau repository. MongoDB harus mendukung multi-document transactions (MongoDB Atlas atau replica set); ini dipakai agar stok, statistik, dan akun tidak berubah setengah jadi.

Endpoint lama `update-stock` dan `record-transaction` sengaja dinonaktifkan. Semua pembuatan pesanan melalui `checkout`; perubahan status dan inventaris harus menggunakan token admin.

## Pengujian lokal

Membutuhkan Node.js. Pengujian memakai MongoDB sementara, bukan database produksi.

```powershell
npm.cmd install
npm.cmd test
```

`mongodb-memory-server` hanya devDependency untuk pengujian dan tidak diperlukan oleh aplikasi produksi.
