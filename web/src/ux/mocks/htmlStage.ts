import {
  type HtmlAppEvents,
  type HtmlAppHandle,
  type HtmlAppStart,
  type HtmlApps,
  type HtmlHostContext,
  HtmlStageStore,
  type HtmlStageTarget,
} from "cowboy-web/services";

/**
 * A stand-in for the `/html-shell.html` host in a built scene, which has no
 * Controller: the guest runs in a `sandbox="allow-scripts"` srcdoc frame with
 * the real host styles and context and a `window.cowboy` stand-in (context,
 * send). The stage store, its slots and moves are the real ones.
 */
function guestDocument(start: HtmlAppStart): string {
  const shell =
    `<style data-cowboy="host">${start.styles[0] ?? ""}</style>` +
    `<script>(function(){var ctx=${JSON.stringify(start.context)};` +
    `window.cowboy={get hostContext(){return ctx},send:function(t){parent.postMessage({sceneHtmlSend:String(t)},"*")}};` +
    `addEventListener("message",function(e){var d=e.data;if(d&&typeof d.sceneHtmlDoSend==="string"){window.cowboy.send(d.sceneHtmlDoSend);return}if(!d||!d.sceneHtmlContext)return;ctx=d.sceneHtmlContext;` +
    `document.querySelector('style[data-cowboy="host"]').textContent=d.css;dispatchEvent(new Event("cowboy:host-context"))});})();</script>`;
  const doctype = /^\s*<!doctype html>/i.exec(start.html);
  return doctype ? doctype[0] + shell + start.html.slice(doctype[0].length) : shell + start.html;
}

export function sceneHtmlLauncher(start: HtmlAppStart, events: HtmlAppEvents): HtmlAppHandle {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("data-html-frame", "");
  frame.setAttribute("title", `${start.context.cowboy.widget} v${start.context.cowboy.version}`);
  frame.style.cssText = "display:block;border:0;width:100%;height:100%;background:transparent";
  frame.srcdoc = guestDocument(start);
  let loaded = false;
  const onLoad = (): void => {
    if (loaded) return;
    loaded = true;
    events.onWritten();
  };
  const onMessage = (event: MessageEvent): void => {
    const text = (event.data as { sceneHtmlSend?: unknown } | null)?.sceneHtmlSend;
    if (event.source === frame.contentWindow && typeof text === "string") events.onSend(text);
  };
  frame.addEventListener("load", onLoad);
  window.addEventListener("message", onMessage);
  return {
    frame,
    context: (context: HtmlHostContext, css: string) =>
      frame.contentWindow?.postMessage({ sceneHtmlContext: context, css }, "*"),
    stop: (reason = "closed") => {
      window.removeEventListener("message", onMessage);
      frame.remove();
      events.onStopped(reason);
    },
  };
}

/** Makes the running guest call `cowboy.send(text)` (a review action). */
export function sceneGuestSend(text: string): void {
  document
    .querySelector<HTMLIFrameElement>("iframe[data-html-frame]")
    ?.contentWindow?.postMessage({ sceneHtmlDoSend: text }, "*");
}

/** The scene's HTML apps: a real stage store over the fixture's versions. */
export function sceneHtmlApps(sources: (target: HtmlStageTarget) => string): HtmlApps {
  const stage = new HtmlStageStore({
    launch: sceneHtmlLauncher,
    load: async (target) => sources(target),
    claim: () => ({ owns: () => true, release: () => undefined }),
    reserve: async () => () => undefined,
  });
  return { stage, available: async () => true };
}
