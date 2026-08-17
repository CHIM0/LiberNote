import Cocoa
import SafariServices

final class ViewController: NSViewController {
    private let extensionBundleIdentifier = "com.chim0.LiberNote.Extension"
    @IBOutlet private weak var appNameLabel: NSTextField?
    @IBOutlet private weak var extensionStateLabel: NSTextField?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.subviews.forEach { $0.removeFromSuperview() }
        let title = NSTextField(labelWithString: "LiberNote for Safari")
        title.font = .preferredFont(forTextStyle: .title1)

        let instructions = NSTextField(wrappingLabelWithString: "Enable LiberNote in Safari → Settings → Extensions. Select LiberNote, turn it on, then allow access only on the websites where you want to use it.")
        instructions.alignment = .center

        let button = NSButton(title: "Open Safari Extension Settings", target: self, action: #selector(openSafariSettings))
        button.bezelStyle = .rounded

        let stack = NSStackView(views: [title, instructions, button])
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 18
        stack.edgeInsets = NSEdgeInsets(top: 32, left: 32, bottom: 32, right: 32)
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 32),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -32),
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor)
        ])
        instructions.widthAnchor.constraint(lessThanOrEqualToConstant: 440).isActive = true
    }

    @IBAction private func openSafariExtensionPreferences(_ sender: Any?) {
        openSafariSettings()
    }

    @objc private func openSafariSettings() {
        SFSafariApplication.showPreferencesForExtension(withIdentifier: extensionBundleIdentifier)
    }
}
