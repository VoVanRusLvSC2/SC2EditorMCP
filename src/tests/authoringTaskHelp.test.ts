import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";
import { authoringGuide, helpFor, helpSections } from "../app/authoringGuide.js";

test("the complete guide stays compatible and every task can request bounded help", async () => {
  assert.equal(helpFor(), authoringGuide);
  assert.equal(helpFor("all"), authoringGuide);
  for (const section of helpSections) {
    const body = helpFor(section);
    assert.ok(body);
    if (section !== "all")
      assert.ok(JSON.stringify(body).length < JSON.stringify(authoringGuide).length);
  }
  assert.match(JSON.stringify(helpFor("mission")), /factory-raid\.json/);
  const galaxy = helpFor("galaxy");
  assert.ok("example" in galaxy && "source" in galaxy);
  const request = JSON.parse(await readFile(new URL("../../" + galaxy.example, import.meta.url), "utf8"));
  assert.equal(request.galaxy, galaxy.source);
  assert.ok(request.folders.length > 0);
  await access(new URL("../../" + request.map, import.meta.url));
});

test("the startup and module guides link to files supplied by the checkout", async () => {
  const root = new URL("../../", import.meta.url);
  for (const guide of ["README.md", "docs/AUTHORING_MODULES.md"]) {
    const url = new URL(guide, root);
    const markdown = await readFile(url, "utf8");
    for (const match of markdown.matchAll(/\[[^\]]+\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
      if (/^[a-z]+:/i.test(match[1])) continue;
      await access(new URL(match[1], url));
    }
  }
  for (const section of ["campaign", "mission", "galaxy", "heroes"] as const) {
    const workflow = helpFor(section);
    assert.ok("example" in workflow);
    await access(new URL(workflow.example, root));
  }
});
