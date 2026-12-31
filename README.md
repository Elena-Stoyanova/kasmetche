# Kasmetche · Късметче

An online New Year banica that your friends fill with fortunes.

**[kasmetche.app](https://kasmetche.app)** · in Bulgarian and English

![A coiled banica on a wooden board, decorated with New Year fortunes](public/og.jpg)

In Bulgaria, New Year's Eve means [banica](https://en.wikipedia.org/wiki/Banitsa), a filo pastry, with fortunes (*kasmeti*) hidden inside. Kasmetche is a version for friends who can't be at the same table.

## How it works

1. **Make your banica.** Choose its type, how well baked it is, what it sits on, and what's above it: steam, hearts, stars or powdered sugar.
2. **Share the link.** Friends pick a shape, colour and pattern, write a fortune, and put it on top. They can sign it or stay secret.
3. **Open the fortunes at midnight on New Year's Eve**, one by one. Friends can still add fortunes until the end of 1 January.

There are no accounts. The owner gets a private code that opens their banica on any device.

## Keeping the secret

- Before midnight, the server doesn't send the fortunes' text to anyone, not even the owner. The owner sees only who signed.
- After midnight, only the owner can read them.
- Midnight follows the time zone of whoever made the banica.
- The database stores a hash of the private code, not the code itself.
- Making banicas, leaving fortunes and guessing codes are rate limited.

## Built with

- [Three.js](https://threejs.org) for the 3D banica, with still pictures shown until it loads
- Plain HTML, CSS and JavaScript for the interface, with no UI framework
- TypeScript on [Cloudflare Workers](https://developers.cloudflare.com/workers/) for the API
- [Cloudflare D1](https://developers.cloudflare.com/d1/) (SQLite) for the data
- Vite and Vitest for building and testing

## Run it locally

You need Node.js 22.19 or later in the 22 series, 24.11 or later in the 24 series, or 26 and up.

```bash
git clone https://github.com/Elena-Stoyanova/kasmetche.git
cd kasmetche
npm install
npm run db:local
npm run dev
```

Then open the address shown in the terminal. `db:local` creates a database on your computer, separate from the live one.

Run the tests with:

```bash
npm test
```

## Project layout

| Path | What's there |
| --- | --- |
| `index.html` | The whole interface: 3D scene, screens, texts and sounds |
| `src/index.ts` | The API and the shared banica links |
| `migrations/` | The database tables |
| `public/` | Pictures, icons and other static files |
| `test/` | Tests for the API |
| `tools/` | Small maintenance scripts |
| `cloudflare.config.ts` | Cloudflare settings |

To host your own copy, replace the domain, database ID, donation link and key fingerprint in `cloudflare.config.ts` with your own.

## Credits

Made by [Elena Stoyanova](https://www.linkedin.com/in/elena-stoyanova-8a32b7215/). Icons by [Phosphor](https://phosphoricons.com) (MIT licence).
