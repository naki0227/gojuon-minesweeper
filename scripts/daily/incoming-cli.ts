/// <reference types="node" />
// The incoming days of 今日の一問 (see src/daily/incoming.ts).
// Without the key (a Claude Code session):
//   npx tsx scripts/daily/incoming-cli.ts plan YYYY-MM-DD [days=7]
//     picks the days into src/daily/schedule.incoming.json (git-ignored),
//     where the 豆知識 are written by hand. The dates are an order and a
//     floor: the days go after the last planned one, never before these.
//   npx tsx scripts/daily/incoming-cli.ts seal
//     seals that file into src/daily/incoming/<first date>.enc and deletes
//     it. A PR with only that file is merged as it is.
// With DAILY_SCHEDULE_KEY (Actions):
//   ... incoming-cli.ts pubkey   prints the public key for incoming.pub.pem
import { randomInt } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import releasedSchedule from "../../src/daily/schedule.json";
import { incomingPublicKeyPem, sealIncoming } from "../../src/daily/incoming";
import {
  addDays,
  scheduleKey,
  type DailyEntry,
} from "../../src/daily/schedule";
import { LEAKED, pickDay } from "./pick";

const DIR = join(process.cwd(), "src/daily");
const PLAIN_FILE = join(DIR, "schedule.incoming.json");
const SEALED_DIR = join(DIR, "incoming");
const PUBLIC_KEY_FILE = join(DIR, "incoming.pub.pem");
const released = releasedSchedule as DailyEntry[];

function requireKey(): Buffer {
  const key = scheduleKey();
  if (!key) throw new Error("DAILY_SCHEDULE_KEY is not set");
  return key;
}

const [command, ...args] = process.argv.slice(2);
if (command === "plan") {
  const start = args[0];
  if (!start || !/^\d{4}-\d{2}-\d{2}$/.test(start)) {
    throw new Error("usage: plan YYYY-MM-DD [days]");
  }
  const days = Number(args[1] ?? 7);
  // Coming days are unknown here; loading the schedule drops any repeat.
  const used = new Set([
    ...released.map((entry) => entry.questionId),
    ...LEAKED,
  ]);
  const random = () => randomInt(2 ** 32) / 2 ** 32;
  const planned: DailyEntry[] = [];
  for (let i = 0; i < days; i += 1) {
    const entry = pickDay(addDays(start, i), used, random);
    if (!entry) throw new Error(`No puzzle found for ${addDays(start, i)}`);
    planned.push({ ...entry, trivia: "" });
    used.add(entry.questionId);
  }
  writeFileSync(PLAIN_FILE, `${JSON.stringify(planned, null, 2)}\n`);
  console.log(`Wrote ${PLAIN_FILE}; add the trivia, then run "seal".`);
} else if (command === "seal") {
  const entries = JSON.parse(readFileSync(PLAIN_FILE, "utf8")) as DailyEntry[];
  const first = [...entries].map((entry) => entry.date).sort()[0];
  if (!first) throw new Error(`${PLAIN_FILE} has no days`);
  const sealedFile = join(SEALED_DIR, `${first}.enc`);
  if (existsSync(sealedFile)) throw new Error(`${sealedFile} already exists`);
  mkdirSync(SEALED_DIR, { recursive: true });
  writeFileSync(
    sealedFile,
    sealIncoming(entries, readFileSync(PUBLIC_KEY_FILE, "utf8")),
  );
  rmSync(PLAIN_FILE);
  console.log(`Sealed ${entries.length} days into ${sealedFile}.`);
} else if (command === "pubkey") {
  process.stdout.write(incomingPublicKeyPem(requireKey()));
} else {
  console.error("usage: incoming-cli.ts plan | seal | pubkey");
  process.exit(2);
}
