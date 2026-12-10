/**
 * Generates three SYNTHETIC WhatsApp community exports in data/communities/.
 *
 *   npm run generate:data
 *
 * No real chats are used anywhere in this project. All people and places are
 * invented. The generator is seeded, so it produces the same files every run.
 *
 * Each community uses a different export format on purpose, so the parser is
 * exercised on realistic variety:
 *   amsterdam-oost-neighbours  Android, 24h, dd/mm/yyyy   "09/12/2026, 14:03 - Name: text"
 *   utrecht-expats             iOS (en-US), 12h, m/d/yy   "[11/14/26, 2:03:22 PM] Name: text"
 *   rotterdam-foodies          Android (nl-NL), dd-mm-yyyy "09-12-2026 14:03 - Name: text"
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MOCK_PLACES, type MockPlace } from "../src/llm/mockPlaces.js";
import type { Category } from "../src/types.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "data", "communities");

// Small seeded PRNG (mulberry32) so output is reproducible.
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Line = { kind: "msg"; author: string; text: string } | { kind: "system"; text: string };

const QUESTIONS: Record<Category, string[]> = {
  coffee: [
    "Any tips for good coffee around here?",
    "Where do you all get your flat white?",
    "Looking for a cosy café to work from, suggestions?",
    "New in the area, where's the best coffee?",
  ],
  bakery: ["Who has the best sourdough nearby?", "Need a good bakery for a birthday cake, ideas?"],
  restaurant: ["Date night next week, where should we eat?", "Quick lunch spot recommendations?"],
  bar: ["Where do we go for drinks on Friday?", "Any nice bar with a terrace?"],
  groceries: ["Where do you buy fresh vegetables?"],
  fitness: ["Anyone know a good yoga studio?"],
  shop: [],
  service: [],
  other: [],
};

const ITEMS: Record<Category, string[]> = {
  coffee: ["flat white", "oat latte", "espresso", "cardamom bun"],
  bakery: ["sourdough", "croissants", "cinnamon buns"],
  restaurant: ["lunch menu", "ramen", "pho", "veggie dishes"],
  bar: ["IPA selection", "bitterballen", "terrace"],
  groceries: ["veggies", "cheese counter"],
  fitness: ["yoga classes", "morning sessions"],
  shop: ["stuff"],
  service: ["service"],
  other: ["vibe"],
};

const POSITIVE = [
  "{p} is my go-to, best {item} in the area",
  "Love {p}, friendly staff and a great {item}",
  "Definitely {p}! Their {item} is amazing",
  "I'd recommend {p}, worth the queue",
  "Aanrader: {p}! Super lekker",
  "{p} never disappoints",
  "Went to {p} yesterday, the {item} was excellent",
];
const NEGATIVE = [
  "Not a fan of {p} anymore, it's gone downhill",
  "Avoid {p} on weekends, staff was rude",
  "{p} is overpriced imo",
  "Tried {p} last week, honestly disappointing",
  "{p}? Meh. The {item} was stale",
];
const NEUTRAL = ["Is {p} open on Sundays?", "{p} is the one next to the station, right?", "Does {p} take cards only?"];
const FOLLOW_UP_POS = ["+1, love that place", "Agree, their {item} is so good", "Same! Great {item} there"];
const CHITCHAT = [
  "Anyone else's bike get a flat on the bridge this morning?",
  "Reminder: paper recycling is collected tomorrow",
  "Thanks everyone!",
  "Haha classic",
  "Does anyone have a ladder I could borrow this weekend?",
  "Lost a blue scarf near the playground, let me know if you see it",
  "Welcome to the group!",
  "Good morning all ☀️",
];

/** How likely each place gets a positive (vs negative) opinion. Makes the ranking interesting. */
const QUALITY: Record<string, number> = {
  "Bean Theory": 0.9, "Kade Koffie": 0.7, "Morning Gull Coffee": 0.55, "Slow Drip Society": 0.25,
  "Molenbrood": 0.85, "Crumb & Co": 0.5, "De Groene Lepel": 0.8, "Pho Kanaal": 0.6,
  "Versmarkt Oost": 0.75, "IJ Fit Studio": 0.7,
  "Singel Sip": 0.85, "Kopje Kwartier": 0.45, "Tafel Zeven": 0.8, "Bakkerij Zonneveld": 0.9, "Het Natte Bord": 0.6,
  "Maasbrew": 0.8, "Kraanbean": 0.5, "Haven Ramen": 0.85, "Brood op de Boot": 0.7, "Kubus Bar": 0.4,
};

function fill(t: string, p: MockPlace | null, item: string): string {
  return t.replace("{p}", p?.name ?? "").replace("{item}", item);
}

function buildConversation(city: string, members: string[], targetMessages: number, seed: number): Line[] {
  const r = rng(seed);
  const pick = <T>(xs: T[]): T => xs[Math.floor(r() * xs.length)] as T;
  const places = MOCK_PLACES.filter((p) => p.city === city);
  const categories = [...new Set(places.map((p) => p.category))];

  const lines: Line[] = [
    { kind: "system", text: "Messages and calls are end-to-end encrypted. Only people in this chat can read, listen to, or share them." },
    { kind: "system", text: `${members[0]} created group "${city} community"` },
    { kind: "system", text: `${members[members.length - 1]} joined using this group's invite link` },
  ];
  let count = 0;

  while (count < targetMessages) {
    const roll = r();
    if (roll < 0.22) {
      lines.push({ kind: "msg", author: pick(members), text: pick(CHITCHAT) });
      count++;
      continue;
    }
    if (roll < 0.26) {
      lines.push({ kind: "msg", author: pick(members), text: "<Media omitted>" });
      count++;
      continue;
    }

    // A recommendation thread: one question, then several answers.
    // Coffee is the demo question, so it gets about 40% of threads.
    const category = r() < 0.4 && categories.includes("coffee") ? "coffee" : pick(categories);
    const asker = pick(members);
    lines.push({ kind: "msg", author: asker, text: pick(QUESTIONS[category]) });
    count++;
    const options = places.filter((p) => p.category === category);
    const replies = 2 + Math.floor(r() * 4);
    for (let i = 0; i < replies && count < targetMessages; i++) {
      const author = pick(members.filter((m) => m !== asker));
      const place = pick(options);
      const item = pick(ITEMS[category]);
      const q = QUALITY[place.name] ?? 0.5;
      const s = r();
      const template = s < 0.1 ? pick(NEUTRAL) : r() < q ? pick(POSITIVE) : pick(NEGATIVE);
      lines.push({ kind: "msg", author, text: fill(template, place, item) });
      count++;
      if (r() < 0.25 && count < targetMessages && !NEGATIVE.includes(template) && !NEUTRAL.includes(template)) {
        const other = pick(members.filter((m) => m !== author));
        lines.push({ kind: "msg", author: other, text: fill(pick(FOLLOW_UP_POS), place, item) });
        count++;
      }
    }
    if (r() < 0.3 && count < targetMessages) {
      lines.push({ kind: "msg", author: asker, text: "Thanks! Will try it 🙏" });
      count++;
    }
  }

  // One multi-line message, as people write lists.
  const best = [...places].sort((a, b) => (QUALITY[b.name] ?? 0) - (QUALITY[a.name] ?? 0)).slice(0, 2);
  const multi = best.map((p) => `- ${p.name}, great ${pick(ITEMS[p.category])}`).join("\n");
  lines.splice(10, 0, { kind: "msg", author: members[1] as string, text: `My top list for newcomers:\n${multi}` });
  return lines;
}

interface Format {
  header: (d: Date) => string;
  /** How a system line is written. */
  system: (d: Date, text: string, group: string) => string;
  msg: (d: Date, author: string, text: string) => string;
}

const p2 = (n: number) => String(n).padStart(2, "0");

const ANDROID_24H: Format = {
  header: (d) => `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}, ${p2(d.getHours())}:${p2(d.getMinutes())}`,
  system: (d, text) => `${ANDROID_24H.header(d)} - ${text}`,
  msg: (d, a, t) => `${ANDROID_24H.header(d)} - ${a}: ${t}`,
};

const IOS_US_12H: Format = {
  header: (d) => {
    const h = d.getHours() % 12 === 0 ? 12 : d.getHours() % 12;
    const ampm = d.getHours() < 12 ? "AM" : "PM";
    return `[${d.getMonth() + 1}/${d.getDate()}/${String(d.getFullYear()).slice(2)}, ${h}:${p2(d.getMinutes())}:${p2(d.getSeconds())} ${ampm}]`;
  },
  // iOS writes system lines as if the group sent them, with a left-to-right mark.
  system: (d, text, group) => `‎${IOS_US_12H.header(d)} ${group}: ‎${text}`,
  msg: (d, a, t) => `${IOS_US_12H.header(d)} ${a}: ${t === "<Media omitted>" ? "‎image omitted" : t}`,
};

const ANDROID_NL: Format = {
  header: (d) => `${p2(d.getDate())}-${p2(d.getMonth() + 1)}-${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}`,
  system: (d, text) => `${ANDROID_NL.header(d)} - ${text}`,
  msg: (d, a, t) => `${ANDROID_NL.header(d)} - ${a}: ${t}`,
};

function render(lines: Line[], format: Format, start: Date, group: string, seed: number): string {
  const r = rng(seed);
  const d = new Date(start);
  return (
    lines
      .map((l) => {
        d.setMinutes(d.getMinutes() + 3 + Math.floor(r() * 400));
        d.setSeconds(Math.floor(r() * 60));
        // People don't chat much between midnight and 7am.
        if (d.getHours() < 7) d.setHours(7 + Math.floor(r() * 3));
        return l.kind === "system" ? format.system(d, l.text, group) : format.msg(d, l.author, l.text);
      })
      .join("\n") + "\n"
  );
}

const communities = [
  {
    id: "amsterdam-oost-neighbours",
    city: "amsterdam",
    format: ANDROID_24H,
    start: new Date(2026, 9, 1, 8, 0),
    messages: 90,
    members: ["Anna", "Joost", "Priya", "Mehmet", "Sanne", "Lucas", "Fatima", "Daan", "Elif", "Tom", "Noor", "Bram"],
  },
  {
    id: "utrecht-expats",
    city: "utrecht",
    format: IOS_US_12H,
    start: new Date(2026, 10, 13, 9, 0),
    messages: 55,
    members: ["Carlos", "Mia", "Hiroshi", "Olivia", "Ahmed", "Sofia", "Ben", "Lena", "Raj", "Emma"],
  },
  {
    id: "rotterdam-foodies",
    city: "rotterdam",
    format: ANDROID_NL,
    start: new Date(2026, 10, 1, 10, 0),
    messages: 55,
    members: ["Kees", "Yara", "Milan", "Ines", "Thijs", "Amira", "Jesse", "Lotte", "Omar", "Femke", "+31 6 12345678"],
  },
];

mkdirSync(outDir, { recursive: true });
let seed = 42;
for (const c of communities) {
  const lines = buildConversation(c.city, c.members, c.messages, seed++);
  const text = render(lines, c.format, c.start, `${c.city} community`, seed++);
  writeFileSync(path.join(outDir, `${c.id}.txt`), text, "utf8");
  const msgCount = lines.filter((l) => l.kind === "msg").length;
  console.log(`wrote ${c.id}.txt (${msgCount} messages, city: ${c.city})`);
}
