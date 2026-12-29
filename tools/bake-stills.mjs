// Remakes the pictures in public/still that are shown until the 3D banica has loaded.
// Run it whenever the look of a banica or a base changes:
//   1. node tools/bake-stills.mjs
//   2. open the local app and run in the browser console:
//      await scene3d.bake((name, body) => fetch("http://127.0.0.1:4199/" + name, { method: "POST", body, headers: { "Content-Type": "text/plain" } }))
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";

const folder = new URL("../public/still/", import.meta.url);
createServer((request, response) => {
	response.setHeader("Access-Control-Allow-Origin", "http://localhost:4127");
	const name = (request.url ?? "").slice(1);
	if (request.method !== "POST" || !/^[a-z0-9]+\.(webp|json)$/.test(name)) {
		response.writeHead(400).end();
		return;
	}
	const parts = [];
	request.on("data", (part) => parts.push(part));
	request.on("end", () => {
		writeFileSync(new URL(name, folder), Buffer.concat(parts));
		response.end("ok", () => {
			if (name === "spots.json") process.exit(0);
		});
	});
}).listen(4199, "127.0.0.1");
