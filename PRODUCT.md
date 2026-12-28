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
Tab fills the draft only, Escape dismisses, typing wins. Default off. Bounded same-provider model call only after permission and live completion. See docs/design.md for limits. No global keyboard capture or composer replacement.

## Evidence on Hand
Original approved product brief, installed DSH 0.4.0-rc.1 source contracts, isolated Chromium fixtures. No measured prediction accuracy or real-model smoke test.

## Product Principles
- Preserve user control and host behavior.
- Remain silent when intent, permission, emptiness or compatibility is uncertain.
- Keep private text out of storage and diagnostics.

## Open Decisions
Technical and visual details are delegated explicitly by the user; no new branding or standalone page is requested.
