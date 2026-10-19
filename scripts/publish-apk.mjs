// PUBLISH THE ANDROID APP THE ONLY WAY THAT NEEDS NO STORE — 2026-10-19.
//
// His question: "can we deploy in the future somewhere else and then it says in my app, update available or
// check for updates or sth?"
//
// The answer this implements: the WEB deployment is the update channel. This script
//   1. reads versionCode/versionName straight from `nova-android/app/build.gradle.kts` (one source of truth — a
//      version that is copied by hand is a version that will be wrong exactly once),
//   2. copies the built APK to `public/nova.apk`,
//   3. writes `public/app-version.json`, which the app polls with its existing 30-minute worker.
//
// THE APK IS NOT COMMITTED. `.gitignore` holds `public/nova.apk`; `.vercelignore` does NOT exclude it, and the
// Vercel CLI uploads the working directory rather than the git tree — so the binary ships with the deploy and
// never enters the history. (`.vercelignore`'s own comment already records that `.gitignore` does not apply to a
// Vercel upload; this uses that fact instead of fighting it.)
//
//   node scripts/publish-apk.mjs            # publish what is built
//   node scripts/publish-apk.mjs --notes "Die Affirmation steht jetzt auf Widget und Lockscreen"
//
// Then deploy with the usual gate:  npm run ship -- --deploy

import { copyFileSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";

const ANDROID_DIR = join(process.cwd(), "..", "nova-android");
const GRADLE = join(ANDROID_DIR, "app", "build.gradle.kts");
const APK = join(ANDROID_DIR, "app", "build", "outputs", "apk", "debug", "app-debug.apk");
const TARGET_APK = join(process.cwd(), "public", "nova.apk");
const MANIFEST = join(process.cwd(), "public", "app-version.json");

const notesArg = process.argv.indexOf("--notes");
const notes =
  notesArg >= 0 && process.argv[notesArg + 1]
    ? process.argv[notesArg + 1]
    : "Neue Version der Nova-App.";

if (!existsSync(GRADLE)) {
  console.error(`cannot find ${GRADLE} — run this from the PersonalAssistant directory`);
  process.exit(1);
}
if (!existsSync(APK)) {
  console.error(
    `the APK is not built yet:\n  cd ../nova-android\n  set "JAVA_HOME=C:\\Program Files\\Android\\Android Studio\\jbr"\n  .\\gradlew.bat assembleDebug`
  );
  process.exit(1);
}

const gradle = readFileSync(GRADLE, "utf8");
const versionCode = Number((gradle.match(/versionCode\s*=\s*(\d+)/) ?? [])[1] ?? 0);
const versionName = (gradle.match(/versionName\s*=\s*"([^"]+)"/) ?? [])[1] ?? "";

if (!versionCode || !versionName) {
  console.error("could not read versionCode/versionName from build.gradle.kts — refusing to guess");
  process.exit(1);
}

// An APK that was built BEFORE the version was bumped would announce a version it does not contain: the app
// would update, still see itself as old, and be told again. So the artifact is checked, not assumed.
let builtVersionName = "";
try {
  const meta = JSON.parse(
    readFileSync(join(ANDROID_DIR, "app", "build", "outputs", "apk", "debug", "output-metadata.json"), "utf8")
  );
  builtVersionName = String(meta?.elements?.[0]?.versionName ?? "");
} catch {
  /* the metadata file is a courtesy, not a requirement */
}
if (builtVersionName && builtVersionName !== versionName) {
  console.error(
    `the APK is ${builtVersionName} but build.gradle.kts says ${versionName} — rebuild first:\n` +
      `  cd ../nova-android && .\\gradlew.bat assembleDebug`
  );
  process.exit(1);
}

copyFileSync(APK, TARGET_APK);
const sizeMb = (statSync(TARGET_APK).size / (1024 * 1024)).toFixed(1);

writeFileSync(
  MANIFEST,
  JSON.stringify(
    {
      versionCode,
      versionName,
      apkUrl: "/nova.apk",
      notes,
      publishedAt: new Date().toISOString(),
    },
    null,
    2
  ) + "\n"
);

console.log(`published ${versionName} (code ${versionCode}), ${sizeMb} MB`);
console.log(`  public/app-version.json  → what the app polls`);
console.log(`  public/nova.apk          → what it downloads (not in git)`);
console.log(`\nnow deploy it:  npm run ship -- --deploy`);
console.log(`the app checks within 30 minutes, or immediately when opened.`);

// One honest line about the signature, because a mismatch here is the one failure the notification cannot
// explain: Android refuses an update signed by a different key.
try {
  const out = execSync("keytool -printcert -jarfile \"" + TARGET_APK + "\"", { encoding: "utf8", stdio: "pipe" });
  const owner = (out.match(/Owner: (.+)/) ?? [])[1];
  if (owner) console.log(`signed by: ${owner.trim()}  (an update must carry the SAME key)`);
} catch {
  console.log("signed by: (could not read the certificate — this is fine, the install will tell you)");
}
