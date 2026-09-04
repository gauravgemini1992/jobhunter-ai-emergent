// Bootstrap for at-alias-loader.mjs using Node's current, non-deprecated
// module.register() API (module.register() replaces the deprecated
// --experimental-loader flag as of Node 20.6+). Usage:
//   node --import ./scripts/lib/register-at-alias.mjs <script.mjs>
import { register } from 'node:module'

register('./at-alias-loader.mjs', import.meta.url)
