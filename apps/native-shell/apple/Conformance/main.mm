#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>

#import "CowboyHtmlSurface.h"

// Every name the shell's WKWebView init swizzles register on the main view. An
// HTML surface view (docs/widget-html.md §3.2.1) must hold none of them.
static NSString *const CowboyShellHandlerNames =
    @"['cowboyHaptic','cowboyClipboard','cowboyAuthenticationBrowser',"
    @"'cowboyAppIcon','cowboyPasskey','cowboyPasskeyBrowser']";

// Reports which shell handlers and document-start globals reached a document.
static NSString *cowboyBridgeInventoryScript(void) {
    return [NSString stringWithFormat:
        @"JSON.stringify((()=>{const h=window.webkit&&window.webkit.messageHandlers;"
         @"const handlers=%@.filter(n=>h&&h[n]!==undefined);"
         @"const globals=['__cowboyNativeShell','__cowboyAppsSandbox','__cowboyNativeApp',"
         @"'__cowboyAppIcon','__COWBOY_NATIVE_PLUGIN_HOST','__cowboyHaptic','__cowboyReadClipboard',"
         @"'__cowboyOpenAuthenticationBrowser','__cowboyAuthenticationBrowserBridgeVersion',"
         @"'__cowboyNativePasskey','__cowboyOpenPasskeyBrowser'].filter(n=>n in window);"
         @"return {own:!!(h&&h.cowboyHtml),handlers,globals}})())",
        CowboyShellHandlerNames];
}

// Exercise the production bridge in a real WKWebView. This app has no network
// inputs, credentials, relying-party allowlist, or Associated Domains entitlement.
@interface CowboyPluginConformance : UIResponder
    <UIApplicationDelegate, UIWindowSceneDelegate, WKNavigationDelegate, WKScriptMessageHandler>
@property(nonatomic, strong) UIWindow *window;
@property(nonatomic, strong) WKWebView *webView;
@property(nonatomic, strong) NSTimer *rootSampler;
@property(nonatomic) CGFloat rootMaxDrift;
@property(nonatomic) NSUInteger rootSamples;
@property(nonatomic, strong) NSDictionary *rootChecks;
@property(nonatomic, strong) NSMutableArray<NSString *> *ipcFrames;
@property(nonatomic, strong) NSMutableArray<NSString *> *probeFrames;
@property(nonatomic, strong) WKWebView *htmlWebView;
@property(nonatomic, strong) NSDictionary *htmlChecks;
@property(nonatomic, strong) NSArray<NSString *> *htmlTests;
@end

@implementation CowboyPluginConformance
- (BOOL)application:(__unused UIApplication *)application
    didFinishLaunchingWithOptions:(__unused NSDictionary *)options {
    return YES;
}

- (UISceneConfiguration *)application:(__unused UIApplication *)application
    configurationForConnectingSceneSession:(UISceneSession *)session
    options:(__unused UISceneConnectionOptions *)options {
    UISceneConfiguration *configuration =
        [[UISceneConfiguration alloc] initWithName:@"Conformance" sessionRole:session.role];
    configuration.delegateClass = CowboyPluginConformance.class;
    configuration.sceneClass = UIWindowScene.class;
    return configuration;
}

- (void)scene:(UIScene *)scene willConnectToSession:(__unused UISceneSession *)session
    options:(__unused UISceneConnectionOptions *)options {
    self.window = [[UIWindow alloc] initWithWindowScene:(UIWindowScene *)scene];
    self.window.frame = ((UIWindowScene *)scene).coordinateSpace.bounds;
    UIViewController *controller = [[UIViewController alloc] init];
    self.window.rootViewController = controller;
    WKWebViewConfiguration *configuration = [[WKWebViewConfiguration alloc] init];
    [configuration.userContentController addScriptMessageHandler:self name:@"conformance"];
    // `ipc` is registered as Wry registers its handler, so the shell wraps it;
    // `frameProbe` is not, and proves the subframes reach a handler at all.
    self.ipcFrames = [NSMutableArray array];
    self.probeFrames = [NSMutableArray array];
    [configuration.userContentController addScriptMessageHandler:self name:@"ipc"];
    [configuration.userContentController addScriptMessageHandler:self name:@"frameProbe"];
    self.webView = [[WKWebView alloc] initWithFrame:self.window.bounds configuration:configuration];
    self.webView.navigationDelegate = self;
    [controller.view addSubview:self.webView];
    [self.window makeKeyAndVisible];
    [self.webView loadHTMLString:@"<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1,viewport-fit=cover'><title>Cowboy Plugin Conformance</title>"
                         baseURL:[NSURL URLWithString:@"https://cowboy-conformance.invalid/"]];
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(__unused WKNavigation *)navigation {
    if (webView == self.htmlWebView) {
        [self probeHtmlSurface];
        return;
    }
    if (self.htmlWebView != nil) return;
    // Create the HTML surface view after the main one, as the shell will, and
    // run every main-view check below only once it exists: the root pin and the
    // keyboard avoider then prove that gCowboyWebView still names the main view.
    WKWebViewConfiguration *configuration = [[WKWebViewConfiguration alloc] init];
    [configuration.userContentController addScriptMessageHandler:self name:@"cowboyHtml"];
    self.htmlWebView = [[CowboyHtmlWebView alloc] initWithFrame:CGRectMake(0, 0, 200, 200)
                                                  configuration:configuration];
    self.htmlWebView.navigationDelegate = self;
    // Behind the full-screen main view: attached to the window, never on top.
    [webView.superview insertSubview:self.htmlWebView atIndex:0];
    [self.htmlWebView loadHTMLString:@"<!doctype html><title>Cowboy HTML Surface Probe</title><body style='height:2000px'>"
                             baseURL:[NSURL URLWithString:@"https://cowboy-conformance.invalid/"]];
}

- (NSDictionary *)inventoryFrom:(id)result {
    NSData *data = [result isKindOfClass:NSString.class]
        ? [(NSString *)result dataUsingEncoding:NSUTF8StringEncoding] : nil;
    id inventory = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
    return [inventory isKindOfClass:NSDictionary.class] ? inventory : @{};
}

- (BOOL)inventoryIsIsolated:(NSDictionary *)inventory {
    return [inventory[@"own"] boolValue] && [inventory[@"handlers"] isEqual:@[]] &&
        [inventory[@"globals"] isEqual:@[]];
}

// The HTML surface view must hold only its own handler, before and after the
// foreground repair, and lifecycle events must keep reaching the main view.
- (void)probeHtmlSurface {
    WKWebView *html = self.htmlWebView;
    NSUInteger htmlScripts = html.configuration.userContentController.userScripts.count;
    [html evaluateJavaScript:cowboyBridgeInventoryScript()
           completionHandler:^(id before, __unused NSError *beforeError) {
        // The shell pins only the main document's root offset. The probe
        // document is taller than its view, so an unpinned root keeps 100.
        UIScrollView *htmlRoot = html.scrollView;
        CGPoint htmlRest = htmlRoot.contentOffset;
        htmlRoot.contentOffset = CGPointMake(htmlRest.x, 100);
        BOOL htmlRootFree = htmlRoot.contentOffset.y == 100;
        htmlRoot.contentOffset = htmlRest;
        [self.webView evaluateJavaScript:
                @"window.__cowboyResumes=0;"
                 @"addEventListener('cowboy:native-resume',()=>window.__cowboyResumes++);0"
                       completionHandler:^(__unused id armed, __unused NSError *armError) {
            [NSNotificationCenter.defaultCenter
                postNotificationName:UIApplicationDidBecomeActiveNotification
                              object:UIApplication.sharedApplication];
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 800 * NSEC_PER_MSEC),
                           dispatch_get_main_queue(), ^{
                [html evaluateJavaScript:cowboyBridgeInventoryScript()
                       completionHandler:^(id after, __unused NSError *afterError) {
                    [self.webView evaluateJavaScript:@"window.__cowboyResumes"
                                   completionHandler:^(id resumes, __unused NSError *resumeError) {
                        [self finishHtmlProbeBefore:[self inventoryFrom:before]
                                              after:[self inventoryFrom:after]
                                            scripts:htmlScripts
                                           rootFree:htmlRootFree
                                            resumes:resumes];
                    }];
                }];
            });
        }];
    }];
}

- (void)finishHtmlProbeBefore:(NSDictionary *)before
                        after:(NSDictionary *)after
                      scripts:(NSUInteger)scripts
                     rootFree:(BOOL)rootFree
                      resumes:(id)resumes {
    BOOL isolated = [self inventoryIsIsolated:before] && scripts == 0;
    BOOL repaired = [self inventoryIsIsolated:after] &&
        self.htmlWebView.configuration.userContentController.userScripts.count == 0;
    BOOL resumed = [resumes isKindOfClass:NSNumber.class] && [resumes integerValue] >= 1;
    NSMutableArray<NSString *> *tests = [NSMutableArray array];
    if (isolated) [tests addObject:@"HTML surface view receives no shell handler or script"];
    if (rootFree) [tests addObject:@"HTML surface root is not pinned as the main document"];
    if (repaired && resumed) {
        [tests addObject:@"foreground repair and resume events stay on the main view"];
    }
    self.htmlTests = tests;
    self.htmlChecks = @{
        @"class": NSStringFromClass(self.htmlWebView.class),
        @"marker": @(CowboyIsHtmlSurfaceWebView(self.htmlWebView)),
        @"main_marker": @(CowboyIsHtmlSurfaceWebView(self.webView)),
        @"before": before, @"after": after, @"user_scripts": @(scripts),
        @"root_free": @(rootFree), @"main_resumes": resumes ?: [NSNull null],
        @"ok": @(isolated && rootFree && repaired && resumed &&
                 CowboyIsHtmlSurfaceWebView(self.htmlWebView) &&
                 !CowboyIsHtmlSurfaceWebView(self.webView))
    };
    // Let the keyboard layout guide and initial safe-area adjustment settle
    // before measuring the scroll view's normalized resting position.
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 600 * NSEC_PER_MSEC),
                   dispatch_get_main_queue(), ^{ [self verifyWebView:self.webView]; });
}

- (void)verifyWebView:(WKWebView *)webView {
    UIScrollView *root = webView.scrollView;
    CGPoint rest = CGPointMake(-root.adjustedContentInset.left, -root.adjustedContentInset.top);
    root.contentOffset = CGPointMake(0, 335);
    CGPoint directOffset = root.contentOffset;
    BOOL rootPinned = CGPointEqualToPoint(root.contentOffset, rest);
    __block CGFloat animatedMaxDrift = 0;
    NSTimer *animationSampler = [NSTimer scheduledTimerWithTimeInterval:1.0 / 60.0
        repeats:YES block:^(__unused NSTimer *timer) {
            animatedMaxDrift = MAX(animatedMaxDrift,
                fabs(root.contentOffset.y + root.adjustedContentInset.top));
        }];
    [root setContentOffset:CGPointMake(0, 335) animated:YES];
    UIScrollView *child = [[UIScrollView alloc] initWithFrame:CGRectMake(0, 0, 100, 100)];
    child.contentSize = CGSizeMake(100, 1000);
    child.contentOffset = CGPointMake(0, 335);
    BOOL childScrolls = child.contentOffset.y == 335;
    NSString *script =
        @"(async()=>{const tests=[];const check=(name,value)=>{if(!value)throw Error(name);tests.push(name)};"
         @"try{const host=window.__COWBOY_NATIVE_PLUGIN_HOST;"
         @"check('versioned immutable native ABI',host?.version==='1.0.0'&&Object.isFrozen(host));"
         @"check('native root rejects focus reveal while child scrollers retain offsets',window.__nativeRootScrollChecks===true);"
         @"check('main view keeps every native bridge after an HTML surface view exists',"
         @"['cowboyHaptic','cowboyClipboard','cowboyAuthenticationBrowser','cowboyAppIcon','cowboyPasskey','cowboyPasskeyBrowser'].every(n=>window.webkit.messageHandlers[n]!==undefined));"
         @"check('native tweaks coexist with Passkey swizzle',window.__cowboyNativeShell===true&&typeof window.__cowboySelectionHaptic==='function'&&window.__cowboyAuthenticationBrowserBridgeVersion===2);"
         @"let clipboardDenied=false;try{await window.__cowboyReadClipboard()}catch{clipboardDenied=true}"
         @"check('foreign origin cannot read clipboard',clipboardDenied);"
         @"check('app icon bridge coexists',typeof window.__cowboyAppIcon==='function');"
         @"check('installed bundle version beats compile-time version',window.__cowboyNativeApp?.version==='9.8.7'&&window.__cowboyNativeApp?.build==='987'&&Object.isFrozen(window.__cowboyNativeApp));"
         @"const iconState=await window.__cowboyAppIcon({action:'state'});"
         @"check('foreign origin cannot read app icon state',iconState.ok===false);"
         @"const iconSet=await window.__cowboyAppIcon({action:'set',id:'palette-054'});"
         @"check('foreign origin cannot change app icon',iconSet.ok===false);"
         @"check('closed immutable capabilities',Object.isFrozen(host.capabilities)&&JSON.stringify(host.capabilities)==='[\"webauthn\"]');"
         @"let denied=false;try{await host.invoke('shell',{})}catch{denied=true}"
         @"check('unknown capability rejected',denied);"
         @"const capabilities=await host.invoke('webauthn',{action:'capabilities',rp_id:'cowboy-conformance.invalid'});"
         @"check('unentitled app does not claim direct passkeys',capabilities.ok===true&&capabilities.available===false);"
         @"const assertion=await host.invoke('webauthn',{action:'assert',rp_id:'cowboy-conformance.invalid'});"
         @"check('unconfigured assertion fails closed',assertion.ok===false&&assertion.error.code==='not_configured');"
         @"const malformed=await host.invoke('webauthn',null);"
         @"check('malformed native request rejected',malformed.ok===false&&malformed.error.code==='invalid_request');"
         @"const browser=await window.__cowboyOpenPasskeyBrowser('https://foreign.invalid/');"
         @"check('foreign authentication browser URL rejected',browser.ok===false&&browser.error.code==='invalid_request');"
         @"const closed=await window.__cowboyClosePasskeyBrowser();"
         @"check('closing absent browser is idempotent',closed.ok===true);"
         @"check('widget apps sandbox capability reported',window.__cowboyAppsSandbox?.v===1&&typeof window.__cowboyAppsSandbox.os==='string'&&Object.isFrozen(window.__cowboyAppsSandbox));"
         @"const post=n=>`<script>for(const h of ['frameProbe','ipc'])window.webkit.messageHandlers[h].postMessage('${n}')<\\/script>`;"
         @"for(const h of ['frameProbe','ipc'])window.webkit.messageHandlers[h].postMessage('main');"
         @"const sandboxed=document.createElement('iframe');sandboxed.setAttribute('sandbox','allow-scripts');sandboxed.srcdoc=post('sandboxed');document.body.append(sandboxed);"
         @"const sameOrigin=document.createElement('iframe');sameOrigin.srcdoc=post('same-origin');document.body.append(sameOrigin);"
         @"await new Promise(resolve=>setTimeout(resolve,1000));sandboxed.remove();sameOrigin.remove();"
         @"const initialHeight=innerHeight;"
         @"document.documentElement.style.cssText='height:100%;overflow:hidden';"
         @"document.body.style.cssText='height:100%;overflow:hidden;margin:0;display:flex;flex-direction:column';"
         @"document.body.innerHTML='<div id=nav style=\"height:70px;flex-shrink:0\">Navigation</div><div id=flow style=\"flex:1;min-height:0;overflow:auto\"><div id=editor contenteditable=true style=\"white-space:pre-wrap\"></div></div><div id=bar style=\"height:50px;flex-shrink:0\">Formatting</div>';"
         @"const editor=document.getElementById('editor'),flow=document.getElementById('flow');"
         @"editor.textContent=Array.from({length:80},(_,i)=>'Editable line '+i).join('\\n');"
         @"const range=document.createRange();range.selectNodeContents(editor);range.collapse(false);"
         @"const selection=getSelection();selection.removeAllRanges();selection.addRange(range);"
         @"const offsets=[];let recording=true;const sample=()=>{offsets.push(Math.max(Math.abs(scrollY),Math.abs(visualViewport.offsetTop)));if(recording)requestAnimationFrame(sample)};sample();"
         @"window.webkit.messageHandlers.conformance.postMessage({event:'focus-ready'});"
         @"for(let i=0;i<200&&innerHeight>=initialHeight-100;i++)await new Promise(resolve=>setTimeout(resolve,100));"
         @"await new Promise(resolve=>setTimeout(resolve,600));recording=false;"
         @"const caret=document.createRange();caret.selectNodeContents(editor);caret.setEnd(selection.anchorNode,selection.anchorOffset);"
         @"const selectionKept=selection.isCollapsed&&editor.contains(selection.anchorNode)&&caret.toString().length===editor.textContent.length;"
         @"const keyboardGeometry={initialHeight,height:innerHeight,frames:offsets.length,offsets:[...new Set(offsets)],flow:flow.scrollTop,focused:document.activeElement===editor,selectionKept};"
         @"check('keyboard resize preserves child scrolling and selection without panning the root: '+JSON.stringify(keyboardGeometry),"
         @"innerHeight<initialHeight-100&&offsets.length>10&&offsets.every(y=>Math.abs(y)<1)&&flow.scrollTop>0&&document.activeElement===editor&&selectionKept);"
         @"window.webkit.messageHandlers.conformance.postMessage({ok:true,tests});"
         @"}catch(error){window.webkit.messageHandlers.conformance.postMessage({ok:false,tests,error:String(error)})}})();";
    // Read after the animation can advance, not synchronously at its origin.
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 600 * NSEC_PER_MSEC),
                   dispatch_get_main_queue(), ^{
        [animationSampler invalidate];
        CGPoint settledRest = CGPointMake(-root.adjustedContentInset.left, -root.adjustedContentInset.top);
        BOOL settled = CGPointEqualToPoint(root.contentOffset, settledRest) && animatedMaxDrift < 1;
        self.rootChecks = @{
            @"class": NSStringFromClass(root.class), @"zoom": @(root.zoomScale),
            @"direct": @(rootPinned), @"child": @(childScrolls), @"animated": @(settled),
            @"direct_y": @(directOffset.y), @"rest_y": @(rest.y),
            @"settled_y": @(root.contentOffset.y), @"settled_rest_y": @(settledRest.y),
            @"animated_max_drift": @(animatedMaxDrift)
        };
        NSString *checks = rootPinned && childScrolls && settled ? @"true" : @"false";
        [webView evaluateJavaScript:[@"window.__nativeRootScrollChecks=" stringByAppendingString:checks]
                 completionHandler:nil];
        [webView evaluateJavaScript:script completionHandler:nil];
    });
}

- (void)userContentController:(__unused WKUserContentController *)controller
      didReceiveScriptMessage:(WKScriptMessage *)message {
    if ([message.name isEqualToString:@"ipc"] || [message.name isEqualToString:@"frameProbe"]) {
        if ([message.body isKindOfClass:NSString.class]) {
            [([message.name isEqualToString:@"ipc"] ? self.ipcFrames : self.probeFrames)
                addObject:message.body];
        }
        return;
    }
    if ([message.body isKindOfClass:NSDictionary.class] &&
        [message.body[@"event"] isEqualToString:@"focus-ready"]) {
        // Initiate focus from a native main-queue evaluation, matching the
        // direct DOM focus that reproduced the root pan in the Debug shell.
        self.rootMaxDrift = 0;
        self.rootSamples = 0;
        self.rootSampler = [NSTimer scheduledTimerWithTimeInterval:1.0 / 60.0
            repeats:YES block:^(__unused NSTimer *timer) {
                UIScrollView *root = self.webView.scrollView;
                CGFloat drift = MAX(fabs(root.contentOffset.x + root.adjustedContentInset.left),
                                    fabs(root.contentOffset.y + root.adjustedContentInset.top));
                self.rootMaxDrift = MAX(self.rootMaxDrift, drift);
                self.rootSamples++;
            }];
        // Leave the script-message callback before initiating native focus,
        // matching the simulator bridge's fresh main-queue evaluation.
        dispatch_async(dispatch_get_main_queue(), ^{
            [self.webView evaluateJavaScript:@"document.getElementById('editor').focus()"
                          completionHandler:nil];
        });
        return;
    }
    [self.rootSampler invalidate];
    self.rootSampler = nil;
    NSMutableDictionary *report = [message.body mutableCopy];
    report[@"native_root_max_drift"] = @(self.rootMaxDrift);
    report[@"native_root_samples"] = @(self.rootSamples);
    report[@"native_offset_checks"] = self.rootChecks;
    // Subframes reached the ungated probe, yet `ipc` heard only the main frame.
    BOOL reached = [self.probeFrames containsObject:@"sandboxed"] &&
        [self.probeFrames containsObject:@"same-origin"];
    BOOL gated = [self.ipcFrames isEqualToArray:@[ @"main" ]];
    report[@"native_ipc_frames"] = self.ipcFrames;
    report[@"native_probe_frames"] = self.probeFrames;
    report[@"native_html_surface"] = self.htmlChecks ?: @{};
    if ([self.htmlChecks[@"ok"] boolValue]) {
        report[@"tests"] = [report[@"tests"] arrayByAddingObjectsFromArray:self.htmlTests];
    } else if ([report[@"ok"] boolValue]) {
        report[@"ok"] = @NO;
        report[@"error"] = @"an HTML surface view received a shell bridge or the main view lost one";
    }
    if (reached && gated) {
        report[@"tests"] = [report[@"tests"] arrayByAddingObject:
            @"Wry ipc handler hears only the main frame"];
    } else if ([report[@"ok"] boolValue]) {
        report[@"ok"] = @NO;
        report[@"error"] = reached ? @"a subframe reached the ipc handler"
                                   : @"subframes did not reach any handler";
    }
    if ([report[@"ok"] boolValue] && (self.rootMaxDrift > 1 || self.rootSamples < 10)) {
        report[@"ok"] = @NO;
        report[@"error"] = @"Native root moved during keyboard animation or sampling did not run";
    }
    NSError *error = nil;
    NSData *data = [NSJSONSerialization dataWithJSONObject:report
                                                 options:NSJSONWritingPrettyPrinted
                                                   error:&error];
    if (data == nil) return;
    NSURL *documents = [NSFileManager.defaultManager URLsForDirectory:NSDocumentDirectory
                                                           inDomains:NSUserDomainMask].firstObject;
    [data writeToURL:[documents URLByAppendingPathComponent:@"conformance.json"]
             options:NSDataWritingAtomic error:&error];
}
@end

int main(int argc, char *argv[]) {
    @autoreleasepool {
        return UIApplicationMain(argc, argv, nil, NSStringFromClass(CowboyPluginConformance.class));
    }
}
