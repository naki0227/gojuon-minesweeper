// Choosing a day's question, shared by the weekly plan (plan.ts, seeded
// from the key) and the days a Claude Code session plans
// (incoming-cli.ts, seeded at random).
import { QUESTIONS } from "../../src/data/questions";
import type { Question } from "../../src/data/types";
import { isSpecialistCategory } from "../../src/data/specialistCategories";
import { buildPuzzle, samePromptPool } from "../../src/daily/puzzle";
import { seededRandom } from "../../src/daily/random";
import type { DailyEntry } from "../../src/daily/schedule";

// Questions never to use again (see src/daily/incoming.ts).
export { LEAKED } from "../../src/daily/incoming";

export const ELIGIBLE: readonly Question[] = QUESTIONS.filter(
  (question) =>
    question.language === "ja" &&
    question.length >= 4 &&
    question.length <= 6 &&
    !isSpecialistCategory(question.category),
);

// The first question in a random order that is unused and makes a fair
// puzzle, or null.
export function pickDay(
  date: string,
  used: ReadonlySet<string>,
  random: () => number,
): DailyEntry | null {
  const order = ELIGIBLE.filter((question) => !used.has(question.id))
    .map((question) => ({ question, key: random() }))
    .sort((a, b) => a.key - b.key);
  for (const { question } of order) {
    const opened = buildPuzzle(
      question,
      samePromptPool(question, QUESTIONS),
      seededRandom(`${date}:${question.id}`),
    );
    if (opened) return { date, questionId: question.id, opened };
  }
  return null;
}
