# TagMyBins Design Guide — Tactile Print Utility

This guide defines the visual language, typography, color system, layout grammar, and interaction physics for TagMyBins across the web companion and marketing pages.

## 1. Visual Identity

TagMyBins is a physical-to-digital utility for organizing garages, basements, moving boxes, and home inventories. Its interface should feel like a well-crafted **stationery manual and print catalog** — influenced by Field Notes, Braun/Dieter Rams hardware guides, and Swiss editorial grids — rather than a glossy SaaS template.

What we intentionally avoid:
- Generic 3-column grids of icons inside rounded pastel squares.
- Cartoon vector blobs pretending to be photography.
- Excessive rounded cards (`14px+`), heavy drop shadows, or stacked pill badges.
- Dark neon "Ready to get started?" closing banners.
- Overused all-caps pipe-separated eyebrows above every section.

## 2. Typography

| Role | Font Family | Weights | Usage |
| --- | --- | --- | --- |
| Display / Editorial | `Newsreader` (optical serif) | 400, 500, 600, italic 400 | Hero headlines, section titles, quiet italic emphasis |
| UI & Body | `Plus Jakarta Sans` | 400, 500, 600, 700 | Navigation, body prose, buttons, table labels, forms |
| Technical / Spec | `IBM Plex Mono` | 500, 600 | Short label codes, Avery dimensions, figure captions, prices (`tabular-nums`) |

Rules:
- Display serif headings use tight tracking (`-0.025em` to `-0.03em`) and relaxed weight (`500`, never shouty `800`).
- All numeric metrics, codes, counts, and prices apply `font-variant-numeric: tabular-nums`.
- Body prose stays around `58ch`–`68ch` max width for effortless reading.

## 3. Color System & Surfaces

| Token | Value | Purpose |
| --- | --- | --- |
| `--bg-paper` | `#f4f0e8` | Primary archival paper canvas |
| `--bg-surface` | `#fbf9f5` | Elevated warm-white sheet / table surface |
| `--bg-muted` | `#e8e2d7` | Subtle recessed wells, code chips, inactive tabs |
| `--border` | `#d6cfc2` | `1px` architectural hairline dividers & frames |
| `--border-strong` | `#b8afa0` | Form inputs, paper sheet edges, active controls |
| `--ink` | `#171614` | Primary text, dark buttons, QR ink |
| `--ink-muted` | `#5c574e` | Secondary prose, captions, metadata |
| `--accent` | `#bf4b26` | Burnt terracotta — primary actions, active photo pin |
| `--accent-dark` | `#99391b` | Hover / active terracotta state |
| `--teal` | `#245561` | Muted slate teal — status indicators, citation accents |

Surface rules:
- Prefer **`1px solid var(--border)` hairline rules** over soft shadows. Reserve subtle shadows solely for real paper previews floating over the blueprint stage.
- Keep corner radii disciplined and crisp: `--radius-sm: 4px`, `--radius-md: 6px`, `--radius-lg: 8px`.

## 4. Layout Grammar

- **Full-width horizontal hairline dividers** (`border-top: 1px solid var(--border)`) separate major editorial chapters cleanly.
- **Real photography with purposeful overlays**: The hero bin photo uses real overhead photography with exact clickable pin coordinates bound to an attached 4-row ledger strip.
- **Tactile interactive utility**: The Avery / thermal label bench lets visitors type a real prefix and switch physical label formats before signing up.
- **Spec tables & hairline lists**: Replace icon bento boxes and bubbly pricing cards with crisp Swiss spec rows and comparison tables.

## 5. Interaction & Motion Rules

Grounded in `emil-design-eng` and `animate`:
- **Never use `transition: all`**. Explicitly list `transform`, `opacity`, `background-color`, `border-color`, or `color`.
- **Custom easing**: `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` for UI feedback/entrances; `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)` for on-screen movement. Never use `ease-in` on UI.
- **Tactile press feedback**: All buttons and clickable pin dots apply `transform: scale(0.97)` on `:active:not(:disabled)` (`140ms var(--ease-out)`).
- **Duration discipline**: Routine UI transitions stay between `120ms` and `220ms`.
- **Pointer gating**: Gate `:hover` transforms and color shifts inside `@media (hover: hover) and (pointer: fine)` so touch devices never suffer sticky tap hovers.
- **Reduced motion**: Respect `@media (prefers-reduced-motion: reduce)` by removing transform-based transitions/animations while keeping gentle opacity/color feedback.
