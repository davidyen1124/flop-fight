// Rasterize the game mark for pinned home screens, tabs and legacy /favicon.ico requests.
import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
const output = path => new URL('../' + path, import.meta.url);
const svg = await readFile(output('public/glove.svg'));
const render = size => sharp(svg).resize(size, size).png().toBuffer();
await writeFile(output('art/icon-512.png'), await render(512));
await writeFile(output('public/apple-touch-icon.png'), await sharp(svg).resize(180).flatten({background:'#151416'}).png().toBuffer());
await writeFile(output('public/favicon.png'), await render(64));

const sizes = [16,32,48];
const images = await Promise.all(sizes.map(render));
const directory = Buffer.alloc(6 + 16 * sizes.length);
directory.writeUInt16LE(1, 2); // ICO
directory.writeUInt16LE(sizes.length, 4);
let offset = directory.length;
for (const [i,size] of sizes.entries()) {
  const k = 6 + i * 16;
  directory[k] = directory[k+1] = size;
  directory.writeUInt16LE(1, k+4);
  directory.writeUInt16LE(32, k+6);
  directory.writeUInt32LE(images[i].length, k+8);
  directory.writeUInt32LE(offset, k+12);
  offset += images[i].length;
}
await writeFile(output('public/favicon.ico'), Buffer.concat([directory,...images]));
