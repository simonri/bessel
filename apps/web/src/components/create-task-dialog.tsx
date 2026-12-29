import {
  createTaskMutation,
  listProjectsOptions,
  updateTaskMutation,
  uploadTaskAttachmentMutation,
} from "@bessel/client";
import { Button } from "@bessel/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@bessel/ui/components/dialog";
import { Input } from "@bessel/ui/components/input";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@bessel/ui/components/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@bessel/ui/components/select";
import { FIELD_BOX_STYLE, ROW_STYLE } from "@bessel/ui/lib/control-style";
import { cn } from "@bessel/ui/lib/utils";
import { useForm } from "@tanstack/react-form";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  addDays,
  addMonths,
  getDay,
  getDaysInMonth,
  nextMonday,
  parseISO,
  setDate,
  startOfMonth,
} from "date-fns";
import { Suspense, useRef, useState } from "react";
import { toast } from "sonner";
import type { DescriptionEditorHandle } from "@/components/task-description/description-editor";
import {
  DescriptionEditor,
  DescriptionText,
} from "@/components/task-description/description-field";
import { mapMarkers } from "@/components/task-description/image-marker";
import { Chip, Field } from "@/components/ui-kit";
import { useTaskCacheHelpers } from "@/hooks/use-task-cache";
import { claudeStarts } from "@/lib/claude-tasks";
import { client } from "@/lib/client";
import { localIsoDay, useLocalDay } from "@/lib/local-day";

const PRIORITIES = [
  { value: "0", label: "None" },
  { value: "1", label: "Low" },
  { value: "2", label: "Medium" },
  { value: "3", label: "High" },
  { value: "4", label: "Urgent" },
];

const FREQUENCIES = [
  { value: "none", label: "No recurrence" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
];

/** The due date shortcuts, as "yyyy-mm-dd" days counted from `today`. */
export function dueDateQuickPicks(today: string) {
  const day = parseISO(today);
  return [
    { label: "Today", value: today },
    { label: "Tomorrow", value: localIsoDay(addDays(day, 1)) },
    { label: "Next week", value: localIsoDay(nextMonday(day)) },
  ];
}

/**
 * The first day on or after `today` that a routine's rule lands on: a weekday
 * (0 = Monday) or a day of the month, clamped to short months.
 */
export function firstOccurrence(
  today: string,
  rule: { dayOfWeek: number } | { dayOfMonth: number },
): string {
  const day = parseISO(today);
  if ("dayOfWeek" in rule) {
    const ahead = (rule.dayOfWeek - ((getDay(day) + 6) % 7) + 7) % 7;
    return localIsoDay(addDays(day, ahead));
  }
  const inMonth = (month: Date) =>
    setDate(month, Math.min(rule.dayOfMonth, getDaysInMonth(month)));
  const thisMonth = inMonth(day);
  return localIsoDay(
    thisMonth >= day ? thisMonth : inMonth(addMonths(startOfMonth(day), 1)),
  );
}

interface ProjectInputProps {
  value: string;
  onChange: (val: string) => void;
  projects: string[];
}

function ProjectInput({ value, onChange, projects }: ProjectInputProps) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const suggestions = value
    ? projects.filter(
        (p) => p.toLowerCase().includes(value.toLowerCase()) && p !== value,
      )
    : projects;

  return (
    <Popover open={open && suggestions.length > 0} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <Input
          ref={inputRef}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          placeholder="e.g. Website redesign"
          autoComplete="off"
        />
      </PopoverAnchor>
      <PopoverContent
        aria-label="Projects"
        className="w-[var(--radix-popover-trigger-width)] p-1"
        align="start"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          const target = (e as CustomEvent).detail?.originalEvent
            ?.target as Node | null;
          if (inputRef.current?.contains(target)) e.preventDefault();
        }}
      >
        {suggestions.map((p) => (
          <button
            key={p}
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onChange(p);
              setOpen(false);
            }}
            className={ROW_STYLE}
          >
            {p}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

const EMPTY_FORM = {
  title: "",
  description: "",
  dueDate: "",
  priority: "0",
  assignee: "me",
  project: "",
  frequency: "none",
  rruleDayOfWeek: "",
  rruleDayOfMonth: "",
};

/** The full form for a new task; an existing one is edited in place in the task modal. */
export function TaskFormDialog({
  open,
  onOpenChange,
  defaultProject,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The project a new task starts in, e.g. the one the list is filtered to. */
  defaultProject?: string | null;
}) {
  const cache = useTaskCacheHelpers();
  const today = useLocalDay();
  // The due date filled in for the user when they picked a recurrence, so
  // going back to none can take it out again.
  const autoDueDate = useRef<string | null>(null);
  const moveAutoDueDate = (
    rule: Parameters<typeof firstOccurrence>[1] | null,
  ) => {
    const dueDate = form.getFieldValue("dueDate");
    if (dueDate && dueDate !== autoDueDate.current) return;
    autoDueDate.current = rule ? firstOccurrence(today, rule) : today;
    form.setFieldValue("dueDate", autoDueDate.current);
  };

  const { data: projectsData = [] } = useQuery({
    ...listProjectsOptions({ client }),
  });
  const projects = projectsData.map((p) => p.name);

  const descriptionRef = useRef<DescriptionEditorHandle>(null);

  // Reports failures per call, where it knows which file it was.
  const uploadAttachmentMutation = useMutation({
    ...uploadTaskAttachmentMutation({ client }),
    meta: { errorToast: false },
  });

  // Saves the description's marker swap (pending -> real id) once the new task's images are uploaded.
  const patchDescriptionMutation = useMutation({
    ...updateTaskMutation({ client }),
    meta: { errorToast: false },
    onSettled: () => cache.invalidateAll(),
  });

  const form = useForm({
    defaultValues: { ...EMPTY_FORM, project: defaultProject ?? "" },
    onSubmit: ({ value }) => {
      const isRecurring = value.frequency !== "none";
      const freq = value.frequency as "daily" | "weekly" | "monthly" | "yearly";
      // A routine without a start never comes due.
      const dueDate = value.dueDate || (isRecurring ? today : "");

      createMutation.mutate({
        client,
        body: {
          title: value.title.trim(),
          description: value.description.trim() || undefined,
          due_date: dueDate ? new Date(dueDate) : undefined,
          priority: Number(value.priority),
          project: value.project.trim() || undefined,
          assignee: value.assignee === "claude" ? "claude" : "me",
          is_recurring: isRecurring,
          rrule_frequency: isRecurring ? freq : undefined,
          rrule_interval: isRecurring ? 1 : undefined,
          rrule_day_of_week:
            value.frequency === "weekly" && value.rruleDayOfWeek
              ? Number(value.rruleDayOfWeek)
              : undefined,
          rrule_day_of_month:
            value.frequency === "monthly" && value.rruleDayOfMonth
              ? Number(value.rruleDayOfMonth)
              : undefined,
        },
      });
    },
  });

  const createMutation = useMutation({
    ...createTaskMutation({ client }),
    onSuccess: async (newTask) => {
      const images = descriptionRef.current?.waiting() ?? new Map();
      let description = newTask.description ?? "";
      for (const [waiting, file] of images) {
        try {
          const { id } = await uploadAttachmentMutation.mutateAsync({
            client,
            path: { task_id: newTask.id },
            body: { file },
          });
          description = mapMarkers(description, (marker) =>
            marker.id === waiting ? { ...marker, id } : marker,
          );
        } catch {
          toast.error(`Couldn't add ${file.name}`);
          description = mapMarkers(description, (marker) =>
            marker.id === waiting ? null : marker,
          );
        }
      }
      if (description !== newTask.description) {
        try {
          await patchDescriptionMutation.mutateAsync({
            client,
            path: { task_id: newTask.id },
            body: { description },
          });
        } catch {
          toast.error("Couldn't save where the images go");
        }
      }
      cache.invalidateAll();
      toast.success("Task created");
      form.reset();
      onOpenChange(false);
    },
    onError: () => toast.error("Failed to create task"),
  });

  const isPending = createMutation.isPending;

  const handleClose = () => {
    form.reset();
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => (v ? onOpenChange(true) : handleClose())}
    >
      <DialogContent
        className="max-w-lg"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
        onDrop={(e) => {
          const files = Array.from(e.dataTransfer.files);
          if (files.length === 0 || e.defaultPrevented) return;
          e.preventDefault();
          descriptionRef.current?.addFiles(files);
        }}
      >
        <DialogHeader>
          <DialogTitle>New task</DialogTitle>
          <DialogDescription>Add a new task to your board.</DialogDescription>
        </DialogHeader>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void form.handleSubmit();
          }}
          className="space-y-4"
        >
          <form.Field name="title">
            {(field) => (
              <Field
                label={
                  <>
                    Title <span className="text-danger">*</span>
                  </>
                }
              >
                {(id) => (
                  <Input
                    id={id}
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    onBlur={field.handleBlur}
                    placeholder="What needs to be done?"
                    autoFocus
                    required
                  />
                )}
              </Field>
            )}
          </form.Field>

          <form.Field name="description">
            {(field) => (
              <Field label="Description">
                <div
                  className={cn(
                    FIELD_BOX_STYLE,
                    "block max-h-80 min-h-20 rounded-lg overflow-y-auto px-3 py-2 text-13 leading-relaxed",
                  )}
                >
                  <Suspense
                    fallback={<DescriptionText text={field.state.value} />}
                  >
                    <DescriptionEditor
                      ref={descriptionRef}
                      taskId={null}
                      value={field.state.value}
                      onChange={field.handleChange}
                      onFocusChange={(focused) => {
                        if (!focused) field.handleBlur();
                      }}
                      onSubmit={() => void form.handleSubmit()}
                      placeholder="Add more details, or drop an image…"
                    />
                  </Suspense>
                </div>
              </Field>
            )}
          </form.Field>

          <div className="grid gap-3 sm:grid-cols-2">
            <form.Field name="dueDate">
              {(field) => (
                <Field label="Due date">
                  {(id) => (
                    <>
                      <Input
                        id={id}
                        type="date"
                        value={field.state.value}
                        onChange={(e) => {
                          autoDueDate.current = null;
                          field.handleChange(e.target.value);
                        }}
                      />
                      <div className="flex flex-wrap gap-1">
                        {dueDateQuickPicks(today).map((pick) => {
                          const selected = field.state.value === pick.value;
                          return (
                            <Chip
                              key={pick.label}
                              pressed={selected}
                              onClick={() => {
                                autoDueDate.current = null;
                                field.handleChange(pick.value);
                              }}
                            >
                              {pick.label}
                            </Chip>
                          );
                        })}
                      </div>
                    </>
                  )}
                </Field>
              )}
            </form.Field>
            <form.Field name="priority">
              {(field) => (
                <Field label="Priority">
                  <Select
                    value={field.state.value}
                    onValueChange={field.handleChange}
                  >
                    <SelectTrigger aria-label="Priority" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PRIORITIES.map((p) => (
                        <SelectItem key={p.value} value={p.value}>
                          {p.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
            </form.Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <form.Field name="project">
              {(field) => (
                <Field label="Project">
                  <ProjectInput
                    value={field.state.value}
                    onChange={field.handleChange}
                    projects={projects}
                  />
                </Field>
              )}
            </form.Field>
            <form.Field name="assignee">
              {(field) => (
                <Field label="Who does it">
                  <Select
                    value={field.state.value}
                    onValueChange={field.handleChange}
                  >
                    <SelectTrigger aria-label="Who does it" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="me">Me</SelectItem>
                      <SelectItem value="claude">
                        Claude, starts {claudeStarts()}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              )}
            </form.Field>
          </div>

          <form.Field name="frequency">
            {(field) => (
              <Field label="Recurrence">
                <Select
                  value={field.state.value}
                  onValueChange={(frequency) => {
                    field.handleChange(frequency);
                    const dueDate = form.getFieldValue("dueDate");
                    if (frequency !== "none") {
                      moveAutoDueDate(null);
                    } else if (
                      frequency === "none" &&
                      dueDate === autoDueDate.current
                    ) {
                      autoDueDate.current = null;
                      form.setFieldValue("dueDate", "");
                    }
                  }}
                >
                  <SelectTrigger aria-label="Recurrence" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {FREQUENCIES.map((f) => (
                      <SelectItem key={f.value} value={f.value}>
                        {f.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
          </form.Field>

          <form.Subscribe
            selector={(state) => [state.values.frequency] as const}
          >
            {([frequency]) => (
              <>
                {frequency === "weekly" && (
                  <form.Field name="rruleDayOfWeek">
                    {(field) => (
                      <Field label="Day of week">
                        <Select
                          value={field.state.value || "none"}
                          onValueChange={(v) => {
                            field.handleChange(v === "none" ? "" : v);
                            moveAutoDueDate(
                              v === "none" ? null : { dayOfWeek: Number(v) },
                            );
                          }}
                        >
                          <SelectTrigger
                            aria-label="Day of the week"
                            className="w-full"
                          >
                            <SelectValue placeholder="Select day" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">
                              Same as due date
                            </SelectItem>
                            {[
                              "Monday",
                              "Tuesday",
                              "Wednesday",
                              "Thursday",
                              "Friday",
                              "Saturday",
                              "Sunday",
                            ].map((day, i) => (
                              <SelectItem key={day} value={String(i)}>
                                {day}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                    )}
                  </form.Field>
                )}

                {frequency === "monthly" && (
                  <form.Field name="rruleDayOfMonth">
                    {(field) => (
                      <Field label="Day of month">
                        {(id) => (
                          <Input
                            id={id}
                            type="number"
                            min={1}
                            max={31}
                            value={field.state.value}
                            onChange={(e) => {
                              field.handleChange(e.target.value);
                              const dayOfMonth = Number(e.target.value);
                              moveAutoDueDate(
                                Number.isInteger(dayOfMonth) &&
                                  dayOfMonth >= 1 &&
                                  dayOfMonth <= 31
                                  ? { dayOfMonth }
                                  : null,
                              );
                            }}
                            onBlur={field.handleBlur}
                            placeholder="e.g. 1 for 1st of month"
                          />
                        )}
                      </Field>
                    )}
                  </form.Field>
                )}
              </>
            )}
          </form.Subscribe>

          {createMutation.isError && (
            <p className="text-13 text-danger">
              Failed to create task. Please try again.
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={handleClose}>
              Cancel
            </Button>
            <form.Subscribe selector={(state) => [state.values.title] as const}>
              {([title]) => (
                <Button type="submit" disabled={isPending || !title.trim()}>
                  {isPending ? "Creating…" : "Create task"}
                </Button>
              )}
            </form.Subscribe>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
