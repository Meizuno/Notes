import { addCollection } from "@iconify/vue";

import cs from "../assets/flags/cs.svg?raw";
import en from "../assets/flags/en.svg?raw";
import uk from "../assets/flags/uk.svg?raw";
import { svgBody } from "./svg";

// The language picker's flags, registered locally as Forma does: Nuxt UI
// resolves `i-<collection>-<name>` through Iconify, which would otherwise fetch
// them from api.iconify.design at runtime. A few KB together, they paint on
// first render and need no network.
//
// The prefix is one word on purpose: Iconify splits on the FIRST hyphen, so
// `i-circle-flags-cz` would be read as collection "circle".
//
// Artwork from the `circle-flags` collection (CC0), each with a mask id of its
// own — two flags render at once in the menu, and a shared id would collide.
addCollection({
  prefix: "locale",
  width: 512,
  height: 512,
  icons: {
    cs: { body: svgBody(cs) },
    en: { body: svgBody(en) },
    uk: { body: svgBody(uk) },
  },
});
