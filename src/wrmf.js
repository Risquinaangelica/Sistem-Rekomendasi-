// WRMF inference engine: fold-in user baru, skor, kemiripan item, dan "vibe".
// Training dilakukan di notebook Python; modul ini hanya memuat faktor item H hasil export.
import { readFileSync } from 'node:fs';

/** Selesaikan A x = b untuk A simetris definit positif (k×k) dengan dekomposisi Cholesky. */
export function cholSolve(A, b, k) {
  const L = new Float64Array(k * k);
  for (let i = 0; i < k; i++) {
    for (let j = 0; j <= i; j++) {
      let s = A[i * k + j];
      for (let p = 0; p < j; p++) s -= L[i * k + p] * L[j * k + p];
      L[i * k + j] = i === j ? Math.sqrt(Math.max(s, 1e-12)) : s / L[j * k + j];
    }
  }
  const y = new Float64Array(k), x = new Float64Array(k);
  for (let i = 0; i < k; i++) { let s = b[i]; for (let p = 0; p < i; p++) s -= L[i * k + p] * y[p]; y[i] = s / L[i * k + i]; }
  for (let i = k - 1; i >= 0; i--) { let s = y[i]; for (let p = i + 1; p < k; p++) s -= L[p * k + i] * x[p]; x[i] = s / L[i * k + i]; }
  return x;
}

const zscore = (a) => {
  let m = 0, v = 0;
  for (const x of a) m += x; m /= a.length;
  for (const x of a) v += (x - m) ** 2;
  const sd = Math.sqrt(v / a.length) || 1;
  return Float64Array.from(a, (x) => (x - m) / sd);
};

export class WRMFModel {
  /** @param {{meta:object, items:object[], H:number[][]}} data */
  constructor(data, { fullAt = 5 } = {}) {
    this.meta = data.meta;
    this.items = data.items.map((it, idx) => ({ idx, movieId: it.id, title: it.t, year: it.y, genres: it.g, popularity: it.p }));
    this.N = this.items.length;
    this.K = this.meta.k;
    this.fullAt = fullAt; // jumlah like agar skor 100% dari WRMF
    const { N, K } = this;
    this.H = new Float64Array(N * K);
    this.Hn = new Float64Array(N * K); // H ternormalisasi, untuk cosine similarity
    this.G = new Float64Array(K * K);  // HᵀH  (dipakai di fold-in, dihitung sekali)
    this.HS = new Float64Array(K);     // Σ_j h_j
    data.H.forEach((row, j) => {
      let nr = 0;
      row.forEach((v, p) => { this.H[j * K + p] = v; this.HS[p] += v; nr += v * v; });
      nr = Math.sqrt(nr) || 1;
      row.forEach((v, p) => { this.Hn[j * K + p] = v / nr; });
    });
    for (let j = 0; j < N; j++) for (let p = 0; p < K; p++) {
      const v = this.H[j * K + p];
      for (let q = 0; q < K; q++) this.G[p * K + q] += v * this.H[j * K + q];
    }
    this.popZ = zscore(this.items.map((it) => Math.log1p(it.popularity)));
  }

  static fromFile(path, opts) { return new WRMFModel(JSON.parse(readFileSync(path, 'utf8')), opts); }

  /**
   * Fold-in (persis satu langkah ALS dengan H tetap):
   *   (αHᵀH + (1-α)Σ_like h hᵀ + λI) w = (1-αγ0)Σ_like h + αγ0 Σ_all h
   */
  foldIn(likes) {
    const { K, G, HS, H } = this, { alpha: a, lam, gamma0: g } = this.meta;
    const A = new Float64Array(K * K), b = new Float64Array(K);
    for (let i = 0; i < K * K; i++) A[i] = a * G[i];
    for (let i = 0; i < K; i++) { A[i * K + i] += lam; b[i] = a * g * HS[i]; }
    for (const j of likes) {
      const o = j * K;
      for (let p = 0; p < K; p++) {
        b[p] += (1 - a * g) * H[o + p];
        if (a !== 1) for (let q = 0; q < K; q++) A[p * K + q] += (1 - a) * H[o + p] * H[o + q];
      }
    }
    return cholSolve(A, b, K);
  }

  /** Skor mentah WRMF = H·w */
  rawScores(w) {
    const { N, K, H } = this, s = new Float64Array(N);
    for (let j = 0; j < N; j++) { let v = 0; const o = j * K; for (let p = 0; p < K; p++) v += w[p] * H[o + p]; s[j] = v; }
    return s;
  }

  /**
   * Skor final untuk user. Kalau like < fullAt, WRMF dicampur popularitas
   * (simulasi cold-start di notebook: fold-in dari 1 film kalah dari popularitas).
   */
  scoreUser(likes) {
    if (!likes.length) return null;
    const mix = Math.min(1, likes.length / this.fullAt);
    const wz = zscore(this.rawScores(this.foldIn(likes)));
    const scores = Float64Array.from(wz, (x, j) => mix * x + (1 - mix) * this.popZ[j]);
    const order = [...scores.keys()].sort((x, y) => scores[y] - scores[x]);
    const rank = new Int32Array(this.N); order.forEach((j, r) => { rank[j] = r; });
    return { scores, rank, mix };
  }

  matchPct(rank) { return Math.round(99 - 60 * Math.sqrt(rank / this.N)); }

  cosine(i, j) { const { K, Hn } = this; let v = 0; for (let p = 0; p < K; p++) v += Hn[i * K + p] * Hn[j * K + p]; return v; }

  similar(j, n = 20, exclude = new Set()) {
    const out = [];
    for (let i = 0; i < this.N; i++) if (i !== j && !exclude.has(i)) out.push([i, this.cosine(i, j)]);
    return out.sort((a, b) => b[1] - a[1]).slice(0, n);
  }

  /** Untuk setiap item: film yang di-like yang paling mirip (dasar kalimat "karena kamu suka X"). */
  because(likes) {
    return Int32Array.from({ length: this.N }, (_, j) => {
      let best = likes[0], bv = -Infinity;
      for (const l of likes) { const v = this.cosine(j, l); if (v > bv) { bv = v; best = l; } }
      return best;
    });
  }

  /** Sebaran genre: film yang di-like (bobot 2) + 30 rekomendasi teratas (bobot menurun). */
  vibe(likes, scored, exclude) {
    const c = {};
    for (const j of likes) for (const g of this.items[j].genres) c[g] = (c[g] || 0) + 2;
    if (scored) this.topN(scored.scores, 30, exclude).forEach((j, r) => { for (const g of this.items[j].genres) c[g] = (c[g] || 0) + (30 - r) / 30; });
    const tot = Object.values(c).reduce((x, y) => x + y, 0) || 1;
    return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([genre, v]) => ({ genre, pct: Math.round((100 * v) / tot) }));
  }

  topN(scores, n, exclude = new Set(), filter = () => true) {
    return [...scores.keys()].filter((j) => !exclude.has(j) && filter(this.items[j])).sort((a, b) => scores[b] - scores[a]).slice(0, n);
  }
}
