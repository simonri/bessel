import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@bessel/ui/components/dropdown-menu";
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  type Modifier,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ChevronRight, MoreHorizontal } from "lucide-react";
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { ProjectSessions } from "@/components/canvas/project-sessions";
import {
  groupSubpages,
  MORE_PAGES,
  movePage,
  orderPrimaryPages,
  PAGE_REGISTRY,
  type PageKey,
} from "@/components/pages";
import { usePageVisibility } from "@/components/use-page-visibility";
import { useSettings } from "@/hooks/use-settings";
import { userStorage } from "@/lib/user-storage";
import { cn } from "@/lib/utils";

const NAV_ITEM =
  "flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-12 font-medium transition-[background-color,color] duration-150";
const NAV_ACTIVE = "bg-white/12 text-white/90";
const NAV_IDLE = "text-white/55 hover:bg-white/[0.06] hover:text-white/75";

const SIDEBAR_WIDTH_KEY = "bessel:sidebarWidth";
const MIN_SIDEBAR_WIDTH = 180;
const MAX_SIDEBAR_WIDTH = 420;
const DEFAULT_SIDEBAR_WIDTH = 208; // matches the old fixed w-52
const PERSIST_DEBOUNCE_MS = 300;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function loadSidebarWidth(): number {
  const raw = userStorage.getItem(SIDEBAR_WIDTH_KEY);
  // Number(null) and Number("") are 0, which would clamp to the minimum.
  const stored = raw ? Number(raw) : Number.NaN;
  return Number.isFinite(stored)
    ? clamp(stored, MIN_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH)
    : DEFAULT_SIDEBAR_WIDTH;
}

// Drag surface pinned over the aside's right border. Pointer capture (rather
// than window-level move/up listeners) keeps the drag attached to this
// element even if the cursor leaves the window mid-drag — important in the
// Electron shell, where a release outside the frame would otherwise never
// fire and leave the resize "stuck".
function SidebarResizeHandle({
  width,
  onResize,
}: {
  width: number;
  onResize: (width: number) => void;
}) {
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
  } | null>(null);
  const [active, setActive] = useState(false);

  return (
    // biome-ignore lint/a11y/useSemanticElements: needs to be a focusable drag target (pointer capture, keydown resize) — <hr> can't do that
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuenow={Math.round(width)}
      aria-valuemin={MIN_SIDEBAR_WIDTH}
      aria-valuemax={MAX_SIDEBAR_WIDTH}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startWidth: width,
        };
        setActive(true);
        document.body.classList.add("select-none");
      }}
      onPointerMove={(e) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== e.pointerId) return;
        onResize(
          clamp(
            drag.startWidth + (e.clientX - drag.startX),
            MIN_SIDEBAR_WIDTH,
            MAX_SIDEBAR_WIDTH,
          ),
        );
      }}
      onPointerUp={(e) => {
        if (dragRef.current?.pointerId !== e.pointerId) return;
        dragRef.current = null;
        setActive(false);
        document.body.classList.remove("select-none");
        e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft")
          onResize(clamp(width - 16, MIN_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH));
        else if (e.key === "ArrowRight")
          onResize(clamp(width + 16, MIN_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH));
      }}
      className="group absolute inset-y-0 -right-1.5 z-10 w-3 cursor-col-resize touch-none outline-none"
    >
      <div
        className={cn(
          "absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors duration-150",
          "group-hover:bg-primary-500/50",
          active && "bg-primary-500",
        )}
      />
    </div>
  );
}

function PageIcon({ page, isActive }: { page: PageKey; isActive: boolean }) {
  const Icon = PAGE_REGISTRY[page].icon;
  return (
    <Icon
      className={cn(
        "size-3.5 shrink-0",
        isActive ? "text-white/70" : "text-white/35",
      )}
    />
  );
}

const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });

// Draggable to reorder. dnd-kit swallows the click that ends a drag, so a
// drop doesn't also navigate to the dragged page.
function SortablePageItem({
  page,
  isActive,
  onSelectPage,
}: {
  page: PageKey;
  isActive: boolean;
  onSelectPage: (page: PageKey) => void;
}) {
  const { listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: page });
  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={() => onSelectPage(page)}
      aria-current={isActive ? "page" : undefined}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        NAV_ITEM,
        isActive ? NAV_ACTIVE : NAV_IDLE,
        isDragging && "relative z-10 bg-white/10 text-white/85 shadow-lg",
      )}
      // Pointer-only reordering: dnd-kit's ARIA attributes would turn the
      // button into a "sortable" and steal Enter/Space from navigation.
      {...listeners}
    >
      <PageIcon page={page} isActive={isActive} />
      <span className="truncate">{PAGE_REGISTRY[page].title}</span>
    </button>
  );
}

// Under its parent and moved with it: not draggable on its own.
function SubpageItem({
  page,
  isActive,
  onSelectPage,
}: {
  page: PageKey;
  isActive: boolean;
  onSelectPage: (page: PageKey) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelectPage(page)}
      aria-current={isActive ? "page" : undefined}
      className={cn(NAV_ITEM, "pl-7", isActive ? NAV_ACTIVE : NAV_IDLE)}
    >
      <PageIcon page={page} isActive={isActive} />
      <span className="truncate">{PAGE_REGISTRY[page].title}</span>
    </button>
  );
}

// Secondary pages behind one item. While one of them is open the item takes
// on that page's icon and title, so the sidebar always shows where you are.
function MorePagesMenu({
  activePage,
  onSelectPage,
}: {
  activePage: PageKey | null;
  onSelectPage: (page: PageKey) => void;
}) {
  const current = MORE_PAGES.find((key) => key === activePage);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-current={current ? "page" : undefined}
          className={cn(NAV_ITEM, current ? NAV_ACTIVE : NAV_IDLE)}
        >
          {current ? (
            <PageIcon page={current} isActive />
          ) : (
            <MoreHorizontal className="size-3.5 shrink-0 text-white/35" />
          )}
          <span className="min-w-0 flex-1 truncate">
            {current ? PAGE_REGISTRY[current].title : "More"}
          </span>
          <ChevronRight className="size-3 shrink-0 text-white/30" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="right"
        align="start"
        sideOffset={8}
        className="min-w-40 text-white/80"
      >
        {MORE_PAGES.map((key) => {
          const { title, icon: Icon } = PAGE_REGISTRY[key];
          const isActive = key === activePage;
          return (
            <DropdownMenuItem
              key={key}
              onSelect={() => onSelectPage(key)}
              className={cn(
                "focus:bg-white/10 focus:text-white/90",
                isActive ? "text-white/90" : "text-white/70",
              )}
            >
              <Icon
                className={cn(
                  "size-3.5",
                  isActive ? "text-white/80" : "text-white/40",
                )}
              />
              {title}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export const AppSidebar = memo(function AppSidebar({
  activePage,
  onSelectPage,
  onNewSession,
  overlay = false,
}: {
  /** Null while a transient view (the New session form) covers the page area. */
  activePage: PageKey | null;
  onSelectPage: (page: PageKey) => void;
  /** Opens the "New session" page, preselecting `projectId` when given. */
  onNewSession: (projectId: string | null) => void;
  /** Drawn over the page on small screens: capped width, not resizable. */
  overlay?: boolean;
}) {
  const [width, setWidth] = useState(loadSidebarWidth);
  const openCanvas = useCallback(() => onSelectPage("canvas"), [onSelectPage]);
  const { settings, update } = useSettings();
  const { isVisible } = usePageVisibility();
  const groups = groupSubpages(
    orderPrimaryPages(settings.navOrder).filter(isVisible),
  );
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
  );

  const reorder = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    update({
      navOrder: movePage(
        settings.navOrder,
        active.id as PageKey,
        over.id as PageKey,
      ),
    });
  };

  useEffect(() => {
    const t = setTimeout(
      () => userStorage.setItem(SIDEBAR_WIDTH_KEY, String(width)),
      PERSIST_DEBOUNCE_MS,
    );
    return () => clearTimeout(t);
  }, [width]);

  return (
    // Not itself scrollable — overflow-y-auto on this element would force
    // overflow-x non-visible too and clip the resize handle poking out past
    // the right edge, so the scrolling nav content lives in an inner div.
    <aside
      style={{ width }}
      className={cn(
        "relative flex shrink-0",
        overlay && "h-full max-w-[85vw] shadow-2xl",
      )}
    >
      {/* Pages and code scroll on their own, so running sessions stay in view
          however many pages there are. */}
      <div className="flex min-w-0 flex-1 flex-col border-r border-white/[0.06] bg-chrome">
        <nav
          aria-label="Pages"
          className="scroll-hint min-h-24 overflow-y-auto px-2 py-3"
        >
          <div className="flex flex-col gap-0.5">
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              modifiers={[verticalOnly]}
              onDragEnd={reorder}
            >
              <SortableContext
                items={groups.map((g) => g.page)}
                strategy={verticalListSortingStrategy}
              >
                {groups.map(({ page, subpages }) => (
                  <Fragment key={page}>
                    <SortablePageItem
                      page={page}
                      isActive={page === activePage}
                      onSelectPage={onSelectPage}
                    />
                    {subpages.map((sub) => (
                      <SubpageItem
                        key={sub}
                        page={sub}
                        isActive={sub === activePage}
                        onSelectPage={onSelectPage}
                      />
                    ))}
                  </Fragment>
                ))}
              </SortableContext>
            </DndContext>
            {MORE_PAGES.length > 0 && (
              <MorePagesMenu
                activePage={activePage}
                onSelectPage={onSelectPage}
              />
            )}
          </div>
        </nav>

        <nav
          aria-label="Code"
          className="scroll-hint max-h-2/5 shrink-0 overflow-y-auto border-t border-white/[0.06] px-2 py-2 empty:hidden"
        >
          <ProjectSessions
            isOnCanvasPage={activePage === "canvas"}
            onOpenCanvas={openCanvas}
            onNewSession={onNewSession}
          />
        </nav>
      </div>
      {!overlay && <SidebarResizeHandle width={width} onResize={setWidth} />}
    </aside>
  );
});
