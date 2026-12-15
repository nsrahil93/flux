import Cocoa
import Foundation
import WebKit

private let base = URL(string: "http://127.0.0.1:4893/")!
private let examples = URL(string: "http://127.0.0.1:4891/")!
private let appRoot = Bundle.main.bundleURL.deletingLastPathComponent()
private let workspace = appRoot.appendingPathComponent("Flux/Workspace", isDirectory: true)
private let pythonPaths = ["/opt/homebrew/bin/python3", "/usr/local/bin/python3", "/usr/bin/python3"]

private struct Health: Decodable {
    let workspace: String
    let modelsEnabled: Bool
    let pid: Int
    static func valid(_ data: Data) -> Bool {
        guard let h = try? JSONDecoder().decode(Health.self, from:data) else { return false }
        return h.workspace == "flux-workspace" && !h.modelsEnabled && h.pid > 0
    }
}

private func sameOrigin(_ url: URL, _ origin: URL) -> Bool {
    url.scheme == origin.scheme && url.host == origin.host && url.port == origin.port &&
        url.user == nil && url.password == nil
}
private func safeFilename(_ raw: String) -> String {
    let component = (raw as NSString).lastPathComponent
    guard !component.isEmpty, !component.hasPrefix("."), !component.contains("/"),
          component.rangeOfCharacter(from: .controlCharacters) == nil else { return "Flux export.txt" }
    return component
}
private func launcher(_ python: String, at directory: URL) -> Process {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: python)
    process.currentDirectoryURL = directory
    process.arguments = ["-I","-B","-u",directory.appendingPathComponent("launch.py").path,"--no-open"]
    process.environment = [
        "PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
        "HOME": NSHomeDirectory(), "TMPDIR": NSTemporaryDirectory(),
        "LANG":"en_US.UTF-8", "HARNESS_ENABLE_MODELS":"0"
    ]
    process.standardInput = FileHandle.nullDevice
    process.standardOutput = FileHandle.nullDevice
    process.standardError = FileHandle.nullDevice
    return process
}
private func checkLauncher() {
    func expect(_ value: Bool) {
        if !value { FileHandle.standardError.write(Data("Flux self-check failed.\n".utf8)); exit(1) }
    }
    expect(Bundle.main.bundleIdentifier == "local.flux.workspace")
    expect(Bundle.main.url(forResource:"Flux",withExtension:"icns") != nil)
    expect(workspace.lastPathComponent == "Workspace" && workspace.deletingLastPathComponent().lastPathComponent == "Flux")
    let good = #"{"workspace":"flux-workspace","modelsEnabled":false,"pid":92}"#
    expect(Health.valid(Data(good.utf8)))
    for wrong in [good.replacingOccurrences(of:"false",with:"true"),
                  good.replacingOccurrences(of:"flux-workspace",with:"flux-preview"),
                  good.replacingOccurrences(of:"92",with:"0"), "{}", "broken"] {
        expect(!Health.valid(Data(wrong.utf8)))
    }
    expect(sameOrigin(base.appendingPathComponent("api/health"),base))
    expect(!sameOrigin(examples,base))
    expect(!sameOrigin(URL(string:"https://127.0.0.1:4893/")!,base))
    expect(safeFilename("../../example.txt") == "example.txt" && safeFilename("..") == "Flux export.txt")
    guard let python = pythonPaths.first(where: FileManager.default.isExecutableFile) else { exit(1) }
    let p=launcher(python,at:workspace)
    expect(p.currentDirectoryURL == workspace && p.arguments?.last == "--no-open")
    expect(p.environment?["HARNESS_ENABLE_MODELS"] == "0" && p.environment?.count == 5)
    print("PASS. Bundle identity and icon, launch path, filtered environment, disabled models, port identity, destination validation and export filename checks.")
}

// Health checks never follow redirects, including redirects to another local process.
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}

private final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private var window: NSWindow!
    private var web: WKWebView!
    private let label = NSTextField(labelWithString:"Opening Flux…")
    private var worker: Process?
    private var loaded=false
    private var closing=false
    private var hasError=false
    private var generation=0
    private let checks = URLSession(configuration:.ephemeral,delegate:NoRedirects(),delegateQueue:.main)

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width:1350,height:850)
        let frame = NSRect(x:0,y:0,width:min(1350,screen.width-50),height:min(890,screen.height-70))
        window = NSWindow(contentRect:frame,styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
        window.title = "Flux"
        window.isReleasedWhenClosed=false
        window.minSize = NSSize(width:390,height:560)
        window.backgroundColor = NSColor(calibratedRed:0.96,green:0.94,blue:0.91,alpha:1)
        window.center()
        window.setFrameAutosaveName("FluxWorkspace")
        let container = window.contentView!
        label.textColor=NSColor(calibratedWhite:0.12,alpha:1)
        label.font=NSFont(name:"Palatino-Bold",size:29)
        label.translatesAutoresizingMaskIntoConstraints=false
        container.addSubview(label)
        NSLayoutConstraint.activate([label.centerXAnchor.constraint(equalTo:container.centerXAnchor),label.centerYAnchor.constraint(equalTo:container.centerYAnchor)])
        let configuration=WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        web=WKWebView(frame:container.bounds,configuration:configuration)
        web.navigationDelegate=self
        web.uiDelegate=self
        web.autoresizingMask=[.width,.height]
        web.isHidden=true
        container.addSubview(web)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        start()
    }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
        return true
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) {
        closing=true
        checks.invalidateAndCancel()
        // SIGINT gives our own launch.py a chance to unwind its finally block.
        // A workspace found already running is never signalled by Flux.
        if let p=worker, p.isRunning { p.interrupt() }
    }
    private func start() {
        guard !closing else {return}
        hasError=false
        label.stringValue="Opening Flux…"
        web.isHidden=true
        loaded=false
        generation+=1
        let ticket=generation
        probe { [weak self] ok in
            guard let self, !self.closing, self.generation == ticket else {return}
            if ok { self.showWorkspace();return }
            if self.worker?.isRunning == true { self.waitForServer(ticket,remaining:35); return }
            guard FileManager.default.isReadableFile(atPath:workspace.appendingPathComponent("launch.py").path) else {
                self.fail("Keep Flux.app beside the Flux folder. It needs Flux/Workspace/launch.py to open your workspace.")
                return
            }
            guard let python=pythonPaths.first(where:FileManager.default.isExecutableFile) else {
                self.fail("Flux needs Python 3.9 or later on this Mac.");return
            }
            let child=launcher(python,at:workspace)
            child.terminationHandler={ [weak self] process in
                DispatchQueue.main.async {
                    guard let self, self.worker === process, !self.closing else {return}
                    self.worker=nil
                    if process.terminationStatus != 0 || self.loaded {
                        self.probe { [weak self] alive in
                            guard let self, self.generation == ticket, !alive else {return}
                            self.fail("The workspace stopped. Check that Node.js 24 or later and Python 3.9 or later are installed and port 4893 is available.")
                        }
                    }
                }
            }
            do { try child.run(); self.worker=child; self.waitForServer(ticket,remaining:55) }
            catch { self.fail("macOS could not start the Flux launcher. "+error.localizedDescription) }
        }
    }
    private func probe(_ result: @escaping (Bool)->Void) {
        let request=URLRequest(url:base.appendingPathComponent("api/health"),cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:0.6)
        checks.dataTask(with:request) { data,response,_ in
            let ok=(response as? HTTPURLResponse)?.statusCode == 200 && data.map(Health.valid) == true
            DispatchQueue.main.async { result(ok) }
        }.resume()
    }
    private func waitForServer(_ ticket:Int,remaining:Int) {
        guard ticket==generation, !closing, !hasError else {return}
        if remaining<=0 {fail("Flux could not reach the workspace on this Mac. Check that port 4893 is available and try again.");return}
        probe { [weak self] ok in
            guard let self,self.generation==ticket,!self.hasError,!self.closing else {return}
            if ok {self.showWorkspace();return}
            DispatchQueue.main.asyncAfter(deadline:.now()+0.18) { [weak self] in self?.waitForServer(ticket,remaining:remaining-1) }
        }
    }
    private func showWorkspace() {
        web.load(URLRequest(url:base,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:20))
    }
    private func fail(_ message:String) {
        guard !closing,!hasError else {return}
        hasError=true
        label.stringValue="Flux couldn’t open."
        let alert=NSAlert()
        alert.messageText="Flux couldn’t open."
        alert.informativeText=message
        alert.addButton(withTitle:"Try Again")
        alert.addButton(withTitle:"Quit")
        if alert.runModal() == .alertFirstButtonReturn {start()}
        else {NSApp.terminate(nil)}
    }
    func webView(_ w: WKWebView,didFinish navigation: WKNavigation!) {
        loaded=true
        web.isHidden=false
        window.makeFirstResponder(w)
    }
    func webView(_ w: WKWebView,didFailProvisionalNavigation navigation: WKNavigation!,withError error:Error) {
        if !loaded && (error as NSError).code != NSURLErrorCancelled {fail(error.localizedDescription)}
    }
    func webView(_ w: WKWebView,didFail navigation: WKNavigation!,withError error:Error) {
        if !loaded && (error as NSError).code != NSURLErrorCancelled {fail(error.localizedDescription)}
    }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { fail("The Flux window stopped responding. You can reopen your saved work.") }

    func webView(_ w:WKWebView,decidePolicyFor action:WKNavigationAction,decisionHandler:@escaping (WKNavigationActionPolicy)->Void) {
        guard let url=action.request.url else {decisionHandler(.cancel);return}
        if action.shouldPerformDownload && (sameOrigin(url,base) || url.absoluteString.hasPrefix("blob:"+base.absoluteString)) {
            decisionHandler(.download);return
        }
        if sameOrigin(url,base) {
            if action.targetFrame==nil {
                w.load(action.request)
                decisionHandler(.cancel)
            } else {decisionHandler(.allow)}
            return
        }
        if url.absoluteString=="about:blank" {decisionHandler(.allow);return}
        if action.navigationType == .linkActivated && (sameOrigin(url,examples) || url.scheme=="https") {
            NSWorkspace.shared.open(url)
        }
        decisionHandler(.cancel)
    }
    func webView(_ w:WKWebView,navigationAction:WKNavigationAction,didBecome download:WKDownload) {download.delegate=self}
    func webView(_ w:WKWebView,navigationResponse:WKNavigationResponse,didBecome download:WKDownload) {download.delegate=self}
    func webView(_ w:WKWebView,decidePolicyFor response:WKNavigationResponse,decisionHandler:@escaping (WKNavigationResponsePolicy)->Void) {
        guard let url=response.response.url, sameOrigin(url,base) || url.absoluteString=="about:blank" else {decisionHandler(.cancel);return}
        let disposition=(response.response as? HTTPURLResponse)?.value(forHTTPHeaderField:"Content-Disposition")?.lowercased() ?? ""
        decisionHandler(disposition.hasPrefix("attachment") ? .download:.allow)
    }
    func download(_ download:WKDownload,decideDestinationUsing response:URLResponse,suggestedFilename:String,completionHandler:@escaping(URL?)->Void) {
        let panel=NSSavePanel()
        panel.title="Save Flux export"
        panel.nameFieldStringValue=safeFilename(suggestedFilename)
        panel.beginSheetModal(for:window) { choice in
            guard choice == .OK, let url=panel.url else {completionHandler(nil);return}
            if FileManager.default.fileExists(atPath:url.path) {
                completionHandler(nil)
                let alert=NSAlert(); alert.messageText="Choose a new file name to keep the original.";alert.runModal();return
            }
            completionHandler(url)
        }
    }
    func download(_ download:WKDownload,didFailWithError error:Error,resumeData:Data?) {
        guard (error as NSError).code != NSURLErrorCancelled else {return}
        let alert=NSAlert();alert.messageText="The export couldn’t be saved.";alert.informativeText=error.localizedDescription;alert.runModal()
    }
    func webView(_ w:WKWebView,runOpenPanelWith parameters:WKOpenPanelParameters,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping([URL]?)->Void) {
        let panel=NSOpenPanel()
        panel.canChooseDirectories=parameters.allowsDirectories
        panel.allowsMultipleSelection=parameters.allowsMultipleSelection
        panel.canChooseFiles=true
        panel.beginSheetModal(for:window) { choice in completionHandler(choice == .OK ? panel.urls:nil) }
    }
    func webView(_ w:WKWebView,runJavaScriptAlertPanelWithMessage message:String,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping ()->Void) {
        let dialog=NSAlert();dialog.messageText=message;dialog.runModal();completionHandler()
    }
    func webView(_ w:WKWebView,runJavaScriptConfirmPanelWithMessage message:String,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping (Bool)->Void) {
        let dialog=NSAlert();dialog.messageText=message;dialog.addButton(withTitle:"OK");dialog.addButton(withTitle:"Cancel")
        completionHandler(dialog.runModal() == .alertFirstButtonReturn)
    }
    func webView(_ w:WKWebView,runJavaScriptTextInputPanelWithPrompt prompt:String,defaultText:String?,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping (String?)->Void) {
        let dialog=NSAlert();dialog.messageText=prompt;dialog.addButton(withTitle:"OK");dialog.addButton(withTitle:"Cancel")
        let field=NSTextField(frame:NSRect(x:0,y:0,width:340,height:25));field.stringValue=defaultText ?? ""
        dialog.accessoryView=field;dialog.window.initialFirstResponder=field
        completionHandler(dialog.runModal() == .alertFirstButtonReturn ? field.stringValue:nil)
    }
    @objc private func reload() {if loaded {web.reloadFromOrigin()} else {start()}}
    @objc private func openBrowser() {if loaded {NSWorkspace.shared.open(web.url ?? base)}}
    private func buildMenu() {
        let main=NSMenu()
        func menu(_ title:String)->NSMenu {
            let item=NSMenuItem();main.addItem(item)
            let m=NSMenu(title:title);item.submenu=m;return m
        }
        let app=menu("Flux")
        app.addItem(withTitle:"About Flux",action:#selector(NSApplication.orderFrontStandardAboutPanel(_:)),keyEquivalent:"")
        app.addItem(.separator())
        app.addItem(withTitle:"Hide Flux",action:#selector(NSApplication.hide(_:)),keyEquivalent:"h")
        app.addItem(withTitle:"Quit Flux",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
        let file=menu("File")
        file.addItem(withTitle:"Open in Browser",action:#selector(openBrowser),keyEquivalent:"b").target=self
        file.addItem(withTitle:"Close Window",action:#selector(NSWindow.performClose(_:)),keyEquivalent:"w")
        let edit=menu("Edit")
        edit.addItem(withTitle:"Undo",action:Selector(("undo:")),keyEquivalent:"z")
        edit.addItem(withTitle:"Redo",action:Selector(("redo:")),keyEquivalent:"Z")
        edit.addItem(.separator())
        edit.addItem(withTitle:"Cut",action:#selector(NSText.cut(_:)),keyEquivalent:"x")
        edit.addItem(withTitle:"Copy",action:#selector(NSText.copy(_:)),keyEquivalent:"c")
        edit.addItem(withTitle:"Paste",action:#selector(NSText.paste(_:)),keyEquivalent:"v")
        edit.addItem(withTitle:"Select All",action:#selector(NSText.selectAll(_:)),keyEquivalent:"a")
        let view=menu("View")
        view.addItem(withTitle:"Reload Flux",action:#selector(reload),keyEquivalent:"r").target=self
        let win=menu("Window")
        win.addItem(withTitle:"Minimize",action:#selector(NSWindow.performMiniaturize(_:)),keyEquivalent:"m")
        win.addItem(withTitle:"Zoom",action:#selector(NSWindow.performZoom(_:)),keyEquivalent:"")
        NSApp.mainMenu=main
        NSApp.windowsMenu=win
    }
}
if CommandLine.arguments.contains("--self-check") {checkLauncher();exit(0)}
private let app=NSApplication.shared
private let delegate=AppDelegate()
app.delegate=delegate
app.setActivationPolicy(.regular)
app.run()
