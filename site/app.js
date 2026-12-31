// SPDX-License-Identifier: GPL-3.0-or-later
// The page. Plain files, no cookies, nothing kept in the browser. Everything that came from outside is put in as text, never as HTML. The same
// files are the mirror's page (mirror/copy.js); places.js says who is where.
import { MIRROR, SERVER } from "./places.js";
import { doWork } from "./work.js";

const $ = (id) => document.getElementById(id), say = (id, text) => ($(id).textContent = text);
function el(tag, more = {}, ...inside) {
  const one = document.createElement(tag);
  for (const [name, value] of Object.entries(more)) name.startsWith("aria-") || name === "role" ? one.setAttribute(name, value) : (one[name] = value);
  one.append(...inside.flat().filter((part) => part !== null && part !== undefined && part !== false && part !== ""));
  return one;
}
const many = (count, one, more = one + "s") => `${count.toLocaleString("en")} ${count === 1 ? one : more}`;
const ago = (week) => {
  const weeks = Math.floor(Date.now() / 604800000) - week;
  return weeks <= 0 ? "this week" : weeks === 1 ? "last week" : `${weeks} weeks ago`;
};
const date = (day) => new Date(day * 86400000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const when = (one) => (one.day ? date(one.day) : ago(one.week));
const has = (table, name) => (Object.hasOwn(table, name) ? table[name] : table.other);

const RESULT = { works: "Works well", playable: "Playable, with problems", starts: "Starts, not playable", no: "Does not start", few: "Too few reports" };
const MEANS = { works: "It can be played, and nothing gets in the way.", playable: "It can be played, but something is wrong.", starts: "Something comes up, but it cannot be played.", no: "Nothing comes up, or it closes at once." };
const PROBLEM = { picture: "Picture", sound: "Sound", slow: "Too slow", stutter: "Short stops", freezes: "Freezes", crashes: "Crashes", controls: "Controls", vibration: "Vibration", saving: "Saving", rooms: "Online rooms", other: "Something else" };
const CRASH = { signal: "The game crashed", memory: "Out of memory", graphics: "Graphics error", game: "The game closed itself with an error", hang: "It stopped answering", other: "A crash" };
const SOON = ["in the first minute", "after 1 to 5 minutes", "after 5 to 15 minutes", "after 15 to 30 minutes", "after 30 to 60 minutes", "after 1 to 2 hours", "after 2 to 5 hours", "after more than 5 hours"];
const REASON = { "": "What is wrong with it?", offensive: "It is offensive", personal: "It says something about a person", advertising: "It is advertising, or nonsense" };
const nameOf = (game) => game.name || "Name not known yet";
const versionOf = (version) => (version ? `Version ${version}` : "Version not known");

// ---- asking ----

class Closed extends Error {}
async function askAt(place, path, body) {
  let answer, said = null;
  try {
    answer = await fetch(place + path, { ...(body !== undefined && { method: "POST", body }), credentials: "omit", signal: AbortSignal.timeout(12000) });
    said = answer.headers.get("Content-Type")?.includes("json") ? await answer.json() : null;
  } catch {}
  if (answer?.ok && said) return said;
  if (said?.why === "closed" || said?.why === "off") throw new Closed(said.text);
  const down = !answer || answer.status >= 500 || answer.status === 429 || !said;
  throw Object.assign(new Error(said?.text || (body === undefined ? "The reports could not be reached. Try again later." : "This does not work at the moment. Try again later.")), { down, status: answer?.status });
}
// Reading goes on at the mirror when the server is down: it has the same files. (Not when it is closed: then the mirror is too.)
let mirrored = 0, extra = null;
// What only the copy has: the server lost it, for nothing there says that it was removed. (Asked once, beside the rest.)
const NONE = { games: [], reports: [] };
const extras = () => (extra ??= (async () => {
  try {
    if (!MIRROR || mirrored > Date.now()) return NONE;
    const { games, reports } = await askAt(MIRROR, "/v1/extra.json");
    if (!games.length && !reports.length) return NONE;
    const said = await askAt(SERVER, "/v1/gone.json"), out = new Set([...said.gone, ...said.hidden]);
    return { games: games.filter((game) => !out.has(game.id)).map((game) => ({ ...game, copied: true })), reports: reports.filter((title) => !out.has(title)) };
  } catch {
    return NONE;
  }
})());
async function ask(path, body) {
  if (body !== undefined) return askAt(SERVER, path, body);
  if (Date.now() > mirrored) {
    try {
      const said = await askAt(SERVER, path);
      $("copy").hidden = true;
      return said;
    } catch (error) {
      const [, title] = /^\/v1\/game\/(\w+)\.json$/.exec(path) ?? [];
      if (title && error.status === 404 && !error.down && (await extras()).games.some((game) => game.id === title)) return { ...(await askAt(MIRROR, path)), copied: true };
      if (!error.down || !MIRROR) throw error;
      mirrored = Date.now() + 300000;
    }
  }
  $("copy").hidden = false;
  try {
    return await askAt(MIRROR, path);
  } catch (error) {
    if (error.status === 404) error.message = "This is not in the copy. Perhaps it is on the site itself: try again when that answers.";
    throw error;
  }
}
const send = async (what, said) => {
  const body = JSON.stringify(said);
  return ask(`/v1/${what}`, `${await doWork(what, body)}\n${body}`);
};
// A button's work: once at a time, and what goes wrong is said.
const does = (button, said, work) => button.addEventListener("click", async () => {
  button.disabled = true, said.textContent = "Sending. This takes a few seconds.";
  try {
    said.textContent = await work();
  } catch (error) {
    if (error instanceof Closed) return void close();
    said.textContent = error.message;
  }
  button.disabled = false;
});

// ---- all games ----

const PAGE = 60, SORTS = { changed: (a, b) => b.changed - a.changed || b.reports - a.reports, reports: (a, b) => b.reports - a.reports, name: () => 0 };
let games = null, notice = null, which = "all", shown = PAGE;
const result = (status, extra = "") => el("span", { className: `is ${Object.hasOwn(RESULT, status) ? status : "few"}` }, (RESULT[status] ?? RESULT.few) + extra);

// What does not run well: which version, which mods, and what is wrong there.
const TROUBLE = { playable: "Something is wrong", starts: "Not playable", no: "Does not start" };
const whereOf = (one) => (one.mods.length ? `With ${one.mods.join(", ")}` : versionOf(one.version));
const wrongOf = (one) => one.problems.map((problem) => has(PROBLEM, problem)).join(", ");
function troubleCard({ trouble = [] }) {
  if (!trouble.length) return false;
  return el("span", { className: "trouble" }, trouble.slice(0, 3).map((one) => el("span", {}, el("b", {}, whereOf(one)), `: ${[one.status !== "playable" && TROUBLE[one.status], wrongOf(one)].filter(Boolean).join(", ") || TROUBLE.playable}`)),
    trouble.length > 3 && el("span", {}, `and ${trouble.length - 3} more`));
}
const troubleRow = (one) => el("li", {}, el("div", { className: "top" }, el("b", {}, whereOf(one)), result(one.status)), wrongOf(one) && el("span", {}, wrongOf(one)),
  el("span", { className: "facts" }, one.mods.length > 0 && el("span", {}, versionOf(one.version)), el("span", {}, `${one.said} of ${many(one.voices, "report")}`)));

function card(game) {
  return el("a", { className: "item", href: `#/${game.id}` }, el("span", { className: "name" }, nameOf(game)), !game.name && el("span", { className: "tag" }, game.id), game.copied && el("span", { className: "quiet" }, "Only in the copy"), result(game.status),
    troubleCard(game),
    game.voices > 0 && el("span", { className: "facts" }, el("span", {}, versionOf(game.version)), game.app && el("span", {}, `Tengu ${game.app}${game.status === "few" ? "" : " or newer"}`)),
    el("span", { className: "facts" }, game.status === "few" && game.says && el("span", {}, `So far: ${RESULT[game.says] ?? ""}`), el("span", {}, many(game.voices, "report")), game.reports > game.voices && el("span", {}, `${game.reports.toLocaleString("en")} in all`), game.crashes > 0 && el("span", {}, `${many(game.crashes, "console")} crashed`)));
}
function draw() {
  const words = $("search").elements.words.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = games.filter((game) => words.every((word) => `${game.name} ${game.id}`.toLowerCase().includes(word)));
  $("filters").replaceChildren(...["all", ...Object.keys(RESULT)].map((status) => {
    const count = status === "all" ? found.length : found.filter((game) => game.status === status).length;
    const chip = el("button", { type: "button", "aria-pressed": which === status }, status === "all" ? el("span", {}, "All") : result(status), el("span", {}, String(count)));
    chip.addEventListener("click", () => (which = status, shown = PAGE, draw(), $("filters").querySelector("[aria-pressed=true]").focus()));
    return chip;
  }));
  const some = found.filter((game) => which === "all" || game.status === which).sort((a, b) => SORTS[$("order").value](a, b) || (a.name ? 0 : 1) - (b.name ? 0 : 1) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  say("browse-said", some.length ? many(some.length, "game") : "");
  $("games").replaceChildren(...some.slice(0, shown).map(card));
  $("more").hidden = some.length <= shown;
  $("empty").hidden = some.length > 0;
  say("empty-title", games.length ? "Nothing found" : "No games yet");
  say("empty-text", games.length ? "Perhaps nobody reported this game yet. A game is added from the emulator, with its first report there." : "They come with the first reports from the emulator.");
}
$("more").addEventListener("click", () => (shown += PAGE, draw()));
$("order").addEventListener("change", draw);
$("search").addEventListener("input", () => (shown = PAGE, games && draw()));
$("search").addEventListener("submit", (event) => (event.preventDefault(), event.target.elements.words.blur()));

async function browse(mine) {
  if (!games) say("browse-said", "Loading…");
  try {
    const all = (await ask("/v1/all.json")).games, there = new Set(all.map((game) => game.id));
    all.push(...(await extras()).games.filter((game) => !there.has(game.id)));
    games = all.map((game) => ({ ...game, name: String(game.name) }));
    if (mine === turn) draw();
  } catch (error) {
    if (error instanceof Closed) throw error;
    say("browse-said", error.message);
  }
}

// ---- one game ----

function why(game) {
  if (game.status === "few") return `${game.says ? `So far: ${RESULT[game.says]} (${versionOf(game.version).toLowerCase()}). ` : ""}A result needs 3 people who say how it runs${game.reports ? "" : "; nobody has yet"}.`;
  const best = [...game.versions].find((one) => one.version === game.version)?.plain;
  return `${versionOf(game.version)}, without mods. From ${many(game.voices, "report")}${best?.app ? ` made with Tengu ${best.app} or newer` : ""}.`;
}
const partOf = (title, one) => el("div", { className: "part" }, el("span", { className: "quiet" }, title), !one ? el("span", { className: "quiet" }, "–") : [result(one.status), one.mods?.length > 0 && el("span", { className: "quiet" }, one.mods.join(", ")),
  el("span", { className: "quiet" }, one.status === "few" && one.says ? `So far: ${RESULT[one.says]}` : many(one.voices, "report")), one.crashes > 0 && el("span", { className: "quiet" }, `${many(one.crashes, "console")} crashed`)]);
const FRAMES = [, "frame generation off", "frame generation on", "with and without frame generation"];
const framesOf = (one) => FRAMES[one.frames] && el("span", {}, FRAMES[one.frames] + (one.target ? ` (${one.target} Hz)` : ""));
const SETTING = { fast_gpu: "Faster GPU emulation", fast_cpu: "Faster CPU emulation", fast_dma: "Faster DMA", flushing_off: "Reactive flushing off", skip_invalidation: "Skip CPU invalidation", async_off: "Asynchronous shaders off", direct_off: "Direct renderer off", opengl: "OpenGL", resolution: "Resolution above 1x", hz120: "120 Hz" };
const settingsOf = (one) => one.settings && el("span", {}, one.settings.length ? `changed: ${one.settings.map((name) => has(SETTING, name)).join(", ")}` : "no risky settings changed");
const modsOf = ({ modded, mods }) => (!modded ? "no mods" : mods.length ? `with ${mods.join(", ")}` : "with a mod");

function reportRow(one) {
  const row = el("li", {}, el("div", { className: "top" }, result(one.status), el("span", { className: "tag" }, `#${one.code}`)),
    one.problems.length > 0 && el("span", {}, one.problems.map((problem) => has(PROBLEM, problem)).join(", ")), one.note && el("p", { className: "note" }, one.note), one.hidden && el("p", { className: "quiet" }, "Its words are hidden until we have looked at them."),
    el("span", { className: "facts" }, el("span", {}, versionOf(one.version)), el("span", {}, `Tengu ${one.app}`), el("span", {}, modsOf(one)), framesOf(one), settingsOf(one), SOON[one.after] && el("span", {}, `first seen ${SOON[one.after]}`), el("span", {}, when(one)), one.old && el("span", {}, "too old to count")));
  if (!one.note) return row;
  const open = el("button", { type: "button", className: "link" }, "Something wrong with these words?"), box = el("div");
  open.addEventListener("click", () => {
    const reason = el("select", { "aria-label": "What is wrong" }, Object.entries(REASON).map(([value, text]) => el("option", { value }, text))), go = el("button", { type: "button", disabled: true }, "Send"), said = el("p", { className: "said", role: "status" });
    reason.addEventListener("change", () => (go.disabled = !reason.value));
    does(go, said, async () => {
      await send("flag", { code: one.code, reason: reason.value });
      box.replaceChildren(el("p", { className: "quiet", role: "status" }, "Thank you. The words are hidden when several people say so."));
      return "";
    });
    open.remove(), box.append(el("div", { className: "flag" }, reason, go), said), reason.focus();
  });
  box.append(open), row.append(box);
  return row;
}
function crashRow(one) {
  return el("li", {}, el("div", { className: "top" }, el("span", {}, has(CRASH, one.kind)), el("span", { className: "tag" }, `${many(one.people, "console")}, ${many(one.times, "time")}`)),
    el("span", { className: "facts" }, el("span", {}, versionOf(one.version)), el("span", {}, `Tengu ${one.app}`), el("span", {}, modsOf(one)), framesOf(one), settingsOf(one), el("span", {}, `${one.people + one.times > 2 ? "at the earliest " : ""}${SOON[one.played] ?? SOON[0]}`), one.day > 0 && el("span", {}, `last on ${date(one.day)}`)),
    (one.place || one.signal > 0) && el("span", { className: "quiet mono" }, [one.signal > 0 && `signal ${one.signal}`, one.place].filter(Boolean).join(", ")));
}

const choice = (type, name, value, text, more) => el("label", { className: "tick" }, el("input", { type, name, value }), el("span", {}, text, more && el("small", {}, more)));
// What has to be filled in: `lacks` gives what is still missing in this part, said under it when somebody tries to send. (The star is said too: "required".)
const must = (text) => el("span", { className: "must" }, text);
function part(inside, lacks) {
  const needs = el("p", { className: "needs", hidden: true }), box = el("div", {}, inside, needs);
  const look = () => {
    const text = lacks();
    box.classList.toggle("lacks", !!text), needs.hidden = !text, needs.textContent = text;
    return !text;
  };
  box.addEventListener("input", () => needs.hidden || look()), box.addEventListener("change", () => needs.hidden || look());
  return { box, look };
}
// (Safari shows a list of suggestions badly: a select, with a field for what is not in it.)
const gameVersion = (known) => {
  const field = el("input", { type: "text", maxLength: 24, autocomplete: "off", placeholder: "1.0.0", inputMode: "decimal", "aria-label": "Version of the game" });
  const select = el("select", { required: true }, el("option", { value: "" }, "Choose"), known.map((one) => el("option", { value: `v${one}` }, one)), el("option", { value: "other" }, "Another one"), el("option", { value: "unknown" }, "I do not know"));
  const look = () => (field.hidden = select.value !== "other"), typed = () => field.value.trim().replace(/^v/i, "");
  select.addEventListener("change", () => (look(), field.hidden || field.focus())), look();
  const lacks = () => (!select.value ? "Choose the version of the game." : select.value === "other" && !/^\d{1,5}(\.\d{1,5}){0,3}[a-z]?$/.test(typed()) ? "Type the version. It looks like 1.0.0." : "");
  return { ...part([el("label", {}, must("Version of the game"), select), field], lacks), value: () => (select.value === "other" ? typed() : select.value === "unknown" ? "" : select.value.slice(1)) };
};
// Only versions that were released (the server asks GitHub).
const tenguVersion = (versions) => {
  const select = el("select", { required: true }, el("option", { value: "" }, "Choose"), versions.map(({ version, beta }) => el("option", { value: version }, `${version} (${beta ? "beta" : "stable"})`)));
  return { ...part(el("label", {}, must("Version of Tengu"), select), () => (select.value ? "" : "Choose the version of Tengu. The emulator shows it in its settings.")), value: () => select.value };
};
// Those already named for this game, and a field for each other one.
function modChoice(known) {
  const typed = el("div"), more = el("button", { type: "button", className: "link" }, "Add one more"), others = el("div", { hidden: known.length > 0 }, el("p", { className: "quiet" }, "Its name, as the mod itself or its page says it"), typed, more);
  const add = () => typed.append(el("input", { type: "text", maxLength: 60, autocomplete: "off", placeholder: "Name of the mod", "aria-label": "Name of the mod" }));
  const another = known.length > 0 && choice("checkbox", "another", "yes", "Another one"), list = known.map((name) => choice("checkbox", "mod", name, name));
  const names = () => (others.hidden ? [] : [...typed.children].map((one) => one.value.trim())), picked = () => list.map((one) => one.firstChild).filter((one) => one.checked).map((one) => one.value);
  add(), more.addEventListener("click", () => (typed.children.length < 10 && add(), more.hidden = typed.children.length >= 10, typed.lastChild.focus()));
  if (another) another.addEventListener("change", () => (others.hidden = !another.firstChild.checked, others.hidden || typed.firstChild.focus()));
  const lacks = () => (!others.hidden && !names().some(Boolean) ? "Type the name of the mod." : names().some((name) => /[\/\\@]|www\./i.test(name)) ? "Only the mod's name, without a link." : picked().length || names().some(Boolean) ? "" : "Choose which mods were on.");
  return { ...part([el("p", {}, must("Which ones?")), ...list, another, others], lacks), value: () => [...new Set([...picked(), ...names().filter(Boolean)])] };
}
function addForm(game, versions) {
  if (!notice?.reporting || mirrored > Date.now()) return el("p", { className: "card quiet" }, "New reports are not taken in at the moment.");
  if (!versions.length) return el("p", { className: "card quiet" }, "New reports cannot be sent at the moment: the list of Tengu's versions could not be loaded. Try again later.");
  const form = el("form", { className: "add", noValidate: true }), said = el("p", { className: "said", role: "status" }), go = el("button", { type: "button", className: "main" }, "Send the report");
  const picked = (name) => [...form.querySelectorAll(`[name=${name}]:checked`)].map((one) => one.value);
  const status = part(el("fieldset", {}, el("legend", {}, must("How well does it run?")), Object.keys(MEANS).map((one) => choice("radio", "status", one, RESULT[one], MEANS[one]))), () => (picked("status").length ? "" : "Choose how well it runs."));
  // (Only for "Playable, with problems" does it have to be said what they are.)
  const title = el("span", {}, "What is wrong, if anything?");
  const wrong = part(el("fieldset", {}, el("legend", {}, title), el("div", { className: "pair short" }, Object.entries(PROBLEM).map(([value, text]) => choice("checkbox", "problem", value, text)))), () => (picked("status")[0] === "playable" && !picked("problem").length ? "Choose what is wrong." : ""));
  status.box.addEventListener("change", () => (title.textContent = title.classList.toggle("must", picked("status")[0] === "playable") ? "What is wrong?" : "What is wrong, if anything?", wrong.box.classList.contains("lacks") && wrong.look()));
  const version = gameVersion([...new Set(game.versions.map((one) => one.version).filter(Boolean))].slice(0, 12)), app = tenguVersion(versions), mods = modChoice(game.mods), modded = choice("checkbox", "modded", "yes", "Mods were on");
  mods.box.hidden = true, modded.firstChild.addEventListener("change", (event) => (mods.box.hidden = !event.target.checked));
  // (Of what works, and of what never starts, there is no such time.)
  const first = el("select", {}, el("option", { value: "" }, "Not said"), SOON.map((text, step) => el("option", { value: String(step) }, step ? text[0].toUpperCase() + text.slice(1) : "At once, or in the first minute")));
  const firstBox = el("label", { hidden: true }, "When did it first happen? (optional)", first);
  form.addEventListener("change", () => (firstBox.hidden = picked("status")[0] === "no" || !(picked("problem").length || ["playable", "starts"].includes(picked("status")[0]))));
  const frames = part(el("fieldset", {}, el("legend", {}, must("Was frame generation on?")), choice("radio", "frames", "off", "No"), choice("radio", "frames", "on", "Yes")), () => (picked("frames").length ? "" : "Say whether it was on."));
  const target = el("select", {}, el("option", { value: "" }, "Not said"), [60, 90, 120].map((rate) => el("option", { value: String(rate) }, `${rate} Hz`))), targetBox = el("label", { hidden: true }, "Its target rate (optional)", target);
  frames.box.addEventListener("change", () => (targetBox.hidden = picked("frames")[0] !== "on"));
  const settings = el("fieldset", {}, el("legend", {}, "Which risky settings were changed? (optional)"), Object.keys(SETTING).map((one) => choice("checkbox", "setting", one, SETTING[one])));
  const note = el("textarea", { maxLength: 300, placeholder: "Where in the game, and what you see" }), parts = [status, wrong, version, app, mods, frames];
  form.addEventListener("submit", (event) => event.preventDefault());
  form.append(el("p", { className: "quiet" }, must(""), " has to be filled in"), status.box, wrong.box, firstBox, el("div", { className: "pair" }, version.box, app.box), el("fieldset", {}, modded, mods.box), frames.box, targetBox, settings,
    el("label", {}, "A few words (optional)", note), el("p", { className: "quiet" }, notice.anonymous), go, said);
  does(go, said, async () => {
    const missing = parts.filter((one) => !one.box.hidden && !one.look());
    if (missing.length) {
      const at = missing[0].box;
      ([...at.querySelectorAll("input, select")].find((one) => one.type === "text" && !one.closest("[hidden]")) ?? at.querySelector("input, select")).focus();
      return "Not sent yet: what is marked in red is still missing.";
    }
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const { code, shown } = await send("update", { id, title: game.id, version: version.value(), app: app.value(), mods: picked("modded").length ? mods.value() : [], status: picked("status")[0], problems: picked("problem"), ...(!firstBox.hidden && first.value && { after: Number(first.value) }), frames: picked("frames")[0] === "on", ...(!targetBox.hidden && target.value && { target: Number(target.value) }), ...(picked("setting").length && { settings: picked("setting") }), note: note.value });
    form.replaceChildren(el("p", { role: "status" }, shown ? `Thank you. Your report #${code} appears here in about ten minutes.` : `Thank you. Your report #${code} is counted, but its words are not shown until we have looked at them.`));
    return "";
  });
  return el("details", { className: "card" }, el("summary", {}, el("b", {}, "Add your report")), el("p", { className: "quiet" }, "If you reported this version before, the new one takes its place."), form);
}

async function openGame(id, mine) {
  const inside = $("game-inside");
  inside.replaceChildren(el("p", { className: "quiet" }, "Loading…"));
  let game, versions;
  try {
    // (Without the versions the page is still there to be read.)
    [game, { versions }] = await Promise.all([ask(`/v1/game/${id}.json`), ask("/v1/versions.json").catch((error) => { if (error instanceof Closed) throw error; return { versions: [] }; }), notice || readNotice()]);
  } catch (error) {
    if (error instanceof Closed) throw error;
    if (mine === turn) inside.replaceChildren(el("div", { className: "nothing" }, el("h2", {}, "Not here"), el("p", { className: "quiet" }, error.message)));
    return;
  }
  const more = mirrored > Date.now() ? [] : (await extras()).reports;
  if (mine !== turn) return;
  document.title = nameOf(game);
  const section = (title, text, list) => el("section", {}, el("h3", {}, title), text && el("p", { className: "quiet" }, text), list);
  inside.replaceChildren(el("div", { className: "head" }, el("h2", {}, nameOf(game)), el("span", { className: "tag" }, `Game ID ${game.id}`), result(game.status), el("p", { className: "quiet" }, why(game))),
    game.copied ? el("p", { className: "card quiet" }, "This game is missing on the site at the moment. You see the copy of it.") : more.includes(game.id)
      ? el("p", { className: "card quiet" }, "Some reports of this game are missing on the site at the moment. ", el("a", { href: `${MIRROR}/#/${game.id}` }, "The copy still has them"), ".") : "",
    game.trouble?.length > 0 ? section("Problems", "What at least 3 people tried and most of them had trouble with. When mods are named together, the same people used them together.", el("ul", { className: "lines" }, game.trouble.map(troubleRow))) : "",
    game.copied ? "" : addForm(game, versions),
    section("By version", "", el("ul", { className: "lines versions" }, game.versions.map((one) => el("li", {}, el("b", {}, versionOf(one.version)), partOf("Without mods", one.plain), partOf("With mods", one.modded))))),
    section("All reports", game.said.length ? "Newest first, for every version." : "Nobody has said anything yet.", game.said.length > 0 && el("ul", { className: "lines" }, game.said.map(reportRow))),
    game.crashes.length > 0 ? section("Crashes", "Sent by the emulator when the game crashed. They do not change the result.", el("ul", { className: "lines" }, game.crashes.map(crashRow))) : "");
}

// ---- rights holders ----

const typed = (id) => $(id).value.trim().replace(/^#/, "").toUpperCase();
does($("claim"), $("claim-said"), async () => {
  const missing = ["claim-title", "claim-text"].find((id) => !$(id).value.trim()) ?? (!$("claim-right").checked && "claim-right");
  if (missing) return $(missing).focus(), "Not sent yet: fill in everything marked with *.";
  const code = typed("claim-code");
  const said = await send("claim", { title: typed("claim-title"), ...(code && { code }), reason: $("claim-reason").value, claim: $("claim-text").value, answer: $("claim-answer").value, right: $("claim-right").checked });
  return `Received, number ${said.number}. ${said.hidden ? "It is hidden until we have looked at it." : "We will look at it."}`;
});

// ---- which page ----

let turn = 0;
const readNotice = () => ask("/v1/notice.json").then((said) => (notice = said));
function close() {
  for (const one of document.querySelectorAll("main > *, nav, footer a[href='#/rights']")) one.hidden = one.id !== "closed";
}
async function show(moved) {
  const mine = ++turn, [, at = ""] = location.hash.split("/"), id = /^0[0-9a-f]{15}$/i.test(at) ? at.toUpperCase() : "";
  const page = id ? "game" : ["about", "rights"].includes(at) ? at : "browse";
  for (const section of document.querySelectorAll("main > section")) section.hidden = section.id !== page;
  for (const link of document.querySelectorAll("nav a")) link.hash === (page === "about" ? "#/about" : "#/") && page !== "rights" ? link.setAttribute("aria-current", "page") : link.removeAttribute("aria-current");
  document.title = "How well games run";
  if (moved) scrollTo(0, 0), $("page").focus({ preventScroll: true });
  try {
    if (page === "game") await openGame(id, mine);
    else if (page === "browse") await browse(mine);
    else await readNotice().catch((error) => { if (error instanceof Closed) throw error; });
  } catch (error) {
    if (!(error instanceof Closed)) throw error;
    close();
  }
}
addEventListener("hashchange", () => show(true));
show();
