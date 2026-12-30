import type { Catalog, Product } from "./types";

const defaultProducts: Product[] = [
  { id: "r1", name: "R1", series: "Humanoid", aliases: ["R 1"], active: true },
  { id: "g1", name: "G1", series: "Humanoid", aliases: ["G 1"], active: true },
  { id: "go2", name: "Go2", series: "Quadruped", aliases: ["Go 2"], active: true },
  { id: "a2", name: "A2", series: "Quadruped", aliases: ["A 2"], active: true },
  {
    id: "a2w",
    name: "A2W",
    series: "Quadruped",
    aliases: ["A2-W", "A2 W"],
    active: true,
  },
  { id: "h2", name: "H2", series: "Humanoid", aliases: ["H 2"], active: true },
  { id: "h1", name: "H1", series: "Humanoid", aliases: ["H 1"], active: true },
  { id: "b2", name: "B2", series: "Quadruped", aliases: ["B 2"], active: true },
  {
    id: "b2w",
    name: "B2-W",
    series: "Quadruped",
    aliases: ["B2W", "B2 W"],
    active: true,
  },
];

export function localSopCatalog(): Catalog {
  return {
    products: defaultProducts.map((product) => ({
      ...product,
      aliases: [...product.aliases],
    })),
    contacts: { email: "", whatsapp: "", wechat: "", ticket: "" },
    vision: false,
    aiText: false,
    live: false,
    topics: [],
    degraded: true,
  };
}
