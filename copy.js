// SPDX-License-Identifier: GPL-3.0-or-later
// The mirror: everything that can be read at the site, as plain files with the same addresses, for a host such as GitHub Pages.
//
//   node copy.js <the server's address> <the page's files> <folder> [<the mirror's address>]
//
// The folder is kept from one run to the next: only games that changed are asked for. If it was lost, it is filled again from the mirror
// as it stands. A game goes only when the server says that this one was removed or is hidden, and a game's file is only replaced by one that
// says of every report that is missing in it that it is gone: a server that answers but has lost its reports takes nothing away here.
// When the owner closed the site ({"closed": true}, which only a server that works and was closed on purpose says), everything goes and a page
// that says so stands here, until it is opened again. When the server does not answer, nothing is changed and the program ends with 3.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const TITLE = /^0[0-9A-F]{12}000$/, CODE = /^[2-9BCDFGHJKMNP-TV-XZ]{6}$/;
const SHOWN = 400; // reports in a game's file at most (server.js): with so many, older ones are left out without a word

// (As in server/market/mirror/copy.js. That file is not asked: it begins its own work when it is loaded by an older Node.)
export const asker = (server, get) => async (path) => {
  const answer = await get(server + path, { signal: AbortSignal.timeout(20000) });
  if (!answer.ok) throw Object.assign(new Error(`${path}: ${answer.status}`), { status: answer.status });
  return answer.text();
};
export async function each(list, work) {
  const left = [...list];
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (left.length) await work(left.shift());
  }));
}

// What decides. {closed: true}, or everything else.
export async function overview(ask) {
  const out = JSON.parse(await ask("/v1/gone.json"));
  if (out.closed === true) return { closed: true };
  if (![out.gone, out.hidden].every((list) => Array.isArray(list) && list.every((title) => TITLE.test(title)))) throw new Error("the list of removed games is not one");
  const [notice, all] = await Promise.all(["notice", "all"].map((name) => ask(`/v1/${name}.json`)));
  const { games } = JSON.parse(all);
  JSON.parse(notice);
  if (!Array.isArray(games) || !games.every((one) => TITLE.test(one.id) && Number.isInteger(one.n))) throw new Error("the list of games is not one");
  return { closed: false, notice, games, gone: out.gone, hidden: out.hidden };
}
// A game's file, if it is one.
export function gameIn(text, title) {
  const game = JSON.parse(text);
  if (game.id !== title || !Number.isInteger(game.n) || ![game.said, game.crashes, game.versions, game.gone].every(Array.isArray)) throw new Error(`${title}: not a game`);
  return game;
}
// The codes of reports that were in the old file and of which the new one says nothing.
export function lost(old, game) {
  if (game.said.length >= SHOWN) return [];
  const said = new Set([...game.gone, ...game.said.map((one) => one.code)]);
  return old.said.map((one) => one.code).filter((code) => !said.has(code));
}

export async function copy(server, pages, folder, { get = fetch, mirror = "" } = {}) {
  const ask = asker(server, get), at = (...path) => join(folder, "v1", ...path);
  const put = (text, ...path) => (mkdirSync(dirname(at(...path)), { recursive: true }), writeFileSync(at(...path), text));
  const had = (name, empty) => (existsSync(at(name)) ? JSON.parse(readFileSync(at(name), "utf8")) : empty);
  const said = await overview(ask);

  // The page. It asks the server first, as the server's own does.
  const page = (closed) => {
    for (const name of readdirSync(pages)) if (!name.startsWith("_") && name !== "places.js") cpSync(join(pages, name), join(folder, name));
    // (Such a host sends no headers of ours: what the page may load is said in the page.)
    const rule = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self' ${server}; base-uri 'none'; form-action 'none'">`;
    for (const [name, from] of [["index.html", closed ? "closed.html" : "index.html"], ["legal.html", "legal.html"], ["closed.html", "closed.html"]])
      writeFileSync(join(folder, name), readFileSync(join(pages, from), "utf8").replace('<meta charset="utf-8">', (one) => `${one}\n${rule}\n<meta name="robots" content="noindex">`));
    writeFileSync(join(folder, "places.js"), `export const SERVER = ${JSON.stringify(server)};\nexport const MIRROR = new URL(".", import.meta.url).href.slice(0, -1);\n`);
    writeFileSync(join(folder, ".nojekyll"), "");
  };
  if (said.closed) {
    rmSync(at(), { recursive: true, force: true });
    put(JSON.stringify({ closed: true, gone: [], hidden: [] }) + "\n", "gone.json");
    page(true);
    return -1;
  }
  const { notice, games, gone, hidden } = said;

  if (mirror && !existsSync(at("kept.json"))) {
    const old = asker(mirror, get);
    let marks = null;
    try {
      marks = await old("/v1/kept.json");
    } catch (error) {
      if (error.status !== 404) throw error; // (404: there was none yet, or it was closed)
    }
    if (marks) {
      await each(["all.json", ...Object.keys(JSON.parse(marks)).filter((title) => TITLE.test(title)).map((title) => `game/${title}.json`)], async (path) => put(await old(`/v1/${path}`), ...path.split("/")));
      put(marks, "kept.json");
    }
  }

  const kept = had("kept.json", {}), before = new Map(had("all.json", { games: [] }).games.map((game) => [game.id, game])), out = new Set([...gone, ...hidden]);
  const now = {}, there = new Map(), more = [], stay = (title) => (there.set(title, before.get(title)), now[title] = kept[title]);
  const listed = new Set(games.map((game) => game.id)), stays = [...before.keys()].filter((title) => !listed.has(title) && !out.has(title));
  stays.forEach(stay);
  if (stays.length) console.log(`${stays.length} games are missing at the server, but not as removed: they stay`);
  await each(games.filter((game) => !out.has(game.id)), async (game) => {
    const title = game.id, file = at("game", `${title}.json`), old = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
    if (!old || kept[title] !== game.n) {
      try {
        const text = await ask(`/v1/game/${title}.json`), missing = old ? lost(old, gameIn(text, title)) : (gameIn(text, title), []);
        if (missing.length) {
          console.log(`${title}: ${missing.length} reports are missing at the server, but not as removed: it stays as it was`);
          more.push(title);
          return void stay(title);
        }
        put(text, "game", `${title}.json`);
      } catch (error) {
        if (error.status !== 404 && error.status !== 410) throw error;
        // (Hidden or gone since the list was made: the next run has it right. Until then it is here as it was.)
        if (old && before.has(title)) stay(title);
        return;
      }
    }
    now[title] = game.n, there.set(title, game);
  });
  for (const name of existsSync(at("game")) ? readdirSync(at("game")) : []) if (!there.has(name.slice(0, -5))) rmSync(at("game", name));

  put(JSON.stringify({ games: [...there.values()].sort((a, b) => (a.id < b.id ? -1 : 1)) }) + "\n", "all.json");
  // What only this mirror still has, without a word that it was removed: whole games, and games of which it has more reports.
  put(JSON.stringify({ games: stays.map((title) => before.get(title)), reports: more.sort() }) + "\n", "extra.json");
  put(notice, "notice.json"), put(JSON.stringify({ closed: false, gone, hidden }) + "\n", "gone.json"), put(JSON.stringify(now), "kept.json");
  page(false);
  return there.size;
}

if (import.meta.main ?? process.argv[1]?.endsWith("copy.js")) {
  const [server, pages, folder, mirror] = process.argv.slice(2);
  try {
    const count = await copy(server.replace(/\/$/, ""), pages, folder, { mirror });
    console.log(count < 0 ? "The site is closed, and the mirror says so" : `${count} games`);
  } catch (error) {
    console.log(`Nothing changed: ${error.message}`);
    process.exitCode = 3;
  }
}
