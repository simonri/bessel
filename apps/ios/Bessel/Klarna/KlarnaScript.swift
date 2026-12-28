/// Runs in Klarna's own page. The signed-in user's token stays inside it: the app can ask for
/// one of the reads by name and gets the answer, never the token.
enum KlarnaScript {
    static let signedIn = "signedIn"

    static let source = #"""
    (() => {
      if (location.origin !== "https://app.klarna.com") return;
      const api = "/api/post_purchase_bff/";
      const own = { fetch: window.fetch.bind(window), open: XMLHttpRequest.prototype.open, set: XMLHttpRequest.prototype.setRequestHeader };
      let headers = null;

      const isApi = (url) => {
        try {
          const to = new URL(url, location.href);
          return to.origin === location.origin && to.pathname.includes(api);
        } catch { return false; }
      };
      const keep = (found) => {
        const kept = {};
        found.forEach((value, name) => {
          if (name === "authorization" || name.startsWith("x-klarna-")) kept[name] = value;
        });
        if (!/^Bearer ./.test(kept.authorization ?? "")) return;
        const isNew = headers?.authorization !== kept.authorization;
        headers = kept;
        if (isNew) window.webkit.messageHandlers.signedIn.postMessage(null);
      };

      window.fetch = (input, init) => {
        try {
          const isRequest = input instanceof Request;
          if (isApi(isRequest ? input.url : input)) keep(new Headers(init?.headers ?? (isRequest ? input.headers : undefined)));
        } catch {}
        return own.fetch(input, init);
      };
      const sent = new WeakMap();
      XMLHttpRequest.prototype.open = function (method, url) {
        sent.set(this, isApi(url) ? new Headers() : null);
        return own.open.apply(this, arguments);
      };
      XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
        const found = sent.get(this);
        if (found) {
          try { found.set(name, value); keep(found); } catch {}
        }
        return own.set.apply(this, arguments);
      };

      const feature = "/se/api/post_purchase_bff/post-purchase/feature/";
      const post = (body) => ({ method: "POST", body: body && JSON.stringify(body) });
      // All it can do is read these four.
      const reads = {
        purchases: (token) => [feature + "graphql", post({
          query: `query transactionList_allList(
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
    }`,
          variables: {
            page: { token, limit: 100 }, filter: { filterName: "internalCaptured" }, prependFilter: { filterName: "unCaptured" }, context: "DEFAULT",
          },
        })],
        newestPurchases: (cursor) => [feature + "transactions-list/v2", post({
          context: "DEFAULT", filter: { filterName: "internalCaptured" }, page: cursor ? { limit: 20, cursor } : { limit: 20 },
        })],
        active: () => [feature + "manage-payments/v1/active", { method: "GET" }],
        completed: () => [feature + "manage-payments/v1/completed", post()],
      };
      Object.defineProperty(window, "besselRead", {
        value: async (what, next) => {
          const [url, options] = reads[what](next);
          const answer = await own.fetch(url, { ...options, credentials: "include", redirect: "error", signal: AbortSignal.timeout(15000), headers: { ...headers, "content-type": "application/json", accept: "*/*" } });
          return { status: answer.status, body: await answer.text() };
        },
      });
    })();
    """#
}
