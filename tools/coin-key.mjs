// Makes the private link to the page with the bank details for donations (/coins).
// Run it yourself:  node tools/coin-key.mjs
// The link goes straight to the clipboard (on a Mac) and is never shown, so it cannot end up in
// a chat, a log or a screenshot. Only a fingerprint of its key is saved, in cloudflare.config.ts,
// which is safe to share. Running it again makes a new link and switches the old one off
// from the next publish.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const file = new URL("../cloudflare.config.ts", import.meta.url);
const line = /const COIN_KEY_HASH: string = "[0-9a-f]*";/;
const config = readFileSync(file, "utf8");
if (!line.test(config)) throw new Error("COIN_KEY_HASH is missing from cloudflare.config.ts");
const key = randomBytes(24).toString("base64url");
const hash = createHash("sha256").update(key).digest("hex");
// Copy first: if that fails, the old link keeps working.
execFileSync("pbcopy", { input: `https://kasmetche.app/coins#${key}` });
writeFileSync(file, config.replace(line, `const COIN_KEY_HASH: string = "${hash}";`));
console.log(
	"Your new private link is copied. Paste it into a private note now, before you copy anything else.\nIt works after the next publish.",
);
