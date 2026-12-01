import { describe, expect, it } from "vitest";
import { maskPhoneNumbers, maskSplitNumbers } from "../lib/redact.js";

describe("maskPhoneNumbers", () => {
  it.each([
    ["My number is 9876543210.", "My number is [number]."],
    ["It's 98765 43210", "It's [number]"],
    ["Call +91-98765-43210 please", "Call [number] please"],
    ["(022) 2345 6789", "[number]"],
    ["nine eight seven six five four three two one zero", "[number]"],
    ["My number is nine eight seven, six five four, three two one zero.", "My number is [number]."],
    ["double nine eight seven six", "[number]"],
    ["98 seven six five four", "[number]"],
    ["It is 9000000002", "It is [number]"],
  ])("masks %j", (input, expected) => {
    expect(maskPhoneNumbers(input)).toBe(expected);
  });

  it.each([
    "Your appointment is at 5 PM tomorrow.",
    "I have 2 sessions left on my membership.",
    "The bill was 1,500 rupees, and then 12,000 for the package.",
    "Your last appointment was on 2026-08-03.",
    "Your last appointment was on August 3rd, 2026.",
    "Oh, one more thing: two of my dogs went.",
    "It took 45 minutes, from 10:30 to 11:15.",
    "Ticket 4521 was raised.",
  ])("leaves %j alone", (input) => {
    expect(maskPhoneNumbers(input)).toBe(input);
  });
});

describe("maskSplitNumbers", () => {
  const caller = (text: string) => ({ role: "caller", text });
  const agent = (text: string) => ({ role: "agent", text });
  const unchanged = (lines: { role: string; text: string }[]) => lines.map((l) => l.text);

  it("masks a number the transcriber split across two caller lines", () => {
    // Both taken from a real call, after the per-line pass had run.
    expect(maskSplitNumbers([caller("Yeah, mobile number is 90"), caller("[number]")])).toEqual([
      "Yeah, mobile number is [number]",
      "[number]",
    ]);
    expect(maskSplitNumbers([caller("Yes, sure. My mobile number is [number]"), caller("Zero Two")])).toEqual([
      "Yes, sure. My mobile number is [number]",
      "[number]",
    ]);
  });

  it("masks pieces that are each too short to count on their own", () => {
    expect(maskSplitNumbers([caller("It is 98"), caller("765 and that is it")])).toEqual([
      "It is [number]",
      "[number] and that is it",
    ]);
    expect(maskSplitNumbers([caller("nine eight"), caller("seven six five.")])).toEqual(["[number]", "[number]."]);
  });

  it("follows a number split across several lines", () => {
    expect(
      maskSplitNumbers([caller("My number is 98"), caller("76"), caller("54"), caller("3210 okay")]),
    ).toEqual(["My number is [number]", "[number]", "[number]", "[number] okay"]);
  });

  it("leaves short numbers that do not add up to a phone number", () => {
    const lines = [caller("I'll come at 5"), caller("30 if that works")];
    expect(maskSplitNumbers(lines)).toEqual(unchanged(lines));
  });

  it("does not join across an agent line", () => {
    const lines = [caller("My number is 98"), agent("Sorry, could you repeat that?"), caller("765 4321")];
    expect(maskSplitNumbers(lines)).toEqual(unchanged(lines));
  });

  it("does not treat ordinary words as digits", () => {
    const oh = [caller("My number is 9876"), caller("Oh, sorry, wait.")];
    expect(maskSplitNumbers(oh)).toEqual(unchanged(oh));
    const one = [caller("I paid 4500"), caller("One more thing.")];
    expect(maskSplitNumbers(one)).toEqual(unchanged(one));
  });

  it("leaves lines with nothing to mask alone", () => {
    const lines = [agent("Can you confirm your number?"), caller("Sure."), caller("It's on my account.")];
    expect(maskSplitNumbers(lines)).toEqual(unchanged(lines));
    expect(maskSplitNumbers([])).toEqual([]);
  });

  it("gives the same result when run again", () => {
    const once = maskSplitNumbers([caller("My number is 98"), caller("76"), caller("54"), caller("3210 okay")]);
    expect(maskSplitNumbers(once.map((text) => caller(text)))).toEqual(once);
  });
});
