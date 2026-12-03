# Review Reply JSON After Prose Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Review reply that opens with prose and then gives its JSON object without a fence is parsed, so the Review try is not lost.

**Architecture:** `jsonText` in `plugin/bin/lib/engine/findings.js` picks the text `parseReply` parses. It gains one rule after its two existing ones, and only when there is no fenced block and the whole text does not parse: the text from the first line that begins with `{` (in column 0) to the end, used only if that text parses. Otherwise it returns the whole text as today, so the refusal reason is unchanged.

**Tech Stack:** Node 18+, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-02T213235-record-6483/work/6483-spec.md` (record #6483). Deliverable 1, the measurement, is done and posted on #6483.

## Global Constraints

- No brief or other scored file changes (`plugin/engine/process.json`, `plugin/engine/briefs/*`, `docs/workers/*`), so `plugin/engine/scored.json` is untouched.
- A reply with two candidate objects stays refused. Fail rather than guess. A candidate begins at a line-starting `{`; braces inside prose are prose (spec Deliverable 2).
- `MAX_REPLY_BYTES` and every shape check after the parse are unchanged.
- Scope keywords: jsonText, parseReply

## Review Focus

- Prose whose own text holds a line beginning with `{` before the object, for example a code sample: the suffix from that line does not parse, so the reply is refused, not misread.
- An object followed by more prose: the suffix does not parse, so refused.
- A fenced block that is present but invalid: still the fence's text and its error, with no fallback to a bare object elsewhere.
- A pretty-printed object (inner lines indented) after prose: its first line `{` is in column 0, so it parses.
- An empty reply or one over the byte cap: refused before `jsonText`, as today.

---

### Task 1: Read a bare JSON object that follows prose

**Files:**
- Modify: `plugin/bin/lib/engine/findings.js` (`jsonText`, lines 28-45)
- Test: `tests/bin-lib/engine/review.test.js`

**Interfaces:**
- Consumes: `F.parseReply(text, { openIds })` → `{ ok: true, reply } | { ok: false, why }`; the test file's `reply()` and `finding()` helpers.
- Produces: `jsonText(text: string): string`, unchanged signature and still not exported.

- [ ] **Step 1: Write the failing test**

Add after the existing `parseReply: a js fence before the json fence…` test:

```js
test('parseReply: a bare object after prose parses; two objects, or prose after the object, are refused (#6483)', () => {
  const opts = { openIds: [] };
  const body = reply([finding()]);
  // the measured shape: one sentence of prose, a blank line, the object to the end
  const measured = F.parseReply(`I'm finishing the review. I found one defect in the dispatch path.\n\n${JSON.stringify(body)}`, opts);
  assert.strictEqual(measured.ok, true, measured.why);
  assert.strictEqual(measured.reply.findings.length, 1);
  const pretty = F.parseReply(`Checked the diff.\n${JSON.stringify(body, null, 2)}\n`, opts);
  assert.strictEqual(pretty.ok, true, pretty.why);
  const two = F.parseReply(`First:\n${JSON.stringify({ nonsense: true })}\nThen:\n${JSON.stringify(body)}`, opts);
  assert.strictEqual(two.ok, false);
  assert.match(two.why, /^the reply is not JSON: /);
  const after = F.parseReply(`Done.\n${JSON.stringify(body)}\nThat is all.`, opts);
  assert.strictEqual(after.ok, false);
  const sample = F.parseReply(`The code reads:\n{ a: 1 }\nso:\n${JSON.stringify(body)}`, opts);
  assert.strictEqual(sample.ok, false);
  // braces inside prose are prose, not a candidate: only a line-starting `{` begins one
  const inline = F.parseReply(`I'll answer as {"findings": []} with the \`{reason}\` slot filled.\n${JSON.stringify(body)}`, opts);
  assert.strictEqual(inline.ok, true, inline.why);
  // a non-json fence holding a line-starting `{`, then the object: the first candidate does not run to the end
  const jsFence = F.parseReply(`Look:\n\`\`\`js\n{ a: 1 }\n\`\`\`\nThen:\n${JSON.stringify(body)}`, opts);
  assert.strictEqual(jsFence.ok, false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern="bare object after prose" tests/bin-lib/engine/review.test.js`
Expected: FAIL after Step 1. `measured.ok` is false with `the reply is not JSON: Unexpected token 'I'…`.

- [ ] **Step 3: Implement the third rule in `jsonText(text)`**

With no `json` or bare fenced block: return `text.trim()` when it parses. Otherwise find the first line matching `/^\{/`. Return the text from that line to the end, trimmed, when it parses, else `text.trim()`. Update the function's leading comment to name the third rule and that a failed suffix leaves today's whole-text reason. `parseReply` is unchanged.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node tools/run-tests.js tests/bin-lib/engine/review.test.js`
Expected: PASS, every test in the file (the existing `'not json'` refusal and fence tests included).

- [ ] **Step 5: Prove the new test discriminates**

Revert only Step 3's rule (whole text or fence as before) and re-run Step 2's command. Expected: FAIL on `measured.ok`. Restore.

- [ ] **Step 6: Quote Deliverable 1's counts in the PR body (AC1)**

The controller (not the implementer) adds #6483's shape/count table to PR #6493's body: a fence alone 2, prose then a fence 2, a bare object alone 1, prose then a bare object 1 (the failing shape).

- [ ] **Step 7: Commit**

```bash
git add plugin/bin/lib/engine/findings.js tests/bin-lib/engine/review.test.js
git commit -m "Read a bare JSON object that follows prose in a Review reply — the engine kept losing a Review try to a reply that opened with a sentence (#6483)"
```
