import { Spinner } from "@bessel/ui/components/spinner";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { AgentUsageReporter } from "@/components/agent-usage-reporter";
import { AppSidebar } from "@/components/app-sidebar";
import { AvanzaReporter } from "@/components/avanza/avanza-reporter";
import { CanvasPage } from "@/components/canvas/canvas-page";
import { CanvasTopBar } from "@/components/canvas/canvas-topbar";
import { CommandPalette } from "@/components/canvas/command-palette";
import { ClaudeSessionsBridge } from "@/components/claude-sessions/claude-sessions-bridge";
import { ShowCanvasContext } from "@/components/claude-sessions/show-canvas-context";
import { MobileNavDrawer } from "@/components/mobile-nav-drawer";
import { NewSessionPage } from "@/components/new-session-page";
import { OldDataNotice } from "@/components/old-data-notice";
import { OpenPageContext } from "@/components/open-page-context";
import { PageTabs } from "@/components/page-tabs";
import {
  groupOf,
  isPageKey,
  OPEN_PAGE_EVENT,
  PAGE_REGISTRY,
  type PageKey,
} from "@/components/pages";
import { SettingsDialogProvider } from "@/components/settings-dialog";
import { ShortcutsDialog } from "@/components/shortcuts-dialog";
import { TaskDetailDialogController } from "@/components/task-detail-dialog";
import { UpdateNotice } from "@/components/update-notice";
import { useHiddenPageFallback } from "@/components/use-page-visibility";
import { WidgetErrorBoundary } from "@/components/widget-error-boundary";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  isWallpaperColor,
  useSettings,
  WALLPAPER_COLORS,
} from "@/hooks/use-settings";
import { isDesktop } from "@/lib/environment";
import { userStorage } from "@/lib/user-storage";
import { cn } from "@/lib/utils";

function Wallpaper() {
  const { settings } = useSettings();
  return (
    <>
      {isWallpaperColor(settings.wallpaper) ? (
        <div
          className="absolute inset-0"
          style={{ backgroundColor: WALLPAPER_COLORS[settings.wallpaper] }}
        />
      ) : (
        <img
          src="/image.png"
          alt=""
          className="absolute inset-0 h-full w-full object-cover"
          draggable={false}
        />
      )}
      {settings.wallpaper === "image" && (
        <div className="absolute inset-0 bg-black/30" />
      )}
    </>
  );
}

const ACTIVE_PAGE_KEY = "bessel:activePage";

/** A key typed into a field or terminal is text, not a shortcut. */
function isTyping(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  return (
    !!el &&
    (el.isContentEditable ||
      ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) ||
      !!el.closest(".xterm"))
  );
}

function loadActivePage(): PageKey {
  const stored = userStorage.getItem(ACTIVE_PAGE_KEY);
  return isPageKey(stored) ? stored : "today";
}

// Pages fill the area beside the sidebar. No title bar: the sidebar marks where
// you are, and most pages open with their own heading.
function PageFrame({
  noPadding,
  children,
}: {
  noPadding?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex h-full min-h-0 flex-col bg-surface",
        !noPadding && "overflow-y-auto p-6 max-md:p-4",
      )}
    >
      {children}
    </div>
  );
}

// A non-canvas page. Mounted only while active — these are plain data views
// (TanStack Query caches what they fetch), so remounting is cheap and
// unmounting frees the map/list DOM the canvas would otherwise keep around
// forever.
function ContentPage({ page }: { page: PageKey }) {
  const { component: Component, noPadding } = PAGE_REGISTRY[page];
  if (!Component) return null;
  return (
    <PageFrame noPadding={noPadding}>
      <WidgetErrorBoundary>
        <Suspense
          fallback={
            <div className="flex h-full items-center justify-center">
              <Spinner className="size-5 text-soft" />
            </div>
          }
        >
          <Component />
        </Suspense>
      </WidgetErrorBoundary>
    </PageFrame>
  );
}

// The always-visible chrome: wallpaper, top bar, left sidebar, and the page
// area they frame. The canvas is hidden/shown rather than unmounted — it hosts
// live processes (terminals, agent sessions) that must outlive any navigation,
// so it is mounted for the app's whole life; other pages mount on demand.
export function AppShell() {
  const [activePage, setActivePage] = useState<PageKey>(loadActivePage);
  // The "New session" form is transient shell state rather than a page: it
  // sits over whatever page is active, isn't persisted, and any navigation
  // dismisses it.
  const [newSession, setNewSession] = useState<{
    projectId: string | null;
  } | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const showShortcuts = useCallback(() => setShortcutsOpen(true), []);
  const openPalette = useCallback(() => setPaletteOpen(true), []);
  const closePalette = useCallback(() => setPaletteOpen(false), []);
  const closeNewSession = useCallback(() => setNewSession(null), []);
  const selectPage = useCallback((page: PageKey) => {
    setNewSession(null);
    setActivePage(page);
  }, []);
  const openNewSession = useCallback(
    (projectId: string | null) => setNewSession({ projectId }),
    [],
  );
  const showCanvas = useCallback(() => selectPage("canvas"), [selectPage]);
  useHiddenPageFallback(activePage, setActivePage);

  // A notification (such as a question asked during the day) can open a page.
  useEffect(() => {
    const open = (event: Event) => {
      const page = (event as CustomEvent<string>).detail;
      if (isPageKey(page)) selectPage(page);
    };
    window.addEventListener(OPEN_PAGE_EVENT, open);
    return () => window.removeEventListener(OPEN_PAGE_EVENT, open);
  }, [selectPage]);

  useEffect(() => {
    userStorage.setItem(ACTIVE_PAGE_KEY, activePage);
  }, [activePage]);

  // On small screens the sidebar is a menu over the page, closed by default.
  const isMobile = useIsMobile();
  const [navOpen, setNavOpen] = useState(false);
  const closeNav = useCallback(() => setNavOpen(false), []);
  const toggleNav = useCallback(() => setNavOpen((open) => !open), []);
  const selectFromNav = useCallback(
    (page: PageKey) => {
      selectPage(page);
      setNavOpen(false);
    },
    [selectPage],
  );
  const newSessionFromNav = useCallback(
    (projectId: string | null) => {
      openNewSession(projectId);
      setNavOpen(false);
    },
    [openNewSession],
  );
  const pageTitle = newSession
    ? "New session"
    : [groupOf(activePage)?.title, PAGE_REGISTRY[activePage].title]
        .filter(Boolean)
        .join(" - ");
  const topBarNav = useMemo(
    () =>
      isMobile
        ? { open: navOpen, toggle: toggleNav, title: pageTitle }
        : undefined,
    [isMobile, navOpen, toggleNav, pageTitle],
  );
  useEffect(() => {
    if (!isMobile) setNavOpen(false);
  }, [isMobile]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (e.key === "?" && !e.metaKey && !e.ctrlKey && !isTyping(e)) {
        e.preventDefault();
        setShortcutsOpen(true);
      }
    };
    window.addEventListener("keydown", handler, { capture: true });
    return () =>
      window.removeEventListener("keydown", handler, { capture: true });
  }, []);

  return (
    <OpenPageContext.Provider value={selectPage}>
      <SettingsDialogProvider>
        <ShowCanvasContext.Provider value={showCanvas}>
          <div className="fixed inset-0">
            <Wallpaper />
            {isDesktop && <ClaudeSessionsBridge />}
            {isDesktop && <AgentUsageReporter />}
            {isDesktop && <AvanzaReporter />}
            {isDesktop && <UpdateNotice />}

            <div className="relative flex h-full flex-col">
              <CanvasTopBar nav={topBarNav} onSearch={openPalette} />
              <OldDataNotice />
              <div className="relative flex min-h-0 flex-1">
                {!isMobile ? (
                  <AppSidebar
                    activePage={newSession ? null : activePage}
                    onSelectPage={selectPage}
                    onNewSession={openNewSession}
                  />
                ) : (
                  <MobileNavDrawer open={navOpen} onClose={closeNav}>
                    <AppSidebar
                      overlay
                      activePage={newSession ? null : activePage}
                      onSelectPage={selectFromNav}
                      onNewSession={newSessionFromNav}
                    />
                  </MobileNavDrawer>
                )}
                <main
                  aria-label={pageTitle}
                  className="relative min-w-0 flex-1"
                >
                  <div
                    className="h-full"
                    style={{
                      display:
                        activePage === "canvas" && !newSession
                          ? undefined
                          : "none",
                    }}
                  >
                    <CanvasPage />
                  </div>
                  {newSession ? (
                    <PageFrame>
                      <NewSessionPage
                        key={newSession.projectId ?? ""}
                        projectId={newSession.projectId}
                        onCancel={closeNewSession}
                        onCreated={showCanvas}
                      />
                    </PageFrame>
                  ) : (
                    activePage !== "canvas" && (
                      <div className="flex h-full flex-col bg-surface">
                        <PageTabs page={activePage} onSelectPage={selectPage} />
                        <div className="min-h-0 flex-1">
                          <ContentPage key={activePage} page={activePage} />
                        </div>
                      </div>
                    )
                  )}
                </main>
              </div>
            </div>

            <CommandPalette
              open={paletteOpen}
              onClose={closePalette}
              onNavigate={selectPage}
              onOpenTask={setOpenTaskId}
              onShowShortcuts={showShortcuts}
            />
            <ShortcutsDialog
              open={shortcutsOpen}
              onOpenChange={setShortcutsOpen}
            />
            <TaskDetailDialogController
              taskId={openTaskId}
              onOpenChange={(open) => !open && setOpenTaskId(null)}
            />
          </div>
        </ShowCanvasContext.Provider>
      </SettingsDialogProvider>
    </OpenPageContext.Provider>
  );
}
