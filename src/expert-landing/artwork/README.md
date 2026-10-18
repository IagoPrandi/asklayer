# Landing painting assets

## Current assets

| Asset | Source and preparation | Placement |
| --- | --- | --- |
| `athens-band-trimmed-{640,1280,2560,3840}.webp` | Original painting with only the user's marked top/side/floor areas removed; continuous painted interior; lossless WebP | Opaque figure layer at the base of the hero, over the backdrop at its source position |
| `athens-hero-backdrop-{640,1280,2560}.webp` | Full original painting with its background, cropped at x=154–1450, y=0–1015 in the 1600 × 1109 inspection space (16290 × 12755 at x=1936), excluding both pilasters and half of the lower doorway/floor/cornice strip; Lanczos3 resize, lossy WebP q85 | Faint hero backdrop under the Athens band (test) |
| `jerome-study-room-{800,1600}.webp` | Full original Dürer engraving from the original TIF, resized only (Lanczos3), lossy WebP q80 (0.25/1.28 MB) | Faint room behind the Jerome illustration, aligned by the table frame |
| `jerome-study-corrected-{400,800,1200}.webp` | Previous AI-assisted illustration preferred by the user, with only the extra-hand area repaired; lossless WebP | Scholar and table beside pre-registration |
| `scholar-globe-{400,800}.avif` | Earlier AI-assisted cutout from `0000405650_OG.JPG`, retained at the user's explicit request | Not used: removed from the page at the user's request on 2026-10-18 and no longer routed; the file is kept unchanged |

The source JPG/TIF files remain unchanged. The arch was removed at the user's request and has no public route. The user requested a continuous Athens strip, then marked only its unwanted outer structures, upper background and lower floor in red. The current asset preserves the same 1350:455 composition footprint and source region. The painted interior remains opaque and connected; there is no full person-by-person extraction. The heads and outstretched arms above the red upper line remain visible. The former whole-scene silhouette and untrimmed band files were removed. The user also preferred the earlier Jerome illustration with a localized extra-hand repair.

## Original files

The unmodified originals live in `sources/originals/`: `The_School_of_Athens_by_Raffaello_Sanzio_da_Urbino_in_Vatican.jpg` (271 MB), `Albrecht_Dürer_-_St._Jerome_in_his_Study_-_1972.29_-_Cleveland_Museum_of_Art.tif` (133 MB) and `0000405650_OG.JPG` (0.2 MB). The folder is excluded from Git, Vercel and Docker uploads because two files exceed GitHub's 100 MB limit and none is served. A fresh checkout must place the same files there before running the generator.

## Original pixels and local repair

The Athens band does not use image generation, inpainting, enhancement, sharpening or recoloring. Its native-resolution PNG master copies the decoded original sRGB crop without modification and adds a separate alpha channel only for the marked boundary edits. The script compares every RGB pixel in the decoded master against the corresponding original crop and throws on any mismatch. The crop is x=130, y=625, width=1350, height=455 in the 1600 × 1109 inspection coordinate space, mapped to the original 20111 × 13936 JPEG.

`masks/athens-band-trim-alpha.png` is the 2700 × 910 crop-aligned grayscale mask. Above the marked upper line it follows the protected original heads/arms, with a small hair/finger margin. Below that line the center stays fully opaque, including the gaps, architecture and steps between the people. The real doorway/frame at lower left and the outer right structure are removed; floor below the lower line is removed while preserving figure pixels extending below it. The boundary mapping and foreground/background checks are recorded in `output/painting-cutouts/athens-marked-mask-checks.json`. This is selective outer trimming, not the rejected isolated-group mask.

`sources/jerome-study-corrected.png` is the 1214 × 1295 Jerome master. Its base is the earlier built-in image edit `exec-28ecdbd4-c388-43d8-b8db-34b19c24e1fa.png`. The built-in `image_gen` tool was used again in precise-object-edit mode: remove only the small extra hand above the bookstand's left edge, keep the writing hand below and the resting hand at the right edge, and preserve the figure, halo, engraved texture, table and transparent silhouette. Only the corrected RGB patch at x=610..732, y=397..453 was transferred back to the previous master, with feathered edges. All RGBA pixels outside that rectangle and the entire original alpha channel remain identical to the earlier illustration. `output/painting-cutouts/jerome-local-repair.json` records the edit and zero changed pixels outside the patch. This is an AI-assisted illustration with a local repair, not a pixel-exact crop of Dürer's engraving.

The responsive images are resized from their respective masters using Lanczos3 and encoded as lossless WebP. Resampling necessarily reduces detail at smaller sizes; no subsequent lossy codec is applied. Athens includes 2560/3840 variants for high-density screens and browser zoom. Jerome has a 1200 variant. Masters are not downloaded by the website.

The globe scholar remains the earlier AI-assisted asset; its details are not asserted to be pixel-exact. No changes to that asset were requested after the user narrowed the correction scope.

## Reproduce and verify

Install transient image tooling outside tracked dependencies:

```powershell
npm install --prefix output/painting-tools --no-save --no-package-lock sharp
node scripts/prepare-landing-paintings.mjs ./output/painting-tools/node_modules/sharp/dist/index.mjs
```

Pass the actual module entry path for the installed Sharp version. A missing tool, mask or master is an error; no alternate image source is substituted. The script uses the original Athens and Jerome files in `sources/originals/`, the committed boundary mask and the committed corrected Jerome master. It writes responsive assets and `output/painting-cutouts/verification.json` with source/mask/master hashes, crop coordinates, delivery dimensions and byte counts, and Athens RGB mismatch counts. The large native Athens band master stays in ignored `output/` rather than the public bundle. Historical silhouette/Jerome evidence in `output/` does not describe the current band.

Images have reserved dimensions, responsive sources, empty alternative text and no pointer events. Later scholars load lazily. Assets use exact same-origin allowlisted routes with `image/webp` or `image/avif`, preserving the self-only image CSP. The hero backdrop is shown only at 7% opacity, so it uses lossy WebP q85 (0.09–1.10 MB) instead of lossless. Its RGB is not altered beyond resizing and encoding; the opacity and fades are CSS masks, not baked into the file. The script prints the backdrop/band CSS geometry used in `landing.css`. The larger lossless images prioritize the user's fidelity correction; earlier 300 KB initial-transfer measurements do not apply to this version.
