import UIKit

final class ViewController: UIViewController {
    @IBOutlet private weak var appNameLabel: UILabel?
    @IBOutlet private weak var extensionStateLabel: UILabel?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.subviews.forEach { $0.removeFromSuperview() }
        view.backgroundColor = .systemBackground

        let title = UILabel()
        title.text = "LiberNote for Safari"
        title.font = .preferredFont(forTextStyle: .largeTitle)
        title.textAlignment = .center

        let instructions = UILabel()
        instructions.text = "Open Settings → Apps → Safari → Extensions → LiberNote. Enable the extension, then allow access to the websites where you want to use it."
        instructions.font = .preferredFont(forTextStyle: .body)
        instructions.numberOfLines = 0
        instructions.textAlignment = .center

        var configuration = UIButton.Configuration.filled()
        configuration.title = "Open Settings"
        let button = UIButton(configuration: configuration, primaryAction: UIAction { _ in
            guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
            UIApplication.shared.open(url)
        })

        let stack = UIStackView(arrangedSubviews: [title, instructions, button])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 20
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)

        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor)
        ])
    }

    @IBAction private func openSafariExtensionPreferences(_ sender: Any?) {
        guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
        UIApplication.shared.open(url)
    }
}
