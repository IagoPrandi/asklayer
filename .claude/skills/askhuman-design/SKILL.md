---
name: askhuman-design
description: Maintain AskHuman's approved editorial visual design when creating or changing its specialist Mini App, local prototypes, or identity checkout. Apply the shared tokens, compact lists, ornamental borders and irregular fading without altering product or payment contracts.
---

# AskHuman visual consistency

Locate the AskHuman repository using `PRD.md` and `docs/mini-app-m1/`. Read the PRD first. Resolve all paths below from that repository root, even when this skill is installed in a personal skills directory. User feedback takes precedence over this baseline.

Use `docs/mini-app-m1/tokens.css` as the visual source of truth and `docs/mini-app-m1/README.md` for component behavior, provenance and limitations. Inspect affected screens in `prototype.js`; reuse styles before creating a variant. For reference-driven changes, open the relevant PNGs in `docs/design-references/`.

## Approved composition

- Home title is the private person's/representative's name. Below: company/organization, professional industry/specialty, response area on separate compact lines. Do not merge professional specialty with routing area or make registration data public.
- Navigation is Home, History, Settings. Earned is prominent and represents finalized payouts. No Balance tab or Pending earnings aggregate. Wallet details remain secondary in Settings.
- Settings uses ordinary sections and list rows. Avoid enclosing every group in a card. Keep essential labels, consent, network/sample markers, status and errors; omit generic slogans and duplicate captions.
- History/recent answers use semantic full-row buttons with a small question, two-line excerpt and date/status. Click or Enter opens the matching complete answer; preserve filters and delivery/payment state.

## Visual treatment

Preserve both theme palettes in the shared CSS: warm ivory, botanical green, wine and bronze; self-hosted Cormorant Garamond for headings/numerals and system sans for forms. Headings are 24–28/20/18 px, opening 26–30 px, Earned 44–52 px, history 13/12/11 px, fields 16 px. Keep compact spacing and targets at least 44 px.

Use the botanical fill for primary actions, Earned, selected choices and answer rows. Replace former plain boxed-button/panel lines with `assets/renaissance-frame.svg`: 6 px for buttons/options, 12 px for Earned, 9 px for answers. Keep textual actions, navigation and Settings rows simple. Reserve padding so artwork stays outside text, and use `pointer-events: none` on decorative layers. Retain visible keyboard focus and field outlines.

Fading is light, distributed and spatially random. Use `--wear-wash` for nine scattered paper patches at 10–19% strength and `--wear-mask`/`assets/wear-mask.svg` for fine organic noise on surviving ink. The SVG source is embedded as a CSS data image so masks work under file://; keep the embedded bytes synchronized when editing it and preserve CSP permission for data images only. Seed 37 keeps randomness stable during navigation and hover; avoid large opaque patches, directional fade bands or runtime flicker. Apply washes to background images and masks to ornamental pseudo-elements/images only. Never fade an entire button/panel or its text, values, status or focus. Keep the base contrast tint under the washes in both themes; hover must preserve the same wear.

References 01/07 inform acanthus and scroll borders, 06 informs floral colors/shapes, 02/08 inform initials and typography, and 05 supplies the local prototype pattern. Use original SVG interpretations for marked references; preserve their original pixels/watermarks. The original 05 bitmap is local-review material, not evidence of commercial licensing. Do not claim the prototype meets the production 300 KB/4G target.

## Verification and scope

After a visual change, use the documented official-container `verify.mjs` workflow and inspect affected screenshots in light/dark at mobile widths. Check overflow, long names, focus, contrast over worn fills, semantic actions and status/error states. If wear colors change, update contrast bounds to include the actual wash endpoints. The local prototype is fictional and has no real authentication, persistence, wallet or payment integration; M1 approval does not complete M2–M5.

Update the PRD, M1 README and WORKLOG when the baseline changes. Tick milestones only with user confirmation. This design skill does not authorize external publication, messages, deployments or transactions; use the current task's explicit authorization.
