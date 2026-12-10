/**
 * Upload the synthetic exports to a running server.
 *
 *   BASE_URL=http://localhost:8080 API_KEY=... npm run ingest:local
 *   BASE_URL=https://your-service.run.app API_KEY=... npm run ingest:local
 */
import { readFileSync } from "node:fs";

const base = process.env.BASE_URL ?? "http://localhost:8080";
const key = process.env.API_KEY;
if (!key) {
  console.error("Set API_KEY (the same value the server uses).");
  process.exit(1);
}

const communities = [
  { id: "amsterdam-oost-neighbours", city: "Amsterdam" },
  { id: "utrecht-expats", city: "Utrecht" },
  { id: "rotterdam-foodies", city: "Rotterdam" },
];

for (const c of communities) {
  const text = readFileSync(new URL(`../data/communities/${c.id}.txt`, import.meta.url), "utf8");
  const res = await fetch(`${base}/ingest?communityId=${c.id}&city=${encodeURIComponent(c.city)}`, {
    method: "POST",
    headers: { "Content-Type": "text/plain; charset=utf-8", "x-api-key": key },
    body: text,
  });
  console.log(c.id, res.status, await res.text());
}
