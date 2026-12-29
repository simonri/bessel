import { delay, HttpResponse, http } from "msw";
import { client } from "@/lib/client";
import openapi from "../../../services/api/openapi.json";

/** What the whole API says: made-up rows with long names, nothing at all, no answer yet, or an error. */
export type ApiState = "filled" | "empty" | "loading" | "failing";

interface Schema {
  $ref?: string;
  anyOf?: Schema[];
  type?: string;
  format?: string;
  pattern?: string;
  enum?: unknown[];
  const?: unknown;
  items?: Schema;
  properties?: Record<string, Schema>;
  additionalProperties?: Schema | boolean;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  maxLength?: number;
}

const schemas = openapi.components.schemas as unknown as Record<string, Schema>;

const HOUR = 3_600_000;
const NAMES = [
  "Morning walk",
  "A name that goes on for much longer than anyone would think to try out",
  "Unbroken".repeat(9),
];

/** Strings the schema calls plain text but the app reads as something else, by the field's name. */
const BY_NAME: [RegExp, string][] = [
  [/colou?r/, "#4986e7"],
  [/currency/, "SEK"],
  [/time_?zone|^tz$/, "Europe/Stockholm"],
  [/url|link|href|website|logo|picture/, "https://example.com/a"],
  [/email/, "someone@example.com"],
  [/country_code/, "SE"],
  [/^birthday$/, "1990-05-05"],
];

/** Numbers that say how to read the rest, where a large one means something else entirely. */
const NUMBER_BY_NAME: [RegExp, number][] = [
  [/max_page/, 1],
  [/(^|_)(month|day)$/, 5],
  [/(^|_)year$/, 1990],
  [/offset_minutes/, 120],
  [/percent|share|ratio/, 40],
];

function text(
  name: string,
  row: number,
  { format, pattern, maxLength }: Schema,
) {
  if (format === "date-time") {
    return new Date(Date.now() - row * 5 * HOUR).toISOString();
  }
  if (format === "date") {
    return new Date(Date.now() - row * 24 * HOUR).toISOString().slice(0, 10);
  }
  if (format?.startsWith("uuid")) {
    return `00000000-0000-4000-8000-${String(row).padStart(12, "0")}`;
  }
  if (pattern?.includes("[0-5]\\d")) return "09:30";
  const known = BY_NAME.find(([words]) => words.test(name));
  if (known) return known[1];
  return NAMES[row % NAMES.length].slice(0, maxLength);
}

function sample(
  schema: Schema,
  state: ApiState,
  name = "",
  row = 0,
  depth = 0,
): unknown {
  if (schema.$ref) {
    const target = schemas[schema.$ref.split("/").at(-1) as string];
    return sample(target, state, name, row, depth);
  }
  const next = (inner: Schema, key = name, at = row) =>
    sample(inner, state, key, at, depth + 1);
  if (schema.anyOf) {
    const nullable = schema.anyOf.some(({ type }) => type === "null");
    if (nullable && (state === "empty" || depth > 8)) return null;
    return next(schema.anyOf.find(({ type }) => type !== "null") ?? {});
  }
  if (schema.const !== undefined) return schema.const;
  if (schema.enum) return schema.enum[row % schema.enum.length];
  switch (schema.type) {
    case "object": {
      const { properties, additionalProperties: extra } = schema;
      if (properties) {
        return Object.fromEntries(
          Object.entries(properties).map(([key, inner]) => [
            key,
            next(inner, key),
          ]),
        );
      }
      if (typeof extra !== "object" || state === "empty") return {};
      return Object.fromEntries(
        NAMES.map((key, i) => [key, next(extra, name, i)]),
      );
    }
    case "array": {
      const least = schema.minItems ?? 0;
      const rows =
        state === "empty" || depth > 8
          ? least
          : Math.max(least, Math.min(NAMES.length, schema.maxItems ?? 99));
      return Array.from({ length: rows }, (_, i) =>
        next(schema.items ?? {}, name, i),
      );
    }
    case "string":
      return text(name, row, schema);
    case "integer":
    case "number": {
      const { minimum = 0, maximum = Number.POSITIVE_INFINITY } = schema;
      const known = NUMBER_BY_NAME.find(([words]) => words.test(name));
      const wanted = state === "empty" ? 0 : (known?.[1] ?? 1234 * (row + 1));
      return Math.min(Math.max(wanted, minimum), maximum);
    }
    case "boolean":
      return state !== "empty" && row % 2 === 0;
    default:
      return null;
  }
}

const svg = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256">${body}</svg>`;
const PHOTO = svg(
  '<rect width="256" height="256" fill="#35506b"/><circle cx="184" cy="72" r="28" fill="#f2c98a"/><path d="M0 200 88 104l64 68 32-28 72 72v40H0Z" fill="#1f3040"/>',
);
const MAP_TILE = svg(
  '<rect width="256" height="256" fill="#1c1c1e"/><path d="M0 96h256M112 0v256" stroke="#2c2c2e" stroke-width="6"/>',
);
const picture = (image: string) =>
  new HttpResponse(image, { headers: { "Content-Type": "image/svg+xml" } });

interface Operation {
  responses: Record<string, { content?: Record<string, { schema?: Schema }> }>;
}

/** Answers every GET as the API's own schema describes it, so nothing here can drift from it. */
export function wholeApi(state: ApiState) {
  const { baseUrl } = client.getConfig();
  const extras = [
    http.get("https://example.com/a", () => picture(PHOTO)),
    http.get("https://server.arcgisonline.com/*", () => picture(MAP_TILE)),
    // The stream that says something changed, and the sync a page starts by itself.
    http.get(`${baseUrl}/v1/calendars/changes`, () => HttpResponse.text("")),
    http.post(`${baseUrl}/v1/contacts/sync`, () => HttpResponse.json(null)),
    http.post(`${baseUrl}/v1/mail/check`, () => HttpResponse.json(null)),
  ];
  const answers = Object.entries(openapi.paths).flatMap(([path, methods]) => {
    const operation = (methods as { get?: Operation }).get;
    if (!operation) return [];
    const schema =
      operation.responses["200"]?.content?.["application/json"]?.schema;
    const url = `${baseUrl}${path.replace(/\{(\w+)\}/g, ":$1")}`;
    return http.get(url, async () => {
      if (state === "loading") await delay("infinite");
      if (state === "failing") {
        return HttpResponse.json({ detail: "Made to fail" }, { status: 500 });
      }
      // An endpoint that returns a file has an empty schema.
      if (schema && Object.keys(schema).length === 0) return picture(PHOTO);
      return HttpResponse.json(
        (schema ? sample(schema, state) : null) as object | null,
      );
    });
  });
  return [...extras, ...answers];
}

const ISO_DATE = /^\d{4}-\d\d-\d\d(T[\d:.]+Z)?$/;

/** One of the API's objects as the client hands it over: real dates, and row 0 short, 1 long, 2 one long word. */
export function example<T>(
  schema: keyof typeof openapi.components.schemas,
  row = 0,
) {
  const json = JSON.stringify(sample(schemas[schema], "filled", "", row));
  return JSON.parse(json, (key, value) =>
    key !== "birthday" && typeof value === "string" && ISO_DATE.test(value)
      ? new Date(value)
      : value,
  ) as T;
}

/** One of each length. */
export function examples<T>(schema: keyof typeof openapi.components.schemas) {
  return NAMES.map((_, row) => example<T>(schema, row));
}
