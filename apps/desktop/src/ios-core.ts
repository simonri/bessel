/** What keep_current.py on the Mac last wrote about the app on the phone. */
export interface MacReport {
  state?: "building" | "locked" | "waiting" | "failed" | "installed";
  build?: string;
  error?: string | null;
  pull_error?: string | null;
  installed_at?: string;
  expires_at?: string;
  checked_at?: string;
}

export interface IosStatus {
  tone: "good" | "busy" | "bad";
  text: string;
  /** Someone has to do something, or the app on the phone stops opening. */
  warn: string | null;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** The Mac looks every half hour while awake; a night asleep is nothing to report. */
const SILENT_AFTER_MS = 2 * DAY_MS;

const day = (at: number) =>
  new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

export function describeIos(report: MacReport, now: number): IosStatus {
  const expires = report.expires_at ? Date.parse(report.expires_at) : null;
  const build = report.build ? `Build ${report.build}` : "Nothing";
  const lasts =
    expires === null
      ? "Not installed from here yet"
      : expires > now
        ? `${build} on the phone, opens until ${day(expires)}`
        : `${build} on the phone stopped opening ${day(expires)}`;
  // With days left, a phone that is away is as it should be.
  const urgent = expires === null || expires - now < 2 * DAY_MS;
  const status = (
    tone: IosStatus["tone"],
    text: string,
    warn = false,
  ): IosStatus => ({ tone, text, warn: warn ? text : null });

  const silent =
    !report.checked_at || now - Date.parse(report.checked_at) > SILENT_AFTER_MS;
  if (silent)
    return status("bad", `The Mac has not looked for days. ${lasts}`, urgent);
  switch (report.state) {
    case "building":
      return status("busy", "Building the new version");
    case "locked":
      return status("busy", "Unlock the phone to install it", true);
    case "failed":
      return status(
        "bad",
        `Couldn't update it: ${report.error ?? "unknown"}. ${lasts}`,
        true,
      );
    case "waiting":
      return status(
        "busy",
        `A new version waits for the phone to be on the Mac's wifi. ${lasts}`,
        urgent,
      );
  }
  if (report.pull_error)
    return status(
      "bad",
      `The Mac couldn't fetch the code: ${report.pull_error}. ${lasts}`,
      urgent,
    );
  return status(urgent ? "bad" : "good", lasts, urgent);
}
