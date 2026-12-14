// Ambil poster_path TMDB untuk film di model Kineku (sekali jalan, bisa dilanjutkan).
//
// Dari root repo (PowerShell):
//   $env:TMDB_KEY = "API-Key-v3-kamu"
//   node scripts/fetch_posters.mjs --limit 20     # uji coba 20 film dulu
//   node scripts/fetch_posters.mjs                # semua film (melanjutkan kalau sudah pernah jalan)
//
// Input : data/tmdb_ids.json, data/tmdb_unmatched.json  (dari check_links.py)
// Output: data/posters.json  { "<movieId>": "/xxxx.jpg" | null }
//
// Poster tampil di UI lewat: https://image.tmdb.org/t/p/w342 + poster_path
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const KEY = process.env.TMDB_KEY;
const BASE = process.env.TMDB_BASE || 'https://api.themoviedb.org/3';
if (!KEY) {
  console.error('TMDB_KEY belum diisi. Contoh: $env:TMDB_KEY = "isi-key-v3"');
  process.exit(1);
}

const args = process.argv.slice(2);
const limit = args.includes('--limit') ? Number(args[args.indexOf('--limit') + 1]) : Infinity;
const CONCURRENCY = 8;
const OUT = 'data/posters.json';

const ids = JSON.parse(readFileSync('data/tmdb_ids.json', 'utf8'));
const unmatched = JSON.parse(readFileSync('data/tmdb_unmatched.json', 'utf8'));
const posters = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};

const jobs = [
  ...Object.entries(ids).map(([movieId, tmdbId]) => ({ movieId, tmdbId })),
  ...unmatched.map((u) => ({ movieId: String(u.movieId), title: u.title, year: u.year })),
].filter((j) => !(j.movieId in posters)).slice(0, limit);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const save = () => writeFileSync(OUT, JSON.stringify(posters));

async function api(path, params = {}) {
  const url = new URL(BASE + path);
  url.searchParams.set('api_key', KEY);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  for (let attempt = 0; attempt < 5; attempt++) {
    let res;
    try {
      res = await fetch(url);
    } catch {
      await sleep(500 * 2 ** attempt);
      continue;
    }
    if (res.status === 404) return null;
    if (res.status === 401) {
      console.error('API key ditolak (401). Pastikan memakai API Key v3, bukan Read Access Token.');
      save();
      process.exit(1);
    }
    if (res.status === 429) {
      await sleep((Number(res.headers.get('retry-after')) || 2) * 1000);
      continue;
    }
    if (res.status >= 500) {
      await sleep(500 * 2 ** attempt);
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }
  throw new Error('gagal setelah 5 percobaan');
}

// "Best Man, The (Il Testimone dello sposo)" -> ["The Best Man", "Il Testimone dello sposo"]
function titleCandidates(t) {
  const noYear = t.replace(/\s*\(\d{4}\)\s*$/, '');
  const fixArticle = (s) => {
    const m = s.trim().match(/^(.*),\s*(The|A|An|Le|La|Les|Il|Das|Der|Die|El)$/i);
    return m ? `${m[2]} ${m[1]}` : s.trim();
  };
  const main = fixArticle(noYear.replace(/\s*\(.*?\)/g, ''));
  const alts = [...noYear.matchAll(/\(([^)]+)\)/g)]
    .map((m) => fixArticle(m[1].replace(/^a\.k\.a\.\s*/i, '')))
    .filter(Boolean);
  return [...new Set([main, ...alts])];
}

async function searchPoster({ title, year }) {
  for (const q of titleCandidates(title)) {
    const data = await api('/search/movie', { query: q });
    const hit = (data?.results || []).find((r) => {
      const y = Number((r.release_date || '').slice(0, 4));
      return r.poster_path && y && Math.abs(y - year) <= 2;
    });
    if (hit) return hit.poster_path;
  }
  return null;
}

let next = 0, done = 0, nulls = 0, errors = 0;
const total = jobs.length;
console.log(`Sudah ada: ${Object.keys(posters).length} film. Akan diproses sekarang: ${total}.`);

async function worker() {
  while (next < total) {
    const job = jobs[next++];
    try {
      let path;
      if (job.tmdbId) {
        const d = await api(`/movie/${job.tmdbId}`);
        path = d?.poster_path ?? null;
      } else {
        path = await searchPoster(job);
      }
      posters[job.movieId] = path;
      if (!path) nulls++;
    } catch {
      errors++; // tidak disimpan, jadi dicoba lagi saat skrip dijalankan ulang
    }
    done++;
    if (done % 250 === 0) {
      save();
      console.log(`  ${done}/${total}  (tanpa poster: ${nulls}, gagal: ${errors})`);
    }
  }
}

process.on('SIGINT', () => { save(); console.log('\nDihentikan. Progres tersimpan, jalankan ulang untuk melanjutkan.'); process.exit(0); });

await Promise.all(Array.from({ length: CONCURRENCY }, worker));
save();

const withPoster = Object.values(posters).filter(Boolean).length;
console.log(`\nSelesai. Diproses: ${done}, tanpa poster: ${nulls}, gagal (akan dicoba lagi): ${errors}`);
console.log(`Total di ${OUT}: ${Object.keys(posters).length} film, ${withPoster} punya poster.`);
if (errors) console.log('Ada yang gagal: jalankan skrip lagi untuk mengulang yang gagal saja.');
