# DORA AI — starter project

Prototype website AI pembuat konsep video dengan:
- Login Google dan email/password melalui Firebase Authentication.
- Gemini untuk membuat judul, cerita, narasi, prompt, dan storyboard.
- Firestore untuk profil, penggunaan harian, dan riwayat generasi.
- Kredit harian: 10 kredit; setiap generasi memakai 3 kredit.
- Maksimal 3 generasi per pengguna per hari.
- Batas global awal: 100 generasi per hari.
- Endpoint admin untuk statistik, mengubah kuota, dan menonaktifkan akun.

## Penting
Ini starter prototype, belum siap untuk dibuka ke publik 1.000 pengguna tanpa pengujian, pemantauan biaya, backup, dan penguatan keamanan. Veo/video MP4 belum diaktifkan. Gemini API dan hosting dapat menimbulkan biaya atau batas kuota.

## 1. Firebase
1. Buat project di https://console.firebase.google.com/
2. Aktifkan Authentication: Google dan Email/Password.
3. Buat Firestore Database.
4. Buat Web App di Project Settings dan salin config ke `public/firebase-client.js`.
5. Pasang `firestore.rules` melalui Firestore > Rules.
6. Buat service account dari Project Settings > Service Accounts. Simpan JSON-nya secara rahasia.

## 2. Google AI Studio
Buat Gemini API key di https://aistudio.google.com/app/apikey.
Jangan pernah menaruh key di file frontend atau GitHub.

## 3. Jalankan lokal
Butuh Node.js 20 atau lebih baru.
Atur environment variables dari `.env.example` pada terminal atau hosting:
- `GEMINI_API_KEY`
- `GEMINI_MODEL` (default gemini-2.5-flash)
- `FIREBASE_SERVICE_ACCOUNT_JSON` (isi seluruh JSON service account sebagai satu nilai)
- `DORA_ADMIN_EMAIL` (hanya untuk menjalankan script set-admin)

Kemudian:
```bash
npm install
npm start
```
Buka `http://localhost:3000`.

## 4. Jadikan akunmu admin
1. Daftar/login dahulu di DORA AI menggunakan email yang akan menjadi admin.
2. Atur `FIREBASE_SERVICE_ACCOUNT_JSON` dan `DORA_ADMIN_EMAIL` pada terminal/hosting.
3. Jalankan `npm run set-admin`.
4. Logout dan login kembali agar ID token baru memuat custom claim admin.
Jangan membuat endpoint publik untuk mengangkat admin.

## 5. Deploy
Deploy sebagai Node.js web service di hosting yang mendukung Node.js. Tambahkan environment variables di dashboard hosting. Build command: `npm install`; start command: `npm start`.
Atur Firebase Authentication > Authorized domains untuk domain hosting.
Jangan memakai GitHub Pages untuk backend Node.js; GitHub hanya menyimpan source code.

## Catatan implementasi dan batas
- Batas global 100 generasi/hari adalah batas internal aplikasi, bukan kuota resmi Google.
- Rate limiter di memori cocok untuk prototipe satu instance. Untuk multi-instance, gunakan rate-limit store bersama.
- Penggunaan kredit dan batas global diproses dalam transaksi Firestore.
- Untuk produksi, tambahkan App Check, verifikasi email, proteksi abuse, logging, pemantauan biaya, backup, dan proses pemulihan reservasi jika server mati ketika permintaan berlangsung.
- `firebase-client.js` berisi konfigurasi web Firebase yang memang dipakai klien. Jangan masukkan service account atau Gemini key ke sana.
- Video Veo, upload gambar, voice-over, dan editor MP4 belum termasuk pada versi awal ini.
