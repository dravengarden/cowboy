export const DEFAULT_APP_ICON = "matrix-console";
export const APP_ICON_STORAGE_KEY = "cowboy-app-icon-v2";
export const APP_ICON_CHANGED = "cowboy:app-icon-changed";
export const MATRIX_MANIFEST_PATH = "/manifest.webmanifest?v=matrix-v1";
export const MATRIX_TAB_ICON_PATH = "/matrix-favicon-v1.svg";

export function appIconAsset(size: 180 | 192 | 512 = 192): string {
  return `/matrix-app-icon-${size}-v1.png`;
}

export function appIconTabAsset(): string {
  return MATRIX_TAB_ICON_PATH;
}

/** Multi-logo selection is retired for now; every stored or legacy icon
 * preference resolves cleanly to the canonical Matrix Mini-Console icon. */
export function resolveIconPreference(_stored: string | null, _legacy: string | null): string {
  return DEFAULT_APP_ICON;
}

export function currentAppIcon(): string {
  return DEFAULT_APP_ICON;
}

export function applyAppIconDocument(): void {
  const doc = globalThis.document;
  if (!doc) return;
  for (const link of doc.querySelectorAll<HTMLLinkElement>(
    'link[rel="icon"], link[rel="alternate icon"]',
  )) {
    link.remove();
  }
  const faviconIco = doc.createElement("link");
  faviconIco.rel = "icon";
  faviconIco.href = "/matrix-favicon-v1.ico";
  faviconIco.sizes.value = "any";
  doc.head.appendChild(faviconIco);

  const favicon = doc.createElement("link");
  favicon.rel = "icon";
  favicon.href = MATRIX_TAB_ICON_PATH;
  favicon.type = "image/svg+xml";
  favicon.sizes.value = "any";
  doc.head.appendChild(favicon);

  for (const link of doc.querySelectorAll<HTMLLinkElement>(
    'link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"]',
  )) {
    link.href = appIconAsset(180);
  }
  const manifest = doc.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  if (manifest) {
    manifest.href = MATRIX_MANIFEST_PATH;
  }
}

export function initializeAppIcons(): void {
  applyAppIconDocument();
}
