import assert from "node:assert/strict";
import test from "node:test";
import {
  ID_MISMATCH_MESSAGE,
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
  "SCHOOL ID\nStudent Name: Zairah Garcia\nStudent Number: 2026-001\nSt Mary's University";
const schoolBack =
  "SCHOOL ID BACK\nStudent Name: Zairah Garcia\nStudent Number: 2026-001\nSt Mary's University";
const licenseFront =
  "DRIVER'S LICENSE\nName: Zairah Garcia\nLicense No: N01-26-123456";
const licenseBack =
  "DRIVER'S LICENSE BACK\nName: Zairah Garcia\nLicense No: N01-26-123456";

test("accepts matching School ID and Driver's License images", () => {
  assert.doesNotThrow(() => verifyPair("school_id", schoolFront, schoolBack));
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

test("uses the selected ID type when readable OCR cannot classify either side", () => {
  const front = "Name: Alex Sample\nDate of Birth: 2000-01-02";
  const back = "Barcode 00012345";
  for (const selectedType of ["school_id", "national_id"]) {
    assert.doesNotThrow(() =>
      verifyPair(selectedType, front, back, 90, 90, "Alex Sample"),
    );
  }
});

test("allows manual name entry when readable OCR does not find a name label", () => {
  assert.doesNotThrow(() =>
    verifyPair(
      "school_id",
      "SCHOOL ID\nSTUDENT NUMBER: 2026-001\nSAMPLE UNIVERSITY",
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
      "school_id",
      schoolFront,
      "barcode 000112233\nSt Mary's University",
    ),
  );
});

test("accepts lower-confidence readable OCR and favors stronger type matches", () => {
  assert.doesNotThrow(() =>
    verifyPair("school_id", schoolFront, schoolBack, 35, 38),
  );
  assert.doesNotThrow(() =>
    identityVerificationTestHelpers.assertMatchingIdPasses(
      "school_id",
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
      "school_id",
      [
        {
          text: "SCHOOL ID\nStudent Name: GARCIA, ZAIRAH L.\nStudent Number: 2026-001",
          confidence: 72,
        },
      ],
      [{ text: schoolBack, confidence: 70 }],
      "Zairah L. García",
    ),
  );
  assert.doesNotThrow(() =>
    identityVerificationTestHelpers.assertMatchingIdPasses(
      "school_id",
      [
        {
          text: "SCHOOL ID\nStudent Name: Zairah Garcia, Jr.\nStudent Number: 2026-001",
          confidence: 72,
        },
      ],
      [{ text: schoolBack, confidence: 70 }],
      "Zairah Garcia",
    ),
  );
});

test("matches an unlabelled student name found by OCR without an ID number", () => {
  assert.doesNotThrow(() =>
    identityVerificationTestHelpers.assertMatchingIdPasses(
      "school_id",
      [
        {
          text: "BATANGAS STATE UNIVERSITY\nZAIRAH L. GARCIA",
          confidence: 68,
        },
      ],
      [
        {
          text: "SCHOOL ID BACK\nUniversity President\nCARD ID",
          confidence: 72,
        },
      ],
      "Zairah L. Garcia",
    ),
  );
});

test("allows an omitted middle initial but still checks first and last names", () => {
  assert.doesNotThrow(() =>
    identityVerificationTestHelpers.assertMatchingIdPasses(
      "school_id",
      [
        {
          text: "BATANGAS STATE UNIVERSITY\nZAIRAH L. GARCIA",
          confidence: 68,
        },
      ],
      [
        {
          text: "SCHOOL ID BACK\nUniversity President\nCARD ID",
          confidence: 72,
        },
      ],
      "Zairah Garcia",
    ),
  );
  assert.throws(() =>
    identityVerificationTestHelpers.assertMatchingIdPasses(
      "school_id",
      [
        {
          text: "BATANGAS STATE UNIVERSITY\nZAIRAH L. GARCIA",
          confidence: 68,
        },
      ],
      [
        {
          text: "SCHOOL ID BACK\nUniversity President\nCARD ID",
          confidence: 72,
        },
      ],
      "Zairah M. Garcia",
    ),
  );
});

test("rejects front/back images classified as different ID types", () => {
  for (const [selectedType, front, back] of [
    ["school_id", schoolFront, licenseBack],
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
        "school_id",
        schoolFront,
        "SCHOOL ID BACK\nStudent Name: Another Person\nStudent Number: 2026-001",
      ),
    (error) =>
      error instanceof VerificationError &&
      error.message === ID_MISMATCH_MESSAGE,
  );
});

test("rejects another person's same-type ID and mismatched ID numbers", () => {
  const classmateBack =
    "SCHOOL ID BACK\nStudent Name: Classmate Garcia\nStudent Number: 2026-002\nSt Mary's University";
  assert.throws(
    () => verifyPair("school_id", schoolFront, classmateBack),
    (error) =>
      error instanceof VerificationError &&
      error.message === ID_MISMATCH_MESSAGE,
  );
  assert.throws(
    () =>
      verifyPair(
        "school_id",
        schoolFront,
        schoolBack.replace("2026-001", "2026-002"),
      ),
    (error) =>
      error instanceof VerificationError &&
      error.message === ID_MISMATCH_MESSAGE,
  );
});

test("rejects an incorrect selected type, unreadable side, or conflicting registration name", () => {
  assert.throws(() => verifyPair("passport", schoolFront, schoolBack));
  assert.throws(
    () => verifyPair("school_id", schoolFront, "unreadable back", 90, 20),
  );
  assert.throws(() =>
    verifyPair("school_id", schoolFront, schoolBack, 90, 90, "Other Person"),
  );
});

test("rejects absent or identical image bytes before OCR", async () => {
  await assert.rejects(
    verifyIdentityImages(
      Buffer.alloc(0),
      "image/png",
      Buffer.alloc(0),
      "image/png",
      "school_id",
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
      "school_id",
      "Zairah Garcia",
    ),
    (error) =>
      error instanceof VerificationError &&
      error.message === ID_MISMATCH_MESSAGE,
  );
});
