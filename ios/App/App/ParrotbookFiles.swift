import Capacitor
import UIKit

final class ParrotbookViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.webView?.allowsBackForwardNavigationGestures = true
        bridge?.registerPluginInstance(ParrotbookFiles())
    }
}

@objc(ParrotbookFiles)
final class ParrotbookFiles: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate, URLSessionTaskDelegate, @unchecked Sendable {
    let identifier = "ParrotbookFiles"
    let jsName = "ParrotbookFiles"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "upload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelUpload", returnType: CAPPluginReturnPromise)
    ]
    // Document picker state is main-thread only. URLSession tasks use the lock.
    private var saveCall: CAPPluginCall?
    private let lock = NSLock()
    private var uploads: [String: URLSessionUploadTask] = [:]
    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.urlCache = nil
        config.timeoutIntervalForRequest = 30
        config.timeoutIntervalForResource = 120
        return URLSession(configuration: config, delegate: self, delegateQueue: nil)
    }()

    private func stagedFile(_ call: CAPPluginCall) -> URL? {
        guard let path = call.getString("path"),
              path.range(of: #"^parrotbook-files/[0-9a-fA-F-]{36}/[^/]+$"#, options: .regularExpression) != nil,
              let cache = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else { return nil }
        let file = cache.appendingPathComponent(path).standardizedFileURL
        guard file.path == cache.appendingPathComponent(path).path,
              file.resolvingSymlinksInPath().path == cache.resolvingSymlinksInPath().appendingPathComponent(path).path,
              FileManager.default.fileExists(atPath: file.path) else { return nil }
        return file
    }

    @objc func save(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.saveCall == nil, let file = self.stagedFile(call),
                  let controller = self.bridge?.viewController, controller.presentedViewController == nil else {
                call.reject("Could not open the file picker")
                return
            }
            self.saveCall = call
            let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
            picker.delegate = self
            controller.present(picker, animated: true)
        }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        finishSave(!urls.isEmpty)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        finishSave(false)
    }

    private func finishSave(_ saved: Bool) {
        saveCall?.resolve(["saved": saved])
        saveCall = nil
    }

    @objc func upload(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), UUID(uuidString: id) != nil, let file = stagedFile(call),
              let value = call.getString("url"), let url = URL(string: value), url.scheme == "https",
              url.host == "parrotbook-media-f6e09412.oss-cn-hongkong.aliyuncs.com", url.user == nil, url.password == nil,
              url.port == nil, url.fragment == nil, url.query != nil,
              url.path.range(of: #"^/(content/uploads|guest-shares/uploads)/[A-Za-z0-9_-]+/.+"#, options: .regularExpression) != nil else {
            call.reject("Invalid upload")
            return
        }
        var request = URLRequest(url: url)
        request.httpMethod = "PUT"
        for (name, value) in call.getObject("headers") ?? [:] {
            if let header = value as? String, !["authorization", "cookie", "host", "content-length"].contains(name.lowercased()) {
                request.setValue(header, forHTTPHeaderField: name)
            }
        }
        lock.lock()
        guard uploads[id] == nil else { lock.unlock(); call.reject("Duplicate upload"); return }
        let task = session.uploadTask(with: request, fromFile: file) { [weak self] _, response, error in
            if let self {
                self.lock.lock()
                self.uploads.removeValue(forKey: id)
                self.lock.unlock()
            }
            if error != nil { call.reject("Upload failed"); return }
            call.resolve(["status": (response as? HTTPURLResponse)?.statusCode ?? 0])
        }
        task.taskDescription = id
        uploads[id] = task
        lock.unlock()
        task.resume()
    }

    @objc func cancelUpload(_ call: CAPPluginCall) {
        lock.lock()
        let task = uploads[call.getString("id") ?? ""]
        lock.unlock()
        task?.cancel()
        call.resolve()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64,
                    totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        if let id = task.taskDescription { notifyListeners("uploadProgress", data: ["id": id, "bytes": totalBytesSent]) }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
