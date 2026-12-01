import { createContext, type ReactNode, useContext } from "react";
import { createHtmlStageStore, scriptedHtmlAvailable } from "../widgets/html/htmlStageDefaults";
import type { Clock, Services } from "./types";

export const systemClock: Clock = { now: () => Date.now() };

/** The production services. The context defaults to them, so the product
 *  root needs no provider and its behaviour does not change. */
export const defaultServices: Services = {
  clock: systemClock,
  htmlApps: { stage: createHtmlStageStore(), available: scriptedHtmlAvailable },
};

const ServicesContext = createContext<Services>(defaultServices);

/**
 * Injects the services containers read with `useServices()`.
 * @ux-role provider
 * @ux-usage Scenes and tests wrap containers in it with fakes from
 * src/ux/mocks; production relies on the default services.
 * @ux-status experimental
 */
export function ServicesProvider({
  services,
  children,
}: {
  services: Services;
  children: ReactNode;
}): React.JSX.Element {
  return <ServicesContext.Provider value={services}>{children}</ServicesContext.Provider>;
}

/** The injected services (container hooks only; Views take props). */
export function useServices(): Services {
  return useContext(ServicesContext);
}
