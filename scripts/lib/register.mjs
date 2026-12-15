// node --import ./scripts/lib/register.mjs script.mts: resolves "@/..." imports to src/.
import { register } from "node:module";

register(new URL("./alias-hooks.mjs", import.meta.url));
