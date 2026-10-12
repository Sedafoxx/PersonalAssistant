#!/usr/bin/env node
// Throwaway: point the app's chat model at another tier, precisely.
//
// WHY A SCRIPT AND NOT A HAND EDIT: the model is one line in .env.local and it is the single biggest
// lever on behaviour, so switching it should be one explicit, reversible command rather than a manual
// edit nobody can review afterwards.
//
// Run: node scripts/_set-llm-model.mjs deepseek-v4-pro
//      node scripts/_set-llm-model.mjs            (prints the current setting)
import { readFileSync, writeFileSync } from "node:fs";

const path = new URL("../.env.local", import.meta.url);
const text = readFileSync(path, "utf8");
const current = /^LLM_MODEL=(.*)$/m.exec(text)?.[1] ?? "(not set)";
const wanted = process.argv[2];

if (!wanted) {
  console.log(`LLM_MODEL is currently "${current}"`);
  process.exit(0);
}

if (!/^LLM_MODEL=.*$/m.test(text)) {
  console.log("no LLM_MODEL line to replace — add one by hand so nothing else is touched");
  process.exit(1);
}

writeFileSync(path, text.replace(/^LLM_MODEL=.*$/m, `LLM_MODEL=${wanted}`));
console.log(`LLM_MODEL: "${current}" → "${wanted}"`);
