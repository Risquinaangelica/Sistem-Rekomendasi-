// REST API Kineku. Semua logika rekomendasi berjalan di server; frontend hanya menampilkan.
import express from 'express';

export function createApp({ model, store, publicDir, posters = {} }) {
  // poster_path TMDB per film (data/posters.json), dipasang ke tiap item supaya ikut terkirim ke UI
  for (const it of model.items) it.poster = posters[it.movieId] ?? null;

  const app = express();
  app.use(express.json());
  if (publicDir) app.use(express.static(publicDir));

  const itemOut = (j, extra = {}) => ({ ...model.items[j], ...extra });
  const validIdx = (x) => Number.isInteger(x) && x >= 0 && x < model.N;

  // Middleware: ambil user dari :uid
  const withUser = (req, res, next) => {
    const user = store.get(req.params.uid);
    if (!user) return res.status(404).json({ error: 'user tidak ditemukan' });
    req.user = user;
    next();
  };
  const exclusion = (u) => new Set([...u.likes, ...u.dislikes]);

  /** State lengkap yang dibutuhkan UI (dihitung ulang setiap kali like berubah). */
  function userState(u) {
    const scored = model.scoreUser(u.likes);
    const ex = exclusion(u);
    return {
      likes: u.likes,
      dislikes: u.dislikes,
      mix: scored ? scored.mix : 0,           // porsi WRMF (sisanya popularitas)
      fullAt: model.fullAt,
      scores: scored ? Array.from(scored.scores, (v) => +v.toFixed(4)) : null,
      rank: scored ? Array.from(scored.rank) : null,
      because: u.likes.length ? Array.from(model.because(u.likes)) : null,
      vibe: model.vibe(u.likes, scored, ex),
    };
  }

  // ---------- katalog ----------
  app.get('/api/meta', (req, res) => res.json({ ...model.meta, fullAt: model.fullAt }));

  app.get('/api/items', (req, res) => {
    const q = String(req.query.search || '').toLowerCase();
    const genre = req.query.genre;
    let list = model.items;
    if (q) list = list.filter((it) => it.title.toLowerCase().includes(q));
    if (genre) list = list.filter((it) => it.genres.includes(genre));
    const limit = Math.min(Number(req.query.limit) || list.length, model.N);
    res.json([...list].sort((a, b) => b.popularity - a.popularity).slice(0, limit));
  });

  app.get('/api/items/:idx/similar', (req, res) => {
    const j = Number(req.params.idx);
    if (!validIdx(j)) return res.status(400).json({ error: 'idx tidak valid' });
    const n = Math.min(Number(req.query.n) || 20, 100);
    res.json(model.similar(j, n).map(([i, s]) => itemOut(i, { similarity: +s.toFixed(4) })));
  });

  app.get('/api/popular', (req, res) => {
    const n = Math.min(Number(req.query.n) || 20, 100);
    res.json(model.items.slice().sort((a, b) => b.popularity - a.popularity).slice(0, n));
  });

  // ---------- user ----------
  app.post('/api/users', (req, res) => {
    const id = store.create();
    res.status(201).json({ id, ...userState(store.get(id)) });
  });

  app.get('/api/users/:uid', withUser, (req, res) => res.json({ id: req.params.uid, ...userState(req.user) }));

  const mutate = (fn) => [withUser, (req, res) => {
    const j = Number(req.params.idx ?? req.body?.idx);
    if (!validIdx(j)) return res.status(400).json({ error: 'idx tidak valid' });
    const u = store.update(req.params.uid, (u) => fn(u, j));
    res.json({ id: req.params.uid, ...userState(u) });
  }];
  const without = (arr, j) => arr.filter((x) => x !== j);

  app.post('/api/users/:uid/likes', ...mutate((u, j) => { if (!u.likes.includes(j)) u.likes.push(j); u.dislikes = without(u.dislikes, j); }));
  app.delete('/api/users/:uid/likes/:idx', ...mutate((u, j) => { u.likes = without(u.likes, j); }));
  app.post('/api/users/:uid/dislikes', ...mutate((u, j) => { if (!u.dislikes.includes(j)) u.dislikes.push(j); u.likes = without(u.likes, j); }));
  app.delete('/api/users/:uid/dislikes/:idx', ...mutate((u, j) => { u.dislikes = without(u.dislikes, j); }));

  app.delete('/api/users/:uid/profile', withUser, (req, res) => {
    const u = store.update(req.params.uid, (u) => { u.likes = []; u.dislikes = []; });
    res.json({ id: req.params.uid, ...userState(u) });
  });

  /** Endpoint "bersih" untuk konsumen API lain: top-K dengan penjelasan. */
  app.get('/api/users/:uid/recommendations', withUser, (req, res) => {
    const u = req.user, n = Math.min(Number(req.query.n) || 10, 100), genre = req.query.genre;
    const ex = exclusion(u);
    const filter = genre ? (it) => it.genres.includes(genre) : () => true;
    const scored = model.scoreUser(u.likes);
    if (!scored) {
      const pop = model.items.filter((it) => !ex.has(it.idx) && filter(it)).sort((a, b) => b.popularity - a.popularity).slice(0, n);
      return res.json({ strategy: 'popularity', mix: 0, items: pop });
    }
    const because = model.because(u.likes);
    const items = model.topN(scored.scores, n, ex, filter).map((j) => itemOut(j, {
      score: +scored.scores[j].toFixed(4),
      match: model.matchPct(scored.rank[j]),
      because: model.items[because[j]].title,
    }));
    res.json({ strategy: scored.mix < 1 ? 'wrmf+popularity' : 'wrmf', mix: scored.mix, items });
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'endpoint tidak ada' }));
  return app;
}