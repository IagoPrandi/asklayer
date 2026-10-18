// Trim only the marked edges of the original Athens band; crop the faint hero backdrop; resize the faint Jerome room; encode the corrected Jerome master.
// Usage: node scripts/prepare-landing-paintings.mjs <absolute Sharp module path>
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

if (!process.argv[2]) throw new Error('Pass an installed Sharp module path. See artwork/README.md.');
const { default: sharp } = await import(pathToFileURL(resolve(process.argv[2])).href);
const output = 'src/expert-landing/artwork';
const originals = `${output}/sources/originals`;
const evidence = 'output/painting-cutouts';
await mkdir(evidence, { recursive: true });
const specs = [
  { name: 'athens-band-trimmed', source: `${originals}/The_School_of_Athens_by_Raffaello_Sanzio_da_Urbino_in_Vatican.jpg`, view: [1600, 1109], bounds: [130, 625, 1350, 455], alpha: 'athens-band-trim-alpha.png', sizes: [640, 1280, 2560, 3840] },
];
const report = [];
for (const spec of specs) {
  const original = sharp(spec.source, { limitInputPixels: false });
  const meta = await original.metadata();
  const sx = meta.width / spec.view[0], sy = meta.height / spec.view[1];
  const [x, y, w, h] = spec.bounds;
  const left = Math.floor(x * sx), top = Math.floor(y * sy);
  const width = Math.min(meta.width, Math.ceil((x + w) * sx)) - left;
  const height = Math.min(meta.height, Math.ceil((y + h) * sy)) - top;
  const { data: source, info } = await original.extract({ left, top, width, height }).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.channels, 3);
  const alphaFile = `${output}/masks/${spec.alpha}`;
  const alpha = await sharp(alphaFile).resize(width, height, { fit: 'fill', kernel: 'cubic' }).toColourspace('b-w').raw().toBuffer();
  assert.equal(alpha.length, width * height);
  const rgba = Buffer.allocUnsafe(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = source[i * 3]; rgba[i * 4 + 1] = source[i * 3 + 1]; rgba[i * 4 + 2] = source[i * 3 + 2]; rgba[i * 4 + 3] = alpha[i];
  }
  const native = `${evidence}/${spec.name}-native.png`;
  await sharp(rgba, { raw: { width, height, channels: 4 }, limitInputPixels: false }).png().toFile(native);
  const decoded = await sharp(native, { limitInputPixels: false }).raw().toBuffer();
  let mismatchedRgbPixels = 0;
  for (let i = 0; i < width * height; i++) {
    if (decoded[i * 4] !== source[i * 3] || decoded[i * 4 + 1] !== source[i * 3 + 1] || decoded[i * 4 + 2] !== source[i * 3 + 2]) mismatchedRgbPixels++;
  }
  assert.equal(mismatchedRgbPixels, 0, `${spec.name}: native RGB must equal the original crop`);
  const deliveries = [];
  for (const size of spec.sizes) {
    assert(size <= width, `${spec.name}: upscaling is prohibited`);
    const file = `${spec.name}-${size}.webp`;
    const resized = sharp(rgba, { raw: { width, height, channels: 4 }, limitInputPixels: false }).resize({ width: size, kernel: 'lanczos3' });
    const result = await resized.webp({ lossless: true, effort: 6 }).toFile(`${output}/${file}`);
    deliveries.push({ file, width: result.width, height: result.height, bytes: result.size });
  }
  await sharp(native, { limitInputPixels: false }).resize({ width: spec.view[0] }).flatten({ background: '#faf7f0' }).png().toFile(`${evidence}/${spec.name}-review.png`);
  report.push({ name: spec.name, source: spec.source, method: 'Marked top/side/floor trim; continuous opaque interior', sourceSha256: createHash('sha256').update(await readFile(spec.source)).digest('hex'), alphaSha256: createHash('sha256').update(await readFile(alphaFile)).digest('hex'), crop: { left, top, width, height }, mismatchedRgbPixels, master: native, deliveries });
  console.log(`${spec.name}: native ${width}x${height}; marked-edge trim; ${mismatchedRgbPixels} changed RGB pixels`);
}
// Faint full Athens backdrop for the hero, background kept: cropped inside both pilasters and above the lower doorway/floor strip.
// The trimmed band is layered over it at the same source position (see landing.css .hero-art).
const hero = { name: 'athens-hero-backdrop', source: specs[0].source, view: [1600, 1109], columns: [154, 1450], bottom: 1015, sizes: [640, 1280, 2560], quality: 85 };
{
  const original = sharp(hero.source, { limitInputPixels: false });
  const meta = await original.metadata();
  const sx = meta.width / hero.view[0];
  const band = report[0].crop;
  const left = Math.round(hero.columns[0] * sx), width = Math.round(hero.columns[1] * sx) - left, height = Math.round(hero.bottom * meta.height / hero.view[1]);
  const { data, info } = await original.extract({ left, top: 0, width, height }).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const deliveries = [];
  for (const size of hero.sizes) {
    assert(size <= width, `${hero.name}: upscaling is prohibited`);
    const file = `${hero.name}-${size}.webp`;
    const result = await sharp(data, { raw: info, limitInputPixels: false }).resize({ width: size, kernel: 'lanczos3' }).webp({ quality: hero.quality, effort: 6 }).toFile(`${output}/${file}`);
    deliveries.push({ file, width: result.width, height: result.height, bytes: result.size });
  }
  const layout = { aspectRatio: `${width} / ${height}`, bandLeftPercent: +((band.left - left) / width * 100).toFixed(3), bandWidthPercent: +(band.width / width * 100).toFixed(3), bandTopPercent: +(band.top / height * 100).toFixed(3), visibleHeightOfWidthPercent: +((height - band.top) / width * 100).toFixed(3) };
  report.push({ name: hero.name, source: hero.source, method: `Full painting inside the pilasters, above the lower doorway/floor strip; lossy WebP q${hero.quality}`, crop: { left, top: 0, width, height }, layout, deliveries });
  console.log(`${hero.name}: crop ${width}x${height} at x=${left}; CSS ${JSON.stringify(layout)}`);
}
// Faint full Dürer engraving behind the Jerome illustration (landing.css .jerome-room): original pixels, resized only.
const room = { name: 'jerome-study-room', source: `${originals}/Albrecht_Dürer_-_St._Jerome_in_his_Study_-_1972.29_-_Cleveland_Museum_of_Art.tif`, sizes: [800, 1600], quality: 80 };
{
  const deliveries = [];
  for (const size of room.sizes) {
    const file = `${room.name}-${size}.webp`;
    const result = await sharp(room.source, { limitInputPixels: false }).removeAlpha().toColourspace('srgb').resize({ width: size, kernel: 'lanczos3' }).webp({ quality: room.quality, effort: 6 }).toFile(`${output}/${file}`);
    deliveries.push({ file, width: result.width, height: result.height, bytes: result.size });
  }
  report.push({ name: room.name, source: room.source, method: `Full original engraving, resized; lossy WebP q${room.quality}`, deliveries });
  console.log(`${room.name}: ${deliveries.map(d => `${d.width}x${d.height} ${d.bytes}`).join(', ')}`);
}
const jeromeMaster = `${output}/sources/jerome-study-corrected.png`;
const jeromeMetadata = await sharp(jeromeMaster).metadata();
const jeromeDeliveries = [];
for (const width of [400, 800, 1200]) {
  assert(width <= jeromeMetadata.width, 'Jerome upscaling is prohibited');
  const file = `jerome-study-corrected-${width}.webp`;
  const result = await sharp(jeromeMaster).resize({ width }).webp({ lossless: true, effort: 6 }).toFile(`${output}/${file}`);
  jeromeDeliveries.push({ file, width: result.width, height: result.height, bytes: result.size });
}
report.push({ name: 'jerome-study-corrected', method: 'Prior AI-assisted cutout with a localized extra-hand repair',
  master: jeromeMaster, masterSha256: createHash('sha256').update(await readFile(jeromeMaster)).digest('hex'), deliveries: jeromeDeliveries });
await writeFile(`${evidence}/verification.json`, JSON.stringify(report, null, 2) + '\n');
