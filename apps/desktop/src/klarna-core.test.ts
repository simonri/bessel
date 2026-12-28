import { describe, expect, it } from "vitest";
import {
  bearerToken,
  isBankIdLink,
  isKlarnaPage,
  PURCHASES_QUERY,
  pageHeaders,
  readKlarna,
} from "./klarna-core.js";

describe("bearerToken", () => {
  it("takes the token from either header spelling", () => {
    expect(bearerToken({ Authorization: "Bearer abc" })).toBe("Bearer abc");
    expect(bearerToken({ authorization: "Bearer def" })).toBe("Bearer def");
  });

  it("ignores requests without a user's token", () => {
    expect(bearerToken({})).toBeNull();
    expect(bearerToken({ Authorization: "Basic abc" })).toBeNull();
    expect(bearerToken({ Authorization: "Bearer " })).toBeNull();
  });
});

describe("isBankIdLink", () => {
  it("recognises BankID's scheme only", () => {
    expect(isBankIdLink("bankid:///?autostarttoken=x")).toBe(true);
    expect(isBankIdLink("BankID:///?autostarttoken=x")).toBe(true);
    expect(isBankIdLink("https://www.bankid.com")).toBe(false);
  });
});

describe("isKlarnaPage", () => {
  it("lets the sign-in go between Klarna's pages and nowhere else", () => {
    expect(isKlarnaPage("https://app.klarna.com/login")).toBe(true);
    expect(isKlarnaPage("https://login.klarna.com/x")).toBe(true);
    expect(isKlarnaPage("http://app.klarna.com/login")).toBe(false);
    expect(isKlarnaPage("https://klarna.com.example.org")).toBe(false);
    expect(isKlarnaPage("https://notklarna.com")).toBe(false);
    expect(isKlarnaPage("https://klarna.com@example.org")).toBe(false);
    expect(isKlarnaPage("bankid:///")).toBe(false);
    expect(isKlarnaPage("nonsense")).toBe(false);
  });
});

describe("pageHeaders", () => {
  it("keeps what identifies the page and drops what belonged to its own request", () => {
    expect(
      pageHeaders(
        {
          authorization: "Bearer t",
          "x-klarna-market": "SE",
          "Content-Length": "7",
          "Accept-Encoding": "zstd",
        },
        "a=1",
      ),
    ).toEqual({
      authorization: "Bearer t",
      "x-klarna-market": "SE",
      Accept: "*/*",
      "Content-Type": "application/json",
      Cookie: "a=1",
    });
  });
});

describe("readKlarna", () => {
  const page = (paginationToken: number | null) => ({
    data: { transactionsList: { items: [], paginationToken } },
  });
  const day = (headerKey: string) => ({ groupHeader: { headerKey } });

  function klarna(answers: Record<string, unknown[]>) {
    const calls: { path: string; method: string; body: unknown }[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      const path = url.split("/feature/")[1];
      calls.push({
        path,
        method: init.method ?? "",
        body: init.body ? JSON.parse(init.body as string) : null,
      });
      const answer = answers[path]?.shift();
      return answer
        ? Response.json(answer)
        : new Response("private", { status: 500 });
    }) as unknown as typeof fetch;
    return { calls, fetchFn };
  }
  const payments = () => ({
    "manage-payments/v1/active": [{ a: 1 }],
    "manage-payments/v1/completed": [{ c: 1 }],
  });

  it("reads every page of purchases and both payment lists", async () => {
    const { calls, fetchFn } = klarna({
      ...payments(),
      graphql: [page(100), page(null)],
    });
    expect(await readKlarna(fetchFn, {}, null)).toEqual({
      purchases: [page(100), page(null)],
      active: { a: 1 },
      completed: { c: 1 },
      newest_purchases: [],
    });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST graphql",
      "POST graphql",
      "GET manage-payments/v1/active",
      "POST manage-payments/v1/completed",
    ]);
    expect(calls[1].body).toMatchObject({
      variables: { page: { token: 100 } },
    });
  });

  it("reads the newest purchases back to the day asked for, and no further", async () => {
    const newest = [
      { items: [day("2026-12-20")], cursor: "b" },
      { items: [day("2026-12-09")], cursor: "c" },
      { items: [day("2026-12-01")], cursor: null },
    ];
    const { calls, fetchFn } = klarna({
      ...payments(),
      graphql: [page(null)],
      "transactions-list/v2": [...newest],
    });
    const read = await readKlarna(fetchFn, {}, "2026-12-10");
    expect(read.newest_purchases).toEqual(newest.slice(0, 2));
    expect(calls.at(-1)?.body).toMatchObject({ page: { cursor: "b" } });
  });

  it("does without the newest purchases when they can't be read", async () => {
    const { fetchFn } = klarna({ ...payments(), graphql: [page(null)] });
    expect(
      (await readKlarna(fetchFn, {}, "2026-12-10")).newest_purchases,
    ).toEqual([]);
  });

  it("fails rather than import a part, and never repeats what Klarna wrote", async () => {
    const { fetchFn } = klarna({ graphql: [page(null)] });
    await expect(readKlarna(fetchFn, {}, null)).rejects.toThrow(
      /^Klarna answered 500$/,
    );
    const endless = klarna({
      graphql: Array.from({ length: 30 }, () => page(1)),
    });
    await expect(readKlarna(endless.fetchFn, {}, null)).rejects.toThrow(
      "never ended",
    );
  });

  it("only ever asks", () => {
    expect(PURCHASES_QUERY.trim()).toMatch(/^query /);
    expect(PURCHASES_QUERY).not.toMatch(/mutation/i);
  });
});
