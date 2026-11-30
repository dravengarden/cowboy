// Public services entrypoint (`cowboy-web/services`, design/app/pack.yaml):
// service interfaces and the providers scenes and tests use to inject fakes.
export type { Clock, Services } from "./types";
export { defaultServices, ServicesProvider, systemClock, useServices } from "./context";
export { SurfaceScope } from "../surface/SurfaceProfile";
export type { SurfaceProfile } from "../surface/SurfaceProfile";
