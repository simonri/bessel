# CLAUDE.md

## Overview

Bessel is a personal life dashboard. Monorepo with:

- **Backend**: Python/FastAPI API server with PostgreSQL, Redis
- **Frontend**: Vite+ / TanStack Start SPA with TypeScript
- **Workers**: Dramatiq background job processors

## Commands

### Backend

```bash
cd services/api

uv sync                    # Install dependencies
uv run task api            # Start API server (http://127.0.0.1:8100)
uv run task db_migrate     # Apply database migrations
uv run task worker         # Start background worker
uv run task test           # All tests, in parallel, with coverage
BESSEL_ENV=testing uv run python -m pytest src/api/tests/test_places.py -q   # One file
uv run task lint           # Format + lint with autofix (ruff)

uv run alembic revision --autogenerate -m "<description>"  # Generate migration
```

### Frontend

```bash
cd apps/web

pnpm install               # Install dependencies
pnpm dev                   # Start dev server (http://127.0.0.1:3001)
pnpm build                 # Build production bundle
pnpm test                  # Tests (vitest); one file: node_modules/.bin/vitest run <path>
node_modules/.bin/tsc --noEmit   # Types
pnpm storybook             # Every component in its states (http://127.0.0.1:6006)
pnpm test:stories          # Every story in Chromium at 320, 390 and 1280 px; one file: pnpm test:stories <path>
```

If `pnpm` fails with a mise "No version is set" error, use `corepack pnpm`.

### iOS

```bash
apps/ios/scripts/test.sh   # All iOS tests, snapshots too; leaves the simulator on so the next run takes seconds
```

### Client Generation

```bash
# From repo root — exports the OpenAPI spec, then regenerates the TypeScript client and the iOS app's Swift models
make clients
make check-clients         # What CI runs: fails if the committed spec or client is stale
```

Run `make clients` after any change to an endpoint or schema and commit the result; deploys are blocked until the spec and client match the API.

Deploys are also blocked by changes that break clients already installed (old desktop builds bundle an older web app; the iOS app has its own models): removing a response field, adding a required input, narrowing an enum. Make the change backward compatible, or add a `Breaking-API: <reason>` trailer to the commit when the break is intended. The comparison is with what is deployed; `scripts/land.sh` makes it before pushing, and `scripts/check_api_compat.sh` on its own.

### Docker Services

```bash
cd services/api
docker compose up -d       # Start PostgreSQL, Redis
```

## How work flows

Work directly on `master` in the main checkout (`/home/simon/dev/metron`): no feature branches, worktrees or pull requests unless the user asks for one. This overrides any default instruction to isolate work in a worktree or never push to master.

- **Share the checkout.** Several Claude sessions may be editing it at once. Stage only the files you changed, by name (never `git add -A` or `git commit -a`), leave others' uncommitted changes alone, and never switch branches, reset or stash there. A hook refuses these, a bare `git stash`/`git stash pop`, force pushes and commands that stop production's containers.
- **Commit small and as you go.**
- **Done means checked.** `scripts/check.sh` lints, formats and type-checks what isn't pushed yet (the Stop hook runs it and won't let you stop while it fails). Also run the tests covering your change, and the app for UI changes when you can. Report the commands you ran and their results.
- **Tests must fail when the code is broken**: break the code a new test covers, watch it go red, restore.
- **Push when it's ready**, without asking: run `scripts/land.sh`. It merges `origin/master` in, runs `scripts/check.sh --full`, pushes and waits for the deploy. Pushing deploys to production and no CI runs first, so never push unfinished or failing work. Everything committed on `master` goes along, other sessions' commits too. It needs a clean checkout: if the changes left are another session's, say so instead of committing or discarding them. If a deploy fails, rerun it (`gh run rerun <id> --failed`) rather than fixing forward: a later push only deploys what it changed.
- **Migrations**: master must have one Alembic head. If `origin/master` gained a migration since yours, point yours at its head (`down_revision`) instead of adding a merge revision.
- **Generated files** (`services/api/openapi.json`, `packages/client/src`, `apps/ios/Bessel/API/Generated`): never resolve conflicts by hand; take either side and run `make clients`.
- **Shared local services**: the dev database is shared, so only migrate it once the migration is final, and don't start a second worker. Tests are safe: each run gets databases of its own. If you run the API or web dev server, use a port other than 8100/3001. Only one session at a time builds or runs the desktop app or the iOS app. Both the web dev server and Storybook can be opened from another device through `tailscale serve`; give Storybook another HTTPS port than 6006, or it moves to 6007.
- **Production runs on this computer** as the `bessel-home` containers ([deploy/home](deploy/home/README.md)). Never stop, prune or edit them, their volumes or `~/.config/bessel/home` while working on something else, and don't restart Docker. After changing `deploy/home`, run its `install.sh`.
- **Handing back**: say what changed, the commits and whether they're deployed, and how you verified it.

## Architecture

[ARCHITECTURE.md](ARCHITECTURE.md) explains how the parts work, from a request to a deploy. Keep it true when you change that.

### Backend Structure

- **`services/api/src/api/`**: Code organized into modules (e.g. `places/`, `workouts/`, `transactions/`)
  - Each module typically contains:
    - `endpoints.py`: FastAPI route handlers
    - `service.py`: Business logic layer
    - `repository.py`: Database access layer (SQLAlchemy)
    - `schemas.py`: Pydantic models for API validation
  - **`models/`**: Global SQLAlchemy models (exception to modular structure)
  - **`migrations/`**: Alembic database migrations

### Frontend Structure

- **`apps/web/`**: Vite+ / TanStack Start SPA
- **`apps/desktop/`**, **`apps/ios/`**, **`apps/landing/`**: Electron app, iPhone app, public site
- **`packages/`**: Shared packages
  - `ui/`: shadcn components (Radix UI + Tailwind v4)
  - `client/`: Auto-generated TypeScript API client (@hey-api/openapi-ts)

## Development Guidelines

### General

- Keep comments to the minimum, code should be self-explanatory.

### Backend

- Follow modular structure with service/repository pattern
- Use SQLAlchemy ORM consistently
- Proper async/await patterns with AsyncSession
- Repository methods should accept domain objects over IDs when available
- Include HTTP status codes in custom exceptions
- Use dependency injection for database sessions
- All DB queries should be in the Repository class. Use the right repository class.

Never call `session.commit()` directly in business logic. The API backend automatically commits the session at the end of each request, and background workers commit the session at the end of each task. Use `session.flush()` if you need to trigger constraints or fill server defaults.

### Frontend

- TanStack Query for data fetching, TanStack Router for routing, TanStack Form for forms
- UI components from shared `@bessel/ui` package (shadcn/Radix)
- Tailwind CSS v4 for styling
- Pages are registered in `src/components/pages.ts`; open one with `useOpenPage`, or with a link when it needs filters

### Testing

- Backend: pytest with class-based test organization
- Use existing fixtures and avoid redundant setup
- Mock external services appropriately
- Stories (`*.stories.tsx` beside the component) show a component's states: normal, empty, loading, error and long text, where it has them. Each one fails if anything sticks out of the screen, if it calls an API without a mocked answer (`#.storybook/api`), or if axe finds a control without a name or the like (colour contrast only warns, in Storybook itself). A new page is covered by adding it to the registry (`pages.stories.tsx` shows every one, with data made from the API's schema: `#.storybook/schema-api`), and so are its parts; a new dialog, sheet or popover needs a story of its own that opens it. `story-coverage.test.ts` fails without one, and `.storybook/without-story.txt` (older ones without) may only get shorter. Clicks and logic belong in `*.test.tsx`. Made-up data only: the repo is public.

[PHILOSOPHY.md](PHILOSOPHY.md) says what Bessel is for and what it may do on its own; read it before adding or changing a feature. [DESIGN.md](DESIGN.md) says how it looks.

Write code at the level of a well-run production monorepo.
