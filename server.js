// Entry point: node server.js  →  http://localhost:3000
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { WRMFModel } from './src/wrmf.js';
import { UserStore } from './src/store.js';
import { createApp } from './src/app.js';

const root = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const MODEL_PATH = process.env.MODEL_PATH || join(root, 'model', 'wrmf_model.json');
const POSTERS_PATH = join(root, 'data', 'posters.json');

const t0 = Date.now();
const model = WRMFModel.fromFile(MODEL_PATH);
const store = new UserStore(join(root, 'data', 'users.json'));
console.log(`Model dimuat: ${model.N} film, k=${model.K}, α=${model.meta.alpha}, λ=${model.meta.lam} (${Date.now() - t0} ms)`);

// poster TMDB (opsional): kalau file belum ada, UI otomatis memakai artwork generatif
const posters = existsSync(POSTERS_PATH) ? JSON.parse(readFileSync(POSTERS_PATH, 'utf8')) : {};
console.log(`Poster TMDB: ${Object.values(posters).filter(Boolean).length} film`);

const app = createApp({ model, store, publicDir: join(root, 'public'), posters });
const server = app.listen(PORT, () => console.log(`Kineku jalan di http://localhost:${PORT}`));

const stop = () => { store.flush(); server.close(() => process.exit(0)); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);