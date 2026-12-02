# Catatan perubahan

Format: setiap rilis dikirim sebagai `portofolio-vX.Y.Z.zip`. Nomor versi naik setiap kali, jadi zip tidak pernah saling tumpuk.
Petunjuk pasang per versi: `docs/updates/BACA-INI-vX.Y.Z.txt`.

## v0.2.15 — 3 Desember 2026

Brankas dan 2FA untuk admin.

- **Admin → Brankas** (menu baru, grup Akun): kata sandi titipan, hanya untuk admin.
  - Semua isi (judul, username, password, URL, catatan) dikunci di browser dengan **kata sandi utama** sebelum disimpan: AES-256-GCM, kunci dari PBKDF2-SHA256 600 000 putaran. Server, Supabase, dan cadangannya hanya menyimpan data acak. Kata sandi utama tidak disimpan di mana pun dan tidak bisa direset.
  - Pencarian dan kategori, pembuat password acak (tanpa huruf mirip), salin username/password (clipboard dikosongkan setelah 30 detik), lihat password (tersembunyi lagi setelah 20 detik), tautan hanya untuk alamat web.
  - Terkunci sendiri setelah 5 menit tanpa aktivitas, 1 menit tab ditinggal, atau saat halaman ditutup. Salah 5 kali: tunggu 30 detik.
  - Ganti kata sandi utama (semua entri dikunci ulang lalu disimpan sekaligus), unduh cadangan terkunci, pulihkan dari cadangan, dan hapus Brankas bila kata sandi utama lupa.
- **Admin → Keamanan & 2FA** (menu baru): verifikasi 2 langkah dengan aplikasi authenticator, perangkat cadangan, hapus perangkat, dan status penjagaan di database. Login meminta kode 6 angka setelah kata sandi (`/admin/login/2fa`).
- **Database ikut menegakkan 2FA**: `is_admin()` tidak lagi menerima sesi tanpa kode dari admin yang sudah memasang 2FA, jadi kata sandi yang bocor saja tidak bisa mengubah situs lewat API. Brankas selalu wajib sesi 2FA dan hanya terbuka untuk pemiliknya.
- **Content-Security-Policy untuk /admin** dengan nonce per permintaan: hanya skrip situs ini yang berjalan, dan halaman admin hanya bisa mengirim data ke situs ini dan Supabase. Situs publik tidak berubah.
- `supabase/migrations/0003_brankas.sql`: tabel Brankas, aturan aksesnya, fungsi simpan-sekaligus, dan `is_admin()` yang baru. Konten, urutan ruang, jalur, dan warna tidak disentuh. `0001_init.sql` memakai `is_admin()` yang sama untuk pemasangan baru.
- `npm run doctor` memeriksa tabel Brankas. Tes baru: aturan database (aal2, pemilik, simpan-sekaligus), penguncian, alur 2FA, CSP, dan seluruh alur Brankas di browser.

## v0.2.14 — 8 November 2026

Jalur bisnis dengan nama yang lebih profesional dan bisa diatur sendiri.

- **Nama baru keempat jalur** (ID/EN): Kehadiran Digital / Digital Presence, Penjualan Digital / Digital Commerce, Pengalaman Pelanggan / Customer Experience, Operasional Bisnis / Business Operations. Label di studi kasus "Jalur" menjadi "Fokus bisnis" / "Business focus".
- **Admin → Jalur & warna**:
  - Pilihan nama siap pakai untuk tiap jalur, termasuk nama lama, cukup sekali klik.
  - Nama boleh sampai 24 huruf.
  - Kolom baru **Cakupan**, misalnya "Website, landing page, dan SEO". Muncul saat filter Karya atau nama jalur di denah disorot, dan sebagai panduan di form proyek.
- **Form proyek**: kolom Jalur menampilkan cakupan tiap jalur dan tautan untuk mengubah nama, cakupan, dan warnanya.
- **Denah**: nama jalur yang panjang dirapatkan otomatis supaya tetap muat di sisinya.
- `supabase/updates/v0.2.14.sql`: mengganti nama jalur dan label studi kasus hanya bila masih bawaan, dan menambah cakupan bila belum ada. Warna dan urutan tidak disentuh. File SQL versi sebelumnya tidak berubah.

## v0.2.13 — 7 November 2026

Ruang baru: Ranum.

- **Ruang 12, Ranum**: situs toko untuk merek tabir surya dengan empat formula yang dinamai menurut tempat tujuannya.
  - Preview asli dari klien, sama persis byte demi byte (`public/preview/ranum.html`).
  - Video layar desktop dan HP: beranda, lalu bagian empat terrain yang berganti warna saat digulir.
  - Huruf judul Playfair Display, huruf serif situs Ranum (`app/fonts/ranum-display.woff2`, lisensi OFL), juga di deretan klien dan studi kasus.
  - Dinding warna pasir dengan tube Forest Calm yang melayang sebagai maskot.
  - Efek layar baru **Terik**: layar muncul dari cahaya yang menyilaukan, lalu warnanya kembali. Bisa dipilih untuk ruang lain di admin.
- **Studi kasus Ranum** dalam dua bahasa, dengan 14 gambar dari situsnya: terrain, pencari shade, kampanye dan tekstur krim, toko dan produk, kotak yang terlipat, sampai halaman terima kasih. Data pembeli di gambar adalah contoh.
- **Denah**: stasiun ke-12 di sisi kanan (jalur Menjual kini tiga stasiun, seperti sisi kiri).
- Kalimat "sebelas karya" menjadi "dua belas karya" di hero, bagian Karya, dan deskripsi SEO.
- `supabase/updates/v0.2.13.sql`: menambah ruang Ranum di belakang ruang terakhir, studi kasusnya, dan namanya di deretan klien. Kalimat hanya diganti bila masih sama persis dengan bawaan v0.2.12. File SQL versi sebelumnya tidak berubah.

## v0.2.12 — 4 November 2026

Ciri versi situs baru dari klien.

- **Preview Ciri** diganti dengan file terbaru dari klien, sama persis byte demi byte (`public/preview/ciri.html`). Isinya kini situs toko utuh: beranda, toko, halaman produk, cerita merek, checkout, dan halaman pesanan selesai, dengan bagian *Leave your mark* untuk menggambar tanda sendiri.
- **Video layar Ciri** direkam ulang dari file baru. Layar desktop memperlihatkan tanda yang digambar di pelat perak; layar HP menggulir beranda. Nama filenya sama.
- **Huruf judul Ciri** kini Alte Haas Grotesk, huruf situs Ciri (`app/fonts/ciri-display.woff2`), di judul ruang, studi kasus, dan deretan klien. Pilihannya juga muncul di admin.
- **Ruang Ciri**: teks dan angka baru (13 perhiasan dalam 8 bentuk, 6 jenis halaman, 0 warna aksen), keterangan layar sesuai judul baru, dan logo Ciri yang utuh (logo lama terpotong di huruf terakhir).
- **Studi kasus Ciri** ditulis ulang dalam dua bahasa, dengan 12 gambar baru dari situsnya: beranda, delapan bentuk, toko, halaman produk dan tas belanja, *Leave your mark*, checkout, halaman terima kasih, dan cerita merek. Data pembeli di gambar adalah contoh.
- `supabase/updates/v0.2.12.sql`: mengganti bagian Ciri di database **hanya bila masih sama persis dengan bawaan v0.2.11**. Bagian yang sudah Anda ubah di admin tidak disentuh, begitu juga urutan ruang, jalur, warna, dan status. File SQL versi sebelumnya tidak berubah.

## v0.2.11 — 4 November 2026

Statistik kunjungan, kode iklan, dan performa web di admin.

- **Admin → Statistik kunjungan** (menu baru di sidebar):
  - **Kalender** untuk memilih periode, dengan pilihan cepat: hari ini, kemarin, 7/30/90 hari, bulan ini, bulan lalu, tahun ini.
  - **Empat angka utama**: kunjungan halaman, pengunjung, klik WhatsApp, dan preview dibuka, masing-masing dibanding periode sebelumnya.
  - **Grafik per hari.**
  - **Rincian**: sumber kunjungan (Google, Instagram, Behance, LinkedIn, Facebook, langsung, dan situs lain; mendukung `?utm_source=`), negara, halaman, perangkat dan bahasa, klik WhatsApp per sumber, dan preview per proyek.
  - **Tarik data**: unduh CSV kunjungan dan performa untuk periode yang dipilih.
  - Sakelar **"Jangan hitung kunjungan dari browser ini"** supaya kunjungan Anda sendiri tidak ikut terhitung.
- **Tanpa cookie dan tanpa menyimpan alamat IP.**
  - Setiap pengunjung diwakili kode acak yang berganti setiap hari.
  - Robot, crawler, dan pratinjau link tidak dihitung.
  - Negara dibaca dari lokasi jaringan yang diberikan Vercel.
- **Admin → Kode iklan** (menu baru):
  - **Meta Pixel**: cukup isi ID-nya. PageView tercatat di setiap halaman, dan *Contact* tercatat saat tombol WhatsApp ditekan.
  - **Google AdSense**: cukup isi ID penayang. Kode dan tag verifikasi dipasang di `<head>`, dan `/ads.txt` dibuat otomatis.
  - Boleh menempel seluruh kode dari Meta atau Google; ID-nya diambil otomatis.
  - Kode yang terpasang ditampilkan apa adanya.
- **Ringkasan** kini menampilkan:
  - kunjungan 7 hari terakhir;
  - **performa web** 28 hari terakhir dari pengunjung sungguhan: LCP, INP, CLS, FCP, dan TTFB untuk HP dan desktop, dengan batas penilaian Google dan status lulus Core Web Vitals.
- `supabase/migrations/0002_stats.sql`: dua tabel baru (`visits`, `vitals`) dan dua fungsi ringkasan.
  - Pengunjung hanya bisa menambah baris; hanya admin yang bisa membaca.
  - `npm run doctor` ikut memeriksanya.

## v0.2.10 — 2 November 2026

RUA versi terbaru dari klien.

- **Preview RUA** diganti dengan file terbaru dari klien, sama persis byte demi byte (`public/preview/rua.html`). Di HP, gelembung "Xin chào! Pull up a stool." kini berada di atas kepala kura-kura, jadi mukanya tidak lagi tertutup teks. Perubahan lain dari klien: tata letak menu di desktop, foto tub sup di bagian bawa pulang, dan gulir yang mengukur ulang setelah daftar menu berubah.
- **Video layar RUA** di ruangnya direkam ulang dari file baru, baik desktop maupun HP. Nama filenya sama, jadi database tidak perlu diubah.

## v0.2.9 — 31 Oktober 2026

Ruang karya yang hidup.

- **Maskot, karakter, atau logo** di setiap ruang, masing-masing dengan gerakannya sendiri: ksatria VALE mengayun stik golf, jaguar Loma masuk dari samping lalu bernapas pelan, kura-kura RUA melompat dari bawah; logo Aliya Syifaa bercahaya, HR Portal meloncat, Biansa berkilau, stiker Invisual bergoyang, liontin Ciri berayun, logo Invisual sesekali berputar, Internet Bandung memancarkan sinyal, dan POINT dicap lalu melayang. Karakter berdiri di pojok layar; logo berada di bawah layar supaya tampilan tidak tertutup. Di HP ukurannya lebih kecil.
- **Layar desktop dan HP memutar video situs aslinya**: rekaman pendek tanpa suara (± 10 detik, berulang) dari file preview tiap proyek, misalnya pesanan masuk di POINT, landmark dibuka di peta VALE, menu dan tiket RUA, atau kuesioner proyek di Website Invisual. Video baru dimuat saat ruangnya terlihat dan berhenti saat digulir lewat. Pengunjung yang memilih gerak dikurangi atau mode hemat data tetap melihat gambar diam. Gambar diam itu kini frame pertama videonya.
- Portal Klien tidak punya file preview, jadi layarnya tetap gambar diam; maskotnya tetap ada.
- **Admin → Proyek:** kartu baru "Maskot atau logo" (gambar, gerakan, tinggi, warna stiker) dan kolom "Video layar (opsional)" di setiap gambar layar, untuk file .mp4 atau .webm.
- `supabase/updates/v0.2.9.sql`: menambahkan maskot ke ruang yang belum punya, dan mengganti layar dengan versi videonya hanya bila gambarnya masih gambar bawaan. Layar yang sudah Anda ganti, urutan ruang, dan jalur tidak disentuh; berjalan sekali saja. File pembaruan versi sebelumnya tidak berubah.

## v0.2.8 — 31 Oktober 2026

Satu ruang baru dari Invisual Studio: RUA.

- **Ruang 11 · RUA**, situs kafe Vietnam di Saigon dengan maskot kura-kura pelayan. Layar desktop dan HP, warna dari palet mereknya (Hot Sauce, Egg Yolk, Tofu Skin, Soy Glaze), judul dengan huruf merek RUA Display, dan status "Preview desain, belum tayang".
- **Preview proyek** membuka file asli dari klien, sama persis byte demi byte (`public/preview/rua.html`), di dalam sandbox yang sama dengan preview lain. Semua fiturnya berjalan: menu dengan piring, Your table dan tiket, botol saus, kotak bawa pulang, papan Open/Closed dengan jam Saigon, dan dinding stiker.
- **Studi kasus** RUA (ID/EN): situasi, tujuh fitur dengan gambar, alur memesan untuk satu meja, empat keputusan desain, dan angka.
- **Efek gulir baru "Muncul":** layar desktop melompat dari tepi bawah lalu memantul, HP menyusul, seperti maskot RUA yang menyapa. Sebelas ruang, sebelas efek berbeda.
- **Denah di hero:** sisi kiri (jalur Melayani) kini punya tiga stasiun yang berjarak sama: VALE di atas, RUA di tengah, Loma di bawah. Admin → Proyek → Posisi stasiun kini 1–11.
- **Deretan klien** di bawah hero bertambah RUA.
- Kalimat yang menghitung karya diperbarui: "Sebelas ruang, sebelas bisnis", paragraf hero, dan deskripsi SEO.
- `supabase/updates/v0.2.8.sql`: menambahkan semua itu ke database yang sudah berjalan, tanpa menimpa yang sudah Anda ubah di admin; berjalan sekali saja. File `v0.2.7.sql` tidak berubah.
- `app/fonts/LICENSES.md` menjelaskan asal huruf VALE Display, LOMA Display, dan RUA Display dengan lebih tepat: diambil apa adanya dari file proyek, lisensinya mengikuti lisensi huruf di proyek klien.

## v0.2.7 — 30 Oktober 2026

Dua ruang baru dari Invisual Studio: VALE dan Loma.

- **Ruang 09 · VALE**, situs golf clubhouse bertema ksatria, dan **Ruang 10 · Loma**, situs restoran Amerika Latin di Lima. Keduanya punya layar desktop dan HP, warna dari palet mereknya, judul dengan huruf merek masing-masing (VALE Display dan LOMA Display), dan status "Preview desain, belum tayang".
- **Preview proyek** membuka file asli dari klien, sama persis byte demi byte (`public/preview/vale.html` dan `loma.html`), di dalam sandbox yang sama dengan preview lain. Semua fiturnya berjalan: peta yang bisa digeser, Quest Log, booking tee time, foto WebGL, carta, dan reservasi.
- **Studi kasus** untuk keduanya (ID/EN): situasi, enam fitur dengan gambar, alur booking, empat keputusan desain, dan angka.
- **Efek gulir baru:** VALE memakai "Lembaran" (desktop terbentang seperti peta, HP berbalik seperti halaman), Loma memakai "Nyala" (layar menyala dari gelap seperti cahaya lilin). Sepuluh ruang, sepuluh efek berbeda.
- **Denah di hero** punya dua stasiun baru di sisi kiri (jalur Melayani). Admin → Proyek → Posisi stasiun kini 1–10.
- **Deretan klien** di bawah hero bertambah VALE dan Loma.
- Kalimat yang menghitung karya diperbarui: "Sepuluh ruang, sepuluh bisnis", paragraf hero, dan deskripsi SEO.
- `supabase/updates/v0.2.7.sql`: menambahkan semua itu ke database yang sudah berjalan, tanpa menimpa yang sudah Anda ubah di admin; berjalan sekali saja.

## v0.2.6 — 29 Oktober 2026

Layar desktop dan HP di setiap ruang karya punya efek gulir sendiri.

- Efeknya mengikuti gulir dua arah: layar masuk saat ruangnya digulir ke layar, dan mundur lagi saat digulir ke atas. Setelah tampil penuh, layar tetap bergerak pelan dengan kedalaman berbeda (HP lebih cepat dari desktop).
- Delapan efek, satu per ruang, disesuaikan dengan proyeknya:
  - **Aliya Syifaa · Gerbang:** layar desktop naik dari bawah melalui bentuk lengkung, HP masuk lembut.
  - **Invisual HRIS · Geser:** panel masuk dari sisi yang berlawanan, lalu terus bergeser berlawanan.
  - **Biansa · Tirai:** layar desktop terbuka dari tengah seperti tirai, HP berayun dari tepi atasnya.
  - **Portal Klien · Kipas:** dua layar HP bertumpuk di tengah lalu menyebar ke tempatnya.
  - **Ciri · Fokus:** dari buram dan dekat menjadi tajam, seperti lensa kamera.
  - **Website Invisual · Putar 3D:** layar desktop terangkat dari tepi bawah, HP berputar menghadap pengunjung.
  - **Internet Bandung · Sinyal:** layar desktop membesar, HP jatuh dan memantul.
  - **POINT POS · Cetak:** layar keluar baris demi baris seperti struk dari printer kasir.
- **Admin → Proyek → Tampilan visual:** pilihan baru "Efek layar saat digulir". "Otomatis" memilih berdasarkan urutan ruang, jadi ruang yang bersebelahan selalu berbeda.
- Database yang sudah berjalan langsung mendapat efek ini tanpa SQL. Dengan urutan ruang sekarang, pilihan "Otomatis" menghasilkan efek yang sama seperti daftar di atas.
- Tanpa efek bila pengunjung memilih gerak dikurangi. Bagian Karya tidak lagi bisa tergeser ke samping di HP saat layar masuk dari tepi.

## v0.2.5 — 29 Oktober 2026

Hero baru bergaya poster. Bagian lain (Karya, ruang berwarna saat digulir, Layanan, dan seterusnya) tidak berubah.

- **Judul poster:** "SISTEM *yang menjalankan* BISNIS ANDA" dalam huruf besar condensed (Anton) dengan frasa miring (Instrument Serif). EN: "SYSTEMS *that run your* BUSINESS". Ukurannya mengikuti lebar layar; di HP kata-katanya bersusun dan baris kedua menjorok.
- **Putaran jalur menimpa judul:** denah empat jalur (Ditemukan, Menjual, Melayani, Mengelola) kini berbentuk putaran lebar yang melingkari kata "ANDA", miring sedikit. Efeknya tetap: garis tergambar saat halaman dibuka, dua kereta berjalan, stasiun membesar saat dilewati. Saat stasiun disorot, nama proyeknya muncul dan jalurnya menyala. Klik stasiun membawa ke ruangnya, klik nama jalur menyaring karya.
- **Garis kolom tipis** di belakang hero (6 kolom, 3 di HP), peran di kiri atas, dan daftar "Yang bisa saya bangun" berhuruf kapital kecil di kanan atas.
- **Lencana bulat** berisi avatar dengan teks berputar "Masuk ke pameran • 8 ruang karya •", menuju Karya. Teks berhenti berputar bila pengunjung memilih gerak dikurangi.
- **Admin → Bagian → Hero:** kartu baru "Judul poster" (baris 1, frasa miring, baris 2, teks kanan atas, teks lencana). "Judul besar" kini bernama "Kalimat utama": tetap dibaca mesin pencari dan pembaca layar, dan tetap dipakai di gambar pratinjau tautan. Kosongkan baris 1 dan 2 untuk kembali ke hero lama.
- Database yang sudah berjalan langsung memakai hero baru tanpa SQL: isi bawaannya terisi otomatis sampai Anda mengubahnya di admin.

## v0.2.4 — 29 Oktober 2026

Avatar karakter di header, foto About di tengah, dan ruang Biansa yang berisi.

- **Avatar karakter menggantikan logo VL** di pojok kiri atas, di beranda dan halaman studi kasus. Lingkaran di belakangnya mengikuti warna ruang yang sedang dibaca: berganti pelan saat Anda menggulir dari satu karya ke karya berikutnya, lalu kembali pink di About, Layanan, dan Kontak. Di halaman studi kasus, warnanya mengikuti warna proyek itu.
- **Ikon tab browser** ikut memakai avatar (lingkaran pink).
- **Foto About di HP** kini di tengah (sebelumnya rata kiri).
- **Ruang Biansa:** kotak "layar di preview" yang kosong di HP dirapikan supaya tidak tampil sebagai lengkungan besar tanpa isi. Layar desktop dan HP Biansa sudah ada sejak v0.2.2, tetapi database yang sudah berjalan baru menampilkannya setelah `supabase/updates/v0.2.2.sql` dijalankan (lihat BACA-INI-v0.2.4).

## v0.2.3 — 29 Oktober 2026

Prototipe POINT POS diperbaiki supaya sesuai dengan studi kasusnya.

- **Lembar opsi menutup** setelah "Tambah" ditekan. Sebelumnya lembar opsi tetap tampil sampai layar diklik lagi, dan mengetuk pilihan di lembar itu bisa memunculkan galat.
- **Kasir mengecek bahan untuk seluruh pesanan.** Sebelumnya tiap baris dicek sendiri-sendiri, jadi beberapa menu yang memakai bahan yang sama (mis. susu) bisa terjual melebihi stok. Sekarang menu yang bahannya tidak cukup ditolak dengan pesan "Bahan tidak cukup", dan pembayaran mengecek sekali lagi.
- **Stock opname:** stok sistem dikunci saat sesi dimulai. Dengan blind count, selisih juga disembunyikan sampai berita acara. Berita acara menampilkan selisih sampai 3 angka di belakang koma (sama seperti stok), memuat semua 6 bahan tanpa perlu digulir, dan stok disesuaikan sebesar selisihnya, jadi penjualan selama penghitungan tetap terpotong. Riwayat sesi kini mencatat jumlah selisih dengan benar (sebelumnya selalu "Semua sesuai").
- **Grafik penjualan per jam** tampil di HP (sebelumnya batangnya rata), dan label jamnya tepat di bawah batangnya.

## v0.2.2 — 28 Oktober 2026

Biansa dengan foto produk asli.

- **Preview Biansa** kini memakai 7 foto produk asli dari Biansa Style di beranda (tiga gaya), katalog, halaman produk, keranjang, wishlist, lookbook, jurnal, dan admin. Foto disimpan sebagai file kecil di `public/preview/biansa/` (± 1 MB total).
- Katalog contoh di preview disesuaikan dengan fotonya: Outer Piping (Espresso, Karamel, Blush), Setelan Peplum (Maroon, Hitam), Setelan Monokrom, Daster Rayon (Navy, Hitam). Halaman produk menampilkan Outer Piping Espresso dengan galeri 4 foto dan 6 pilihan warna. Angka stok, terlaris, dan stok menipis di admin ikut dicocokkan.
- Alamat email dan domain yang mirip asli di preview Biansa diganti alamat contoh.
- **Ruang Biansa** di beranda sekarang menampilkan layar desktop dan HP (sebelumnya kartu merek tanpa layar).
- **Studi kasus Biansa** mendapat gambar sampul dan gambar di tiap fitur: halaman produk, tas belanja dan checkout di HP, dasbor admin, dan editor blog.
- `supabase/updates/v0.2.2.sql`: memasang layar dan gambar Biansa ke database yang sudah berjalan, tanpa menimpa yang sudah Anda ubah di admin; berjalan sekali saja.
- `supabase/seed.sql` yang dijalankan ulang di database yang sudah berisi tidak lagi menandai pembaruan isi (v0.2.0, v0.2.2) sebagai sudah dijalankan, jadi file pembaruannya tetap bisa dipakai.
- Preview Aliya Syifaa: tanggal dan jam di tabel admin tidak lagi menempel ("28 Okt 2026 · 08:00", sebelumnya "28 Okt 202608:00").

## v0.2.1 — 28 Oktober 2026

- Membuka studi kasus lain (kartu "Ruang berikutnya", tombol "Lihat studi kasus" di ruang, atau menu) sekarang selalu mulai dari atas halaman. Sebelumnya halaman baru terbuka di posisi gulir halaman sebelumnya.
- Tombol Back browser tetap kembali ke posisi semula, dan link ke bagian tertentu (mis. Karya) tetap menuju bagiannya.
- Menu header di halaman studi kasus (Karya, Layanan, …) kini berpindah tanpa memuat ulang dan berhenti tepat di bagiannya.
- "Kembali ke atas" di footer kini benar-benar sampai ke paling atas.

## v0.2.0 — 28 Oktober 2026

Tampilan yang membantu pemilik bisnis percaya lalu menghubungi.

**Situs**
- Bilah **Chat WhatsApp** menempel di bawah layar HP; otomatis tersembunyi saat tombol WhatsApp lain (hero, kontak) atau footer sedang terlihat.
- **Deretan klien** di bawah hero: Aliya Syifaa, Invisual Studio, Biansa, Ciri, Internet Bandung, masing-masing dengan huruf mereknya dan menuju ruangnya.
- **Kalimat hasil** di ruang proyek (contoh: HRIS, Portal Klien).
- **FAQ** tampil dengan 6 pertanyaan yang paling sering ditanyakan calon klien (biaya, waktu, ubah isi sendiri, pembayaran, hosting, dukungan).
- **Riwayat kerja** di bagian Tentang, dan tombol **Unduh CV** begitu file PDF diunggah.
- **Harga opsional** per layanan dan **perkiraan waktu** per langkah Cara kerja (tampil bila diisi).
- **Studi kasus berwarna klien**: tujuh halaman lain sekarang memakai warna merek masing-masing, judul mengikuti gaya huruf ruangnya.
- Blok studi kasus baru: **Hasil (sebelum → sesudah)**, dipakai di HRIS dan Portal Klien.
- Testimoni menampilkan inisial berwarna proyek terkait.

**Admin**
- Kolom untuk semua hal di atas, upload **PDF** (CV), editor blok Hasil, tombol **Salin warna ruang proyek**.

**Database**
- Data dari v0.1.x tetap terbaca (kolom baru punya nilai bawaan).
- `supabase/updates/v0.2.0.sql`: mengisi konten baru ke database yang sudah berjalan tanpa menimpa hasil edit; berjalan sekali saja (dicatat di tabel baru `content_updates`).
- Penyimpanan `media` kini menerima PDF (jalankan ulang `0001_init.sql`).

## v0.1.1 — 28 Oktober 2026

Perbaikan pemasangan.

- `vercel.json` mengunci framework ke Next.js, supaya proyek Vercel yang dibuat saat repo masih kosong tetap membangun situs ini (sebelumnya tampil `404 NOT_FOUND`).
- `turbopack.root` diatur ke folder proyek: peringatan "Next.js ignored package-lock.json in /Users/…" hilang.
- README: langkah `git config http.postBuffer` agar `git push` pertama (± 7,5 MB) tidak gagal `HTTP 400`, dan cara memastikan push berhasil.

## v0.1.0 — 28 Oktober 2026

Rilis pertama.

**Situs**
- Beranda dua bahasa (`/` Indonesia, `/en` English) dengan konsep "Ruang pamer" + "Denah jalur bisnis".
- Denah jalur: 4 jalur (Ditemukan, Menjual, Melayani, Mengelola), 8 stasiun, 2 kereta berjalan, garis menyala saat stasiun disorot.
- 8 ruang karya, masing-masing memakai warna dan huruf klien. Dinding situs berganti warna saat ruang masuk layar, menyebar dari titik denah ruang.
- Filter karya per jalur, denah ruang di sisi kanan, angka fakta menghitung naik.
- Tombol **Preview proyek** membuka file HTML proyek di tab baru (7 file; Portal Klien menyusul).
- Studi kasus per proyek di `/karya/<slug>` dan `/en/work/<slug>`, disusun dari blok.
- Layanan, Cara kerja, Tentang (foto bulat), Kontak; Testimoni dan FAQ tampil otomatis setelah diisi.
- Animasi GSAP dengan satu karakter gerak; mati total bila pengunjung memilih "kurangi gerakan"; isi tetap terbaca tanpa JavaScript.
- SEO: judul & deskripsi per bahasa, hreflang, sitemap, robots, gambar kartu link (WhatsApp/LinkedIn), data Person untuk Google.

**Panel admin** (`/admin`)
- Login email + kata sandi (Supabase Auth, hanya akun di tabel `admins`).
- Semua teks bisa diubah dalam dua bahasa berdampingan; daftar bisa ditambah, diurutkan, dihapus.
- Proyek: urutan, tayang/draf, tambah/hapus, pratinjau ruang langsung, cek keterbacaan warna (WCAG).
- Studi kasus: editor blok (prosa, fitur bergambar, alur, keputusan, angka & stack).
- Upload gambar: dikompres ke WebP di browser (maks. 2400 px, 8 MB), disimpan di Supabase Storage.
- Simpan = langsung tayang. Perubahan tidak hilang saat upload/simpan berjalan; pindah halaman dengan perubahan belum disimpan meminta konfirmasi.

**Fondasi**
- Supabase: 6 tabel dengan Row Level Security, bucket `media`, seed SQL idempoten.
- `npm run doctor` memeriksa seluruh setup Supabase.
- File preview HTML berjalan di sandbox, terpisah dari sesi admin.
- Uji: 43 uji unit & SQL (termasuk aturan akses di Postgres), 19 skenario end-to-end di browser.
