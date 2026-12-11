// Jalankan: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WRMFModel, cholSolve } from '../src/wrmf.js';
import { UserStore } from '../src/store.js';
import { createApp } from '../src/app.js';

const model = WRMFModel.fromFile(new URL('../model/wrmf_model.json', import.meta.url));
const ref = JSON.parse(readFileSync(new URL('./numpy_reference.json', import.meta.url)));

test('cholSolve menyelesaikan sistem SPD kecil', () => {
  const A = Float64Array.from([4, 2, 2, 3]), x = cholSolve(A, Float64Array.from([2, 1]), 2);
  assert.ok(Math.abs(4 * x[0] + 2 * x[1] - 2) < 1e-9 && Math.abs(2 * x[0] + 3 * x[1] - 1) < 1e-9);
});

for (const [name, c] of Object.entries(ref)) {
  test(`fold-in sama dengan numpy (${name})`, () => {
    const w = model.foldIn(c.liked);
    c.w.forEach((v, p) => assert.ok(Math.abs(w[p] - v) < 1e-6, `w[${p}] ${w[p]} vs ${v}`));
    const s = model.rawScores(w), top = [...s.keys()].sort((a, b) => s[b] - s[a]).slice(0, 10);
    assert.deepEqual(top, c.top10);
  });
}

test('blend: 1 like masih dicampur popularitas, 5 like full WRMF', () => {
  assert.equal(model.scoreUser([0]).mix, 0.2);
  assert.equal(model.scoreUser([0, 1, 2, 3, 4]).mix, 1);
  assert.equal(model.scoreUser([]), null);
});

test('API: buat user → like → rekomendasi berubah & tersimpan', async () => {
  const path = join(tmpdir(), `kineku-test-${Date.now()}.json`);
  const store = new UserStore(path);
  const server = createApp({ model, store }).listen(0);
  const base = `http://localhost:${server.address().port}/api`;
  const j = (r) => r.json();
  try {
    const u = await fetch(`${base}/users`, { method: 'POST' }).then(j);
    assert.equal(u.scores, null);
    const pop = await fetch(`${base}/users/${u.id}/recommendations?n=5`).then(j);
    assert.equal(pop.strategy, 'popularity');

    let st;
    for (const idx of [0, 10, 20]) st = await fetch(`${base}/users/${u.id}/likes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idx }) }).then(j);
    assert.deepEqual(st.likes, [0, 10, 20]);
    assert.equal(st.scores.length, model.N);

    const rec = await fetch(`${base}/users/${u.id}/recommendations?n=5`).then(j);
    assert.equal(rec.strategy, 'wrmf+popularity');
    assert.ok(rec.items.every((it) => ![0, 10, 20].includes(it.idx)), 'film yang di-like tidak direkomendasikan lagi');

    const bad = await fetch(`${base}/users/${u.id}/likes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idx: 99999 }) });
    assert.equal(bad.status, 400);
    assert.equal((await fetch(`${base}/users/tidak-ada`)).status, 404);

    store.flush();
    assert.deepEqual(new UserStore(path).get(u.id).likes, [0, 10, 20]);
  } finally {
    server.close(); rmSync(path, { force: true });
  }
});
