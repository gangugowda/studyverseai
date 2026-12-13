import test from "node:test";
import assert from "node:assert/strict";
import { markdownToPdf } from "../lib/pdf.ts";

test("PDF generator returns a valid PDF buffer", () => {
  const pdf = markdownToPdf("Study notes", "# Key ideas\n\nA concise summary.");
  assert.ok(pdf.length > 100);
  assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");
  assert.ok(pdf.includes(Buffer.from("%%EOF")));
});
