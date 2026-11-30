<!-- antislop:start -->
# antislop

This project uses **antislop** — a filter for generic AI-generated UI, text and code. It is a filter, not a style guide: it removes slop and leaves direction to you.

Skills live in `.opencode/skills/` (v4.0.1):

| Skill | Use for |
| --- | --- |
| `antislop` | Core rules, tiers, Delivery Gate. Always applies. |
| `antislop-ui` | Layout, color, components, decoration, motion, performance |
| `antislop-copywriting` | Headlines, CTAs, tone, fake stats, wording |
| `antislop-human` | Contrast, keyboard, focus, states, accessibility |
| `antislop-layoutmobile` | Breakpoints, grids, overflow, tap targets |
| `antislop-code` | AI-slop comments — which to remove, which to keep |
| `antislop-pixel` | Reference screenshot → HTML/CSS, measured design specs |

Load the core `antislop` skill before any UI, copy or component work. Load a specialised skill only when the task touches its concern.

Worked in this repo that matters: this is a static HTML/Tailwind storefront (`public/`) with Vercel serverless APIs (`api/`), Indonesian-language UI, dark theme with `#d2bbff` primary.
<!-- antislop:end -->
