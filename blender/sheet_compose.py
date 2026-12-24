"""One review sheet from sheet.py's renders: body front / side / three-quarter at the game distance, the head close up
neutral and with every face key (with the 8.5 m view of each, blown up), the test pose, the shoulder and knee, the fist.
  uv run --no-project --with pillow python blender/sheet_compose.py haha  ->  .qa/3d/haha.png"""
import json, os, sys
from PIL import Image, ImageDraw, ImageFont
WHO = sys.argv[1]; HERE = os.path.dirname(os.path.abspath(__file__)); D = f'{HERE}/build/{WHO}/sheet'
OUT = f'{HERE}/../.qa/3d/{WHO}.png'; os.makedirs(os.path.dirname(OUT), exist_ok=True)
C = json.load(open(f'{D}/crops.json')); CR = C['crops']; KEYS = C['keys']
try: F = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 26)
except Exception: F = ImageFont.load_default()
W = 3000
def fit_row(ims, h):
    ims = [i.resize((max(1, int(i.width * h / i.height)), h), Image.LANCZOS) for i in ims]
    tot = sum(i.width for i in ims)
    if tot > W: return fit_row(ims, int(h * W / tot))
    return ims
def label(im, text):
    d = ImageDraw.Draw(im); d.rectangle((0, 0, d.textlength(text, font=F) + 16, 36), fill=(0, 0, 0)); d.text((8, 4), text, fill=(255, 255, 255), font=F); return im
def get(name, crop=None, pad=0):
    p = f'{D}/{name}.png'
    if not os.path.exists(p): return None
    im = Image.open(p).convert('RGB')
    if crop:
        x0, y0, x1, y1 = crop; im = im.crop((max(0, x0 - pad), max(0, y0 - pad), min(im.width, x1 + pad), min(im.height, y1 + pad)))
    return im
rows = []
r = [label(get(f'body_{n}', CR.get(f'body_{n}'), 40), f'{n} 8.5 m 35 mm') for n in ('front', 'side', '34') if get(f'body_{n}')]
rows.append(fit_row(r, 1100))
r = [label(get(f'face_{k}'), k) for k in ['neutral'] + KEYS if get(f'face_{k}')]
r += [label(get(f'face34_{k}'), k + ' 3/4') for k in ('laugh', 'grin') if get(f'face34_{k}')]
rows.append(fit_row(r, 560))
r = [label(get(f'far_{k}', CR.get(f'far_{k}')).resize((400, 400), Image.NEAREST), k + ' @8.5 m') for k in ['neutral'] + KEYS if get(f'far_{k}')]
rows.append(fit_row(r, 400))
r = [label(get(f'pose_{n}', CR.get(f'pose_{n}')), 'test pose ' + n) for n in ('front', '34', 'back34') if get(f'pose_{n}')]
r += [label(get(n), n.replace('pose_', '')) for n in ('pose_shoulder', 'pose_knee', 'fist', 'fist2') if get(n)]
rows.append(fit_row(r, 700))
H = sum(row[0].height for row in rows if row) + 20 * len(rows)
sheet = Image.new('RGB', (W, H), (24, 24, 28)); y = 0
for row in rows:
    if not row: continue
    x = (W - sum(i.width for i in row)) // 2
    for i in row: sheet.paste(i, (x, y)); x += i.width
    y += row[0].height + 20
sheet.save(OUT); print(OUT, sheet.size)
