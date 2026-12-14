"""
Cek jembatan MovieLens movieId -> TMDB tmdbId untuk film-film di model Kineku.

Jalankan dari root repo:
  python scripts/check_links.py --links "PATH\\ml-25m\\links.csv" --movies "PATH\\ml-25m\\movies.csv"

Butuh: pip install pandas
Output:
  data/tmdb_ids.json        {movieId: tmdbId} untuk film yang ketemu
  data/tmdb_unmatched.json  film yang belum punya tmdbId (dicari lewat search nanti)
"""
import argparse
import json
import os

import pandas as pd

ap = argparse.ArgumentParser()
ap.add_argument('--model', default='model/wrmf_model.json')
ap.add_argument('--links', required=True, help='links.csv dari ml-25m (movieId,imdbId,tmdbId)')
ap.add_argument('--movies', required=True, help='movies.csv dari ml-25m (untuk cek judul/tahun)')
ap.add_argument('--out', default='data')
a = ap.parse_args()

with open(a.model, encoding='utf-8') as f:
    items = pd.DataFrame(json.load(f)['items']).rename(
        columns={'id': 'movieId', 't': 'title', 'y': 'year'})[['movieId', 'title', 'year']]

links = pd.read_csv(a.links, dtype={'movieId': 'int64', 'tmdbId': 'Int64'}, usecols=['movieId', 'tmdbId'])
movies = pd.read_csv(a.movies)
movies['title25'] = movies['title'].str.replace(r'\s*\(\d{4}\)\s*$', '', regex=True)
movies['year25'] = movies['title'].str.extract(r'\((\d{4})\)\s*$')[0].astype('Int64')

m = items.merge(links, on='movieId', how='left').merge(
    movies[['movieId', 'title25', 'year25']], on='movieId', how='left')

n = len(m)
has_tmdb = int(m['tmdbId'].notna().sum())
in_movies = int(m['title25'].notna().sum())
year_ok = int((m['year'] == m['year25']).fillna(False).sum())
title_ok = int((m['title'] == m['title25']).fillna(False).sum())

print(f'Film di model              : {n}')
print(f'Punya tmdbId               : {has_tmdb} ({has_tmdb / n:.1%})')
print(f'movieId ada di movies.csv  : {in_movies} ({in_movies / n:.1%})')
print(f'Tahun sama dengan model    : {year_ok} ({year_ok / n:.1%})   <- harus ~100%, kalau rendah ID tidak konsisten')
print(f'Judul persis sama          : {title_ok} ({title_ok / n:.1%})   <- boleh lebih rendah (judul sering direvisi)')

print('\nTahun beda (maks 10):')
bad = m[m['title25'].notna() & ~(m['year'] == m['year25']).fillna(False)].head(10)
print(bad[['movieId', 'title', 'year', 'title25', 'year25']].to_string(index=False) if len(bad) else '  tidak ada')

print('\n8 film acak untuk dicek manual (buka link, pastikan filmnya benar):')
sample = m[m['tmdbId'].notna()].sample(min(8, has_tmdb), random_state=1)
for r in sample.itertuples():
    print(f'  {r.title} ({r.year}) -> https://www.themoviedb.org/movie/{int(r.tmdbId)}')

os.makedirs(a.out, exist_ok=True)
ok = m[m['tmdbId'].notna()]
with open(os.path.join(a.out, 'tmdb_ids.json'), 'w') as f:
    json.dump({int(r.movieId): int(r.tmdbId) for r in ok.itertuples()}, f)
miss = m[m['tmdbId'].isna()]
with open(os.path.join(a.out, 'tmdb_unmatched.json'), 'w', encoding='utf-8') as f:
    json.dump([{'movieId': int(r.movieId), 'title': r.title, 'year': int(r.year)} for r in miss.itertuples()],
              f, ensure_ascii=False, indent=1)
print(f'\nTersimpan: {a.out}/tmdb_ids.json ({len(ok)}), {a.out}/tmdb_unmatched.json ({len(miss)})')