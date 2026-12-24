# Web app

A single-page app (Vite+, TanStack Start in SPA mode, React 19, TanStack Query), also bundled in the desktop app.
[ARCHITECTURE.md](../../ARCHITECTURE.md#web-app) explains how it works and [DESIGN.md](../../DESIGN.md) how it looks.

```bash
pnpm dev            # http://127.0.0.1:3001
pnpm test           # logic
pnpm test:stories   # every story in a real browser at three widths
pnpm storybook      # http://127.0.0.1:6006
pnpm build          # dist/client, with nginx.conf for the image
```

**A new page:** put it in `src/routes/_app/`, add it to `src/components/pages.ts` (and
`src/components/canvas/module-registry.tsx` if it is a widget too). The registry gives it a story of its own.

**Keeping an answer between visits:** add its operation to `src/lib/kept-queries.ts`, unless it is private, edited and
saved whole, or decides something the moment the page opens.
