# Assets: sources and licences

Every third-party asset in the shipped 3D files, with its source and licence. No paid or non-free models are used.
Build scripts are in `Tools/` (the car and the two commuters) and `blender/` (the referee).

## The car and the two commuters

`Tools/car.mjs` exports the MRT car and its seats (`public/models/car.glb`, `seat-left.glb`, `seat-right.glb`) from TaipeiWalk. `Tools/commuters.mjs` adapts the two TaipeiWalk characters from the priority-seat encounter. The exported meshes and their original baked textures ship in `public/models/aunt.glb` and `public/models/rider.glb`. There is no runtime dependency on the other game. See [credits](../public/licenses.txt) and the [build notes](DEVELOPMENT.md).

The new Taiwan Mandarin recordings use the MRT cast’s stock ElevenLabs voices. The original scripts and take settings are in `Tools/voices.py`. The sharing image is a 1200 × 630 render from the game.

## The referee: public/models/ref.glb

Built with MPFB2 (MakeHuman for Blender) and its library parts. Each garment is fitted by MPFB and only recoloured.
The skin, the atlas, the painted short hair and the referee's stripes are baked from these textures in `blender/person.py` and
`blender/bakeout.py`. The scripts still name the two retired boxers (`haha`, `hehe`); only `ref` ships.

| Part | Used by | Author | Licence | Source |
|---|---|---|---|---|
| MPFB2 add-on (code) | build tool only, not shipped | MakeHuman Community | GPL-3.0 | github.com/makehumancommunity/mpfb2 |
| Base mesh, body/face targets, expression units, `game_engine` rig | all | MakeHuman team | CC0 | MPFB2 data / makehuman_system_assets_cc0.zip |
| Skin `middleage_african_male` | ref | makehuman_system | CC0 | makehuman_system_assets_cc0.zip |
| Eyes `brown`, teeth `teeth_base`, tongue `tongue01` | all | makehuman_system | CC0 | makehuman_system_assets_cc0.zip |
| Eyebrows `eyebrow002` | ref | makehuman_system | CC0 | makehuman_system_assets_cc0.zip |
| Eyelashes `eyelashes01` | ref | makehuman_system | CC0 | makehuman_system_assets_cc0.zip |
| Polo shirt `namuhekam_male_polo_shirt` | ref | namuhekam | CC0 | makehumancommunity.org/node/2909 |
| Trousers `elvs_male_trouser` | ref | Elvaerwyn | CC-BY | makehumancommunity.org/node/1796 |
| Shoes `mindfront_shoes_oxford_male` | ref | Mindfront | CC-BY | makehumancommunity.org/node/620 |

**CC-BY credit line** (put it on the page's credits or about screen): *Clothes by Elvaerwyn and Mindfront,
MakeHuman Community (CC-BY 4.0).* `public/licenses.txt` and `public/credits.html` carry it.
