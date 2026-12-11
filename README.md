# Kineku — Sistem Rekomendasi Film WRMF (Node.js)

Prototype sistem rekomendasi film bergaya aplikasi streaming. Modelnya **WRMF-(2)**: one-class matrix factorization point-wise dengan ALS, mengikuti rekomendasi Chen & Lin (RecSys 2024). Data: MovieLens `ml-latest-small`.

## Arsitektur

```
Notebook Python (WRMF_MovieLens.ipynb)
  └─ training ALS + tuning + evaluasi → export/wrmf_model.json  (faktor item H, metadata, metrik)
                                                │
                                                ▼
Server Node.js (Express)                 model/wrmf_model.json
  ├─ src/wrmf.js   engine inference: fold-in, skor, similarity, vibe
  ├─ src/store.js  profil user (file JSON, tulis atomik)
  ├─ src/app.js    REST API
  └─ public/       frontend Kineku (HTML/CSS/JS, memanggil API)
```

Pembagian tugasnya:
* **Training tetap di Python.** ALS dengan numpy jauh lebih praktis, dan bagian ini yang dievaluasi di laporan.
* **Node.js menangani inference.** Server memuat `H`, lalu untuk setiap user menghitung vektor selera `w` dengan **fold-in**: satu sistem linear k×k, sama dengan satu langkah ALS saat `H` tetap. Tidak ada retraining saat user baru masuk.

```
(α·HᵀH + (1−α)·Σ_like h hᵀ + λI) · w = (1−αγ₀)·Σ_like h + αγ₀·Σ_all h
skor = H · w
```

* **Cold-start:** selama like masih kurang dari 5, skor WRMF (z-score) dicampur dengan popularitas, dan bobot WRMF = jumlah like / 5. Alasannya, di simulasi cold-start notebook, fold-in dari 1 film masih kalah dari rekomendasi populer.

## Menjalankan

Butuh Node.js ≥ 18.

```bash
npm install
npm start          # → http://localhost:3000
npm test           # 5 tes: fold-in identik dengan numpy, blend cold-start, alur API
```

Mode pengembangan (auto-restart saat file berubah): `npm run dev`.
Port lain: `PORT=8080 npm start`. Model lain: `MODEL_PATH=/path/model.json npm start`.

### Memperbarui model

1. Jalankan ulang `WRMF_MovieLens.ipynb` (misalnya setelah mengganti `POS_THRESHOLD` atau grid tuning).
2. Salin `export/wrmf_model.json` ke `model/wrmf_model.json`.
3. Restart server. Profil user tetap aman selama katalog item tidak berubah.
4. Kalau katalog berubah (misalnya `MIN_COUNT` diganti), hapus `data/users.json`, karena like disimpan sebagai indeks item.

## REST API

Semua respons berformat JSON. `idx` adalah indeks item di model (0 … N−1); `movieId` adalah ID asli MovieLens.

| Method | Endpoint | Fungsi |
|---|---|---|
| GET | `/api/meta` | hyper-parameter model + metrik test set |
| GET | `/api/items?search=&genre=&limit=` | katalog, diurutkan dari yang paling populer |
| GET | `/api/items/:idx/similar?n=20` | film mirip (kosinus faktor `H`) |
| GET | `/api/popular?n=20` | baseline popularitas |
| POST | `/api/users` | buat user baru → `{ id, ...state }` |
| GET | `/api/users/:id` | state user: likes, skor, rank, `because`, vibe |
| POST | `/api/users/:id/likes` body `{ "idx": 12 }` | like → state baru (rekomendasi langsung dihitung ulang) |
| DELETE | `/api/users/:id/likes/:idx` | batal like |
| POST / DELETE | `/api/users/:id/dislikes` (`/:idx`) | sembunyikan film / tampilkan lagi |
| DELETE | `/api/users/:id/profile` | hapus semua like |
| GET | `/api/users/:id/recommendations?n=10&genre=` | top-N + `match`, `score`, alasan `because` |

Contoh:

```bash
U=$(curl -s -X POST localhost:3000/api/users | node -pe "JSON.parse(require('fs').readFileSync(0)).id")
curl -s -X POST localhost:3000/api/users/$U/likes -H 'content-type: application/json' -d '{"idx":0}'
curl -s "localhost:3000/api/users/$U/recommendations?n=5"
```

`strategy` pada respons rekomendasi bernilai `popularity` (belum ada like), `wrmf+popularity` (kurang dari 5 like), atau `wrmf`.

## Catatan & batasan

* **Penyimpanan berbasis file JSON**, cukup untuk demo satu server. Untuk produksi, ganti `src/store.js` dengan PostgreSQL atau Redis; antarmuka `create / get / update` tidak perlu diubah.
* **Belum ada autentikasi.** ID user berupa UUID yang disimpan di `localStorage` browser, jadi siapa pun yang tahu UUID-nya bisa mengubah profil itu.
* **"% match" adalah peringkat persentil skor** (`99 − 60·√(rank/N)`), bukan probabilitas user akan suka.
* **Filter mood** di UI adalah aturan genre sederhana di atas skor WRMF, bukan bagian dari model.
* **Model memakai α = 1**, batas atas grid paper. Dengan α = 1, film yang di-like dan film yang tidak teramati diberi bobot sama, sehingga tombol "Nggak tertarik" praktis hanya menyembunyikan film dan hampir tidak mengubah vektor selera.
* **Biaya per request:** fold-in O(k³ + |like|·k) ditambah skor O(N·k). Untuk N = 1.286 dan k = 32, hitungannya di bawah 1 ms.
