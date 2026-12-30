// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  htmlWithoutQuote,
  isPlainLetter,
  textWithoutQuote,
} from "./mail-quote";

const quote =
  '<div class="gmail_quote"><div>On Monday, Robin wrote:</div><blockquote type="cite">The old words</blockquote></div>';

describe("an answer without what it answers", () => {
  it("leaves out Gmail's and Apple's quote", () => {
    const own = htmlWithoutQuote(`<p>Yes, let's.</p>${quote}`);
    expect(own).toContain("Yes, let's.");
    expect(own).not.toContain("old words");
    expect(own).not.toContain("wrote:");
  });

  it("leaves no empty lines behind, but keeps a picture that ends the answer", () => {
    expect(htmlWithoutQuote(`<p>Yes</p><br><div><br></div>${quote}`)).toBe(
      "<p>Yes</p>",
    );
    expect(htmlWithoutQuote(`<p>Yes</p><img src="cid:a"><br>${quote}`)).toBe(
      '<p>Yes</p><img src="cid:a">',
    );
  });

  it("leaves out all that follows Outlook's mark", () => {
    const own = htmlWithoutQuote(
      '<p>Fine by me</p><div id="appendonsend"></div><hr><div>From: Robin</div>',
    );
    expect(own).toContain("Fine by me");
    expect(own).not.toContain("From: Robin");
  });

  it("keeps the mail whole when something is only there", () => {
    expect(htmlWithoutQuote("<p>No quote here</p>")).toBeNull();
    expect(htmlWithoutQuote(quote)).toBeNull();
    expect(htmlWithoutQuote(`<p>Top</p>${quote}<p>And below</p>`)).toBeNull();
    expect(
      htmlWithoutQuote(
        `<p>See this</p>${quote.replace("On Monday, Robin wrote:", "---------- Forwarded message ----------")}`,
      ),
    ).toBeNull();
  });

  it("does the same with plain text", () => {
    expect(
      textWithoutQuote(
        "Yes!\n\nOn Monday, Robin\n<r@x.se> wrote:\n> Old\n> words\n",
      ),
    ).toBe("Yes!");
    expect(textWithoutQuote("Only this")).toBeNull();
    expect(textWithoutQuote("> Shall we?\nYes\n> And then?\n")).toBeNull();
    expect(textWithoutQuote("> Only a quote")).toBeNull();
  });
});

describe("a mail of only words", () => {
  it("is told from a designed one", () => {
    expect(isPlainLetter('<div style="color:#222">Hi</div>')).toBe(true);
    expect(isPlainLetter('<p style="background-color: #ffffff">Hi</p>')).toBe(
      true,
    );
    expect(isPlainLetter('<img src="cid:a">')).toBe(true);
    for (const designed of [
      "<table><tr><td>Sale</td></tr></table>",
      '<img src="https://example.com/a.png">',
      '<div style="background:#102030">Hi</div>',
      '<body bgcolor="#eee">Hi</body>',
    ])
      expect(isPlainLetter(designed)).toBe(false);
  });
});
