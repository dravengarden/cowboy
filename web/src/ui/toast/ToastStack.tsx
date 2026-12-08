import { useTheme } from "@mui/material";
import { useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { desktopToastStackStyle, useDesktopToastPlacement } from "./toastPlacement";

/** One viewport stack per document, even when its producers are in separate
 * React subtrees (the stage, app dialogs, and root-level document feedback).
 * The DOM host owns only placement; portals preserve each producer's theme,
 * action callbacks and key-scope context. No global queue of React nodes. */
interface StackHost {
  element: HTMLDivElement;
  users: number;
}
const hosts = new WeakMap<Document, StackHost>();

function acquireStack(doc: Document) {
  let host = hosts.get(doc);
  if (!host) {
    const element = doc.createElement("div");
    element.setAttribute("data-ui-toast-stack", "");
    doc.body.append(element);
    host = { element, users: 0 };
    hosts.set(doc, host);
  }
  host.users += 1;
  const acquired = host;
  return {
    element: acquired.element,
    release: () => {
      if (--acquired.users === 0) {
        acquired.element.remove();
        hosts.delete(doc);
      }
    },
  };
}

const subscribeClient = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

/** A contribution to Layer N. This non-exclusive surface stays below both
 * modal and leader layers; moving it never remounts an in-flight action. */
export function ToastStack({ children }: { children: ReactNode }) {
  const placement = useDesktopToastPlacement();
  const theme = useTheme();
  const zIndex = Math.min(theme.zIndex.drawer, theme.zIndex.modal) - 1;
  const client = useSyncExternalStore(subscribeClient, clientSnapshot, serverSnapshot);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const acquired = acquireStack(document);
    setHost(acquired.element);
    return acquired.release;
  }, []);
  useLayoutEffect(() => {
    if (!host) return;
    host.dataset.uiToastPlacement = placement;
    Object.assign(host.style, desktopToastStackStyle(placement), { zIndex });
  }, [host, placement, zIndex]);

  // Static renderers (SSR, unit tests) can inspect the same composition without
  // a fake DOM or creating a second React root.
  if (!client) {
    return (
      <div
        data-ui-toast-stack=""
        data-ui-toast-placement={placement}
        style={{ ...desktopToastStackStyle(placement), zIndex }}
      >
        {children}
      </div>
    );
  }
  return host ? createPortal(children, host) : null;
}
