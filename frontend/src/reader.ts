/** Finds the barcode in a picture. This is only loaded once someone scans. */

import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";
import { readCode } from "./scan";

// By default it comes from a server of someone else, which also needs a connection.
const ready = prepareZXingModule({
  overrides: { locateFile: () => wasmUrl },
  fireImmediately: true,
});

export const load = () => ready;

export async function findCode(picture: ImageData): Promise<string | null> {
  const found = await readBarcodes(picture, {
    formats: ["EAN13", "EAN8", "UPCA"],
    maxNumberOfSymbols: 1,
  });
  return found.map(({ text }) => readCode(text)).find((code) => code !== null) ?? null;
}
