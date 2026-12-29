import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// A made-up ID, so local testing has its own database on this computer.
const LOCAL_DB = "00000000-0000-4000-8000-000000000001";
const ONLINE_DB = "5a0fa860-0550-4420-8b16-1076d8a7fe0b"; // EU

// Where friends send the €1 or €2 for a coin, such as "https://revolut.me/name".
// Anyone with a banica link can see it. While it is empty, the coin is hidden online.
const DONATE_LINK: string = "https://revolut.me/elenas02";

// Fingerprint of the key to the private page where the maker types the bank details (/coins).
// "node tools/coin-key.mjs" makes a new key and fills this in. While it is empty, nobody can open it.
const COIN_KEY_HASH: string = "4972267faf61c99e872e02cecf719a19f312a677f89a3e7c2baea9d577fb89dc";
// Local testing opens that page with http://localhost:4127/coins#local
const LOCAL_KEY_HASH = "25bf8e1a2393f1108d37029b3df5593236c755742ec93465bbafa9b290bddcf6";

export default defineConfig(({ mode }) => ({
	worker: {
		name: "kasmetche",
		compatibilityDate: "2026-12-16",
		entrypoint,
		// Keep workersDev on: links shared before this domain use the workers.dev address,
		// and adding a domain turns it off by default.
		domains: ["kasmetche.app"],
		workersDev: true,
		assets: { runWorkerFirst: ["/api/*", "/b/*"] },
		observability: { enabled: true, logs: { enabled: true } },
		env: {
			ASSETS: bindings.assets(),
			DB: bindings.d1({
				name: "kasmetche",
				id: mode === "development" ? LOCAL_DB : ONLINE_DB,
			}),
			DONATE_LINK: bindings.text(DONATE_LINK),
			COIN_KEY_HASH: bindings.text(mode === "development" ? LOCAL_KEY_HASH : COIN_KEY_HASH),
			COIN_TRIAL: bindings.text(mode === "development" ? "yes" : "no"),
			// Per visitor (IP): making banicas, leaving fortunes, guessing codes.
			MAKE_LIMIT: bindings.rateLimit({ namespace: "7301", simple: { limit: 10, period: 60 } }),
			GIFT_LIMIT: bindings.rateLimit({ namespace: "7302", simple: { limit: 30, period: 60 } }),
			CODE_LIMIT: bindings.rateLimit({ namespace: "7303", simple: { limit: 20, period: 60 } }),
		},
	},
}));
