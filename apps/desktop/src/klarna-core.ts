/** The signed-in user's token from a request Klarna's page makes, if it carries one. */
export function bearerToken(
  headers: Record<string, string | undefined>,
): string | null {
  const value = headers.Authorization ?? headers.authorization;
  return value?.startsWith("Bearer ") && value.length > "Bearer ".length
    ? value
    : null;
}

/** Klarna sends BankID on this computer to the BankID app, through its own URL scheme. */
export function isBankIdLink(url: string): boolean {
  return url.toLowerCase().startsWith("bankid:");
}

/** Where the sign-in may go: Klarna's own pages. */
export function isKlarnaPage(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return (
    protocol === "https:" &&
    (hostname === "klarna.com" || hostname.endsWith(".klarna.com"))
  );
}

const API =
  "https://app.klarna.com/se/api/post_purchase_bff/post-purchase/feature";
const TIMEOUT_MS = 15_000;
const MAX_PURCHASE_PAGES = 20;
const MAX_NEWEST_PAGES = 50;

export const PURCHASES_QUERY = `
query transactionList_allList(
  $filter: TransactionFilter
  $prependFilter: TransactionFilter
  $page: PageArgs!
  $transactionKrns: [ID!]
  $context: Context!
  $lastCreatedAt: String
) {
  transactionsList(
    filter: $filter
    page: $page
    transactionKrns: $transactionKrns
    context: $context
    prependFilter: $prependFilter
    lastCreatedAt: $lastCreatedAt
  ) {
    __typename
    items {
      ...transactionStateV2MasterOutput
      ... on TransactionStateV2MasterOutput {
        groupHeader { ...groupHeader }
        label { ...label }
      }
    }
    paginationToken
  }
}

fragment label on TransactionStateV2Label {
  text backgroundColorToken
}
fragment groupHeader on TransactionStateGroupHeader {
  colorToken headerKey text textToken
}
fragment transactionStateV2MasterOutput on TransactionStateV2MasterOutput {
  __typename title uniqueId transactionKrn captureKrn isPending createdAt
  rootCreatedAt disputeId
  avatar { ...avatar }
  subtitle { ...subtitle }
  amount { ...amount }
  buttonsV2 { ...button }
  secondaryButtons { ...button }
  staticMapV2 { ...staticMapV2 }
}
fragment subtitle on TransactionStateV2Subtitle {
  cardValue colorToken icon
  remoteIcon { url fallbackCharacter size hasBorder backgroundColorToken }
  text textToken
}
fragment avatar on TransactionStateV2Avatar {
  logoUrl { url x1 { url } x2 { url } x3 { url } }
  fallbackCharacter backgroundImages { name images { url format } }
  lineItemsCount klarnaCardId oneCardKrn iconSize avatarType
}
fragment staticMapV2 on TransactionStateStaticMap {
  trackingId carrier { logo name slug }
  origin
  checkpoint { id coordinates { longitude latitude } type }
  deliveryStatus
}
fragment amount on TransactionStateV2Amount {
  __typename amount spanAmount secondAmount currentAmount originalAmount
  isAmountLineThrough isSecondAmountLineThrough hasPlus amountColorToken
  amountTextToken currency amountText amountTextColor
  countdown { ...countdown }
}
fragment countdown on TransactionStateCountdown { to template }
fragment button on TransactionStateActionButton {
  key props { text serializedPayload variant }
}
`;

export type Json = Record<string, unknown>;

/** Klarna's answers as they came: all that leaves this computer. */
export interface KlarnaResponses {
  purchases: Json[];
  active: Json;
  completed: Json;
  newest_purchases: Json[];
}

/** What Klarna's page sent with its own request, apart from what belongs to that one request. */
export function pageHeaders(
  sent: Record<string, string>,
  cookie: string,
): Record<string, string> {
  const kept = Object.entries(sent).filter(([name]) =>
    /^(authorization|origin|referer|user-agent|x-klarna-.*|klarna-correlation-id)$/i.test(
      name,
    ),
  );
  return {
    ...Object.fromEntries(kept),
    Accept: "*/*",
    "Content-Type": "application/json",
    Cookie: cookie,
  };
}

/** The day Klarna's app lists the purchase under, as YYYY-MM-DD. */
function dayOf(purchase: unknown): string | null {
  const header = (purchase as { groupHeader?: { headerKey?: unknown } })
    ?.groupHeader?.headerKey;
  return typeof header === "string" && /^\d{4}-\d{2}-\d{2}$/.test(header)
    ? header
    : null;
}

/** Reads the purchases, what is owed and the payments made; nothing here pays or changes anything. */
export async function readKlarna(
  fetchFn: typeof fetch,
  headers: Record<string, string>,
  newestSince: string | null,
): Promise<KlarnaResponses> {
  const call = async (
    path: string,
    method: "GET" | "POST",
    body?: unknown,
  ): Promise<Json> => {
    const response = await fetchFn(`${API}/${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Klarna answered ${response.status}`);
    return (await response.json()) as Json;
  };

  const purchases: Json[] = [];
  let token: number | null | undefined = 0;
  while (token != null) {
    if (purchases.length === MAX_PURCHASE_PAGES)
      throw new Error("Klarna's list of purchases never ended");
    const page = await call("graphql", "POST", {
      query: PURCHASES_QUERY,
      variables: {
        page: { token, limit: 100 },
        filter: { filterName: "internalCaptured" },
        prependFilter: { filterName: "unCaptured" },
        context: "DEFAULT",
      },
    });
    purchases.push(page);
    token = (
      page as {
        data?: { transactionsList?: { paginationToken?: number | null } };
      }
    ).data?.transactionsList?.paginationToken;
  }
  const active = await call("manage-payments/v1/active", "GET");
  const completed = await call("manage-payments/v1/completed", "POST");

  const newest: Json[] = [];
  try {
    let cursor: unknown;
    while (newestSince && newest.length < MAX_NEWEST_PAGES) {
      const page = await call("transactions-list/v2", "POST", {
        context: "DEFAULT",
        filter: { filterName: "internalCaptured" },
        page: { limit: 20, ...(cursor ? { cursor } : {}) },
      });
      newest.push(page);
      const items = Array.isArray(page.items) ? page.items : [];
      cursor = page.cursor;
      const oldest = dayOf(items.at(-1));
      if (!cursor || !oldest || oldest < newestSince) break;
    }
  } catch {
    // Only the shops' logos come from here; the purchases are worth having without.
  }
  return { purchases, active, completed, newest_purchases: newest };
}
