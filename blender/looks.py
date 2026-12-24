"""The three people (docs/ASSETS.md). Everything they wear and their hair are MPFB library assets (system assets or
the MakeHuman community packs, docs/ASSETS.md), recoloured only. Colours are sRGB hex.

  g, age, h, w, m, prop     MPFB macros: gender, years, height in metres (searched), weight, muscle, proportions
  eth                       (caucasian, african, asian) mix
  skin                      MPFB skin folder; skinp: tone multiplier, beard darkening
  face                      extra MPFB face targets [(folder/file without .target.gz, weight)]
  hair                      (asset, colour) or None (the skin's own painted buzz cut)
  brows                     eyebrow asset
  wear                      garments, inside out: dict(asset, role, colour, shade, rough[, stripes])
  shoes                     dict(asset, colour or None = the library texture, socks)
  expr                      shape key -> {MPFB expression unit: weight}; side=(+1 left / -1 right) for one-sided units
"""

U = 'expression/units/caucasian'

LOOKS = {
    # HAHA: 45, 1.88 m, heavy, big belly, thick arms and neck; buzz cut and a dark beard painted on the library skin;
    # red tank top, black boxer-length shorts, white socks, sneakers
    'haha': dict(
        g=1.0, age=45, h=1.88, w=1.0, m=.62, prop=.5, eth=(1.0, 0.0, 0.0),
        skin='jartur69_middleage_slavic_male_with_genitals_and_beard',
        skinp=dict(tone='#c9937a', beard=.92, buzz=.8, beard_col='#1c1512'),
        face=[('head/head-fat-incr', .7), ('neck/neck-scale-horiz-incr', .8), ('neck/neck-scale-depth-incr', .6),
              ('neck/measure-neck-circ-incr', .7), ('neck/neck-double-incr', .8),
              ('nose/nose-volume-incr', .5), ('nose/nose-scale-horiz-incr', .3), ('cheek/l-cheek-volume-incr', .6),
              ('cheek/r-cheek-volume-incr', .6), ('chin/chin-width-incr', .4), ('eyebrows/eyebrows-trans-down', .3),
              # the big one from across the ring: a round belly past the chest, wide hips, thick arms and legs
              ('stomach/stomach-pregnant-incr', 1.0), ('stomach/stomach-navel-down', .4), ('torso/measure-waist-circ-incr', .9),
              ('torso/torso-scale-depth-incr', .35), ('torso/torso-scale-horiz-incr', .25), ('torso/measure-hips-circ-incr', .6),
              ('hip/hip-scale-horiz-incr', .5), ('arms/measure-upperarm-circ-incr', .8),
              ('arms/l-upperarm-fat-incr', .9), ('arms/r-upperarm-fat-incr', .9), ('arms/l-lowerarm-fat-incr', .6),
              ('arms/r-lowerarm-fat-incr', .6), ('legs/l-upperleg-fat-incr', .6), ('legs/r-upperleg-fat-incr', .6),
              ('legs/measure-thigh-circ-incr', .5), ('legs/l-lowerleg-fat-incr', .4), ('legs/r-lowerleg-fat-incr', .4)],
        hair=None, brows='eyebrow001', lashes='eyelashes02', eyes='brown',
        wear=[dict(asset='elvs_male_tankshirt1', role='top', colour='#c8281e', rough=.85),
              dict(asset='elvs_male_swim_shorts1', role='bottom', colour='#141416', rough=.7)],
        shoes=dict(asset='punkduck_tennis_shoes', colour=None),
    ),
    # HEHE: 32, 1.66 m, thin, narrow shoulders, skinny arms; messy medium dark hair; teal sweater, grey trousers,
    # sneakers
    'hehe': dict(
        g=1.0, age=32, h=1.66, w=.12, m=.22, prop=.45, eth=(.75, .1, .15),
        skin='young_caucasian_male2',
        skinp=dict(tone='#c79a80', beard=.42, buzz=0.0, beard_col='#2a201b'),   # light stubble (the beard mask, weak)
        # a narrow, bony man's face: square jaw, brow ridge forward, thin cheeks, thinner lips
        face=[('head/head-scale-horiz-decr', .3), ('head/head-rectangular', .4), ('chin/chin-bones-incr', .6),
              ('chin/chin-prominent-incr', .4), ('chin/chin-width-incr', .15), ('cheek/l-cheek-volume-decr', .7),
              ('cheek/r-cheek-volume-decr', .7), ('cheek/l-cheek-bones-incr', .5), ('cheek/r-cheek-bones-incr', .5),
              ('eyebrows/eyebrows-trans-forward', .6), ('eyebrows/eyebrows-angle-down', .25), ('forehead/forehead-nubian-incr', .3),
              ('nose/nose-scale-vert-incr', .3), ('nose/nose-point-width-decr', .3), ('mouth/mouth-upperlip-volume-decr', .4),
              ('mouth/mouth-lowerlip-volume-decr', .3), ('neck/neck-scale-horiz-decr', .2),
              # the skinny one: narrow shoulders, thin arms, neck and legs (the silhouette next to HAHA is the joke)
              ('torso/measure-shoulder-dist-decr', .6), ('torso/torso-scale-horiz-decr', .25), ('torso/torso-scale-depth-decr', .2),
              ('neck/measure-neck-circ-decr', .4), ('arms/measure-upperarm-circ-decr', .6), ('arms/l-upperarm-muscle-decr', .5),
              ('arms/r-upperarm-muscle-decr', .5), ('arms/l-lowerarm-muscle-decr', .4), ('arms/r-lowerarm-muscle-decr', .4),
              ('legs/measure-thigh-circ-decr', .4), ('legs/measure-calf-circ-decr', .3), ('stomach/stomach-pregnant-decr', .3)],
        hair=('culturalibre_hair_02', '#1e1714'), brows='eyebrow004', lashes='eyelashes01', eyes='brown',
        wear=[dict(asset='toigo_fisherman_sweater', role='top', colour='#1fa7a0', rough=.9),   # (no male hoodie in the library; the female one kept her bust)
              dict(asset='mindfront_male_trousers_2', role='bottom', colour='#6d6f73', rough=.92)],
        shoes=dict(asset='punkduck_running_shoes_01', colour=None),
    ),
    # the referee: 58, 1.75 m, average with a little belly; short grey hair; black-and-white vertical stripes on a
    # library short-sleeved shirt, black trousers, black shoes
    'ref': dict(
        g=1.0, age=58, h=1.75, w=.62, m=.45, prop=.5, eth=(.2, .8, 0.0),
        skin='middleage_african_male',
        # grey cropped hair painted on the scalp like HAHA's buzz cut, a receding hairline and grey stubble (the library's
        # short02 cap read as a white wig)
        skinp=dict(tone='#6f4b3b', beard=.38, buzz=.85, beard_col='#5c5c61', recede=.012),
        face=[('nose/nose-volume-incr', .2), ('chin/chin-width-incr', .2)],
        hair=None, brows='eyebrow002', lashes='eyelashes01', eyes='brown',
        wear=[dict(asset='namuhekam_male_polo_shirt', role='top', colour='#f2f2ef', rough=.85,
                   stripes=dict(colour='#141414', period=.05, duty=.5)),
              dict(asset='elvs_male_trouser', role='bottom', colour='#151517', rough=.8)],
        shoes=dict(asset='mindfront_shoes_oxford_male', colour='#111113'),
    ),
}

# Face keys (exact glTF morph target names). The MPFB expression units, combined and pushed past 1 where a face must
# read from 8 m on a phone. 'jaw' (metres) drops the chin and lower teeth further along the mouth-open direction.
EXPR = {
    'haha': {
        'laugh': {'mouth-open': 1.0, 'mouth-corner-puller': 1.5, 'mouth-retraction': .8, 'mouth-upward-retraction': 1.0,
                  'mouth-elevation': .3, 'eye-left-slit': 1.0, 'eye-right-slit': 1.0, 'eye-left-closure': .35,
                  'eye-right-closure': .35, 'eyebrows-left-inner-up': .3, 'eyebrows-right-inner-up': .3,
                  'nose-left-elevation': .5, 'nose-right-elevation': .5},
        'grin': {'mouth-corner-puller': 1.8, 'mouth-retraction': 1.0, 'mouth-compression': .3, 'eye-left-slit': .8,
                 'eye-right-slit': .8, 'eye-left-closure': .15, 'eye-right-closure': .15, 'eyebrows-left-up': .3,
                 'eyebrows-right-up': .3},
        'ouch': {'eye-left-closure': 1.0, 'eye-right-closure': 1.0, 'eyebrows-left-down': 1.3, 'eyebrows-right-down': 1.3,
                 'mouth-retraction': 1.0, 'mouth-upward-retraction': .6, 'mouth-depression-retraction': .8,
                 'mouth-parling': .5, 'nose-left-elevation': 1.0, 'nose-right-elevation': 1.0, 'nose-compression': .5},
        'blink': {'eye-left-closure': 1.0, 'eye-right-closure': 1.0},
    },
    'hehe': {
        'laugh': {'mouth-open': .35, 'mouth-corner-puller': 1.2, 'mouth-retraction': .9, 'mouth-upward-retraction': .7,
                  'eye-left-slit': 1.1, 'eye-right-slit': 1.1, 'eye-left-closure': .35, 'eye-right-closure': .35,
                  'eyebrows-left-up': .9, 'eyebrows-right-up': .9},
        'grin': {'mouth-corner-puller': 1.4, 'mouth-retraction': .5, 'eye-left-slit': .7, 'eyebrows-left-up': .8,
                 'eyebrows-right-up': .2, '_side': 1},
        'ouch': {'eye-left-closure': 1.0, 'eye-right-closure': 1.0, 'eyebrows-left-down': 1.0, 'eyebrows-right-down': 1.0,
                 'mouth-retraction': 1.0, 'mouth-upward-retraction': .8, 'mouth-parling': .5, 'nose-left-elevation': .8,
                 'nose-right-elevation': .8},
        'blink': {'eye-left-closure': 1.0, 'eye-right-closure': 1.0},
    },
    'ref': {
        'laugh': {'mouth-open': .85, 'mouth-corner-puller': .8, 'mouth-retraction': .35, 'mouth-upward-retraction': .5,
                  'eye-left-slit': .9, 'eye-right-slit': .9, 'eye-left-closure': .4, 'eye-right-closure': .4},
        'grin': {'mouth-corner-puller': 1.1, 'mouth-retraction': .4, 'eye-left-slit': .4, 'eye-right-slit': .4},
        'ouch': {'eye-left-closure': .9, 'eye-right-closure': .9, 'eyebrows-left-down': 1.0, 'eyebrows-right-down': 1.0,
                 'mouth-retraction': 1.0, 'mouth-upward-retraction': .7, 'mouth-parling': .4},
        'shout': {'mouth-open': 1.1, 'mouth-pursing': .25, 'eyebrows-left-up': .8, 'eyebrows-right-up': .8,
                  'eye-left-opened-up': .6, 'eye-right-opened-up': .6},
        'blink': {'eye-left-closure': 1.0, 'eye-right-closure': 1.0},
    },
}
