import type { ProjectSchema } from "@bessel/client";
import { useProjects } from "@/hooks/use-projects";

export type ProjectWithPath = Omit<ProjectSchema, "path"> & { path: string };

export function useProjectsWithPath(): ProjectWithPath[] {
  const { data } = useProjects();
  return (data ?? []).filter((p): p is ProjectWithPath => p.path != null);
}

/** Popover/dropdown content listing projects — the caller supplies the
 *  positioned container (PopoverContent, ...) and reacts to the selection. */
export function ProjectPickerMenu({
  projects,
  onSelect,
  noProjectLabel = "Open without a folder",
}: {
  projects: ProjectWithPath[];
  onSelect: (project?: ProjectWithPath) => void;
  noProjectLabel?: string;
}) {
  return (
    <>
      <div className="border-b border-white/10 px-3 py-2.5">
        <p className="text-12 font-medium text-white/50">Select folder</p>
      </div>

      <button
        type="button"
        onClick={() => onSelect()}
        className="w-full px-3 py-2.5 text-left text-13 text-white/60 transition-colors hover:bg-white/[0.06] hover:text-white/80"
      >
        {noProjectLabel}
      </button>

      {projects.length > 0 && (
        <div className="max-h-48 overflow-y-auto border-t border-white/[0.07]">
          {projects.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onSelect(p)}
              className="flex w-full flex-col px-3 py-2.5 text-left transition-colors hover:bg-white/[0.06]"
            >
              <span className="text-13 font-medium text-white/80">
                {p.name}
              </span>
              <span className="truncate text-11 text-white/50">
                {p.ssh_host ? `${p.ssh_host}:${p.path}` : p.path}
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}
