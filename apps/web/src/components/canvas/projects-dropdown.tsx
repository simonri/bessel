import {
  deleteProjectMutation,
  listProjectsQueryKey,
  type ProjectSchema,
  setProjectLocationMutation,
  updateProjectMutation,
} from "@bessel/client";
import { Popover, PopoverTrigger } from "@bessel/ui/components/popover";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FolderOpen, Pencil, Plus, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { NewProjectDialog } from "@/components/projects/new-project-dialog";
import {
  IconButton,
  PrimaryButton,
  QuietButton,
  SoftButton,
  TextInput,
} from "@/components/ui-kit";
import { useProjects } from "@/hooks/use-projects";
import { useTaskCacheHelpers } from "@/hooks/use-task-cache";
import { errorDetail } from "@/lib/api-error";
import { client } from "@/lib/client";
import { cn } from "@/lib/utils";
import {
  TOPBAR_PANEL_ROW,
  TOPBAR_PANEL_ROW_ICON,
  TopbarPanel,
  TopbarPanelBody,
  TopbarPanelEmpty,
  TopbarPanelFooter,
  TopbarPanelHeader,
} from "./topbar-panel";

// Stable, so React calls it once when the rename field appears, not on every render.
function focusOnMount(input: HTMLInputElement | null) {
  input?.focus();
}

function basename(p: string): string {
  return p.split("/").filter(Boolean).pop() ?? p;
}

function parentDir(p: string): string {
  const idx = p.lastIndexOf("/");
  if (idx <= 0) return "/";
  return p.slice(0, idx);
}

function joinDir(base: string, name: string): string {
  return base === "/" ? `/${name}` : `${base}/${name}`;
}

function SshFolderPicker({
  host,
  initialPath,
  onSelect,
  onCancel,
}: {
  host: string;
  initialPath: string;
  onSelect: (path: string) => void;
  onCancel: () => void;
}) {
  const [cwd, setCwd] = useState<string | null>(null);
  const [dirs, setDirs] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (target: string) => {
      setLoading(true);
      setError(null);
      try {
        if (!window.electron)
          throw new Error("Desktop app required for SSH browsing.");
        const res = await window.electron.sshListDir(host, target);
        setCwd(res.cwd);
        setDirs(res.dirs);
      } catch (e) {
        const raw = e instanceof Error ? e.message : String(e);
        setError(
          /permission denied|publickey|batch mode|host key|resolve|connect|timed out|refused/i.test(
            raw,
          )
            ? "Couldn't connect over SSH. The host must allow key-based (non-interactive) auth."
            : raw,
        );
      } finally {
        setLoading(false);
      }
    },
    [host],
  );

  useEffect(() => {
    load(initialPath);
  }, [load, initialPath]);

  return (
    <div className="absolute inset-0 z-10 flex flex-col bg-popover">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
        <span className="truncate text-12 font-medium text-normal">{host}</span>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Close"
          title="Close"
          className="shrink-0 text-muted transition-colors hover:text-normal"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <div className="truncate border-b border-white/[0.07] px-3 py-1.5 text-11 text-muted">
        {cwd ?? (initialPath || "~")}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading && (
          <div className="px-3 py-4 text-center text-12 text-muted">
            Loading…
          </div>
        )}
        {error && !loading && (
          <div className="space-y-2 px-3 py-4">
            <p className="text-12 leading-relaxed text-danger/80">{error}</p>
            <button
              type="button"
              onClick={() => load("~")}
              className="rounded border border-white/10 bg-white/[0.06] px-2 py-1 text-11 text-soft transition-colors hover:bg-white/10 hover:text-normal"
            >
              Go to home directory
            </button>
          </div>
        )}
        {!loading && !error && (
          <div className="flex flex-col">
            {cwd && cwd !== "/" && (
              <button
                type="button"
                onClick={() => cwd && load(parentDir(cwd))}
                className="px-3 py-1.5 text-left text-12 text-muted transition-colors hover:bg-white/[0.06]"
              >
                ../
              </button>
            )}
            {dirs.length === 0 && (
              <div className="px-3 py-4 text-center text-12 text-muted">
                No subfolders
              </div>
            )}
            {dirs.map((d) => (
              <button
                type="button"
                key={d}
                onClick={() => cwd && load(joinDir(cwd, d))}
                className="truncate px-3 py-1.5 text-left text-12 text-normal transition-colors hover:bg-white/[0.06]"
              >
                {d}/
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="flex justify-end gap-1.5 border-t border-white/10 px-3 py-2">
        <QuietButton onClick={onCancel}>Cancel</QuietButton>
        <PrimaryButton
          size="sm"
          onClick={() => cwd && onSelect(cwd)}
          disabled={!cwd}
        >
          Select this folder
        </PrimaryButton>
      </div>
    </div>
  );
}

/** Renames, moves and removes code folders. */
export function ProjectsDropdown({
  triggerClassName,
}: {
  triggerClassName: string;
}) {
  const queryClient = useQueryClient();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editPath, setEditPath] = useState("");
  const [editSshHost, setEditSshHost] = useState("");
  const [open, setOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [deleting, setDeleting] = useState<ProjectSchema | null>(null);
  const [sshBrowse, setSshBrowse] = useState<{
    host: string;
    initialPath: string;
    apply: (path: string) => void;
  } | null>(null);

  const { data: projects = [] } = useProjects();

  const taskCache = useTaskCacheHelpers();
  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: listProjectsQueryKey({ client }),
    });
  // Tasks name their project, so a rename or delete changes them too.
  const invalidateWithTasks = () => {
    void invalidate();
    taskCache.invalidateAll();
  };

  // saveEdit reports these two together.
  const updateMutation = useMutation({
    ...updateProjectMutation(),
    meta: { errorToast: false },
    onSettled: invalidateWithTasks,
  });
  const locationMutation = useMutation({
    ...setProjectLocationMutation(),
    meta: { errorToast: false },
    onSettled: invalidate,
  });
  const deleteMutation = useMutation({
    ...deleteProjectMutation(),
    onSuccess: invalidateWithTasks,
    onError: (error) =>
      toast.error(errorDetail(error, "Couldn't remove the folder")),
  });

  const reset = () => {
    setEditingId(null);
    setSshBrowse(null);
  };

  const browsePath = (
    sshHost: string,
    currentPath: string,
    apply: (path: string, name: string) => void,
  ) => {
    const host = sshHost.trim();
    if (host) {
      setSshBrowse({
        host,
        initialPath: currentPath.trim(),
        apply: (p) => apply(p, basename(p)),
      });
    } else {
      browse((path, name) => apply(path, name), "");
    }
  };

  const startEdit = (p: ProjectSchema) => {
    setEditingId(p.id);
    setEditName(p.name);
    setEditPath(p.path ?? "");
    setEditSshHost(p.ssh_host ?? "");
  };

  const saveEdit = async () => {
    if (!editingId || !editName.trim() || !editPath.trim()) return;
    const id = editingId;
    try {
      await Promise.all([
        updateMutation.mutateAsync({
          client,
          path: { project_id: id },
          body: { name: editName.trim() },
        }),
        locationMutation.mutateAsync({
          client,
          path: { project_id: id },
          body: {
            path: editPath.trim(),
            ssh_host: editSshHost.trim() || null,
          },
        }),
      ]);
    } catch (error) {
      toast.error(errorDetail(error, "Couldn't save the folder"));
      return;
    }
    setEditingId(null);
  };

  const deleteProject = () => {
    if (deleting)
      deleteMutation.mutate({ client, path: { project_id: deleting.id } });
    setDeleting(null);
  };

  const browse = async (
    onSelect: (path: string, name: string) => void,
    currentName: string,
  ) => {
    const selected = await window.electron?.selectFolder();
    if (!selected) return;
    const folderName = selected.split("/").pop() ?? selected;
    onSelect(selected, currentName || folderName);
  };

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) reset();
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            title="Edit code folders"
            aria-label="Edit code folders"
            className={triggerClassName}
          >
            <FolderOpen className="size-3" />
          </button>
        </PopoverTrigger>
        <TopbarPanel aria-label="Code folders" side="right" align="start">
          <TopbarPanelHeader title="Code folders" />

          <TopbarPanelBody>
            {projects.length === 0 && (
              <TopbarPanelEmpty>No code folders yet</TopbarPanelEmpty>
            )}
            {projects.map((p) => (
              <div key={p.id}>
                {editingId === p.id ? (
                  <div className="space-y-2 rounded-lg bg-white/[0.03] p-2">
                    <TextInput
                      size="sm"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      placeholder="Name"
                      ref={focusOnMount}
                    />
                    <p className="text-11 text-muted">
                      Location on this device
                    </p>
                    <TextInput
                      size="sm"
                      value={editSshHost}
                      onChange={(e) => setEditSshHost(e.target.value)}
                      placeholder="SSH Host (optional, e.g. user@host)"
                    />
                    <div className="flex gap-1.5">
                      <TextInput
                        size="sm"
                        value={editPath}
                        onChange={(e) => setEditPath(e.target.value)}
                        placeholder="Path"
                        className="flex-1"
                      />
                      <SoftButton
                        onClick={() =>
                          browsePath(editSshHost, editPath, (path, name) => {
                            setEditPath(path);
                            if (!editName) setEditName(name);
                          })
                        }
                      >
                        Browse
                      </SoftButton>
                    </div>
                    <div className="flex justify-end gap-1.5">
                      <QuietButton onClick={() => setEditingId(null)}>
                        Cancel
                      </QuietButton>
                      <PrimaryButton
                        size="sm"
                        onClick={saveEdit}
                        disabled={
                          !editName.trim() ||
                          !editPath.trim() ||
                          updateMutation.isPending ||
                          locationMutation.isPending
                        }
                      >
                        Save
                      </PrimaryButton>
                    </div>
                  </div>
                ) : (
                  <div className={TOPBAR_PANEL_ROW}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-strong">{p.name}</p>
                      <p className="truncate text-12 text-muted">
                        {p.path
                          ? p.ssh_host
                            ? `${p.ssh_host}:${p.path}`
                            : p.path
                          : "Not configured on this device"}
                      </p>
                    </div>
                    <IconButton
                      size="xs"
                      onClick={() => startEdit(p)}
                      title="Edit project"
                      aria-label={`Edit ${p.name}`}
                      className={TOPBAR_PANEL_ROW_ICON}
                    >
                      <Pencil />
                    </IconButton>
                    <IconButton
                      size="xs"
                      destructive
                      onClick={() => setDeleting(p)}
                      title="Delete project"
                      aria-label={`Delete ${p.name}`}
                      className={TOPBAR_PANEL_ROW_ICON}
                    >
                      <Trash2 />
                    </IconButton>
                  </div>
                )}
              </div>
            ))}
          </TopbarPanelBody>

          <TopbarPanelFooter>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                reset();
                setNewProjectOpen(true);
              }}
              className={cn(
                TOPBAR_PANEL_ROW,
                "w-full text-soft hover:text-strong",
              )}
            >
              <Plus className="size-3.5" />
              Add folder
            </button>
          </TopbarPanelFooter>

          {sshBrowse && (
            <SshFolderPicker
              host={sshBrowse.host}
              initialPath={sshBrowse.initialPath}
              onCancel={() => setSshBrowse(null)}
              onSelect={(p) => {
                sshBrowse.apply(p);
                setSshBrowse(null);
              }}
            />
          )}
        </TopbarPanel>
      </Popover>
      <ConfirmDeleteDialog
        size="sm"
        open={deleting !== null}
        onOpenChange={(next) => !next && setDeleting(null)}
        title={`Delete ${deleting?.name}?`}
        description="The project is removed from Bessel and its tasks are left without one. The files in the folder stay. This can't be undone."
        confirmLabel="Delete project"
        onConfirm={deleteProject}
      />
      <NewProjectDialog
        open={newProjectOpen}
        onOpenChange={setNewProjectOpen}
      />
    </>
  );
}
