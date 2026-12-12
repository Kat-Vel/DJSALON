import assert from "node:assert/strict";
import test from "node:test";
import {
  ID_MISMATCH_MESSAGE,
  UNSUPPORTED_ID_MESSAGE,
  identityVerificationTestHelpers,
  verifyIdentityImages,
} from "./identity.js";
import { VerificationError } from "./verification.js";

const verifyPair = (
  selectedType: string,
  frontText: string,
  backText: string,
  frontConfidence = 90,
  backConfidence = 90,
  name = "Zairah Garcia",
) =>
  identityVerificationTestHelpers.assertMatchingIdText(
    selectedType,
    frontText,
    frontConfidence,
    backText,
    backConfidence,
    name,
  );

const schoolFront =
  "PHILSYS NATIONAL ID\nName: Zairah Garcia\nNational ID Number: 1234-5678-9012";
const schoolBack =
  "PHILIPPINE IDENTIFICATION CARD\nName: Zairah Garcia\nNational ID Number: 1234-5678-9012";
const licenseFront =
  "DRIVER'S LICENSE\nName: Zairah Garcia\nLicense No: N01-26-123456";
const licenseBack =
  "DRIVER'S LICENSE BACK\nName: Zairah Garcia\nLicense No: N01-26-123456";

test("accepts matching National ID and Driver's License images", () => {
  assert.doesNotThrow(() => verifyPair("national_id", schoolFront, schoolBack));
  assert.doesNotThrow(() =>
    verifyPair("drivers_license", licenseFront, licenseBack),
  );
});

test("recognizes the Filipino title on a Philippine National ID", () => {
  assert.doesNotThrow(() =>
    verifyPair(
      "national_id",
      "PAMBANSANG PAGKAKAKILANLAN\nName: Alex Sample",
      "Barcode 00012345",
      90,
      90,
      "Alex Sample",
    ),
  );
});

test("rejects documents OCR cannot confidently classify", () => {
  const front = "Name: Alex Sample\nDate of Birth: 2000-01-02";
  const back = "Barcode 00012345";
  assert.throws(
    () => verifyPair("national_id", front, back, 90, 90, "Alex Sample"),
    (error) =>
      error instanceof VerificationError &&
      error.message === UNSUPPORTED_ID_MESSAGE,
  );
  assert.throws(
    () => verifyPair("national_id", schoolFront, schoolBack, 54, 90),
    (error) =>
      error instanceof VerificationError &&
      error.message === UNSUPPORTED_ID_MESSAGE,
  );
});

test("rejects student IDs even when a supported ID type is selected", () => {
  for (const studentIdText of [
    "SCHOOL ID\nStudent Name: Zairah Garcia\nStudent Number: 2026-001",
    "STUDENT'S ID\nName: Zairah Garcia\nID No: 2026-001",
    "UNIVERSITY STUDENT CARD\nStudent Name: Zairah Garcia",
  ]) {
    assert.throws(
      () =>
        verifyPair(
          "national_id",
          studentIdText,
          "SCHOOL ID BACK\nStudent Number: 2026-001",
        ),
      (error) =>
        error instanceof VerificationError &&
        error.message === UNSUPPORTED_ID_MESSAGE,
    );
  }
  assert.throws(
    () =>
      identityVerificationTestHelpers.assertMatchingIdPasses(
        "national_id",
        [
          { text: schoolFront, confidence: 90 },
          {
            text: "STUDENT ID\nStudent Name: Zairah Garcia",
            confidence: 85,
          },
        ],
        [{ text: schoolBack, confidence: 90 }],
        "Zairah Garcia",
      ),
    (error) =>
      error instanceof VerificationError &&
      error.message === UNSUPPORTED_ID_MESSAGE,
  );
});

test("allows manual name entry when readable OCR does not find a name label", () => {
  assert.doesNotThrow(() =>
    verifyPair(
      "national_id",
      "PHILSYS NATIONAL ID\nNATIONAL ID NUMBER: 1234-5678-9012",
      "Barcode 00012345",
      90,
      90,
      "Alex Sample",
    ),
  );
});

test("accepts a readable back that does not repeat the ID type or front details", () => {
  assert.doesNotThrow(() =>
    verifyPair(
      "national_id",
      schoolFront,
      "barcode 123456789012",
    ),
  );
});

test("accepts lower-confidence readable OCR and favors stronger type matches", () => {
  assert.doesNotThrow(() =>
    verifyPair("national_id", schoolFront, schoolBack, 55, 55),
  );
  assert.doesNotThrow(() =>
    identityVerificationTestHelpers.assertMatchingIdPasses(
      "national_id",
      [
        { text: schoolFront, confidence: 72 },
        { text: licenseFront, confidence: 38 },
      ],
      [
        { text: schoolBack, confidence: 70 },
        { text: licenseBack, confidence: 42 },
      ],
      "Zairah Garcia",
    ),
  );
});

test("matches diacritics, surname-first OCR, suffixes, and omitted middle names", () => {
  assert.doesNotThrow(() =>
    identityVerificationTestHelpers.assertMatchingIdPasses(
      "national_id",
      [
        {
          text: "PHILSYS NATIONAL ID\nName: GARCIA, ZAIRAH L.\nNational ID Number: 1234-5678-9012",
          confidence: 72,
        },
      ],
      [{ text: schoolBack, confidence: 70 }],
      "Zairah L. García",
    ),
  );
  assert.doesNotThrow(() =>
    identityVerificationTestHelpers.assertMatchingIdPasses(
      "national_id",
      [
        {
          text: "PHILSYS NATIONAL ID\nName: Zairah Garcia, Jr.\nNational ID Number: 1234-5678-9012",
          confidence: 72,
        },
      ],
      [{ text: schoolBack, confidence: 70 }],
      "Zairah Garcia",
    ),
  );
});

test("matches an unlabelled name found by OCR without an ID number", () => {
  assert.doesNotThrow(() =>
    identityVerificationTestHelpers.assertMatchingIdPasses(
      "national_id",
      [
        {
          text: "PHILIPPINE IDENTIFICATION CARD\nZAIRAH L. GARCIA",
          confidence: 68,
        },
      ],
      [
        {
          text: "PHILIPPINE IDENTIFICATION CARD\nCARD ID",
          confidence: 72,
        },
      ],
      "Zairah L. Garcia",
    ),
  );
});

test("rejects front/back images classified as different ID types", () => {
  for (const [selectedType, front, back] of [
    ["national_id", schoolFront, licenseBack],
    ["drivers_license", licenseFront, schoolBack],
  ]) {
    assert.throws(
      () => verifyPair(selectedType, front, back),
      (error) =>
        error instanceof VerificationError &&
        error.message === ID_MISMATCH_MESSAGE,
    );
  }
});

test("rejects a conflicting owner name found on the back", () => {
  assert.throws(
    () =>
      verifyPair(
        "national_id",
        schoolFront,
        "PHILIPPINE IDENTIFICATION CARD\nName: Another Person\nNational ID Number: 1234-5678-9012",
      ),
    (error) =>
      error instanceof VerificationError &&
      error.message === ID_MISMATCH_MESSAGE,
  );
});

test("rejects an incorrect selected type, unreadable side, or conflicting registration name", () => {
  assert.throws(() => verifyPair("passport", schoolFront, schoolBack));
  assert.throws(
    () => verifyPair("national_id", schoolFront, "unreadable back", 90, 20),
  );
  assert.throws(() =>
    verifyPair("national_id", schoolFront, schoolBack, 90, 90, "Other Person"),
  );
});

test("rejects absent or identical image bytes before OCR", async () => {
  await assert.rejects(
    verifyIdentityImages(
      Buffer.alloc(0),
      "image/png",
      Buffer.alloc(0),
      "image/png",
      "national_id",
      "Zairah Garcia",
    ),
    (error) =>
      error instanceof VerificationError &&
      error.message === ID_MISMATCH_MESSAGE,
  );
  const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  await assert.rejects(
    verifyIdentityImages(
      image,
      "image/png",
      image,
      "image/png",
      "national_id",
      "Zairah Garcia",
    ),
    (error) =>
      error instanceof VerificationError &&
      error.message === ID_MISMATCH_MESSAGE,
  );
});
