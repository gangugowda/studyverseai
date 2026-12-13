import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { saveUpload, readUpload, deleteUpload } from "../lib/storage.ts";
import { StorageConfigError } from "../lib/db.ts";

test("upload storage requires Blob on Vercel and supports local files", async () => {
  const oldVercel=process.env.VERCEL, oldDir=process.env.STUDYVERSE_DATA_DIR;
  delete process.env.BLOB_READ_WRITE_TOKEN; process.env.VERCEL="1";
  await assert.rejects(saveUpload("a.txt",Buffer.from("x"),"text/plain"),StorageConfigError);
  delete process.env.VERCEL;
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"sv-upload-test-")); process.env.STUDYVERSE_DATA_DIR=dir;
  const ref=await saveUpload("a.txt",Buffer.from("hello"),"text/plain");
  assert.equal((await readUpload(ref))?.toString(),"hello");
  await deleteUpload(ref); assert.equal(await readUpload(ref),null);
  fs.rmSync(dir,{recursive:true,force:true});
  if(oldVercel===undefined)delete process.env.VERCEL;else process.env.VERCEL=oldVercel;
  if(oldDir===undefined)delete process.env.STUDYVERSE_DATA_DIR;else process.env.STUDYVERSE_DATA_DIR=oldDir;
});
