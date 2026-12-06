import sharp from "sharp";
import Tesseract from "tesseract.js";

const OCR_LANGUAGE_PATH =
  "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int";
const NUMBER_TOKEN = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)`;

export type ReceiptAmountErrorCode = "unreadable" | "mismatch" | "unavailable";

export class ReceiptAmountVerificationError extends Error {
  constructor(readonly code: ReceiptAmountErrorCode) {
    super(code);
    this.name = "ReceiptAmountVerificationError";
  }
}

function amountToCents(token: string): number | null {
  if (!new RegExp(`^${NUMBER_TOKEN}(?:\\.\\d{1,2})?$`).test(token)) {
    return null;
  }
  const [whole, fraction = ""] = token.replace(/,/g, "").split(".");
  const amount = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

export function extractReceiptAmountCents(text: string): number[] {
  const amounts = new Set<number>();
  const normalized = text.normalize("NFKC");
  const currencyAmounts = new RegExp(
    String.raw`(^|[^A-Z0-9])(?:₱|PHP|P)\s*(${NUMBER_TOKEN}(?:\.\d{1,2})?)(?![\d.,])`,
    "gi",
  );
  const decimalAmounts = new RegExp(
    String.raw`(^|[^\d.,])(${NUMBER_TOKEN}\.\d{2})(?![\d.,])`,
    "g",
  );

  for (const [pattern, group] of [
    [currencyAmounts, 2],
    [decimalAmounts, 2],
  ] as const) {
    for (const match of normalized.matchAll(pattern)) {
      const cents = amountToCents(match[group]);
      if (cents !== null) amounts.add(cents);
    }
  }
  return [...amounts];
}

export function classifyReceiptAmount(
  text: string,
  expectedAmountCents: number,
): "match" | "mismatch" | "unreadable" {
  const amounts = extractReceiptAmountCents(text);
  if (!amounts.length) return "unreadable";
  return amounts.includes(expectedAmountCents) ? "match" : "mismatch";
}

async function createReceiptImageVariants(image: Buffer): Promise<Buffer[]> {
  try {
    const metadata = await sharp(image, { limitInputPixels: 20_000_000 }).metadata();
    if (!metadata.width || !metadata.height) {
      throw new ReceiptAmountVerificationError("unreadable");
    }
    const source = await sharp(image, { limitInputPixels: 20_000_000 })
      .rotate()
      .resize({
        width: 2400,
        height: 2400,
        fit: "inside",
        withoutEnlargement: false,
      })
      .png()
      .toBuffer();
    const grayscale = await sharp(source).greyscale().normalize().png().toBuffer();
    const enhanced = await sharp(grayscale)
      .linear(1.5, -48)
      .png()
      .toBuffer();
    const threshold = await sharp(enhanced).threshold(150).png().toBuffer();
    return [source, grayscale, enhanced, threshold];
  } catch (error) {
    if (error instanceof ReceiptAmountVerificationError) throw error;
    throw new ReceiptAmountVerificationError("unreadable");
  }
}

export async function verifyReceiptAmount(
  image: Buffer,
  expectedAmountCents: number,
): Promise<void> {
  const variants = await createReceiptImageVariants(image);
  const detectedAmounts = new Set<number>();
  let worker: Awaited<ReturnType<typeof Tesseract.createWorker>> | undefined;
  try {
    worker = await Tesseract.createWorker("eng", Tesseract.OEM.LSTM_ONLY, {
      langPath: OCR_LANGUAGE_PATH,
      logger: () => undefined,
    });
    await worker.setParameters({
      tessedit_pageseg_mode: Tesseract.PSM.SPARSE_TEXT,
      preserve_interword_spaces: "1",
      user_defined_dpi: "300",
    });
    for (const variant of variants) {
      const { data } = await worker.recognize(variant);
      if (classifyReceiptAmount(data.text, expectedAmountCents) === "match") {
        return;
      }
      const amounts = extractReceiptAmountCents(data.text);
      amounts.forEach((amount) => detectedAmounts.add(amount));
    }
  } catch {
    throw new ReceiptAmountVerificationError("unavailable");
  } finally {
    if (worker) {
      await worker.terminate().catch(() => {
        console.error("Could not stop the payment receipt OCR worker.");
      });
    }
  }

  if (!detectedAmounts.size) {
    throw new ReceiptAmountVerificationError("unreadable");
  }
  throw new ReceiptAmountVerificationError("mismatch");
}
