/** Prints a candidate inventory for HUMAN review. Never updates reviewed fixtures. */
import { inventory } from "./source.mjs";
console.log(JSON.stringify(inventory(), null, 2));
