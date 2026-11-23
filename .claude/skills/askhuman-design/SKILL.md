---
name: askhuman-design
description: Maintain AskHuman's editorial design across the public landings, account and portal pages, specialist Mini App, and identity checkout. Follow the shared typography and button contrast rules and the relevant surface tokens.
---

# AskHuman visual consistency

Resolve project paths from the active AskHuman checkout. Read the general implementation register and the relevant PRD before changing its design. User feedback takes precedence over this baseline.

## Button contrast

Use white (`#fff`) for labels and foreground icons on dark-filled buttons, including links styled as buttons. Keep the foreground white while the fill stays dark in hover, focus, pressed and disabled states. Pair each fill with a foreground in the same variant so light and transparent buttons retain dark text. Check the computed colors in the browser and use a fill that provides at least 4.5:1 contrast with white for enabled labels. The public landings use `src/expert-landing/landing.css`, and account and portal pages share `src/accounts/accounts.css`.

## Public landings

Use `src/expert-landing/landing.css` as the source of truth for typography on `/` and `/experts`. Both hero titles use `--landing-hero-title-size` (32–48 px) and both supporting text blocks use `--landing-hero-intro-size` (16–20 px at the default root size). Keep this scale shared across the two pages. Adjust line length and spacing for new copy using the shared scale. Retain the shared header, button hierarchy and mobile menu.

For hero changes, verify computed sizes on both pages at the same viewport widths. Run `scripts/verify-institutional-landing.mjs` and inspect the Portuguese and English layouts at mobile and desktop sizes.

## Portals (`/expert`, `/app`, `/admin`, sign-in)

Portal pages share `shell()` in `src/accounts/pages.ts` and `src/accounts/accounts.css`; reuse the landing components and tokens instead of drawing portal variants. The visual reference for the specialist portal is `docs/portal-especialista-v2/proposta.html`; user feedback of 22/11/2026 prevails over it.

- **Header:** the brand is the AH monogram followed by the AskHuman wordmark (`askhuman-monogram.svg` + `askhuman-wordmark.svg`), as in `landingHeader`. The language control is the landing's `languagePicker` (borderless select showing `PT ˅`), never two EN/PT links. Signed-in navigation sits in the same header row; the former second navigation bar is gone.
- **Footer:** every portal page ends with the landing footer pattern (full lockup, tagline, Privacy, Terms, support e-mail).
- **Specialist portal has two areas, Profile and Settings.** No overview page, no counters (invitations received, consultations answered) and no link to the agent area. Never repeat the sign-out or the portal language inside Settings.
- **Profile (`/expert`):** identity header (initials avatar, name, specialty/country) with the status chip and review state next to it, so registration status lives with the profile. One "Sobre você" panel groups every field: Identificação (name, specialty, organization, country), Contato (e-mail, LinkedIn), Privado (phone, education) and Experiência. Each field shows its visibility: a switch labelled "Visível ao agente", "Sempre visível" or "Privado". Contact is shared only with the name. A compact "Como o agente vê você" card mirrors the choices live (small caps label, name, one line of specialty/organization/country, contact, one privacy line). Save through a sticky bar that appears only when something changed.
- **Activation panel:** shown only while activation is incomplete (progress bar, done steps collapsed, the current step expanded). It disappears for good once complete; a later STOP on WhatsApp brings back only the affected step. Terms and free participation are one step that states what the agent will see.
- **Settings (`/expert/settings`):** ordinary sections and list rows, compact (about 8 px row padding, 13 px descriptions, 44 px controls): WhatsApp (linked number, receive invitations switch, conversation language), Account (sign-in e-mail), Security (deactivate account). No participation section and no attachment options until attachments exist.
- **Compact by default:** group related fields in one panel, align same-row fields by giving every field head the same 44 px height, and keep cards for content that is itself a card (the live preview). Targets stay at least 44 px.
- **Sources and preview:** the three brand SVGs are the landing's, referenced at `/experts/assets/` (the landing function serves them on the same origin; they are not copied to the portal build). `scripts/preview-portal-ui.ts` serves them and chooses the specialist state of `/expert` and `/expert/settings` with `?state=` (`ativo`, `novo`, `participacao`, `pausado`, `suspenso`, `stop`, `semvinculo`) and also serves `/sign-in` and `/consent`. The status chip reads Available only when the specialist is really eligible; otherwise Invitations paused, Activation pending or Suspended. The prototype `docs/portal-especialista-v2/proposta.html` keeps the Discard button and the "Salvar perfil" label that the product dropped (PRD-24, M24.5.1).

## Mini App and identity checkout

Use `docs/mini-app-m1/tokens.css` as the visual source of truth and `docs/mini-app-m1/README.md` for component behavior, provenance and limitations. Inspect affected screens in `prototype.js`; reuse styles before creating a variant. For reference-driven changes, open the relevant PNGs in `docs/design-references/`.

## Approved composition

- Home title is the private person's/representative's name. Below: company/organization, professional industry/specialty, response area on separate compact lines. Do not merge professional specialty with routing area or make registration data public.
- Navigation is Home, History, Settings. Earned is prominent and represents finalized payouts. No Balance tab or Pending earnings aggregate. Wallet details remain secondary in Settings.
- Settings uses ordinary sections and list rows. Avoid enclosing every group in a card. Keep essential labels, consent, network/sample markers, status and errors; omit generic slogans and duplicate captions.
- History/recent answers use semantic full-row buttons with a small question, two-line excerpt and date/status. Click or Enter opens the matching complete answer; preserve filters and delivery/payment state.

## Visual treatment

Preserve both theme palettes in the shared CSS: warm ivory, botanical green, wine and bronze; self-hosted Cormorant Garamond for headings/numerals and system sans for forms. Headings are 24–28/20/18 px, opening 26–30 px, Earned 44–52 px, history 13/12/11 px, fields 16 px. Keep compact spacing and targets at least 44 px.

Use the botanical fill for primary actions, Earned, selected choices and answer rows. Replace former plain boxed-button/panel lines with `assets/renaissance-frame.svg`: 6 px for buttons/options, 12 px for Earned, 9 px for answers. Keep textual actions, navigation and Settings rows simple. Reserve padding so artwork stays outside text, and use `pointer-events: none` on decorative layers. Retain visible keyboard focus and field outlines.

Fading is spatially uneven. Use `--wear-wash` and `--wear-mask` for irregular patches of surviving ink and worn artwork. Apply washes to background images and masks to ornamental pseudo-elements/images only. Never fade an entire button/panel or its text, values, status or focus. Keep the base contrast tint under the washes in both themes; hover must preserve the same wear.

References 01/07 inform acanthus and scroll borders, 06 informs floral colors/shapes, 02/08 inform initials and typography, and 05 supplies the local prototype pattern. Use original SVG interpretations for marked references; preserve their original pixels/watermarks. The original 05 bitmap is local-review material, not evidence of commercial licensing. Do not claim the prototype meets the production 300 KB/4G target.

## Mini App verification

After a visual change, use the documented official-container `verify.mjs` workflow and inspect affected screenshots in light/dark at mobile widths. Check overflow, long names, focus, contrast over worn fills, semantic actions and status/error states. If wear colors change, update contrast bounds to include the actual wash endpoints. The local prototype is fictional and has no real authentication, persistence, wallet or payment integration; M1 approval does not complete M2–M5.

## Project records

Update the corresponding PRD and WORKLOG when a baseline changes. For Mini App changes, update its M1 README as well. Tick milestones only with user confirmation. Publication, messages, deployments and transactions require authorization for the current task.
