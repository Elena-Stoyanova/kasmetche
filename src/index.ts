import { env } from "cloudflare:workers";

const MAX_GIFTS = 60;
/** Friends can add fortunes until 1 January is over on the owner's clock. */
const closeAt = (b: { open_at: number }): number => b.open_at + 24 * 60 * 60 * 1000;
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // nothing that looks alike
const COUNTS = { kind: 3, tan: 4, base: 3, steam: 24, shape: 5, color: 8, pattern: 5 };

interface Banica {
	slug: string;
	code_hash: string;
	name: string;
	made: number;
	open_at: number;
	year: number;
	kind: number;
	tan: number;
	base: number;
	steam: number;
}
interface Gift {
	n: number;
	shape: number;
	color: number;
	pattern: number;
	text: string;
	sender: string;
	opened: number;
	coin: number;
}
type Body = Record<string, unknown>;

class Problem extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
	) {
		super(code);
	}
}

const json = (data: unknown, status = 200): Response =>
	Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

function random(length: number): string {
	let out = "";
	while (out.length < length) {
		for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
			// 248 = 8 * 31: dropping the rest keeps every letter equally likely.
			if (b < 248 && out.length < length) out += LETTERS[b % 31];
		}
	}
	return out;
}

async function sha256(text: string): Promise<string> {
	const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}
const hashCode = (slug: string, code: string): Promise<string> => sha256(`${slug}:${code}`);

function text(body: Body, key: string, max: number): string {
	const raw = body[key];
	if (typeof raw !== "string") throw new Problem(400, "invalid");
	// oxlint-disable-next-line no-control-regex
	const clean = raw.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, " ").trim();
	if (!clean || clean.length > max) throw new Problem(400, "invalid");
	return clean;
}
/** A fortune: up to 400 words, and it keeps its line breaks. */
function fortune(body: Body): string {
	const raw = body.text;
	if (typeof raw !== "string" || raw.length > 5000) throw new Problem(400, "invalid");
	const clean = raw
		.replace(/\r\n?/g, "\n")
		// oxlint-disable-next-line no-control-regex
		.replace(/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, " ")
		.replace(/ *\n */g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
	if (!clean || clean.length > 4000 || clean.split(/\s+/).length > 400)
		throw new Problem(400, "invalid");
	return clean;
}
function choice(body: Body, key: keyof typeof COUNTS): number {
	const v = body[key];
	if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v >= COUNTS[key])
		throw new Problem(400, "invalid");
	return v;
}
/** What is above the banica: 0 nothing, or 8 + the sum of 1 steam, 2 hearts, 4 stars, 8 sugar.
 * 1 to 4 come from pages that knew one thing at a time. Still older pages send nothing. */
function steamOf(body: Body, otherwise: number): number {
	if (body.steam === undefined) return otherwise;
	const steam = choice(body, "steam");
	if (steam > 4 && steam < 9) throw new Problem(400, "invalid");
	return steam;
}
async function read(request: Request): Promise<Body> {
	if (!request.headers.get("Content-Type")?.startsWith("application/json"))
		throw new Problem(415, "invalid");
	const raw = await request.text();
	if (raw.length > 12000) throw new Problem(413, "invalid");
	try {
		const body: unknown = JSON.parse(raw);
		if (body && typeof body === "object" && !Array.isArray(body)) return body as Body;
	} catch {
		/* falls through to the error below */
	}
	throw new Problem(400, "invalid");
}
async function limit(limiter: RateLimit, request: Request): Promise<void> {
	const { success } = await limiter.limit({
		key: request.headers.get("CF-Connecting-IP") ?? "unknown",
	});
	if (!success) throw new Problem(429, "slow");
}

/** The next New Year's midnight on the clock of whoever makes the banica.
 * Banici are made in the season: December and 1 January. */
export function nextNewYear(
	now: number,
	zone: string,
): { openAt: number; year: number; season: boolean } {
	const wall = (ms: number, timeZone: string): number => {
		const parts = new Intl.DateTimeFormat("en-US", {
			timeZone,
			hourCycle: "h23",
			year: "numeric",
			month: "numeric",
			day: "numeric",
			hour: "numeric",
			minute: "numeric",
			second: "numeric",
		}).formatToParts(ms);
		const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
		return Date.UTC(
			get("year"),
			get("month") - 1,
			get("day"),
			get("hour"),
			get("minute"),
			get("second"),
		);
	};
	let timeZone = zone;
	try {
		wall(now, timeZone);
	} catch {
		timeZone = "Europe/Sofia";
	}
	const today = new Date(wall(now, timeZone));
	const year = today.getUTCFullYear() + 1;
	const season =
		today.getUTCMonth() === 11 || (today.getUTCMonth() === 0 && today.getUTCDate() === 1);
	const target = Date.UTC(year, 0, 1);
	const openAt = target - (wall(target, timeZone) - target);
	return { openAt, year, season };
}

async function find(slug: string): Promise<Banica> {
	const row = await env.DB.prepare("SELECT * FROM banicas WHERE slug = ?")
		.bind(slug)
		.first<Banica>();
	if (!row) throw new Problem(404, "missing");
	return row;
}
/** True for the owner, false with no code. A wrong code is an error. */
async function isOwner(request: Request, banica: Banica): Promise<boolean> {
	const code = request.headers.get("Authorization")?.replace(/^Bearer /, "");
	if (!code) return false;
	if ((await hashCode(banica.slug, code)) === banica.code_hash) return true;
	await limit(env.CODE_LIMIT, request);
	throw new Problem(401, "code");
}
async function ownerOnly(request: Request, banica: Banica): Promise<void> {
	if (!(await isOwner(request, banica))) throw new Problem(401, "code");
}

/* ---- donations: always optional. They go to the maker's Revolut or bank account, and the app
   does not know whether one was sent ---- */
const donateLink = (): string | null =>
	/^https:\/\/revolut\.me\/[\w.-]+$/.test(env.DONATE_LINK) ? env.DONATE_LINK : null;
const coinsOn = (): boolean => donateLink() !== null || env.COIN_TRIAL === "yes";
async function makerOnly(request: Request): Promise<void> {
	const key = request.headers.get("Authorization")?.replace(/^Bearer /, "");
	if (key && (await sha256(key)) === env.COIN_KEY_HASH) return;
	await limit(env.CODE_LIMIT, request);
	throw new Problem(401, "code");
}
interface Bank {
	name: string;
	iban: string;
}
/** For friends who pay by bank transfer. Kept in the database, so it is never in the code. */
async function bank(): Promise<Bank | null> {
	const row = await env.DB.prepare("SELECT value FROM settings WHERE name = 'bank'").first<{
		value: string;
	}>();
	return row ? (JSON.parse(row.value) as Bank) : null;
}
/** The check digits catch a mistyped letter or number. */
function validIban(iban: string): boolean {
	if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
	let rest = 0;
	for (const c of iban.slice(4) + iban.slice(0, 4))
		for (const digit of parseInt(c, 36).toString()) rest = (rest * 10 + Number(digit)) % 97;
	return rest === 1;
}
async function showBank(request: Request): Promise<Response> {
	const maker = request.headers.has("Authorization");
	if (maker) await makerOnly(request);
	else await limit(env.GIFT_LIMIT, request);
	const details = coinsOn() ? await bank() : null;
	if (!details && !maker) throw new Problem(404, "missing");
	return json(maker ? { bank: details } : details);
}
async function saveBank(request: Request): Promise<Response> {
	await makerOnly(request);
	const body = await read(request);
	if (body.iban === "") {
		await env.DB.prepare("DELETE FROM settings WHERE name = 'bank'").run();
		return json({ bank: null });
	}
	const iban = text(body, "iban", 42).replace(/\s/g, "").toUpperCase();
	if (!validIban(iban)) throw new Problem(400, "iban");
	const details: Bank = { name: text(body, "name", 70), iban };
	await env.DB.prepare(
		"INSERT INTO settings (name, value) VALUES ('bank', ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value",
	)
		.bind(JSON.stringify(details))
		.run();
	return json({ bank: details });
}
async function make(request: Request): Promise<Response> {
	await limit(env.MAKE_LIMIT, request);
	const body = await read(request);
	const name = text(body, "name", 24);
	const [kind, tan, base] = [choice(body, "kind"), choice(body, "tan"), choice(body, "base")];
	const steam = steamOf(body, 0);
	const now = Date.now();
	const zone = typeof body.zone === "string" ? body.zone : "";
	const { openAt, year, season } = nextNewYear(now, zone);
	if (!season) throw new Problem(409, "season");
	const slug = random(6).toLowerCase();
	const code = random(8);
	await env.DB.prepare(
		"INSERT INTO banicas (slug, code_hash, name, made, open_at, year, kind, tan, base, steam) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
	)
		.bind(slug, await hashCode(slug, code), name, now, openAt, year, kind, tan, base, steam)
		.run();
	return json({ slug, code }, 201);
}

async function show(request: Request, slug: string): Promise<Response> {
	const b = await find(slug);
	const owner = await isOwner(request, b);
	const now = Date.now();
	const open = now >= b.open_at;
	const { results } = await env.DB.prepare(
		"SELECT n, shape, color, pattern, text, sender, opened, coin FROM gifts WHERE slug = ? ORDER BY n",
	)
		.bind(slug)
		.all<Gift>();
	// Only the owner sees names. Words and coins wait for midnight, even for the owner.
	const gifts = results.map(({ n, shape, color, pattern, text: words, sender, opened, coin }) =>
		!owner
			? { shape, color, pattern }
			: open
				? {
						shape,
						color,
						pattern,
						n,
						text: words,
						from: sender,
						opened: opened === 1,
						coin,
					}
				: { shape, color, pattern, from: sender },
	);
	return json({
		slug,
		name: b.name,
		made: b.made,
		openAt: b.open_at,
		closeAt: closeAt(b),
		year: b.year,
		kind: b.kind,
		tan: b.tan,
		base: b.base,
		steam: b.steam,
		now,
		owner,
		open,
		closed: now >= closeAt(b),
		coins: coinsOn(),
		donate: donateLink(),
		bank: coinsOn() && (await bank()) !== null,
		gifts,
	});
}

async function change(request: Request, slug: string): Promise<Response> {
	const b = await find(slug);
	await ownerOnly(request, b);
	const body = await read(request);
	await env.DB.prepare("UPDATE banicas SET kind = ?, tan = ?, base = ?, steam = ? WHERE slug = ?")
		.bind(
			choice(body, "kind"),
			choice(body, "tan"),
			choice(body, "base"),
			steamOf(body, b.steam),
			slug,
		)
		.run();
	return json({ ok: true });
}

async function leave(request: Request, slug: string): Promise<Response> {
	await limit(env.GIFT_LIMIT, request);
	const b = await find(slug);
	if (Date.now() >= closeAt(b)) throw new Problem(409, "closed");
	const body = await read(request);
	// Chosen by the sender's browser and never shown to anyone: it deletes the
	// fortune, and makes a repeated send harmless.
	const id = body.id;
	if (typeof id !== "string" || !/^[0-9a-f-]{32,36}$/.test(id)) throw new Problem(400, "invalid");
	const values = [choice(body, "shape"), choice(body, "color"), choice(body, "pattern")];
	const words = fortune(body);
	// Signing is optional: an empty name means the friend wants to stay secret.
	const sender = body.from === "" ? "" : text(body, "from", 24);
	const coin = body.coin ?? 0;
	if (coin !== 0 && coin !== 1 && coin !== 2) throw new Problem(400, "invalid");
	if (coin && !coinsOn()) throw new Problem(400, "invalid");
	const { meta } = await env.DB.prepare(
		`INSERT INTO gifts (id, slug, shape, color, pattern, text, sender, made, coin)
		 SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?10 WHERE (SELECT COUNT(*) FROM gifts WHERE slug = ?2) < ?9
		 ON CONFLICT (id) DO NOTHING`,
	)
		.bind(id, slug, ...values, words, sender, Date.now(), MAX_GIFTS, coin)
		.run();
	if (!meta.changes) {
		const mine = await env.DB.prepare("SELECT 1 FROM gifts WHERE id = ? AND slug = ?")
			.bind(id, slug)
			.first();
		if (!mine) throw new Problem(409, "full");
	}
	return json({ ok: true }, 201);
}

async function remove(slug: string, id: string): Promise<Response> {
	const b = await find(slug);
	if (Date.now() >= closeAt(b)) throw new Problem(409, "closed");
	// A fortune the owner has already opened stays theirs.
	const { meta } = await env.DB.prepare(
		"DELETE FROM gifts WHERE id = ? AND slug = ? AND opened = 0",
	)
		.bind(id, slug)
		.run();
	if (!meta.changes) {
		const left = await env.DB.prepare("SELECT 1 FROM gifts WHERE id = ? AND slug = ?")
			.bind(id, slug)
			.first();
		if (left) throw new Problem(409, "read");
	}
	return json({ ok: true });
}

async function markOpened(request: Request, slug: string, n: string): Promise<Response> {
	const b = await find(slug);
	await ownerOnly(request, b);
	if (Date.now() < b.open_at) throw new Problem(409, "early");
	await env.DB.prepare("UPDATE gifts SET opened = 1 WHERE n = ? AND slug = ?")
		.bind(Number(n), slug)
		.run();
	return json({ ok: true });
}

async function api(request: Request, path: string): Promise<Response> {
	const { method } = request;
	if (path === "/api/banicas" && method === "POST") return make(request);
	if (path === "/api/bank" && method === "GET") return showBank(request);
	if (path === "/api/bank" && method === "POST") return saveBank(request);
	const [, slug, part, key, action] =
		/^\/api\/banicas\/([a-z0-9]{6})(?:\/(gifts)(?:\/([0-9a-f-]{1,36})(?:\/(open))?)?)?$/.exec(
			path,
		) ?? [];
	if (slug && !part && method === "GET") return show(request, slug);
	if (slug && !part && method === "PATCH") return change(request, slug);
	if (slug && part && !key && method === "POST") return leave(request, slug);
	if (slug && key && !action && method === "DELETE") return remove(slug, key);
	if (slug && key && action && method === "POST" && /^\d+$/.test(key))
		return markOpened(request, slug, key);
	throw new Problem(404, "missing");
}

/** The shared link: the app itself, with the owner's name in the chat preview. */
async function page(request: Request, url: URL): Promise<Response> {
	const html = await env.ASSETS.fetch(new Request(new URL("/", url), { headers: request.headers }));
	const slug = /^\/b\/([a-z0-9]{6})\/?$/i.exec(url.pathname)?.[1]?.toLowerCase();
	const row = slug
		? await env.DB.prepare("SELECT name, open_at FROM banicas WHERE slug = ?")
				.bind(slug)
				.first<{ name: string; open_at: number }>()
		: null;
	const headers = new Headers(html.headers);
	headers.set("Cache-Control", "no-store");
	headers.set("X-Robots-Tag", "noindex");
	headers.set("Referrer-Policy", "no-referrer");
	headers.delete("ETag");
	const out = new Response(html.body, { status: row ? 200 : 404, headers });
	if (!row) return out;
	const title = `Баницата на ${row.name}`;
	const now = Date.now();
	const about =
		now < row.open_at
			? "Остави късмет отгоре. Отваря се в полунощ на Нова година."
			: now < closeAt(row)
				? "Остави късмет отгоре до края на 1 януари."
				: "Тази баница вече не приема нови късмети.";
	return (
		new HTMLRewriter()
			// These describe the home page. A banica is private and must not point there.
			.on('link[rel="canonical"], meta[property="og:url"], script[type="application/ld+json"]', {
				element: (e) => void e.remove(),
			})
			.on("title", { element: (e) => void e.setInnerContent(title) })
			.on('meta[property="og:title"]', { element: (e) => void e.setAttribute("content", title) })
			.on('meta[property="og:description"]', {
				element: (e) => void e.setAttribute("content", about),
			})
			.on('meta[property="og:image"]', {
				element: (e) => void e.setAttribute("content", new URL("/og.jpg", url).href),
			})
			.transform(out)
	);
}

export default {
	async fetch(request): Promise<Response> {
		const url = new URL(request.url);
		if (!url.pathname.startsWith("/api/")) return page(request, url);
		try {
			return await api(request, url.pathname);
		} catch (e) {
			if (e instanceof Problem) return json({ error: e.code }, e.status);
			console.error("request failed", e instanceof Error ? e.message : "unknown");
			return json({ error: "server" }, 500);
		}
	},
} satisfies ExportedHandler;
