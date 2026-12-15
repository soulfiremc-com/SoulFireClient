# Repository instructions

## Required Lefthook setup

- Use Lefthook as the default Git hook manager for this repository.
- Before other project work, install the dependencies needed by the hooks.
- From the repository root, run `bunx --no-install lefthook install`.
- Run `bunx --no-install lefthook validate` and `bunx --no-install lefthook check-install` successfully.
- Make sure that Git's effective hook directory contains executable Lefthook hooks, including every configured commit hook.
- If hooks are missing, outdated, disabled, or fail installation checks, refuse all other project work.
- While blocked, only perform the setup and diagnostics needed to install and verify the hooks.
- Never bypass hooks with `--no-verify`, `-n`, environment variables, or configuration changes.
- Let the hooks finish and fix failures before committing or pushing.

These instructions apply to coding agents working in this repository.

## Project Overview

SoulFireClient is a React/TypeScript frontend for the [SoulFire server](https://github.com/soulfiremc-com/SoulFire). It runs on the web and as a desktop app on Windows, macOS, and Linux through Electron.

## Build Commands

```bash
bun install                # Install dependencies
bun run dev                # Start Electron dev mode with Vite
bun run dev:web            # Start Vite dev server for web only
bun run build:web          # Build web bundle
bun run build:electron     # Build packaged Electron artifacts
bun run build:electron:dir # Build unpacked Electron app
bun run typecheck          # TypeScript type checking
bun run check              # Run Oxlint and check Oxfmt formatting
bun run test               # Run unit tests
bun run test:storybook     # Run Storybook component tests in headless Chromium
bun run fix                # Fix lint findings and format files
bun run generate-routes    # Regenerate TanStack Router route tree
```

## Architecture

### Tech Stack

- **Frontend**: React 19, TypeScript, Tailwind CSS 4
- **Desktop**: Electron
- **Routing**: TanStack Router (file-based in `src/routes/`)
- **State**: TanStack Store for editor and POV control state; Effect atoms (`@effect/atom-react`) for terminal logs and live streams; TanStack Query for server state
- **Effect control flow**: Oxlint checks throw statements, try blocks and Promise chains in both lint passes. Use typed failures for expected errors, Result for synchronous fallible calls and scoped resources for cleanup. Document unavoidable synchronous framework contracts at the specific line.
- **Effects in React**: Components run Effect actions through function atoms built with `appRuntime.fn` from `src/lib/atom-runtime.ts` and `useAtomSet`/`useAtomValue`. They do not call `Effect.runPromise`. `src/components/bot-view/bot-control-atoms.ts` is the reference example. For loading, success and error toasts around an action, use `withProgressToast` or `withMutationToast` from `src/lib/atom-toast.ts`. Actions that must run one at a time, like a mutation scope, use an operation scope from `src/lib/operation-scope.ts`. Bot state changes from the controls, bot pages and command palette share `botStateScope`. Account list changes share `instanceAccountsScope`, proxy list changes share `instanceProxiesScope`, and inventory and container actions use `botContainerScope`. Setting writes from settings pages, plugin switches and the bot settings dialog go through `settingWriteAtom` in `src/components/setting-atoms.ts`, which queues each setting in `settingScope`. The metadata editor loads entries through `metadataLoadAtom` as its query function and saves changes through `metadataChangeAtom` in `src/components/metadata-atoms.ts`.
- **API**: gRPC-Web via Connect RPC using generated bindings in `src/generated/`
- **UI**: shadcn/ui components, Radix primitives, Lucide icons

### Key Directories

- `electron/` - Electron main, preload, native integration, tray, and updater code
- `src/routes/` - File-based routing. `_dashboard.tsx` is authenticated layout, `_dashboard/user/` for admin pages, `_dashboard/instance/$instance/` for instance-scoped pages
- `src/components/script-editor/` - Visual node-based script editor built on React Flow
- `src/lib/web-rpc.ts` - gRPC transport setup and auth token management
- `src/lib/script-service.ts` - Query options and proto↔JS conversion utilities
- `src/stores/` - TanStack Store sessions for the script editor and POV controls, and the terminal log atoms
- `scripts/generate-legacy-updater-assets.ts` - Legacy updater bridge for already-installed Tauri clients

### Storybook tests

- `bun run test:storybook` sets `VITEST_CHROMIUM_GC_DISK_THRESHOLD_GB=1024`. It makes Vitest reclaim the heaps of removed story iframes between files, as CI does (https://github.com/vitest-dev/vitest/pull/10912). Set it yourself if you call `vitest` directly.
- Storybook replaces `@/lib/posthog` with `src/stories-support/posthog.ts`. Its client never starts, so stories send no analytics and fetch no feature flags, even with the PostHog values from `.env`. Stories that test the PostHog SDK create their own client with an `.invalid` host, as `CookieConsentBanner.stories.tsx` does.

### Import Alias

Use `@/*` to import from `src/` (e.g., `import { Button } from '@/components/ui/button'`)

### Linting

- Oxlint checks JavaScript and TypeScript. Oxfmt formats the project.
- `@shadcn/lint` enforces unknown classes, raw colors, arbitrary values, component restyling, static classes, and inline styles as errors.
- Arbitrary layout values are allowed. Component restyling uses per-component contracts that list the exact classes in use. Contracts reject arbitrary variants and the important modifier.
- Inline styles may only set CSS custom properties. The POV player toaster and the vendored hidden input keep file-specific exemptions.
- `better-tailwindcss/no-restricted-classes` rejects the important modifier everywhere, including `src/components/ui/`.
- React Flow CSS loads in the `components` layer through `src/components/script-editor/react-flow.css`, so utilities override it without `!`.
- All six shadcn rules are off in `src/components/ui/`.
- Oxlint's other checks still run in `src/components/ui/`.
- Oxfmt leaves `src/components/ui/` unchanged.
- Lefthook runs Oxlint and Oxfmt on staged files before commits.
- Generated protocol bindings and the route tree are ignored by Oxlint.

### UI lint policy

- Prefer component variants and props over `className` restyles. If many call sites need the same restyle, add a variant in `src/components/ui/` instead of widening a `shadcn/no-restyle` contract.
- Do not use arbitrary variants (`[&_svg]:size-4`, `[&>span]:hidden`) on components or the important modifier (`gap-0!`). They fight the component's own styles and break when the component changes.
- Use theme tokens from `src/App.css` instead of raw or arbitrary values. Add a token when a value repeats.
- Pass dynamic values as CSS custom properties and read them with classes such as `w-(--bar-width)`. Do not set other properties in `style`.
- Every lint exception, such as a per-file override or a contract entry, needs a comment with the reason.
- `scripts/ui-lint-ratchet.test.ts` counts these exceptions. The counts may only go down. When you remove an exception, lower its baseline in that test.
- The same test counts arbitrary values and raw palette colors inside CSS `@apply`, which the lint rules cannot see.

### Proto Generation

SoulFire owns the protocol definitions. `buf.gen.yaml` pins their source to a full server commit hash.
Run `bun run protocol:generate` after changing that pin. Commit the generated files in `src/generated/` with the pin.
Do not edit generated files by hand. CI regenerates them and checks for differences.
Normal builds use the checked-in bindings and do not need an SDK release.
Conversion utilities in `src/lib/script-service.ts` may need updates after protocol changes.

### Demo Mode

The app supports a demo mode (no server connection) using fallback data from `src/demo-data.ts`. `isDemo()` in `src/lib/utils.tsx` reports whether demo mode is on. In demo mode, `createTransport()` in `src/lib/web-rpc.ts` returns `null`, and so does `use(TransportContext)` in components. Treat a `null` transport as demo mode: return demo data for reads, and do not report a write as saved.

## React conventions

- Use PascalCase for React component names. Match the existing component filename convention.
- Use kebab-case for new hook and utility filenames, unless this repository documents another convention.
- Use stable domain identities as React keys. Do not use array indexes as keys.
- Use an existing `generateN` helper or stable placeholder IDs for fixed skeleton slots.
- Keep page structure, headings, navigation, labels, and independent content mounted while data loads.
- Show skeletons only for unresolved values, rows, and permission-dependent actions. Do not block a page on its slowest query.

## Tailwind spacing

- Use `gap-*` utilities for spacing between elements. Do not use `space-*` utilities.

## shadcn/ui

- For shadcn/ui work, use the `shadcn` skill and component documentation.
- Compose existing shadcn/ui components before writing custom primitives. Use `Field`, `InputGroup`, and `Item` where appropriate.

## Design skills

- For visual design work, use `frontend-design`.

## Branding and product language

Before naming features or changing user-facing text and visuals, read the [SoulFire brand guidance](https://github.com/soulfiremc-com/brand).
Use its terminology, naming, writing, and visual identity guides.
Keep proposed renames separate from accepted guidance.
Preserve public identifiers until the owning repository approves a migration.

## Validation

Use Effect v4 Schema for validation. Pass form schemas through `toFormSchema` to preserve localized messages and field paths. Generic validation messages live in the `validation` translation namespace; custom field messages stay in their existing namespaces. Keep schema transformations explicit when submitting decoded values.
