# DAEMON AI — Cloudflare Edition

## Isi
- `public/`: HTML, CSS, JS, logo.
- `worker.js`: backend Cloudflare Worker, verifikasi Firebase ID token, panggilan API AI, dan pengelolaan kuota.
- `schema.sql`: struktur database Cloudflare D1.
- `wrangler.toml`: konfigurasi deployment.

## Prasyarat
Akun Cloudflare, Firebase project dengan Google Authentication aktif, dan API AI yang aktif/stabil. Paket gratis Cloudflare memiliki batas pemakaian; bukan layanan tanpa batas.

## Setup melalui HP Android (GitHub web + Cloudflare Dashboard)
1. Buat Firebase project dan aktifkan Authentication > Sign-in method > Google. Buat Firebase Web App, lalu isi `public/firebase-config.js`.
2. Di Firebase Project settings, salin Project ID. Isi `FIREBASE_PROJECT_ID` di `wrangler.toml`.
3. Buat akun Cloudflare, buka Workers & Pages, buat D1 database bernama `daemon-ai-db`. Salin Database ID dan ganti `GANTI_DENGAN_DATABASE_ID_D1` di `wrangler.toml`.
4. Buka D1 database > Console, jalankan isi `schema.sql`.
5. Upload seluruh folder proyek ke repository GitHub.
6. Deploy Worker dengan Wrangler dari komputer/CI, atau gunakan Cloudflare dashboard sesuai fitur upload/deploy yang tersedia pada akun. Untuk penggunaan HP, GitHub saja tidak otomatis menjalankan Worker; dibutuhkan proses deploy Worker.
7. Atur Worker variables/secrets: `FIREBASE_PROJECT_ID`, `DAEMON_TEXT_API`; jika perlu tambahkan secret `DAEMON_UPSTREAM_API_KEY`. Jangan simpan secret di file frontend atau repository publik.
8. Deploy, lalu tambahkan domain Worker ke Firebase Authentication > Authorized domains.
9. Buka alamat Worker. Uji `/api/health`, Google Login, `/api/me`, lalu kirim pertanyaan.

## Kuota
Free 150 pesan; setelah pesan ke-150, cooldown 24 jam dimulai. VIP 300 pesan; cooldown 2 jam. Penghitung ada di D1 server-side dan terikat pada Firebase UID. Kolom VIP disiapkan, tetapi tidak ada aktivasi VIP otomatis atau pembayaran di proyek ini.

## Hal yang belum dapat dijanjikan
- Endpoint NexaDev yang diberikan adalah contoh request teks `?q=...`. Struktur responsnya belum diverifikasi. Worker mencoba membaca `answer`, `response`, `result`, `message`, `data.answer`, atau `data.response`; sesuaikan jika JSON aslinya berbeda.
- Pemilih file gambar/video hanya preview. Analisis media belum aktif karena endpoint yang diberikan belum membuktikan dukungan vision/video.
- Google Play Billing belum terpasang. Untuk menjual VIP, perlu aplikasi Android dengan Billing Library dan verifikasi purchase token di backend.
- Free tier memiliki kuota dan ketentuan penggunaan; biaya provider AI tetap mungkin berlaku.

## Catatan keamanan
Firebase ID token diverifikasi oleh Worker memakai Google Secure Token JWK, issuer, dan audience. Jangan menaruh Firebase Admin service-account private key di frontend atau GitHub. Jangan memberi akses tulis langsung ke D1 dari browser.
