// Masks phone numbers in call transcripts.
//
// Callers read their number out, and speech-to-text writes it either as
// digits ("98765 43210", "+91-98765-43210") or as words ("nine eight seven six
// five ..."). Both are replaced with "[number]". A run counts as a phone
// number once it holds 5 or more digits, which leaves dates, times, prices and
// short counts ("2 sessions", "5 PM", "2026") readable.
//
// Two passes do the work:
//   maskPhoneNumbers   one line at a time, before the line is stored.
//   maskSplitNumbers   across consecutive caller lines, because speech-to-text
//                      often cuts a spoken number in two.

export const MASK = "[number]";
const MIN_DIGITS = 5;

// Digits, optionally separated by spaces, dashes, dots or brackets, with an
// optional leading "+". Captures the whole run so the count can be checked.
const DIGIT_RUN = /\+?\(?\d(?:[\s\-.()]*\d)+/g;

const DIGIT_WORDS: Record<string, number> = {
  zero: 1,
  oh: 1,
  o: 1,
  one: 1,
  two: 1,
  three: 1,
  four: 1,
  five: 1,
  six: 1,
  seven: 1,
  eight: 1,
  nine: 1,
  double: 2,
  triple: 3,
};

// A run of spoken digits ("nine eight seven, double four ..."), possibly mixed
// with written digits ("98 seven 6"), separated by spaces, commas or dashes.
const WORD_RUN = new RegExp(
  `\\b(?:${Object.keys(DIGIT_WORDS).join("|")}|\\d+)(?:[\\s,\\-]+(?:${Object.keys(DIGIT_WORDS).join("|")}|\\d+))+\\b`,
  "gi",
);

function digitsIn(run: string): number {
  return (run.match(/\d/g) ?? []).length;
}

function spokenDigitsIn(run: string): number {
  let count = 0;
  let pendingMultiplier = 1;
  for (const token of run.toLowerCase().split(/[\s,\-]+/)) {
    if (/^\d+$/.test(token)) {
      count += token.length * pendingMultiplier;
      pendingMultiplier = 1;
    } else if (token === "double" || token === "triple") {
      pendingMultiplier = token === "double" ? 2 : 3;
    } else if (token in DIGIT_WORDS) {
      count += pendingMultiplier;
      pendingMultiplier = 1;
    }
  }
  return count;
}

// A date written the way the customer record stores it ("2026-08-03") is not
// a phone number, even though it has eight digits.
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function maskPhoneNumbers(text: string): string {
  // Only runs with at least one spoken digit word; runs of written digits
  // alone are judged by DIGIT_RUN below, which knows about dates and commas.
  const spokenMasked = text.replace(WORD_RUN, (run) =>
    /[a-z]/i.test(run) && spokenDigitsIn(run) >= MIN_DIGITS ? MASK : run,
  );
  return spokenMasked.replace(DIGIT_RUN, (run) =>
    digitsIn(run) >= MIN_DIGITS && !ISO_DATE.test(run.trim()) ? MASK : run,
  );
}

// ── Numbers split across lines ────────────────────────────────────────────────
//
// "My number is 90" on one line and the rest on the next: each piece alone can
// be too short to count as a phone number, so the pieces are also judged
// together. When one caller line ends with digits and the next caller line
// starts with digits (or with an already-masked number), and together they
// reach the phone-number length, every piece is masked.

type Fragment = { start: number; end: number; digits: number };
type DigitToken = Fragment & { unambiguous: boolean };

// Spoken words that are almost always digits. "one", "oh", "o", "double" and
// "triple" also begin ordinary sentences ("One more thing", "Oh, sorry"), so
// on their own they do not make a fragment.
const UNAMBIGUOUS_WORDS = new Set(["zero", "two", "three", "four", "five", "six", "seven", "eight", "nine"]);

const LEADING_PUNCTUATION = /^[("+]+/;
const TRAILING_PUNCTUATION = /[).,!?;:"]+$/;

// Classifies one whitespace-separated token, ignoring punctuation around it.
function digitToken(raw: string, start: number): DigitToken | null {
  const end = start + raw.length;
  if (raw.includes(MASK)) {
    return { start, end, digits: MIN_DIGITS, unambiguous: true };
  }
  const core = raw.replace(LEADING_PUNCTUATION, "").replace(TRAILING_PUNCTUATION, "");
  if (core === "") return null;
  if (/^[\d\-.()]+$/.test(core) && /\d/.test(core)) {
    return { start, end, digits: digitsIn(core), unambiguous: true };
  }
  const word = core.toLowerCase();
  if (word in DIGIT_WORDS) {
    return { start, end, digits: DIGIT_WORDS[word], unambiguous: UNAMBIGUOUS_WORDS.has(word) };
  }
  return null;
}

// The run of digit tokens at one edge of a line, if it is a believable piece
// of a number.
function edgeFragment(text: string, edge: "start" | "end"): Fragment | null {
  const tokens = [...text.matchAll(/\S+/g)].map((m) => ({ raw: m[0], start: m.index }));
  const ordered = edge === "start" ? tokens : tokens.reverse();
  const run: DigitToken[] = [];
  for (const token of ordered) {
    const classified = digitToken(token.raw, token.start);
    if (!classified) break;
    run.push(classified);
  }
  if (run.length === 0) return null;
  if (!run.some((t) => t.unambiguous) && run.length < 2) return null;
  return {
    start: Math.min(...run.map((t) => t.start)),
    end: Math.max(...run.map((t) => t.end)),
    digits: run.reduce((sum, t) => sum + t.digits, 0),
  };
}

function isWholeLine(text: string, fragment: Fragment): boolean {
  return text.slice(0, fragment.start).trim() === "" && text.slice(fragment.end).trim() === "";
}

function maskSpan(text: string, fragment: Fragment): string {
  const piece = text.slice(fragment.start, fragment.end);
  // Sentence punctuation that trailed the number stays.
  const trailing = piece.match(TRAILING_PUNCTUATION)?.[0].replace(/[)"]/g, "") ?? "";
  return text.slice(0, fragment.start) + MASK + trailing + text.slice(fragment.end);
}

export type SpokenLine = { role: string; text: string };

// Returns the lines' texts with numbers that were split across consecutive
// caller lines masked. Lines that need no change come back unchanged.
export function maskSplitNumbers(lines: SpokenLine[]): string[] {
  const texts = lines.map((l) => l.text);
  const isCaller = (i: number) => lines[i]?.role === "caller";

  let i = 0;
  while (i < lines.length) {
    const first = isCaller(i) ? edgeFragment(texts[i], "end") : null;
    if (!first) {
      i += 1;
      continue;
    }

    // Follow the number forward for as long as the next caller line starts
    // with more of it. A line that is nothing but digits links both ways.
    const pieces: { index: number; fragment: Fragment }[] = [{ index: i, fragment: first }];
    let total = first.digits;
    let last = i;
    let lastIsWholeLine = false;
    while (isCaller(last + 1)) {
      const lead = edgeFragment(texts[last + 1], "start");
      if (!lead) break;
      last += 1;
      pieces.push({ index: last, fragment: lead });
      total += lead.digits;
      lastIsWholeLine = isWholeLine(texts[last], lead);
      if (!lastIsWholeLine) break;
    }

    if (pieces.length > 1 && total >= MIN_DIGITS) {
      for (const piece of pieces) {
        texts[piece.index] = maskSpan(texts[piece.index], piece.fragment);
      }
    }

    if (pieces.length === 1) {
      i += 1;
    } else {
      // A last line with words after its digits may end with the start of
      // another number, so it is looked at again; an all-digit line is done.
      i = lastIsWholeLine ? last + 1 : last;
    }
  }
  return texts;
}
