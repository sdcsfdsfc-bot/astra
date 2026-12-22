import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const workerPath = resolve(projectRoot, "dist/server/index.js");
const source = await readFile(workerPath, 'utf8');

// A data URL forces ESM parsing even though the generated output has no package.json.
const moduleUrl = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const workerModule = await import(moduleUrl);
assert.equal(
  typeof workerModule.default?.fetch,
  "function",
  `${pathToFileURL(workerPath)} must export default.fetch`,
);

console.log("Artifact is valid ESM and exports default.fetch");

const workerFetch = workerModule.default.fetch;
const notesUrl = "https://astra.example/api/notes";
const identity = email => ({access: {getIdentity: async () => ({email})}});

const anonymous = await workerFetch(new Request(notesUrl), {}, {});
assert.equal(anonymous.status, 403);
assert.equal((await anonymous.json()).code, "AUTH_REQUIRED");

const unverified = await workerFetch(new Request(notesUrl, {
  headers: {"x-astra-account": encodeURIComponent("owner@example.com")},
}), {}, identity(undefined));
assert.equal(unverified.status, 403);

const otherAccount = await workerFetch(new Request(notesUrl + "/frobenius", {
  method: "PATCH",
  headers: {"x-astra-account": encodeURIComponent("owner@example.com")},
}), {}, identity("other@example.com"));
assert.equal(otherAccount.status, 409);

const sample = {id:"frobenius",board:"{}"};
const db = {
  prepare(sql) {
    assert.match(sql, /WHERE owner_id = \?/);
    return {bind(owner) {
      assert.equal(owner, "owner@example.com");
      return {all: async () => ({results:[sample]})};
    }};
  },
};
const signedIn = await workerFetch(new Request(notesUrl), {DB:db}, identity(" Owner@Example.com "));
assert.equal(signedIn.status, 200);
assert.equal(signedIn.headers.get("cache-control"), "no-store");
const data = await signedIn.json();
assert.deepEqual(data.account, {id:"owner@example.com",email:"owner@example.com"});
assert.equal(data.notes[0].id, "frobenius");

console.log("Verified Access identity, account isolation and account display");
