// Build-time replacements for modules the Vite build generates
// (web/appRuntimePlugin.mjs, web/domRuntimePlugin.mjs, `?url` assets).
// ux-scene bundles with Bun.build, which has no Vite plugins; scenes never
// start an app or dom_app runtime, so empty sources suffice.
export const vmSource = "";
export const workerSource = "";
export const runtimeSource = "";
const url = "about:blank";
export default url;
