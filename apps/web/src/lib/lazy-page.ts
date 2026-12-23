import { type ComponentType, type LazyExoticComponent, lazy } from "react";

export type LazyPage = LazyExoticComponent<ComponentType> & {
  /** Fetches the code without rendering it; the browser keeps it for later. */
  preload: () => Promise<unknown>;
};

export function lazyPage(
  load: () => Promise<{ default: ComponentType }>,
): LazyPage {
  return Object.assign(lazy(load), { preload: load });
}
