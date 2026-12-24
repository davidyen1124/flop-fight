#!/bin/zsh
# meshopt-pack the GLBs for the page: build/<who>/<who>_raw.glb -> public/models/<who>.glb (only ref ships now)
# (gltf-transform from blender/build/node: npm install --prefix blender/build/node @gltf-transform/cli; never the
# page's package.json). Skinned meshes: gltf-transform folds the position quantization into the inverse bind matrices.
cd "$(dirname "$0")"
T=build/node/node_modules/.bin/gltf-transform
mkdir -p ../public/models
for who in "$@"; do
  # the build names are the old ones; the page calls them TANK and NOODLE (Flop Fight, 2026-12-19)
  name=$who; [ $who = haha ] && name=tank; [ $who = hehe ] && name=noodle
  $T meshopt build/$who/${who}_raw.glb ../public/models/$name.glb --level medium \
    --quantize-position 14 --quantize-normal 10 --quantize-texcoord 12 || exit 1
  ls -la ../public/models/$name.glb
done
