# Aiming Cookie Landing Page · Brand Spec

Sources: `Aiming-cookie/DESIGN-cursor.md` (authority on brand character) + `docs/design-system.md` (token governance).
Below are the OKLch equivalents of the approved hex palette, for binding to the landing page `:root`.

## Primary Direction (Light · Warm-Paper Editorial Room)

| Token | OKLch | Corresponding brand hex | Role |
| --- | --- | --- | --- |
| `--bg` | `oklch(96.6% 0.006 85)` | `#f7f5f0` background | Page canvas |
| `--surface` | `oklch(99.2% 0.004 90)` | `#fffdf8` surface | Cards / raised surfaces |
| `--fg` | `oklch(23.5% 0.008 75)` | `#24211d` on-background | Primary text |
| `--muted` | `oklch(47.5% 0.013 80)` | `#625c54` on-surface-variant | Secondary text |
| `--border` | `oklch(82.5% 0.014 85)` | `#cec6bc` outline-variant | Thin hairlines |
| `--accent` | `oklch(53% 0.175 43)` | `#c83d00` primary | The only high-voltage action color |

## Alternative Direction (Dark · Dark Instrumentation Console)

| Token | OKLch | Corresponding brand hex |
| --- | --- | --- |
| `--bg` | `oklch(21% 0.004 80)` | `#141413` |
| `--surface` | `oklch(24.5% 0.005 80)` | `#1c1c1a` |
| `--fg` | `oklch(92.5% 0.005 90)` | `#eae8e3` |
| `--muted` | `oklch(68% 0.008 85)` | `#9e9a92` |
| `--border` | `oklch(33% 0.007 75)` | `#3a3833` |
| `--accent` | `oklch(72% 0.15 45)` | `#ff8a5c` |

## Typography

- Display: `Outfit, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', sans-serif`
- Body: `Inter, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', sans-serif`
- Mono / data: `JetBrains Mono, ui-monospace, 'SF Mono', Menlo, monospace`

(The brand source specifies Outfit/Inter/JetBrains Mono, which takes precedence over the skill seed's serif defaults.)

## Visual Language Rules (distilled from observations of DESIGN-cursor.md)

1. Warm neutral paper + thin hairline layering; depth comes from the surface ladder and hairlines, not decorative drop shadows.
2. Orange is the only high-voltage action / active-analysis signal and must stay scarce — at most two instances per screen (eyebrow + primary CTA is the default budget).
3. Editorial typography: display type at large scale with tightened letter spacing; data, numbering and annotations always use mono + tabular-nums.
4. Compact, mechanical-feeling corner radii (10–16px); avoid consumer-grade large pills.
5. Marketing surfaces may scale up layout and be more expressive, but information density and restraint carry over from the desktop product; no generic SaaS templates.

**In one sentence**: an editorial-grade precision instrument on warm paper — headlines speak plainly, mono annotations speak the truth, and orange strikes only when it should.
