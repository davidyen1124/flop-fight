"""Make the boxers' and the referee's voices with ElevenLabs (eleven_v4) at build time. Only processed audio ships.

python3 Tools/voices.py            make every line whose take changed; write public/audio/*.mp3 and src/voices.json
python3 Tools/voices.py list       print every line

The key is read from ~/.config/elevenlabs/tts.key and is never printed or written anywhere.
Clips no longer in LINES are deleted from public/audio.
"""
from pathlib import Path
from urllib import request
import hashlib, json, subprocess, sys

root = Path(__file__).resolve().parents[1]
cache = root / '.local/voice'
out = root / 'public/audio'
cache.mkdir(parents=True, exist_ok=True)
out.mkdir(parents=True, exist_ok=True)
MODEL = 'eleven_v4'

# Match 台北車站's 博愛座保衛戰 cast. The original fighter IDs are internal physics slots.
VOICES = {
    'tank': 'XrExE9yKIg1WjnnlVkGX',    # Matilda, 博愛座阿姨
    'noodle': 'bIHbv24MWmeRgasZH58o',  # Will, first-person passenger
    'ref': 'JBFqnCBsd6RMkjVDRZzb',     # George, station announcer
}
PITCH = {'tank': 0.91, 'noodle': 1.0, 'ref': 0.95}
ACCENT = {'tank': '[台灣阿嬤]', 'noodle': '[台灣腔]', 'ref': '[台灣國語]'}
SEED = {'tank': 122, 'noodle': 713, 'ref': 413}

LINES = {
    'tank': {
        'taunt': ['[罵] 少年仔，博愛座借坐一下啦！', '[笑] 阿姨有在練的啦！'],
        'punch': ['[大聲] 讓座！', '[怒] 嘿！', '[罵] 借過啦！'],
        'kick': ['[大聲] 腳抬起來！', '[笑] 阿姨跳土風舞的啦！'],
        'bag': ['[罵] 我要掛東西啦！', '[大聲] 這袋有蘿蔔喔！'],
        'pass': ['[急促] 幫我提一下，蛋不要破喔！'],
        'boot': ['[大聲] 送你去對面坐！'],
        'hay': ['[怒] 博愛座是我的啦！', '[大聲] 這拳有敬老卡啦！'],
        'hurt': ['[驚叫] 唉唷！', '[怒] 夭壽喔！', '[罵] 我的腰啦！'],
        'down': ['[無奈] 地板也可以坐啦。', '[groans] 唉唷，我的尾椎喔⋯⋯'],
        'getup': ['[怒] 我還沒到站啦！', '[笑] 阿姨筋骨很好啦！'],
        'win': ['[笑] 早點讓座就好啦！', '[得意] 一整排我都坐啦！'],
        'grab': ['[驚叫] 放我下來！我會自己走！', '[大聲] 我又不是吊環！'],
        'whoa': ['[驚叫] 怎麼飛過站了！'],
        'whiff': ['[慌張] 欸，人咧？'],
        'poke': ['[罵] 戳什麼戳！'],
    },
    'noodle': {
        'taunt': ['[無奈] 阿姨，我也站一整天了欸！', '[大聲] 我才剛坐下欸！'],
        'punch': ['[shouts] 嘿！', '[不爽] 換我！', '[shouts] 看拳！'],
        'kick': ['[shouts] 飛踢啦！', '[驚叫] 腳滑啦！'],
        'bag': ['[大聲] 袋子要兩塊喔！', '[驚叫] 裡面有便當欸！'],
        'pass': ['[冷靜] 不好意思，幫我拿一下。'],
        'boot': ['[大聲] 對面有位子啦！'],
        'rematch': ['[deadpan] You can try... one more time!'],
        'hay': ['[shouts] 末班車來啦！', '[大聲] 大冰奶之拳！'],
        'hurt': ['[yelps] 啊！', '[驚叫] 太扯了吧！', '[groans] 我的臉啦！'],
        'down': ['[無奈] 阿姨，給妳坐啦⋯⋯', '[groans] 到北車再叫我。'],
        'getup': ['[大聲] 欸，我還要轉車！', '[panicked] 我的悠遊卡咧？'],
        'win': ['[excited] 終於有位子啦！', '[笑] 阿姨，旁邊還有空位啦！'],
        'grab': ['[panicked] 我不是行李啦！', '[shouts] 放手啦，我要下車！'],
        'whoa': ['[驚叫] 我飛到淡水了啦！'],
        'whiff': ['[confused] 蛤？沒打到？'],
        'poke': ['[不爽] 不要一直戳啦！'],
    },
    'ref': {
        'fight': ['[大聲] 車門關閉，開打！', '[大聲] 預備，開始！'],
        'box': ['[大聲] 繼續！'],
        **{str(n): [f'[大聲] {w}！'] for n,w in enumerate('一二三四五六七八九十', start=1)},
        'out': ['[大聲] 比賽結束！'],
        'nag': ['[stern] 請緊握扶手！', '[deadpan] 這班車沒有座位。', '[stern] 請先下後上！'],
        'kick': ['[怒] 不准踢人啦！', '[stern] 兩腳請站穩！'],
        'ow': ['[驚叫] 唉唷！'],
        'what': ['[怒] 我是裁判欸！'],
        'whiff': ['[deadpan] 下一站，地板。'],
        'corner': ['[stern] 退到黃線後面！'],
        'dazed': ['[groans] 這是第幾站？'],
        'bell': ['[怒] 誰按的下車鈴？'],
        'grab': ['[panicked] 裁判不能帶走啦！'],
        'whoa': ['[驚叫] 站穩喔！'],
        'poke': ['[stern] 不要碰裁判！'],
    },
}


def items():
    for who, kinds in LINES.items():
        for kind, prompts in kinds.items():
            for i, prompt in enumerate(prompts):
                yield f'mrt-{who}-{kind}-{i}', who, kind, prompt if kind == 'rematch' else ACCENT[who] + prompt


def ident(who, prompt):
    return hashlib.sha256(json.dumps([VOICES[who], prompt, MODEL, PITCH[who], SEED[who], 0.5]).encode()).hexdigest()[:16]


def tts(who, prompt, language):
    key = (Path.home() / '.config/elevenlabs/tts.key').read_text().strip()
    body = json.dumps({'text': prompt, 'model_id': MODEL, 'language_code': language,
                       'voice_settings': {'stability': 0.5}, 'seed': SEED[who]}).encode()
    url = f'https://api.elevenlabs.io/v1/text-to-speech/{VOICES[who]}?output_format=mp3_44100_128'
    req = request.Request(url, body, {'xi-api-key': key, 'Content-Type': 'application/json', 'Accept': 'audio/mpeg'})
    with request.urlopen(req, timeout=120) as r:
        audio = r.read()
    if len(audio) < 1024:
        raise ValueError('short take')
    return audio


# A few short takes have a second reading after a pause. End in the pause
# so each call, particularly the referee's count, happens exactly once.
CUT = {
    'ref-4-0': .54, 'ref-5-0': .46, 'ref-6-0': .48, 'ref-7-0': .56, 'ref-8-0': .5,
    'tank-punch-1': .45, 'tank-punch-2': 1.06, 'tank-poke-0': 1.15,
    'noodle-punch-1': .8, 'noodle-kick-1': 1.06, 'ref-nag-0': 1.35, 'ref-nag-2': 1.36,
}


def process(raw, dest, pitch, cut):
    shift = [] if abs(pitch - 1) < 1e-3 else [f'asetrate=44100*{pitch},aresample=44100,atempo={1 / pitch:.4f}']
    chain = ','.join(shift + [
        'silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.02',
        'areverse', 'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.08', 'areverse',
        *([f'atrim=end={cut}'] if cut else []),
        'highpass=f=70', 'loudnorm=I=-16:TP=-1.5:LRA=9'])
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(raw), '-af', chain, '-ac', '1', '-ar', '44100', '-b:a', '64k', str(dest)], check=True)


def length(path):
    r = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(path)],
                       capture_output=True, text=True, check=True)
    return round(float(r.stdout.strip()), 3)


def build():
    manifest_path = root / 'src/voices.json'
    old = {c['id']: c for c in json.loads(manifest_path.read_text())['clips']} if manifest_path.exists() else {}
    clips = []
    todo = list(items())
    made = 0
    for cid, who, kind, prompt in todo:
        h = ident(who, prompt)
        cut = CUT.get(cid[4:])
        version = hashlib.sha256(f'{h}-{cut}'.encode()).hexdigest()[:8] if cut else h[:8]
        dest = out / f'{cid}-{version}.mp3'
        if cid in old and old[cid].get('take') == h and dest.exists():
            clips.append({k: v for k, v in old[cid].items() if k != 'syl'})
            continue
        raw = cache / f'take-{h}.mp3'
        if not raw.exists():
            raw.write_bytes(tts(who, prompt, 'en' if kind == 'rematch' else 'zh'))
            made += 1
        process(raw, dest, PITCH[who], cut)
        subtitle = '你可以再試一次！' if kind == 'rematch' else prompt.split(']')[-1].strip()
        clips.append({'id': cid, 'who': who, 'kind': kind, 'file': dest.name, 'text': subtitle, 'len': length(dest), 'take': h})
        print(f'{cid:18s} {clips[-1]["len"]:5.2f}s  {prompt}', flush=True)
    manifest_path.write_text(json.dumps({'clips': clips}, ensure_ascii=False, indent=2))
    keep = {c['file'] for c in clips}
    gone = [f for f in out.glob('*.mp3') if f.name not in keep]
    for f in gone:
        f.unlink()
    print(f'{len(clips)} clips, {made} new takes, {len(gone)} old clips removed')


if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'list':
        for cid, who, kind, prompt in items():
            print(cid, prompt)
    else:
        build()
