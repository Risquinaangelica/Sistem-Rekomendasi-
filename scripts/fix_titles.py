"""
Perbaiki judul film yang rusak (mojibake, mis. 'CitÃ©' -> 'Cité') di model/wrmf_model.json.
Hanya field judul ('t') yang disentuh; faktor H dan data lain tidak berubah.

Jalankan dari root repo:
  python scripts/fix_titles.py            (dry run: hanya menampilkan apa yang akan berubah)
  python scripts/fix_titles.py --write    (simpan; backup dibuat sebagai wrmf_model.json.bak)
"""
import argparse
import json
import shutil

ap = argparse.ArgumentParser()
ap.add_argument('--model', default='model/wrmf_model.json')
ap.add_argument('--write', action='store_true')
a = ap.parse_args()


def fix(s):
    if 'Ã' not in s and 'Â' not in s:
        return s
    for enc in ('cp1252', 'latin-1'):
        try:
            return s.encode(enc).decode('utf-8')
        except UnicodeError:
            pass
    return s


with open(a.model, encoding='utf-8') as f:
    d = json.load(f)

changed = []
for it in d['items']:
    new = fix(it['t'])
    if new != it['t']:
        changed.append((it['t'], new))
        it['t'] = new

print(f"judul diperbaiki: {len(changed)} dari {len(d['items'])}")
for old, new in changed[:8]:
    print(f'  {old}  ->  {new}')

if a.write and changed:
    shutil.copyfile(a.model, a.model + '.bak')
    with open(a.model, 'w', encoding='utf-8') as f:
        json.dump(d, f, ensure_ascii=False, separators=(',', ':'))
    print('tersimpan. backup:', a.model + '.bak')
elif changed:
    print('dry run. Tambahkan --write untuk menyimpan.')
