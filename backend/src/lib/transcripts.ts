import { prisma } from "./prisma.js";
import { maskSplitNumbers } from "./redact.js";

// Masks phone numbers that speech-to-text split across consecutive caller
// lines of one call (see redact.ts), rewriting only the lines that change.
//
// Each line is already masked on its own before it is stored. A short piece
// of a split number ("my number is 90") cannot be recognised until the line
// after it arrives, so this runs after every new line, again when the call
// ends, and again before the transcript is handed to the call reviewer. The
// last two cover lines that arrived out of order or at the same moment.
export async function maskSplitNumbersInCall(callId: string): Promise<void> {
  const lines = await prisma.callTranscriptLine.findMany({
    where: { callId },
    orderBy: { seq: "asc" },
    select: { id: true, role: true, text: true },
  });
  const masked = maskSplitNumbers(lines);
  await Promise.all(
    lines.flatMap((line, i) =>
      masked[i] === line.text
        ? []
        : [prisma.callTranscriptLine.update({ where: { id: line.id }, data: { text: masked[i] } })],
    ),
  );
}
