/// <reference types="node" />
// Days of 今日の一問 planned outside Actions (with their 豆知識), sent in
// without the schedule key. The sender seals each batch with a public key
// (src/daily/incoming.pub.pem) into src/daily/incoming/<date>.enc, and the
// PR merges it as it is: nothing is committed back by a bot. Whoever holds
// DAILY_SCHEDULE_KEY (the publish in Deploy Web, the planning) derives the
// private key and adds the batches after the planned days when the
// schedule loads (schedule.ts). Only scripts and tests may import this.
// The repository is public, so nothing here may print an answer.
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from "node:crypto";

import { QUESTIONS } from "../data/questions";
import { addDays } from "./dates";
import type { DailyEntry } from "./schedule";

// Planned for 2026-10-28 to 11-08 while the repository was private; the
// plan became readable when it went public, so these are never used.
export const LEAKED = [
  "jam-04966",
  "jam-00709",
  "jam-13609",
  "daily-ja-08-11",
  "jam-12802",
  "jam-02590",
  "jam-01566",
  "jam-13544",
  "jam-13458",
  "jam-12432",
  "jam-07443",
  "jam-04573",
];

// PKCS#8 DER header of a raw 32-byte X25519 private key.
const X25519_PKCS8_PREFIX = Buffer.from(
  "302e020100300506032b656e04220420",
  "hex",
);

export function incomingPrivateKey(scheduleKey: Buffer): KeyObject {
  const raw = createHmac("sha256", scheduleKey)
    .update("daily-incoming-x25519")
    .digest();
  return createPrivateKey({
    key: Buffer.concat([X25519_PKCS8_PREFIX, raw]),
    format: "der",
    type: "pkcs8",
  });
}

export function incomingPublicKeyPem(scheduleKey: Buffer): string {
  return createPublicKey(incomingPrivateKey(scheduleKey))
    .export({ type: "spki", format: "pem" })
    .toString();
}

function sharedKey(secret: Buffer, ephemeral: Buffer): Buffer {
  return Buffer.from(
    hkdfSync("sha256", secret, ephemeral, "daily-incoming", 32),
  );
}

type Sealed = { v: 1; epk: string; iv: string; tag: string; data: string };

// ECIES: an ephemeral X25519 key, ECDH with the recipient, HKDF, AES-GCM.
export function sealIncoming(entries: DailyEntry[], publicPem: string): string {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  const epk = publicKey.export({ type: "spki", format: "der" });
  const key = sharedKey(
    diffieHellman({ privateKey, publicKey: createPublicKey(publicPem) }),
    epk,
  );
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([
    cipher.update(JSON.stringify(entries), "utf8"),
    cipher.final(),
  ]);
  const sealed: Sealed = {
    v: 1,
    epk: epk.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  };
  return `${JSON.stringify(sealed)}\n`;
}

export function openIncoming(text: string, scheduleKey: Buffer): DailyEntry[] {
  const sealed = JSON.parse(text) as Sealed;
  const epk = Buffer.from(sealed.epk, "base64");
  const key = sharedKey(
    diffieHellman({
      privateKey: incomingPrivateKey(scheduleKey),
      publicKey: createPublicKey({ key: epk, format: "der", type: "spki" }),
    }),
    epk,
  );
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(sealed.iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
  const body = Buffer.concat([
    decipher.update(Buffer.from(sealed.data, "base64")),
    decipher.final(),
  ]);
  return JSON.parse(body.toString("utf8")) as DailyEntry[];
}

export type MergeResult = {
  upcoming: DailyEntry[];
  // Dates and reasons only: these go to the public log.
  log: string[];
};

// Adds the incoming days, in their order, after the last planned day, but
// never before the first date they were planned for (when the schedule
// has run out). The result depends only on the files, not on the day it
// runs, so every publish places a batch on the same dates. Nothing planned
// is replaced, and no question is used twice: a batch already in the
// schedule adds nothing.
export function mergeIncoming(
  upcoming: readonly DailyEntry[],
  incoming: readonly DailyEntry[],
  options: { released: readonly DailyEntry[]; leaked: readonly string[] },
): MergeResult {
  const all = [...options.released, ...upcoming];
  const used = new Set([
    ...all.map((entry) => entry.questionId),
    ...options.leaked,
  ]);
  const sorted = [...incoming].sort((a, b) => a.date.localeCompare(b.date));
  const last = all.at(-1)?.date;
  const first = sorted[0]?.date ?? "";
  let date = last && addDays(last, 1) > first ? addDays(last, 1) : first;
  const added: DailyEntry[] = [];
  const log: string[] = [];
  for (const [index, entry] of sorted.entries()) {
    const question = QUESTIONS.find((item) => item.id === entry.questionId);
    if (!question || question.language !== "ja" || entry.opened.length === 0) {
      log.push(`incoming #${index + 1}: skipped (unknown question)`);
      continue;
    }
    if (used.has(entry.questionId)) {
      log.push(`incoming #${index + 1}: skipped (question already used)`);
      continue;
    }
    const trivia = entry.trivia?.trim();
    const length = trivia ? Array.from(trivia).length : 0;
    added.push({
      date,
      questionId: entry.questionId,
      opened: [...entry.opened],
      ...(trivia && length >= 30 && length <= 100 ? { trivia } : {}),
    });
    used.add(entry.questionId);
    log.push(
      `${date}: added${length >= 30 && length <= 100 ? " with trivia" : ""}`,
    );
    date = addDays(date, 1);
  }
  return { upcoming: [...upcoming, ...added], log };
}
