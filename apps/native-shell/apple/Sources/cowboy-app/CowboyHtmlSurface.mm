// The HTML surface web view class (docs/widget-html.md §3.2). Defined in
// Objective-C so every native target that compiles the bridges, including the
// clang-only conformance fixture, links the same marker class. A Swift surface
// controller can instantiate it by name through `WKWebView.Type`.
#import "CowboyHtmlSurface.h"

#if !COWBOY_HTML_SURFACE_EXCLUSION
#error "CowboyHtmlWebView requires the HTML surface swizzle exclusion"
#endif

@implementation CowboyHtmlWebView
@end
