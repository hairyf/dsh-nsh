// Node treats argv[1] as a path and may replace or collapse slashes in the fingerprint.
const fs = require("node:fs");
const prompt = process.report.getReport().header.commandLine[1] || "";
const [title, detail] = prompt.split(/\r?\n/, 2);
const key = /^([A-Z0-9-]{1,48}) key fingerprint is (SHA256:[A-Za-z0-9/+]{43})\.$/.exec(detail);
if (
  !key ||
  !title.startsWith("The authenticity of host ") ||
  !prompt.trimEnd().endsWith("Are you sure you want to continue connecting (yes/no/[fingerprint])?")
) process.exit(1);
const [, kind, fingerprint] = key;
fs.writeFileSync(__dirname + "/prompt", kind + " " + fingerprint, { flag: "wx", mode: 0o600 });
// Never answer "yes". Let OpenSSH independently check the literal fingerprint.
fs.writeSync(1, fingerprint === process.env.NSH_TRUST_FINGERPRINT ? fingerprint + "\n" : "no\n");
process.exit(0);
