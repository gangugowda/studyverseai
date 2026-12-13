import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

test("serverless local mode rejects persistent storage instead of using tmp", async () => {
  process.env.VERCEL = "1"; delete process.env.TURSO_DATABASE_URL; delete process.env.LIBSQL_URL;
  const db = await import(`../lib/db.ts?serverless=${Date.now()}`);
  assert.throws(() => db.getDataDir(), db.StorageConfigError);
  delete process.env.VERCEL;
  (globalThis as { __svDbInit?: unknown }).__svDbInit = undefined;
});

test("local SQLite initializes lazily and supports async CRUD", async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "studyverse-test-"));
  process.env.STUDYVERSE_DATA_DIR = path.join(temp, "nested", "data");
  delete process.env.VERCEL; delete process.env.VERCEL_ENV; delete process.env.TURSO_DATABASE_URL; delete process.env.LIBSQL_URL;
  const db = await import(`../lib/db.ts?local=${Date.now()}`) as typeof import("../lib/db.ts");
  await db.run("CREATE TABLE test_rows (id TEXT PRIMARY KEY, value TEXT NOT NULL)");
  await db.run("INSERT INTO test_rows VALUES (?, ?)", "one", "first");
  assert.equal((await db.one<{value:string}>("SELECT value FROM test_rows WHERE id = ?", "one"))?.value, "first");
  assert.deepEqual((await db.all<{value:string}>("SELECT value FROM test_rows")).map(x=>x.value), ["first"]);
  await db.run("DELETE FROM test_rows WHERE id = ?", "one");
  assert.equal(await db.one("SELECT id FROM test_rows WHERE id = ?", "one"), undefined);
  fs.rmSync(temp,{recursive:true,force:true}); delete process.env.STUDYVERSE_DATA_DIR;
});
