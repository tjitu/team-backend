# Unduhan data top ranking

Di Control Center, klik **Unduh top ranking (ZIP)** pada baris tryout atau header dialog **Peserta > Hasil peserta**. Akses mengikuti pengelolaan peserta: System Owner / System Admin.

Jumlah peserta mengikuti **Siklus Tryout > Leaderboard > Jumlah highlight** yang sudah disimpan (5, 10, atau 1–100). Nilai 0 menonaktifkan unduhan. Pengaturan hadiah tidak memengaruhi jumlah peserta dalam ZIP. Jika jumlah peserta resmi lebih sedikit, semuanya disertakan tanpa menambah peserta di luar ranking.

Unduhan tersedia ketika `lifecycle_results_available` benar. Sumber ranking adalah `lifecycle_ranking`, sama dengan leaderboard siswa: snapshot final untuk tryout managed, ranking resmi sesuai aturan periode untuk tryout lama. Sistem tidak mengekspor urutan sementara dari tabel peserta. Profil dibaca saat permintaan unduhan, sehingga perubahan nama/foto setelah publikasi tetap digunakan.

Isi ZIP:

- `ranking.csv`: UTF-8 dengan BOM, dapat dibuka di spreadsheet; nama, ranking, skor IRT, sekolah, target PTN/jurusan, lokasi dan status foto.
- `ranking.json`: data terstruktur, nama tryout, jumlah highlight dan waktu ekspor UTC.
- `peserta/01-nama.txt`: teks peserta siap disalin ke desain.
- `foto/01-nama.ext`: foto profil yang berhasil diambil.
- `README.txt`: penjelasan data dan batas pengambilan foto.

Skor dibulatkan seperti leaderboard. Sekolah/target yang belum diisi dibiarkan kosong. Foto yang kosong, gagal, atau tidak didukung dicatat tanpa menghapus peserta atau mengganti dengan foto lain. Tidak ada email, WhatsApp, identitas internal siswa, atau informasi klaim/pembayaran di arsip.

`GET /api/team/control-center/tryouts/:id/top-ranking/export` memverifikasi sesi dan membership administrator terbaru sebelum membaca Main DB. Satu SQL statement mengambil pengaturan, ketersediaan hasil dan ranking secara konsisten; endpoint tidak menerima override jumlah dari klien. Respons ZIP memakai `Cache-Control: private, no-store`.

Respons menggunakan stream tanpa `Content-Length` agar arsip foto dapat melewati batas respons buffered serverless. Lihat [panduan streaming Vercel](https://vercel.com/kb/guide/how-to-bypass-vercel-body-size-limit-serverless-functions).

Foto HTTPS didukung dari `res.cloudinary.com`, `*.googleusercontent.com`, `api.dicebear.com`, dan `*.supabase.co/storage/v1/object/public/`. URL profil adalah input siswa: setiap redirect diperiksa ulang, kredensial/port lain ditolak, dan tidak ada cookie/token internal yang diteruskan. Data URL raster base64 juga didukung. Batas: 3 MB per foto, total foto 30 MB, 5 request paralel, 5 detik per foto dan 25 detik keseluruhan pengambilan. Kegagalan foto tidak menggagalkan ZIP; unduh ulang bila terjadi timeout.

Verifikasi: `npm run test:ranking-export` (termasuk build). Tidak membutuhkan akses database produksi.
