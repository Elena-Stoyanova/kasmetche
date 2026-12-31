import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import start from "../migrations/0001_start.sql?raw";
import steam from "../migrations/0002_steam.sql?raw";
import coins from "../migrations/0003_coins.sql?raw";
import settings from "../migrations/0004_settings.sql?raw";
import { nextNewYear } from "../src/index.ts";

let ip = 0;
const call = async (method: string, path: string, body?: unknown, code?: string, from?: string) => {
	const headers: Record<string, string> = { "CF-Connecting-IP": from ?? `10.0.0.${++ip}` };
	if (body) headers["Content-Type"] = "application/json";
	if (code) headers.Authorization = `Bearer ${code}`;
	const r = await exports.default.fetch(`https://k.test${path}`, {
		method,
		headers,
		body: body ? JSON.stringify(body) : undefined,
	});
	const raw = await r.text();
	// oxlint-disable-next-line typescript/no-explicit-any
	return { status: r.status, raw, data: JSON.parse(raw) as any };
};
const make = async () =>
	(
		await call("POST", "/api/banicas", {
			name: "Елена",
			kind: 1,
			tan: 2,
			base: 0,
			zone: "Europe/Sofia",
		})
	).data as {
		slug: string;
		code: string;
	};
const gift = (over = {}) => ({
	id: crypto.randomUUID(),
	shape: 3,
	color: 0,
	pattern: 3,
	text: "Тайно пожелание",
	from: "Мария",
	...over,
});
const midnight = (slug: string) =>
	env.DB.prepare("UPDATE banicas SET open_at = ? WHERE slug = ?")
		.bind(Date.now() - 1, slug)
		.run();

const DAY = 24 * 60 * 60 * 1000;
const secondOfJanuary = (slug: string) =>
	env.DB.prepare("UPDATE banicas SET open_at = ? WHERE slug = ?")
		.bind(Date.now() - DAY - 1, slug)
		.run();

beforeAll(async () => {
	vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 28, 12) });
	await env.DB.batch(
		(start + steam + coins + settings)
			.split(";")
			.filter((s) => s.trim())
			.map((s) => env.DB.prepare(s)),
	);
});

describe("New Year's midnight", () => {
	it("follows the owner's clock", () => {
		const now = Date.UTC(2026, 11, 28, 12);
		expect(nextNewYear(now, "Europe/Sofia")).toEqual({
			openAt: Date.UTC(2026, 11, 31, 22),
			year: 2027,
			season: true,
		});
		expect(nextNewYear(now, "America/New_York").openAt).toBe(Date.UTC(2027, 0, 1, 5));
		expect(nextNewYear(now, "nonsense").openAt).toBe(Date.UTC(2026, 11, 31, 22));
	});
});

describe("the season", () => {
	afterEach(() => void vi.setSystemTime(Date.UTC(2026, 11, 28, 12)));
	it("lets banici be made in December and on 1 January only", async () => {
		const status = async (now: number) => {
			vi.setSystemTime(now);
			const body = { name: "Елена", kind: 0, tan: 0, base: 0, zone: "Europe/Sofia" };
			return (await call("POST", "/api/banicas", body)).status;
		};
		expect(await status(Date.UTC(2027, 0, 1, 21, 59))).toBe(201);
		expect(await status(Date.UTC(2027, 0, 1, 22))).toBe(409);
		expect(await status(Date.UTC(2027, 5, 1))).toBe(409);
		expect(await status(Date.UTC(2027, 10, 30, 22))).toBe(201);
	});
});

describe("secrecy", () => {
	it("before midnight shows the owner only who each fortune is from, and friends nothing", async () => {
		const { slug, code } = await make();
		const g = gift();
		expect((await call("POST", `/api/banicas/${slug}/gifts`, g)).status).toBe(201);
		const shape = { shape: 3, color: 0, pattern: 3 };
		const friend = await call("GET", `/api/banicas/${slug}`);
		expect(friend.data.gifts).toEqual([shape]);
		for (const secret of [g.text, g.from, g.id, code]) expect(friend.raw).not.toContain(secret);
		const owner = await call("GET", `/api/banicas/${slug}`, undefined, code);
		expect(owner.data.gifts).toEqual([{ ...shape, from: g.from }]);
		for (const secret of [g.text, g.id, code]) expect(owner.raw).not.toContain(secret);
	});
	it("takes a fortune of 400 words with its line breaks, and no more", async () => {
		const { slug } = await make();
		const send = (text: string) => call("POST", `/api/banicas/${slug}/gifts`, { ...gift(), text });
		expect((await send(`Здраве!\n\n${"пожелание ".repeat(399)}`)).status).toBe(201);
		expect((await send("дума ".repeat(401))).status).toBe(400);
		expect((await send("а".repeat(4001))).status).toBe(400);
		expect((await send(" \n ")).status).toBe(400);
		const row = await env.DB.prepare("SELECT text FROM gifts WHERE slug = ?")
			.bind(slug)
			.first<{ text: string }>();
		expect(row?.text.startsWith("Здраве!\n\nпожелание")).toBe(true);
	});
	it("shows them after midnight to the owner only", async () => {
		const { slug, code } = await make();
		const g = gift();
		await call("POST", `/api/banicas/${slug}/gifts`, g);
		await midnight(slug);
		const friend = await call("GET", `/api/banicas/${slug}`);
		expect(friend.raw).not.toContain(g.text);
		expect(friend.raw).not.toContain(g.from);
		const owner = await call("GET", `/api/banicas/${slug}`, undefined, code);
		expect(owner.data.gifts[0]).toMatchObject({ text: g.text, from: g.from, opened: false });
		expect(owner.raw).not.toContain(g.id);
		const { n } = owner.data.gifts[0];
		expect((await call("POST", `/api/banicas/${slug}/gifts/${n}/open`)).status).toBe(401);
		expect(
			(await call("POST", `/api/banicas/${slug}/gifts/${n}/open`, undefined, code)).status,
		).toBe(200);
		expect((await call("GET", `/api/banicas/${slug}`, undefined, code)).data.gifts[0].opened).toBe(
			true,
		);
	});
});

describe("codes", () => {
	it("rejects wrong codes and slows down guessing", async () => {
		const { slug } = await make();
		const other = await make();
		expect((await call("GET", `/api/banicas/${slug}`, undefined, other.code)).status).toBe(401);
		const statuses = [];
		for (let i = 0; i < 25; i++)
			statuses.push(
				(await call("GET", `/api/banicas/${slug}`, undefined, "WRONGONE", "10.9.9.9")).status,
			);
		expect(statuses[0]).toBe(401);
		expect(statuses.at(-1)).toBe(429);
	});
	it("stores only a hash", async () => {
		const { slug, code } = await make();
		const row = await env.DB.prepare("SELECT * FROM banicas WHERE slug = ?").bind(slug).first();
		expect(JSON.stringify(row)).not.toContain(code);
	});
	it("lets only the owner change the banica", async () => {
		const { slug, code } = await make();
		const look = { kind: 2, tan: 3, base: 2 };
		expect((await call("PATCH", `/api/banicas/${slug}`, look)).status).toBe(401);
		expect((await call("PATCH", `/api/banicas/${slug}`, look, code)).status).toBe(200);
		expect((await call("GET", `/api/banicas/${slug}`)).data).toMatchObject({ ...look, steam: 0 });
		// A page from before steam existed must not switch it off.
		await call("PATCH", `/api/banicas/${slug}`, { ...look, steam: 3 }, code);
		await call("PATCH", `/api/banicas/${slug}`, look, code);
		expect((await call("GET", `/api/banicas/${slug}`)).data).toMatchObject({ ...look, steam: 3 });
		// Steam, hearts, stars and powdered sugar at once.
		await call("PATCH", `/api/banicas/${slug}`, { ...look, steam: 23 }, code);
		expect((await call("GET", `/api/banicas/${slug}`)).data).toMatchObject({ steam: 23 });
		for (const steam of [5, 8, 24])
			expect((await call("PATCH", `/api/banicas/${slug}`, { ...look, steam }, code)).status).toBe(
				400,
			);
	});
});

describe("fortunes", () => {
	it("counts a repeated send once and lets the sender delete it", async () => {
		const { slug } = await make();
		const g = gift();
		await call("POST", `/api/banicas/${slug}/gifts`, g);
		expect((await call("POST", `/api/banicas/${slug}/gifts`, g)).status).toBe(201);
		expect((await call("GET", `/api/banicas/${slug}`)).data.gifts).toHaveLength(1);
		await call("DELETE", `/api/banicas/${slug}/gifts/${crypto.randomUUID()}`);
		expect((await call("GET", `/api/banicas/${slug}`)).data.gifts).toHaveLength(1);
		await call("DELETE", `/api/banicas/${slug}/gifts/${g.id}`);
		expect((await call("GET", `/api/banicas/${slug}`)).data.gifts).toHaveLength(0);
	});
	it("stops at 60 even when many arrive together", async () => {
		const { slug } = await make();
		const sent = await Promise.all(
			Array.from({ length: 65 }, () => call("POST", `/api/banicas/${slug}/gifts`, gift())),
		);
		expect(sent.filter((r) => r.status === 201)).toHaveLength(60);
		expect(sent.find((r) => r.status !== 201)?.data).toEqual({ error: "full" });
	});
	it("can still be left on 1 January, and taken back until the owner opens them", async () => {
		const { slug, code } = await make();
		await midnight(slug);
		const [kept, gone] = [gift(), gift()];
		for (const g of [kept, gone])
			expect((await call("POST", `/api/banicas/${slug}/gifts`, g)).status).toBe(201);
		const friend = await call("GET", `/api/banicas/${slug}`);
		expect(friend.data).toMatchObject({ open: true, closed: false });
		expect(friend.data.closeAt - friend.data.openAt).toBe(DAY);
		expect(friend.raw).not.toContain(kept.text);
		const { n } = (await call("GET", `/api/banicas/${slug}`, undefined, code)).data.gifts[0];
		await call("POST", `/api/banicas/${slug}/gifts/${n}/open`, undefined, code);
		expect((await call("DELETE", `/api/banicas/${slug}/gifts/${kept.id}`)).data).toEqual({
			error: "read",
		});
		expect((await call("DELETE", `/api/banicas/${slug}/gifts/${gone.id}`)).status).toBe(200);
		expect((await call("GET", `/api/banicas/${slug}`)).data.gifts).toHaveLength(1);
	});
	it("closes on 2 January, and the owner can still read them", async () => {
		const { slug, code } = await make();
		const g = gift();
		await call("POST", `/api/banicas/${slug}/gifts`, g);
		await secondOfJanuary(slug);
		const owner = await call("GET", `/api/banicas/${slug}`, undefined, code);
		expect(owner.data).toMatchObject({ open: true, closed: true });
		expect(owner.data.gifts[0].text).toBe(g.text);
		expect((await call("POST", `/api/banicas/${slug}/gifts`, gift())).data).toEqual({
			error: "closed",
		});
		expect((await call("DELETE", `/api/banicas/${slug}/gifts/${g.id}`)).data).toEqual({
			error: "closed",
		});
	});
	it("can be left without a name", async () => {
		const { slug, code } = await make();
		expect((await call("POST", `/api/banicas/${slug}/gifts`, gift({ from: "" }))).status).toBe(201);
		const owner = await call("GET", `/api/banicas/${slug}`, undefined, code);
		expect(owner.data.gifts[0].from).toBe("");
	});
	it("rejects bad input", async () => {
		const { slug } = await make();
		for (const bad of [
			{ text: " " },
			{ text: "a".repeat(4001) },
			{ from: 5 },
			{ from: "a".repeat(25) },
			{ shape: 5 },
			{ color: "1" },
			{ id: "x" },
		])
			expect((await call("POST", `/api/banicas/${slug}/gifts`, gift(bad))).status).toBe(400);
		expect((await call("GET", "/api/banicas/zzzzzz")).status).toBe(404);
	});
});

describe("coins", () => {
	const KEY = "a key only the maker has";
	const link = async (url: string, key = KEY) => {
		const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
		const hex = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
		Object.assign(env, { DONATE_LINK: url, COIN_KEY_HASH: key && hex });
	};
	afterEach(() => link("", ""));
	it("are refused while there is no donation link", async () => {
		const { slug } = await make();
		for (const bad of ["", "https://evil.example/x", "https://revolut.me.evil.example/x"]) {
			await link(bad);
			const seen = (await call("GET", `/api/banicas/${slug}`)).data;
			expect(seen).toMatchObject({ coins: false, donate: null });
			const sent = await call("POST", `/api/banicas/${slug}/gifts`, gift({ coin: 1 }));
			expect(sent.status).toBe(400);
		}
	});
	it("can be paid by bank transfer once the maker has saved an IBAN", async () => {
		await link("https://revolut.me/example");
		const { slug, code } = await make();
		const offered = async () => (await call("GET", `/api/banicas/${slug}`)).data.bank;
		const save = (iban: string, key?: string) =>
			call("POST", "/api/bank", { name: "Мария Иванова", iban }, key);
		expect((await call("GET", "/api/bank")).status).toBe(404);
		for (const key of [undefined, code])
			expect((await save("BG80BNBG96611020345678", key)).status).toBe(401);
		expect((await save("BG80BNBG96611020345679", KEY)).data).toEqual({ error: "iban" });
		expect(await offered()).toBe(false);
		expect((await save("bg80 BNBG 9661 1020 3456 78", KEY)).status).toBe(200);
		expect(await offered()).toBe(true);
		const details = { name: "Мария Иванова", iban: "BG80BNBG96611020345678" };
		expect((await call("GET", "/api/bank")).data).toEqual(details);
		expect((await call("GET", "/api/bank", undefined, KEY)).data).toEqual({ bank: details });
		expect((await call("GET", "/api/bank", undefined, code)).status).toBe(401);
		// The banica itself never carries the details, only that they exist.
		expect((await call("GET", `/api/banicas/${slug}`)).raw).not.toContain(details.iban);
		expect((await save("", KEY)).status).toBe(200);
		expect(await offered()).toBe(false);
	});
	it("stay a surprise until midnight and need no payment", async () => {
		await link("https://revolut.me/example");
		const { slug, code } = await make();
		expect((await call("GET", `/api/banicas/${slug}`)).data).toMatchObject({
			coins: true,
			donate: "https://revolut.me/example",
		});
		expect((await call("POST", `/api/banicas/${slug}/gifts`, gift({ coin: 3 }))).status).toBe(400);
		const sent = gift({ coin: 2 });
		expect((await call("POST", `/api/banicas/${slug}/gifts`, sent)).status).toBe(201);
		const before = await call("GET", `/api/banicas/${slug}`, undefined, code);
		expect(before.data.gifts).toEqual([{ shape: 3, color: 0, pattern: 3, from: "Мария" }]);
		await midnight(slug);
		const after = await call("GET", `/api/banicas/${slug}`, undefined, code);
		expect(after.data.gifts[0].coin).toBe(2);
	});
});
