import type { Category } from "../types.js";

/**
 * FICTIONAL places used by the synthetic test communities.
 *
 * These names are invented for this project; any resemblance to a real
 * business is accidental. Using invented brands means the demo never makes a
 * real business look good or bad based on fake chats.
 *
 * The synthetic data generator writes conversations about these places, and
 * the offline mock LLM uses this list to "recognise" them. Real extraction
 * (LLM_PROVIDER=gemini) does not use this list at all.
 */
export interface MockPlace {
  name: string;
  aliases: string[];
  category: Category;
  city: string;
}

export const MOCK_PLACES: MockPlace[] = [
  // Amsterdam
  { name: "Bean Theory", aliases: ["bean theory", "beantheory"], category: "coffee", city: "amsterdam" },
  { name: "Kade Koffie", aliases: ["kade koffie", "kadekoffie"], category: "coffee", city: "amsterdam" },
  { name: "Morning Gull Coffee", aliases: ["morning gull"], category: "coffee", city: "amsterdam" },
  { name: "Slow Drip Society", aliases: ["slow drip society", "slow drip"], category: "coffee", city: "amsterdam" },
  { name: "Molenbrood", aliases: ["molenbrood", "molen brood"], category: "bakery", city: "amsterdam" },
  { name: "Crumb & Co", aliases: ["crumb & co", "crumb and co", "crumb"], category: "bakery", city: "amsterdam" },
  { name: "De Groene Lepel", aliases: ["de groene lepel", "groene lepel"], category: "restaurant", city: "amsterdam" },
  { name: "Pho Kanaal", aliases: ["pho kanaal"], category: "restaurant", city: "amsterdam" },
  { name: "Versmarkt Oost", aliases: ["versmarkt oost", "versmarkt"], category: "groceries", city: "amsterdam" },
  { name: "IJ Fit Studio", aliases: ["ij fit studio", "ij fit"], category: "fitness", city: "amsterdam" },
  // Utrecht
  { name: "Singel Sip", aliases: ["singel sip"], category: "coffee", city: "utrecht" },
  { name: "Kopje Kwartier", aliases: ["kopje kwartier"], category: "coffee", city: "utrecht" },
  { name: "Tafel Zeven", aliases: ["tafel zeven", "tafel 7"], category: "restaurant", city: "utrecht" },
  { name: "Bakkerij Zonneveld", aliases: ["bakkerij zonneveld", "zonneveld"], category: "bakery", city: "utrecht" },
  { name: "Het Natte Bord", aliases: ["het natte bord", "natte bord"], category: "bar", city: "utrecht" },
  // Rotterdam
  { name: "Maasbrew", aliases: ["maasbrew", "maas brew"], category: "coffee", city: "rotterdam" },
  { name: "Kraanbean", aliases: ["kraanbean", "kraan bean"], category: "coffee", city: "rotterdam" },
  { name: "Haven Ramen", aliases: ["haven ramen"], category: "restaurant", city: "rotterdam" },
  { name: "Brood op de Boot", aliases: ["brood op de boot"], category: "bakery", city: "rotterdam" },
  { name: "Kubus Bar", aliases: ["kubus bar", "kubus"], category: "bar", city: "rotterdam" },
];
