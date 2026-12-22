import {
  listMoodsOptions,
  listMoodsQueryKey,
  type Mood,
  markMoodMutation,
  sayWhyMutation,
  takeBackMoodMutation,
} from "@bessel/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { QuietButton, SoftButton } from "@/components/ui-kit";
import { client } from "@/lib/client";
import { CARD } from "./block";

const MOODS: { mood: Mood; label: string }[] = [
  { mood: "tired", label: "Tired" },
  { mood: "stressed", label: "Stressed" },
  { mood: "low", label: "Low" },
  { mood: "energetic", label: "Energetic" },
];

const WHY: Record<Mood, string[]> = {
  tired: ["Slept badly", "Too much work", "Long day", "Don't know"],
  stressed: ["Work", "Money", "Someone", "Too much at once", "Don't know"],
  low: ["Someone", "Lonely", "Something didn't work out", "Don't know"],
  energetic: ["Slept well", "Got something done", "Someone", "Been out"],
};

/** A feeling fades: after this long the day counts as usual again. */
const LASTS_MS = 6 * 60 * 60 * 1000;

const QUERY = { client, query: { hours: 24 } };

/** What the user said they feel right now, or null for as usual. */
export function useMood(now: Date) {
  const { data } = useQuery(listMoodsOptions(QUERY));
  const latest = data?.moods[0];
  return latest && now.getTime() - latest.at.getTime() < LASTS_MS
    ? latest
    : null;
}

/** Says something only when it isn't as usual: one click, and why if it's known. */
export function MoodBlock({ now }: { now: Date }) {
  const queryClient = useQueryClient();
  const current = useMood(now);
  const settle = {
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: listMoodsQueryKey(QUERY) }),
    onError: () => toast.error("Couldn't save it"),
  };
  const mark = useMutation({ ...markMoodMutation({ client }), ...settle });
  const why = useMutation({ ...sayWhyMutation({ client }), ...settle });
  const undo = useMutation({ ...takeBackMoodMutation({ client }), ...settle });
  const pending = mark.isPending || why.isPending || undo.isPending;
  const label = MOODS.find(({ mood }) => mood === current?.mood)?.label;

  return (
    <section aria-label="How you feel" className={CARD}>
      {current ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <p className="text-13 text-white/85">
              {label}
              {current.why && (
                <span className="text-white/50"> - {current.why}</span>
              )}
            </p>
            <QuietButton
              disabled={pending}
              onClick={() => undo.mutate({ path: { mood_id: current.id } })}
            >
              Undo
            </QuietButton>
          </div>
          {!current.why && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {WHY[current.mood].map((reason) => (
                <SoftButton
                  key={reason}
                  disabled={pending}
                  onClick={() =>
                    why.mutate({
                      path: { mood_id: current.id },
                      body: { why: reason },
                    })
                  }
                >
                  {reason}
                </SoftButton>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          <p className="mb-2 text-12 text-white/50">Not quite as usual?</p>
          <div className="flex flex-wrap gap-1.5">
            {MOODS.map(({ mood, label }) => (
              <SoftButton
                key={mood}
                disabled={pending}
                onClick={() => mark.mutate({ body: { mood } })}
              >
                {label}
              </SoftButton>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
