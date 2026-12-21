---
name: "ifcoin"
description: "Sleek, minimalist, high-density personal accounting design system with crisp 1px borders, light mode default with dark mode toggle, emerald positive balances, and rose deficits."
---

## Overview

ifcoin is a high-density personal and shared accounting workspace designed for financial clarity and rapid keyboard-driven entry. Inspired by shadcn/ui precision, it pairs a clean light surface (with a full zinc-neutral dark mode counterpart) against crisp 1px structural borders, strict tabular numerals, emerald green for positive balances, and rose red for deficits.

## Colors

The palette anchors on deep zinc neutrals and a clean emerald primary, paired with rose-red deficit states and amber reconciliation warnings. Surfaces step subtly without heavy shadows; semantic colors are reserved strictly for financial polarity and reconciliation status.

- **Primary (Emerald):** Positive balances, reconciled states, primary actions, and goal progress.
- **Error / Deficit (Rose):** Credit card debt, negative balances, and unreconciled ledger differences.
- **Neutral (Zinc):** Crisp 1px borders (`outline-variant`), recessed sidebar/header chrome (`surface-container-low`), and elevated cards (`surface-container`).

```yaml
colors:
  light:
    primary: "#006948"
    on-primary: "#FFFFFF"
    primary-container: "#D1FAE5"
    on-primary-container: "#065F46"
    secondary: "#3E6753"
    on-secondary: "#FFFFFF"
    secondary-container: "#C0EDD3"
    on-secondary-container: "#446D58"
    tertiary: "#9B3E3B"
    on-tertiary: "#FFFFFF"
    tertiary-container: "#FFE4E6"
    on-tertiary-container: "#9F1239"
    error: "#BE123C"
    on-error: "#FFFFFF"
    error-container: "#FFE4E6"
    on-error-container: "#9F1239"
    warning: "#B45309"
    on-warning: "#FFFFFF"
    warning-container: "#FEF3C7"
    on-warning-container: "#92400E"
    background: "#FAFAFA"
    on-background: "#09090B"
    surface: "#FFFFFF"
    surface-dim: "#F4F4F5"
    surface-bright: "#FFFFFF"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#F4F4F5"
    surface-container: "#FFFFFF"
    surface-container-high: "#E4E4E7"
    surface-container-highest: "#D4D4D8"
    on-surface: "#09090B"
    surface-variant: "#F4F4F5"
    on-surface-variant: "#52525B"
    outline: "#71717A"
    outline-variant: "#E4E4E7"
  dark:
    primary: "#34D399"
    on-primary: "#022C22"
    primary-container: "#064E3B"
    on-primary-container: "#6EE7B7"
    secondary: "#A4D0B8"
    on-secondary: "#0C3726"
    secondary-container: "#28513E"
    on-secondary-container: "#97C2AA"
    tertiary: "#FB7185"
    on-tertiary: "#4C0519"
    tertiary-container: "#4C0519"
    on-tertiary-container: "#FDA4AF"
    error: "#FB7185"
    on-error: "#4C0519"
    error-container: "#4C0519"
    on-error-container: "#FDA4AF"
    warning: "#FBBF24"
    on-warning: "#451A03"
    warning-container: "#451A03"
    on-warning-container: "#FCD34D"
    background: "#09090B"
    on-background: "#FAFAFA"
    surface: "#09090B"
    surface-dim: "#09090B"
    surface-bright: "#27272A"
    surface-container-lowest: "#09090B"
    surface-container-low: "#111114"
    surface-container: "#18181B"
    surface-container-high: "#27272A"
    surface-container-highest: "#3F3F46"
    on-surface: "#FAFAFA"
    surface-variant: "#27272A"
    on-surface-variant: "#A1A1AA"
    outline: "#71717A"
    outline-variant: "#27272A"
```

## Typography

**Alata** provides crisp geometric clarity for page titles and primary KPI figures. **Instrument Sans** handles dense navigation, table rows, and labels with high legibility at small sizes. **Spline Sans Mono** renders keyboard shortcuts (`⌘K`), installment ratios (`2/3`), and ledger tags (`@cartao`, `#supermercado`). Every currency figure and numeric metric uses `tabular-nums`.

```yaml
typography:
  display-lg:
    fontFamily: "Alata"
    fontSize: 36px
    fontWeight: 400
    lineHeight: 40px
    letterSpacing: -0.5px
  display-lg-mobile:
    fontFamily: "Alata"
    fontSize: 28px
    fontWeight: 400
    lineHeight: 34px
    letterSpacing: -0.25px
  headline-lg:
    fontFamily: "Alata"
    fontSize: 24px
    fontWeight: 400
    lineHeight: 30px
    letterSpacing: -0.3px
  headline-md:
    fontFamily: "Alata"
    fontSize: 20px
    fontWeight: 400
    lineHeight: 26px
    letterSpacing: -0.2px
  headline-sm:
    fontFamily: "Instrument Sans"
    fontSize: 15px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: -0.1px
  title-md:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0px
  body-md:
    fontFamily: "Instrument Sans"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Instrument Sans"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0px
  label-md:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: "Instrument Sans"
    fontSize: 11px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0.2px
  mono-sm:
    fontFamily: "Spline Sans Mono"
    fontSize: 11px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0px
```

## Layout & Spacing

Desktop-first high-density application shell: a fixed `240px` left sidebar (`surface-container-low`) separated by a 1px right border, paired with a sticky `56px` top header bar and a fluid main workspace (`max-w-7xl`). A `4px` base grid keeps cards, KPI rows, and ledger lists compact and scannable without crowding.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 24px
  page-margin: 24px
```

## Elevation & Depth

Flat, crisp 1px borders (`outline-variant`) define all card boundaries, table rows, and navigation dividers in the style of shadcn/ui. Elevation relies on subtle tonal surface steps (`surface` -> `surface-container-low` -> `surface-container`) rather than heavy drop shadows. Only floating popovers (workspace switcher menu, command palette dropdown) use a subtle `shadow-lg` with a 1px `outline-variant` border.

## Shapes

Sharp, disciplined corner radii keep the interface feeling like a precision financial instrument rather than a consumer toy.

```yaml
rounded:
  sm: 4px
  DEFAULT: 6px
  md: 8px
  lg: 10px
  xl: 12px
  full: 9999px
```

## Motion & Micro-interaction

State transitions are immediate and mechanical (100ms–150ms) with zero decorative looping. Hovering rows, toggling dark/light mode, or opening the workspace switcher responds crisply on `color`, `opacity`, and `transform`.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 180ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 120ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

Copy is direct, concise, and bilingual-friendly (English UI chrome with Brazilian Portuguese account names, categories, and `R$ 12.450,00` currency formatting). Always use Brazilian Real formatting with period thousands separators and comma decimals (`R$ 50.000,00`). Every numeric figure uses `tabular-nums`.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Typography** → `@components/typography.html` — `typography-display`, `typography-body`, `typography-label`
