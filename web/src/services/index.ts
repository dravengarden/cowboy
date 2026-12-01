// Public services entrypoint (`cowboy-web/services`, design/app/pack.yaml):
// service interfaces and the providers scenes and tests use to inject fakes.
export type { Clock, HtmlApps, Services } from "./types";
export { HtmlStageStore } from "../widgets/html/htmlStageStore";
export type { HtmlStageDeps, HtmlStageSnapshot } from "../widgets/html/htmlStageStore";
export type { HtmlAppEvents, HtmlAppHandle, HtmlAppLauncher } from "../widgets/html/htmlAppHost";
export type { HtmlAppStart } from "../widgets/html/htmlAppProtocol";
export type { HtmlHostContext } from "../widgets/html/hostStyles";
export type { HtmlStageTarget } from "../widgets/html/htmlStageModel";
export { defaultServices, ServicesProvider, systemClock, useServices } from "./context";
export { SurfaceScope } from "../surface/SurfaceProfile";
export type { SurfaceProfile } from "../surface/SurfaceProfile";
