import { BrowserWindow, session, shell } from "electron";
import {
  bearerToken,
  isBankIdLink,
  isKlarnaPage,
  type KlarnaResponses,
  pageHeaders,
  readKlarna,
} from "./klarna-core.js";

// In memory only: the login is forgotten when the window closes.
export const KLARNA_PARTITION = "klarna";
// Where versions up to 0.1.72 kept the login on disk.
const OLD_PARTITION = "persist:klarna";
const KLARNA_APP = "https://app.klarna.com/login";
// Klarna's purchase and payment API; only a signed-in page calls it, so its token is the user's.
const API_URLS = ["https://app.klarna.com/*/api/post_purchase_bff/*"];
const SIGN_IN_TIMEOUT_MS = 10 * 60_000;

type Headers = Record<string, string>;

let pending: Promise<KlarnaResponses | null> | null = null;

async function cookieHeader(ses: Electron.Session): Promise<string> {
  const cookies = await ses.cookies.get({ url: "https://app.klarna.com" });
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}

/**
 * Opens Klarna's own sign-in and resolves with what Klarna answered, or null if
 * the window is closed first. The login stays in this process and is dropped as
 * soon as the reading is done.
 */
export function readFromKlarna(
  parent: BrowserWindow | null,
  userAgent: string,
  newestSince: string | null,
): Promise<KlarnaResponses | null> {
  pending ??= signIn(parent, userAgent)
    .then((headers) => headers && readKlarna(fetch, headers, newestSince))
    .finally(async () => {
      pending = null;
      await Promise.all(
        [KLARNA_PARTITION, OLD_PARTITION].map((partition) =>
          session.fromPartition(partition).clearStorageData(),
        ),
      );
    });
  return pending;
}

/** The headers Klarna's page signs its requests with once signed in, or null if the window is closed first. */
function signIn(
  parent: BrowserWindow | null,
  userAgent: string,
): Promise<Headers | null> {
  return new Promise<Headers | null>((resolve) => {
    const ses = session.fromPartition(KLARNA_PARTITION);
    ses.setUserAgent(userAgent);
    // Klarna's pages need no permission; Electron would grant them all unasked.
    ses.setPermissionRequestHandler((_contents, _permission, callback) =>
      callback(false),
    );
    ses.setPermissionCheckHandler(() => false);
    const win = new BrowserWindow({
      width: 480,
      height: 800,
      title: "Sign in to Klarna",
      ...(parent ? { parent } : {}),
      autoHideMenuBar: true,
      webPreferences: {
        partition: KLARNA_PARTITION,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    let settled = false;
    const finish = (headers: Headers | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ses.webRequest.onBeforeSendHeaders(null);
      if (!win.isDestroyed()) win.close();
      resolve(headers);
    };
    const timer = setTimeout(() => finish(null), SIGN_IN_TIMEOUT_MS);

    ses.webRequest.onBeforeSendHeaders(
      { urls: API_URLS },
      (details, callback) => {
        callback({});
        const { requestHeaders } = details;
        if (!bearerToken(requestHeaders)) return;
        void cookieHeader(ses).then((cookie) =>
          finish(pageHeaders(requestHeaders, cookie)),
        );
      },
    );
    // BankID on this computer opens through its own app; anything else stays out.
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (isBankIdLink(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
    const keepToKlarna = (
      event: Electron.Event<
        | Electron.WebContentsWillNavigateEventParams
        | Electron.WebContentsWillRedirectEventParams
      >,
    ): void => {
      if (!event.isMainFrame || isKlarnaPage(event.url)) return;
      event.preventDefault();
      if (isBankIdLink(event.url)) void shell.openExternal(event.url);
    };
    win.webContents.on("will-navigate", keepToKlarna);
    win.webContents.on("will-redirect", keepToKlarna);
    win.on("closed", () => finish(null));
    void win.loadURL(KLARNA_APP);
  });
}
