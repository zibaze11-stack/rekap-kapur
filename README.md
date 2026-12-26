# Rekap Kapur

Aplikasi Node.js tanpa dependensi untuk laporan supir angkutan kapur: tanggal, nama, plat, shift, tonase, tujuan, perbaikan/kendala, serta lampiran surat jalan dan nota (maks. 5 MB per file).

Admin membuka rekap dan mengunduh CSV dengan PIN admin. PIN bawaan `1234`; ganti lewat environment variable `ADMIN_PIN` di Render.

## Jalankan lokal

```bash
npm start
```

Buka http://localhost:3000

## Deploy Render

Web Service gratis, runtime Node, build command `npm install`, start command `node server.js` (atau pakai `render.yaml`).

Catatan: data disimpan di `data.json` pada disk layanan; pada paket gratis Render disk bersifat sementara, jadi data dapat hilang saat layanan restart/redeploy. Unduh CSV secara berkala.
