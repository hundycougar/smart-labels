# TagMyBins Design Guide — Bright White + Clean Emerald

This guide defines the visual language, typography, color system, layout grammar, and interaction physics for TagMyBins across the web companion and marketing pages.

## 1. Visual Identity

Clean, bright, functional utility — crisp white canvas, high-contrast charcoal ink, restrained emerald accents, and zero decorative clutter. Inspired by Google AI Studio's clean white surfaces and Dieter Rams' functional clarity.

Core discipline (informed by Google AI Studio UI design guidance):
- Strip extra chips, badges, catalog numbers, and labels that serve no real purpose.
- Use real cohesive photography instead of vector blobs or placeholders.
- Rely on clean `1px` neutral borders, generous whitespace, and clear hierarchy instead of heavy shadows or loud gradients.

## 2. Typography

| Role | Font Family | Weights | Usage |
| --- | --- | --- | --- |
| Display & UI | `Plus Jakarta Sans` | 400, 500, 600, 700, 800 | Headlines, navigation, body prose, buttons, forms, tables |
| Technical / Spec | `IBM Plex Mono` | 500, 600 | Short label codes, Avery dimensions, metrics (`tabular-nums`) |

Rules:
- Headings use tight negative tracking (`-0.025em` to `-0.03em`) and crisp `700` weight.
- All numeric metrics, codes, counts, and prices apply `font-variant-numeric: tabular-nums`.
- Body prose stays around `52ch`–`62ch` max width for effortless reading.

## 3. Color System & Surfaces

| Token | Value | Purpose |
| --- | --- | --- |
| `--bg-paper` | `#ffffff` | Primary pure white canvas |
| `--bg-surface` | `#ffffff` | Elevated white card / table surface |
| `--bg-subtle` | `#f8fafc` | Soft neutral photo header, caption strip, blueprint stage |
| `--bg-muted` | `#f4f4f5` | Recessed chips, inactive segmented controls |
| `--border` | `#e4e4e7` | `1px` neutral hairline dividers & borders |
| `--border-strong` | `#d4d4d8` | Inputs, paper edges, prominent buttons |
| `--ink` | `#111827` | Primary charcoal ink, solid dark pill CTAs, QR matrix |
| `--ink-muted` | `#52525b` | Secondary copy, captions, metadata |
| `--accent` | `#15803d` | Clean forest emerald — active pins, primary highlights, focus rings |
| `--accent-dark` | `#166534` | Hover / active emerald state |
| `--accent-soft` | `#ecfdf5` | Soft emerald highlight tint |
| `--accent-border` | `#bbf7d0` | Subtle emerald border |

## 4. Layout & Component Grammar

- Pill-shaped (`999px`) primary hero CTAs for crisp modern contrast against rectangular (`8px–14px`) photo frames and inputs.
- Full-width `1px solid var(--border)` dividers separate landing sections cleanly.
- Real overhead and lifestyle photographs with clean interactive overlays and direct functional controls (interactive Label Bench).
- Spec rows and comparison tables instead of generic 6-card icon grids.

## 5. Interaction & Motion Rules

Grounded in `emil-design-eng` and `animate`:
- Never use `transition: all`. Always name exact properties (`transform`, `opacity`, `background-color`, `border-color`, `color`).
- Custom easing: `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`. Never use `ease-in` on UI.
- Press feedback: `transform: scale(0.97)` on `:active:not(:disabled)` (`140ms var(--ease-out)`).
- Gate hover effects behind `@media (hover: hover) and (pointer: fine)`.
- Respect `@media (prefers-reduced-motion: reduce)`.
