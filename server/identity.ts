import { createHash } from "node:crypto";
import sharp from "sharp";
import Tesseract from "tesseract.js";
import { VerificationError } from "./verification.js";

export const ID_MISMATCH_MESSAGE =
  "The front and back of your ID do not match. Please upload the correct back image again.";
export const UNSUPPORTED_ID_MESSAGE =
  "We couldn't confidently identify this document as a supported ID. Please upload a valid supported ID with readable text.";

const MAX_ID_IMAGE_BYTES = 10 * 1024 * 1024;
const MIN_OCR_CONFIDENCE = 30;
const MIN_TYPE_CONFIDENCE = 55;
const MAX_OCR_DIMENSION = 2800;
const ID_TYPES = [
  "national_id",
  "drivers_license",
  "passport",
  "umid_sss_gsis",
  "philhealth",
  "postal_id",
  "prc_id",
  "voters_id",
  "tin_id",
];
const typePatterns: Array<[string, RegExp]> = [
  [
    "student_id",
    /\b(?:SCHOOL(?: ID| CARD)?|STUDENT(?: S)?(?: ID| CARD| NAME| NUMBER| NO)|UNIVERSITY ID|COLLEGE ID)\b/,
  ],
  [
    "national_id",
    /\b(?:PHILSYS|PHILID|NATIONAL ID|PHILIPPINE IDENTIFICATION(?: SYSTEM| CARD)?|PAMBANSANG PAGKAKAKILANLAN)\b/,
  ],
  [
    "drivers_license",
    /\b(?:DRIVER S LICENSE|DRIVERS LICENSE|DRIVING LICENSE|LAND TRANSPORTATION OFFICE|LTO)\b/,
  ],
  ["passport", /\bPASSPORT\b/],
  [
    "umid_sss_gsis",
    /\b(?:UMID|UNIFIED MULTI PURPOSE ID|SOCIAL SECURITY SYSTEM|SSS ID|GSIS ID)\b/,
  ],
  ["philhealth", /\b(?:PHILHEALTH|PHIL HEALTH)\b/],
  ["postal_id", /\b(?:POSTAL ID|PHILPOST)\b/],
  ["prc_id", /\b(?:PRC ID|PROFESSIONAL REGULATION COMMISSION)\b/],
  ["voters_id", /\b(?:VOTERS ID|VOTER S ID|COMELEC)\b/],
  [
    "tin_id",
    /\b(?:TIN ID|TIN NO|TIN NUMBER|TAXPAYER IDENTIFICATION NUMBER|BUREAU OF INTERNAL REVENUE|BIR)\b/,
  ],
];

function rejectMismatch(): never {
  throw new VerificationError(400, ID_MISMATCH_MESSAGE);
}

function normalizeText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function namesMatch(firstName: string, secondName: string): boolean {
  const nameParts = (value: string) => {
    const commaIndex = value.indexOf(",");
    const afterComma =
      commaIndex < 0 ? "" : normalizeText(value.slice(commaIndex + 1));
    const suffixes = new Set(["JR", "SR", "II", "III", "IV"]);
    const surnameFirst =
      commaIndex >= 0 &&
      afterComma.length > 0 &&
      !suffixes.has(afterComma);
    const normalized = normalizeText(
      surnameFirst
        ? `${value.slice(commaIndex + 1)} ${value.slice(0, commaIndex)}`
        : value,
    );
    const parts = normalized.split(" ").filter(Boolean);
    while (parts.length > 2 && suffixes.has(parts[parts.length - 1])) {
      parts.pop();
    }
    return parts;
  };
  const firstParts = nameParts(firstName);
  const secondParts = nameParts(secondName);
  if (
    firstParts.length < 2 ||
    secondParts.length < 2 ||
    firstParts[0] !== secondParts[0] ||
    firstParts[firstParts.length - 1] !==
      secondParts[secondParts.length - 1]
  ) {
    return false;
  }
  const firstMiddleNames = firstParts.slice(1, -1);
  const secondMiddleNames = secondParts.slice(1, -1);
  const sharedMiddleCount = Math.min(
    firstMiddleNames.length,
    secondMiddleNames.length,
  );
  return firstMiddleNames
    .slice(0, sharedMiddleCount)
    .every((name, index) => name[0] === secondMiddleNames[index][0]);
}

function textContainsName(text: string, fullName: string): boolean {
  if (
    text
      .split(/\r?\n/)
      .some((line) => line.includes(",") && namesMatch(line, fullName))
  ) {
    return true;
  }
  const textParts = normalizeText(text).split(" ").filter(Boolean);
  const nameParts = normalizeText(fullName).split(" ").filter(Boolean);
  if (nameParts.length < 2) return false;
  const expectedMiddleNames = nameParts.slice(1, -1);
  const compactName = nameParts.join("");
  const compactText = textParts.join("");
  if (compactText.includes(compactName)) return true;

  for (let firstNameIndex = 0; firstNameIndex < textParts.length; firstNameIndex += 1) {
    const detectedFirstName = textParts[firstNameIndex];
    const expectedFirstName = nameParts[0];
    const appendedInitial =
      detectedFirstName.length === expectedFirstName.length + 1 &&
      detectedFirstName.startsWith(expectedFirstName)
        ? detectedFirstName.slice(-1)
        : "";
    if (
      detectedFirstName !== expectedFirstName &&
      !appendedInitial
    ) {
      continue;
    }

    const lastNameIndex = textParts.indexOf(
      nameParts[nameParts.length - 1],
      firstNameIndex + 1,
    );
    if (lastNameIndex <= firstNameIndex) continue;

    const detectedMiddleNames = [
      ...(appendedInitial ? [appendedInitial] : []),
      ...textParts.slice(firstNameIndex + 1, lastNameIndex),
    ];
    if (
      !expectedMiddleNames.length ||
      !detectedMiddleNames.length ||
      expectedMiddleNames.some((expected) =>
        detectedMiddleNames.some((detected) => detected[0] === expected[0]),
      )
    ) {
      return true;
    }
  }
  return false;
}

function detectDocumentType(text: string): string | null {
  const normalized = normalizeText(text);
  const matches = typePatterns
    .filter(([, pattern]) => pattern.test(normalized))
    .map(([type]) => type);
  return matches.length === 1 ? matches[0] : null;
}

function detectDocumentTypeFromPasses(
  passes: OcrPass[],
  minimumConfidence = MIN_OCR_CONFIDENCE,
): string | null {
  const confidentPasses = passes.filter(
    (pass) => pass.confidence >= minimumConfidence && pass.text.trim(),
  );
  const detections = confidentPasses
    .map((pass) => ({
      type: detectDocumentType(pass.text),
      confidence: pass.confidence,
    }))
    .filter((pass): pass is { type: string; confidence: number } =>
      Boolean(pass.type),
    )
    .sort((first, second) => second.confidence - first.confidence);
  if (
    confidentPasses.some(
      (pass) => detectDocumentType(pass.text) === "student_id",
    )
  ) {
    return "student_id";
  }
  const strongest = detections[0];
  const runnerUp = detections.find((pass) => pass.type !== strongest?.type);
  if (
    !strongest ||
    (runnerUp && strongest.confidence - runnerUp.confidence < 10)
  ) {
    return null;
  }
  return strongest.type;
}

function extractIdFields(text: string): {
  fullName: string;
  idNumber: string;
  institution: string;
} {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const nameLabel =
    /^(?:(?:student|cardholder|holder|full)\s*)?name\s*[:\-]?\s*(.*)$/i;
  const nameIndex = lines.findIndex((line) => nameLabel.test(line));
  const nameMatch =
    nameIndex >= 0 ? lines[nameIndex].match(nameLabel) : null;
  const fullName =
    nameMatch?.[1].trim() ||
    (nameIndex >= 0 &&
    lines[nameIndex + 1] &&
    !/^(?:date|birth|address|id|student|license|passport)\b/i.test(
      lines[nameIndex + 1],
    )
      ? lines[nameIndex + 1]
      : "");
  const idLabel =
    /^(?:(?:student|school|license|driver'?s|passport|card|document)\s*)?(?:(?:id\s*)?(?:number|no\.?|#)|id)\s*[:#\-]?\s*(.*)$/i;
  let idNumber = "";
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(idLabel);
    if (!match) continue;
    const inlineValue = match[1].trim();
    const candidate =
      inlineValue ||
      (/^\d[\dA-Z\s-]{3,}$/i.test(lines[index + 1] || "")
        ? lines[index + 1]
        : "");
    if (candidate && /\d/.test(candidate) && normalizeText(candidate).length >= 4) {
      idNumber = candidate;
      break;
    }
  }
  const institution =
    lines.find(
      (line) =>
        /\b(?:university|college|institute|academy|elementary school|high school)\b/i.test(
          line,
        ) &&
        !/\b(?:university|college)\s+(?:president|rector|chancellor|registrar|dean)\b/i.test(
          line,
        ),
    ) || "";
  return { fullName, idNumber, institution };
}

type OcrPass = {
  text: string;
  confidence: number;
};

function assertMatchingIdPasses(
  selectedType: string,
  frontPasses: OcrPass[],
  backPasses: OcrPass[],
  registrationName: string,
): void {
  const readableFrontPasses = frontPasses.filter(
    (pass) => pass.confidence >= MIN_OCR_CONFIDENCE && pass.text.trim(),
  );
  const readableBackPasses = backPasses.filter(
    (pass) => pass.confidence >= MIN_OCR_CONFIDENCE && pass.text.trim(),
  );
  if (
    !ID_TYPES.includes(selectedType) ||
    readableFrontPasses.every((pass) => pass.text.trim().length < 8) ||
    readableBackPasses.every((pass) => pass.text.trim().length < 4)
  ) {
    rejectMismatch();
  }

  const frontType = detectDocumentTypeFromPasses(
    readableFrontPasses,
    MIN_TYPE_CONFIDENCE,
  );
  const backType = detectDocumentTypeFromPasses(
    readableBackPasses,
    MIN_TYPE_CONFIDENCE,
  );
  if (
    !frontType ||
    frontType === "student_id" ||
    backType === "student_id"
  ) {
    throw new VerificationError(400, UNSUPPORTED_ID_MESSAGE);
  }
  if (
    frontType !== selectedType ||
    (backType && backType !== selectedType)
  ) {
    rejectMismatch();
  }

  const registrationNameNormalized = normalizeText(registrationName);
  const frontNameCandidates = readableFrontPasses
    .map((pass) => extractIdFields(pass.text).fullName)
    .filter(Boolean);
  const frontNameMatches =
    Boolean(registrationNameNormalized) &&
    readableFrontPasses.some((pass) => {
      const fullName = extractIdFields(pass.text).fullName;
      return fullName
        ? namesMatch(fullName, registrationName)
        : textContainsName(pass.text, registrationName);
    });
  if (frontNameCandidates.length && !frontNameMatches) {
    throw new VerificationError(
      400,
      "The name detected on the front of your ID does not match the registration name.",
    );
  }

  const backFields = readableBackPasses
    .map((pass) => extractIdFields(pass.text))
    .find((fields) => fields.fullName || fields.idNumber);
  const frontNumber = normalizeText(
    readableFrontPasses
      .map((pass) => extractIdFields(pass.text))
      .find((fields) => fields.idNumber)?.idNumber || "",
  );
  const backName = normalizeText(backFields?.fullName || "");
  const backNumber = normalizeText(backFields?.idNumber || "");
  if (
    (backName && !namesMatch(backName, registrationName)) ||
    (frontNumber && backNumber && frontNumber !== backNumber)
  ) {
    rejectMismatch();
  }

}

function assertMatchingIdText(
  selectedType: string,
  frontText: string,
  frontConfidence: number,
  backText: string,
  backConfidence: number,
  registrationName: string,
): void {
  assertMatchingIdPasses(
    selectedType,
    [{ text: frontText, confidence: frontConfidence }],
    [{ text: backText, confidence: backConfidence }],
    registrationName,
  );
}

function validateImage(image: Buffer, mimeType: string): void {
  if (!Buffer.isBuffer(image) || image.length === 0 || image.length > MAX_ID_IMAGE_BYTES) {
    rejectMismatch();
  }
  const isJpeg =
    mimeType === "image/jpeg" &&
    image[0] === 0xff &&
    image[1] === 0xd8 &&
    image[2] === 0xff;
  const isPng =
    mimeType === "image/png" &&
    image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const isWebp =
    mimeType === "image/webp" &&
    image.toString("ascii", 0, 4) === "RIFF" &&
    image.toString("ascii", 8, 12) === "WEBP";
  if (!isJpeg && !isPng && !isWebp) rejectMismatch();
}

async function createOcrImageVariants(image: Buffer): Promise<Buffer[]> {
  const metadata = await sharp(image).metadata();
  if (!metadata.width || !metadata.height) rejectMismatch();

  const largestDimension = Math.max(metadata.width, metadata.height);
  const targetDimension = Math.round(
    largestDimension * Math.min(2, MAX_OCR_DIMENSION / largestDimension),
  );
  const source = await sharp(image)
    .rotate()
    .resize({
      width: targetDimension,
      height: targetDimension,
      fit: "inside",
    })
    .png()
    .toBuffer();
  const enhanced = await sharp(source)
    .greyscale()
    .linear(1.5, -64)
    .png()
    .toBuffer();
  const threshold = await sharp(enhanced).threshold(128).png().toBuffer();
  return [source, enhanced, threshold];
}

async function recognizeIdImage(
  worker: Awaited<ReturnType<typeof Tesseract.createWorker>>,
  image: Buffer,
): Promise<OcrPass[]> {
  const variants = await createOcrImageVariants(image);
  const passes: OcrPass[] = [];
  for (const [index, variant] of variants.entries()) {
    await worker.setParameters({
      tessedit_pageseg_mode:
        index === 1 ? Tesseract.PSM.SPARSE_TEXT : Tesseract.PSM.SINGLE_BLOCK,
      preserve_interword_spaces: "1",
      user_defined_dpi: "300",
    });
    const { data } = await worker.recognize(variant);
    if (data.text.trim()) {
      passes.push({
        text: data.text,
        confidence: Number.isFinite(data.confidence) ? data.confidence : 0,
      });
    }
  }
  return passes;
}

export async function verifyIdentityImages(
  frontImage: Buffer,
  frontMimeType: string,
  backImage: Buffer,
  backMimeType: string,
  selectedType: string,
  registrationName: string,
): Promise<void> {
  validateImage(frontImage, frontMimeType);
  validateImage(backImage, backMimeType);
  const frontHash = createHash("sha256").update(frontImage).digest("hex");
  const backHash = createHash("sha256").update(backImage).digest("hex");
  if (frontHash === backHash) rejectMismatch();

  let worker: Awaited<ReturnType<typeof Tesseract.createWorker>> | undefined;
  try {
    worker = await Tesseract.createWorker("eng", Tesseract.OEM.LSTM_ONLY, {
      langPath:
        "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int",
    });
    const frontPasses = await recognizeIdImage(worker, frontImage);
    const backPasses = await recognizeIdImage(worker, backImage);
    assertMatchingIdPasses(
      selectedType,
      frontPasses,
      backPasses,
      registrationName,
    );
  } catch (error) {
    if (error instanceof VerificationError) throw error;
    console.error("ID OCR verification failed.", error);
    throw new VerificationError(
      503,
      "ID verification could not be completed. Please try again.",
    );
  } finally {
    if (worker) {
      await worker.terminate().catch((error: unknown) => {
        console.error("Could not stop the ID OCR worker.", error);
      });
    }
  }
}

export const identityVerificationTestHelpers = {
  assertMatchingIdPasses,
  assertMatchingIdText,
};
