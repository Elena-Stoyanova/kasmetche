import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [cloudflare()],
	build: { chunkSizeWarningLimit: 800 },
	fmt: { useTabs: true, ignorePatterns: ["index.html", "archive/**", ".claude/**", "public/**"] },
	lint: { ignorePatterns: ["archive/**"], options: { typeAware: true, typeCheck: true } },
});
