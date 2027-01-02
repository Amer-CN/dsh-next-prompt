# Product

<!-- impeccable:product-schema 1 -->

## Platform
web

## Stack
Delegated by user. Rust/WASM pure policy and native DSH static Cordis/React slots.

## Users
The DSH user who wants less repetitive typing after an assistant finishes a turn.

## Product Purpose
Offer a small, editable next-message suggestion in an empty composer. Never send or execute it.

## Operating Context
DSH desktop and desktop browser, inherited light/dark theme, existing keyboard editor and menus.

## Capabilities and Constraints
Tab fills the draft only, Escape dismisses, typing wins. Enabling the plugin activates predictions only behind the existing permission, live-completion, exact-route, reasoning-off and empty-composer gates. No daily request cap; local read-only diagnostics cover the recent 30 UTC days without saving text or identifiers. No global keyboard capture or composer replacement.

## Evidence on Hand
Approved 0.1.8 design, installed DSH 0.4.1-alpha.2 runtime contracts and isolated Chromium fixtures. No measured prediction accuracy, visible Plugin Manager page acceptance or real-model smoke test.

## Product Principles
- Preserve user control and host behavior.
- Remain silent when intent, permission, emptiness or compatibility is uncertain.
- Keep private text out of storage and diagnostics.

## Open Decisions
Technical and visual details are delegated explicitly by the user; no new branding or standalone page is requested.
