// Shared marker for the native HTML surface (docs/widget-html.md §3.2.1).
//
// Every WKWebView in this process passes through the shell's
// -[WKWebView initWithFrame:configuration:] swizzles, which give the trusted
// Cowboy page its native bridges. Agent-authored HTML runs in a dedicated
// CowboyHtmlWebView instead, and that view must receive none of them: no
// handler, no user script and no claim on gCowboyWebView. Each swizzle calls
// its predecessor untouched for such a view; the receiver's class is the
// marker, so a reused or copied configuration cannot defeat it.
#pragma once

#import <Foundation/Foundation.h>
#import <WebKit/WebKit.h>

// Built with the exclusion of §3.2.1. A future `__cowboyNativeApp.htmlSurface`
// capability may be advertised only when this is 1 and the surface controller
// exists; tools/check-native-shell.ts enforces both.
#define COWBOY_HTML_SURFACE_EXCLUSION 1

// The only web view that may host agent-authored HTML. It adds no behaviour;
// its class identity is the exclusion marker.
@interface CowboyHtmlWebView : WKWebView
@end

// YES only for an HTML surface view. Resolved by name, so a file can include
// this header without linking the class, and NO when the class is absent.
static inline BOOL CowboyIsHtmlSurfaceWebView(id view) {
    static Class htmlWebViewClass = Nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ htmlWebViewClass = NSClassFromString(@"CowboyHtmlWebView"); });
    return view != nil && htmlWebViewClass != Nil && [view isKindOfClass:htmlWebViewClass];
}
