import { SoftButton } from "@/components/ui-kit";
import { isDesktop } from "@/lib/environment";
import { MODULE_REGISTRY } from "./module-registry";
import { projectWindowData, useActiveProject } from "./use-active-project";
import {
  type ModuleKey,
  useWindowActions,
  useWindowState,
  useWorkspaceMeta,
} from "./window-manager";

const AGENT_ACTIONS: ModuleKey[] = isDesktop
  ? ["claudeCode", "codex", "terminal"]
  : [];
const WIDGET_ACTIONS: ModuleKey[] = isDesktop
  ? ["tasks", "gitStatus"]
  : ["tasks"];

/** What to do in a session with nothing open yet. */
export function CanvasEmptyState() {
  const { windowsByWorkspace } = useWindowState();
  const { activeWorkspaceId } = useWorkspaceMeta();
  const { openWindow, toggleWindow } = useWindowActions();
  const project = useActiveProject();
  if ((windowsByWorkspace.get(activeWorkspaceId)?.length ?? 0) > 0) return null;

  const open = (key: ModuleKey) => {
    if (AGENT_ACTIONS.includes(key))
      openWindow(key, projectWindowData(project));
    else if (MODULE_REGISTRY[key].multiInstance) openWindow(key);
    else toggleWindow(key);
  };

  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
      <section
        aria-label="Empty session"
        className="pointer-events-auto flex max-w-2xl flex-col items-center gap-4 text-center"
      >
        <div className="flex flex-col gap-1">
          <h2 className="type-heading text-white/90">
            {!isDesktop
              ? "Nothing on this board yet"
              : project
                ? `Start something in ${project.name}`
                : "This session is empty"}
          </h2>
          <p className="text-12 text-white/50">
            {isDesktop
              ? "Start an agent here, or add widgets from the dock below."
              : "Add a widget here or from the dock below, then drag and resize it."}
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          {[...AGENT_ACTIONS, ...WIDGET_ACTIONS].map((key) => {
            const { title, icon: Icon } = MODULE_REGISTRY[key];
            return (
              <SoftButton key={key} size="default" onClick={() => open(key)}>
                <Icon />
                {title}
              </SoftButton>
            );
          })}
        </div>
      </section>
    </div>
  );
}
