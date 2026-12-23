import { getTaskOptions } from "@bessel/client";
import { Button, buttonVariants } from "@bessel/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@bessel/ui/components/dropdown-menu";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@bessel/ui/components/popover";
import { Spinner } from "@bessel/ui/components/spinner";
import { useQuery } from "@tanstack/react-query";
import {
  AppWindow,
  CheckSquare,
  FolderOpen,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pencil,
  Power,
  ScrollText,
  Smartphone,
  X,
} from "lucide-react";
import {
  memo,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  isLive,
  useClaudeSession,
} from "@/components/claude-sessions/claude-sessions-store";
import type { ClaudeSessionView } from "@/components/claude-sessions/claude-sessions-types";
import { LastRequestDialog } from "@/components/claude-sessions/last-request-dialog";
import { RemoteLinkPopoverContent } from "@/components/claude-sessions/remote-link-popover";
import { SessionName } from "@/components/claude-sessions/session-name";
import {
  STATUS_DOT_TITLE,
  StatusDot,
} from "@/components/claude-sessions/status-dot";
import { useEndClaudeSession } from "@/components/claude-sessions/use-end-session";
import { CLAUDE_SESSION_KEY } from "@/components/claude-sessions/use-open-claude-session";
import { TaskDetailDialogController } from "@/components/task-detail-dialog";
import { IconButton } from "@/components/ui-kit";
import { WidgetErrorBoundary } from "@/components/widget-error-boundary";
import { WINDOW_FRAME, WindowTitleBar } from "@/components/window-chrome";
import { isNotFoundError } from "@/lib/api-error";
import { client } from "@/lib/client";
import { isDoneStatus } from "@/lib/task-format";
import { cn } from "@/lib/utils";
import {
  setWindowAgentStatus,
  useWindowAgentStatus,
} from "./canvas-agent-status";
import { setFocusedWindow, useIsWindowFocused } from "./canvas-focus";
import {
  clearFullscreenWindow,
  toggleFullscreenWindow,
  useIsWindowFullscreen,
} from "./canvas-fullscreen";
import { MODULE_REGISTRY, moduleSupportsProject } from "./module-registry";
import {
  ProjectPickerMenu,
  type ProjectWithPath,
  useProjectsWithPath,
} from "./project-picker-menu";
import {
  type AgentStatus,
  sessionLabel,
  useWindowActions,
  useWindowState,
  useWorkspaceMeta,
  type WindowEntry,
  WindowEntryContext,
  WindowStatusContext,
  WindowTitleContext,
} from "./window-manager";

function AgentStatusIndicator({ status }: { status: AgentStatus }) {
  return (
    <span title={STATUS_DOT_TITLE[status]} className="flex">
      <StatusDot status={status} />
    </span>
  );
}

function WindowSpinner() {
  return (
    <div className="flex h-full items-center justify-center">
      <Spinner className="size-5 text-white/60" />
    </div>
  );
}

type WindowPanel = "project" | "phone" | "prompt";

// Everything a window can do beyond full screen and closing, with words rather
// than a row of small icons.
function WindowMenu({
  entry,
  claudeSession,
  onRename,
}: {
  entry: WindowEntry;
  claudeSession: ClaudeSessionView | null;
  /** Set for windows whose name can be edited in the title bar. */
  onRename?: () => void;
}) {
  const { workspaces } = useWorkspaceMeta();
  const { windowsByWorkspace } = useWindowState();
  const { moveWindowToWorkspace } = useWindowActions();
  const { requestEnd, endDialog } = useEndClaudeSession();
  const [panel, setPanel] = useState<WindowPanel | null>(null);
  // Closing the menu refocuses its trigger, which would blur the rename input
  // or dismiss a panel straight away, so those wait until it has closed.
  const afterClose = useRef<(() => void) | null>(null);
  const later = (action: () => void) => () => {
    afterClose.current = action;
  };
  const closePanel = () => setPanel(null);

  const others = workspaces.filter((ws) => ws.id !== entry.workspaceId);
  const live = claudeSession !== null && isLive(claudeSession.status);
  const canSwitchProject = moduleSupportsProject(entry.module);
  const canShowPrompt =
    claudeSession !== null && !!window.electron?.claudeSessions.lastRequest;
  if (others.length === 0 && !canSwitchProject && !claudeSession) return null;

  return (
    <>
      <Popover
        open={panel === "project" || panel === "phone"}
        onOpenChange={(open) => !open && closePanel()}
      >
        <DropdownMenu>
          <PopoverAnchor asChild>
            <DropdownMenuTrigger asChild>
              <IconButton size="xs" title="More" aria-label="More">
                <MoreHorizontal />
              </IconButton>
            </DropdownMenuTrigger>
          </PopoverAnchor>
          <DropdownMenuContent
            align="end"
            className="min-w-48"
            onCloseAutoFocus={(e) => {
              const action = afterClose.current;
              if (!action) return;
              afterClose.current = null;
              e.preventDefault();
              action();
            }}
          >
            {onRename && (
              <DropdownMenuItem onSelect={later(onRename)}>
                <Pencil />
                Rename session
              </DropdownMenuItem>
            )}
            {live && (
              <DropdownMenuItem onSelect={later(() => setPanel("phone"))}>
                <Smartphone />
                Open on phone
              </DropdownMenuItem>
            )}
            {canShowPrompt && (
              <DropdownMenuItem onSelect={later(() => setPanel("prompt"))}>
                <ScrollText />
                Show prompt sent
              </DropdownMenuItem>
            )}
            {canSwitchProject && (
              <DropdownMenuItem onSelect={later(() => setPanel("project"))}>
                <FolderOpen />
                Switch folder
              </DropdownMenuItem>
            )}
            {others.length > 0 && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <AppWindow />
                  Move to
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="max-h-80 max-w-64 overflow-y-auto">
                  {others.map((ws) => (
                    <DropdownMenuItem
                      key={ws.id}
                      onSelect={() => moveWindowToWorkspace(entry.id, ws.id)}
                    >
                      <span className="truncate">
                        {sessionLabel(ws, windowsByWorkspace.get(ws.id) ?? [])}
                      </span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            {live && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => requestEnd(claudeSession)}
                >
                  <Power />
                  End session
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {panel === "phone" && claudeSession && (
          <RemoteLinkPopoverContent
            sessionKey={claudeSession.key}
            side="bottom"
            align="end"
          />
        )}
        {panel === "project" && (
          <PopoverContent
            aria-label="Change project"
            side="bottom"
            align="end"
            sideOffset={8}
            className="w-64 overflow-hidden p-0"
          >
            <ProjectSwitcher entry={entry} onDone={closePanel} />
          </PopoverContent>
        )}
      </Popover>
      {claudeSession && canShowPrompt && (
        <LastRequestDialog
          sessionKey={claudeSession.key}
          open={panel === "prompt"}
          onClose={closePanel}
        />
      )}
      {endDialog}
    </>
  );
}

// Shown for any window that has a task attached (dropped onto a Claude/Codex
// terminal widget) — lives in the shared title bar rather than the widget's
// own content so it reads as "what this whole window is working on".
function AttachedTaskButton({ entry }: { entry: WindowEntry }) {
  const { updateWindowData } = useWindowActions();
  const attachedTaskId = entry.data?.attachedTaskId || null;
  const [dialogOpen, setDialogOpen] = useState(false);

  const { data: task, error } = useQuery({
    ...getTaskOptions({
      client,
      path: { task_id: attachedTaskId ?? "" },
    }),
    enabled: attachedTaskId != null,
  });
  // Only a definitive not-found detaches the task; network/auth/5xx failures
  // are transient and must not wipe the persisted attachment.
  const taskMissing = isNotFoundError(error);

  useEffect(() => {
    if (!attachedTaskId) return;
    if (taskMissing || (task && isDoneStatus(task.status))) {
      updateWindowData(entry.id, { attachedTaskId: "" });
      setDialogOpen(false);
    }
  }, [entry.id, attachedTaskId, task, taskMissing, updateWindowData]);

  if (!attachedTaskId || !task) return null;

  return (
    <>
      <div className="flex h-5 min-w-0 items-center rounded-full bg-white/[0.06]">
        <button
          type="button"
          onClick={() => setDialogOpen(true)}
          title={task.title}
          className={cn(
            buttonVariants({ variant: "ghost", shape: "pill" }),
            "h-5 min-w-0 max-w-32 gap-1 pl-2 pr-1 text-11 leading-none text-white/50 hover:bg-transparent hover:text-white/80",
          )}
        >
          <CheckSquare className="size-3 shrink-0 text-primary-400" />
          <span className="min-w-0 truncate">{task.title}</span>
        </button>
        <Button
          variant="ghost"
          size="iconSm"
          shape="pill"
          onClick={() => updateWindowData(entry.id, { attachedTaskId: "" })}
          title="Unassign task"
          className="shrink-0 text-white/50 hover:bg-white/10 hover:text-white/80"
        >
          <X className="size-3" />
        </Button>
      </div>
      <TaskDetailDialogController
        taskId={dialogOpen ? attachedTaskId : null}
        onOpenChange={setDialogOpen}
      />
    </>
  );
}

// Lets a project-aware widget (Claude, Codex, Grok, a plain terminal) be
// repointed at a different project directory without closing and reopening
// the window — the actual respawn happens via the `key` on <Component>
// below, which unmounts/remounts the widget (and its Claude session, if any)
// once entry.data's project fields change.
function ProjectSwitcher({
  entry,
  onDone,
}: {
  entry: WindowEntry;
  onDone: () => void;
}) {
  const { updateWindowData } = useWindowActions();
  const projects = useProjectsWithPath();

  const switchProject = (project?: ProjectWithPath) => {
    const patch: Record<string, string> = {
      projectPath: project?.path ?? "",
      projectName: project?.name ?? "",
      projectSshHost: project?.ssh_host ?? "",
    };
    // Start a new Claude session in the new directory rather than resuming
    // the old project's conversation; the old one keeps running in the
    // background.
    if (entry.module === "claudeCode") {
      patch.claudeSessionId = "";
      patch[CLAUDE_SESSION_KEY] = "";
    }
    updateWindowData(entry.id, patch);
    onDone();
  };

  return (
    <ProjectPickerMenu
      projects={projects}
      onSelect={switchProject}
      noProjectLabel="No folder"
    />
  );
}

export const CanvasWindow = memo(function CanvasWindow({
  entry,
}: {
  entry: WindowEntry;
}) {
  const { closeWindow, renameWorkspace } = useWindowActions();
  const { activeWorkspaceId, workspaces } = useWorkspaceMeta();
  const isFocused = useIsWindowFocused(entry.id);
  // Only "shown" fullscreen while its own workspace is the one on screen —
  // switching away just falls back to the normal grid slot (hidden along
  // with the rest of that workspace), so it reappears fullscreened if you
  // switch back rather than leaking through over whatever you switched to.
  const isFullscreen =
    useIsWindowFullscreen(entry.id) && entry.workspaceId === activeWorkspaceId;
  const config = MODULE_REGISTRY[entry.module];
  const Icon = config.icon;
  const Component = config.component;
  const [dynamicTitle, setDynamicTitle] = useState<string | null>(null);
  const agentStatus = useWindowAgentStatus(entry.id);
  const setAgentStatus = useCallback(
    (status: AgentStatus | null) => setWindowAgentStatus(entry.id, status),
    [entry.id],
  );
  useEffect(() => () => setWindowAgentStatus(entry.id, null), [entry.id]);
  const claudeSession = useClaudeSession(
    entry.module === "claudeCode"
      ? entry.data?.[CLAUDE_SESSION_KEY] || undefined
      : undefined,
  );
  const [renaming, setRenaming] = useState(false);
  // A canvas session opened for a Claude session is named after it; keep
  // the two in step unless the canvas session was renamed on its own.
  const followRename = (name: string, previous: string) => {
    const workspace = workspaces.find((ws) => ws.id === entry.workspaceId);
    if (workspace?.name === previous) renameWorkspace(workspace.id, name);
  };

  return (
    <div
      data-is-window="true"
      onPointerDown={() => setFocusedWindow(entry.id)}
      className={cn(
        WINDOW_FRAME,
        "transition-[border-color] duration-150",
        (isFocused || isFullscreen) && "border-primary-500/60",
      )}
    >
      {/* Title bar — react-grid-layout drag handle (selector: .canvas-window-titlebar) */}
      <WindowTitleBar
        icon={Icon}
        title={
          claudeSession ? (
            <SessionName
              session={claudeSession}
              editing={renaming}
              onEditingChange={setRenaming}
              onRenamed={followRename}
            />
          ) : (
            config.title
          )
        }
        subtitle={dynamicTitle || entry.data?.projectName}
        leading={agentStatus && <AgentStatusIndicator status={agentStatus} />}
        className="canvas-window-titlebar cursor-grab active:cursor-grabbing"
        onMouseDownCapture={(event) => {
          if (event.button !== 1) return;
          event.preventDefault();
          event.stopPropagation();
          closeWindow(entry.id);
          clearFullscreenWindow(entry.id);
        }}
      >
        {/* Presses here, and in the menus and dialogs opened from here, bubble
            to the title bar, which would take them as dragging the window. */}
        <span
          className="flex min-w-0 items-center gap-0.5"
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {agentStatus === "waiting" && (
            <span className="mr-1 shrink-0 text-11 font-medium text-info">
              {STATUS_DOT_TITLE.waiting}
            </span>
          )}
          <AttachedTaskButton entry={entry} />
          <WindowMenu
            entry={entry}
            claudeSession={claudeSession}
            onRename={claudeSession ? () => setRenaming(true) : undefined}
          />
          <IconButton
            size="xs"
            onClick={() => toggleFullscreenWindow(entry.id)}
            title={isFullscreen ? "Exit full screen" : "Full screen"}
            aria-label={isFullscreen ? "Exit full screen" : "Full screen"}
          >
            {isFullscreen ? <Minimize2 /> : <Maximize2 />}
          </IconButton>
          <IconButton
            size="xs"
            onClick={() => {
              closeWindow(entry.id);
              clearFullscreenWindow(entry.id);
            }}
            title="Close"
            aria-label="Close"
          >
            <X />
          </IconButton>
        </span>
      </WindowTitleBar>

      {/* Scrollable content */}
      <div
        className={`min-h-0 flex-1 ${config.noPadding ? "overflow-hidden" : "overflow-y-auto p-4"}`}
      >
        <WindowTitleContext.Provider value={setDynamicTitle}>
          <WindowStatusContext.Provider value={setAgentStatus}>
            <WindowEntryContext.Provider value={entry}>
              <WidgetErrorBoundary>
                <Suspense fallback={<WindowSpinner />}>
                  {/* Keyed on project so switching directories fully respawns the
                    widget (killing the old PTY/Claude session, starting a new
                    one) instead of leaving it pointed at the old cwd. */}
                  <Component
                    key={`${entry.data?.projectSshHost ?? ""}:${entry.data?.projectPath ?? ""}`}
                  />
                </Suspense>
              </WidgetErrorBoundary>
            </WindowEntryContext.Provider>
          </WindowStatusContext.Provider>
        </WindowTitleContext.Provider>
      </div>
    </div>
  );
});
