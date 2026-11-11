import AppKit
import QuartzCore

private final class PrompterScrollView: NSScrollView {
    weak var owner: NativeTeleprompterController?

    override func scrollWheel(with event: NSEvent) {
        super.scrollWheel(with: event)
        owner?.userDidScroll()
    }
}

private final class IslandView: NSView {
    weak var owner: NativeTeleprompterController?
    private var tracking: NSTrackingArea?

    override func updateTrackingAreas() {
        if let tracking { removeTrackingArea(tracking) }
        let area = NSTrackingArea(
            rect: bounds,
            options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(area)
        tracking = area
        super.updateTrackingAreas()
    }

    override func mouseEntered(with event: NSEvent) { owner?.hovered = true }
    override func mouseExited(with event: NSEvent) { owner?.hovered = false }
}

private final class NativeTeleprompterController: NSObject {
    static let shared = NativeTeleprompterController()

    private var panel: NSPanel?
    private var island: IslandView?
    private var scrollView: PrompterScrollView?
    private var timer: Timer?
    private var lastTick = ProcessInfo.processInfo.systemUptime
    private var scrollPosition: CGFloat = 0
    private var isPlaying = true
    private var manualEnd = false
    private var speed: CGFloat = 32
    private var hoverPause = true
    private var autoClose = true
    private var textEndOffset: CGFloat = 0
    private var closeOffset: CGFloat = 0
    private weak var playButton: NSButton?
    var hovered = false

    private func notchWidth(for screen: NSScreen) -> CGFloat {
        guard let left = screen.auxiliaryTopLeftArea,
              let right = screen.auxiliaryTopRightArea else { return 180 }
        return max(1, right.minX - left.maxX)
    }

    func show(title: String, text: String, screenName: String, fontSize: CGFloat, lineHeight: CGFloat, windowScale: CGFloat, alignment: Int32, speed: CGFloat, hoverPause: Bool, autoClose: Bool) {
        closeImmediately()
        self.speed = speed
        self.hoverPause = hoverPause
        self.autoClose = autoClose
        guard let screen = NSScreen.screens.first(where: { $0.safeAreaInsets.top > 0 })
            ?? NSScreen.screens.first(where: { $0.localizedName == screenName })
            ?? NSScreen.main else { return }

        let scale = min(max(windowScale, 0.8), 1.3)
        let panelSize = NSSize(width: 360 * scale, height: 240 * scale)
        let panelOrigin = NSPoint(
            x: screen.frame.midX - panelSize.width / 2,
            y: screen.frame.maxY - panelSize.height
        )
        let panel = NSPanel(
            contentRect: NSRect(origin: panelOrigin, size: panelSize),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false,
            screen: screen
        )
        panel.level = .statusBar
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.isMovable = false
        panel.hidesOnDeactivate = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]

        let content = NSView(frame: NSRect(origin: .zero, size: panelSize))
        content.wantsLayer = true
        content.layer?.backgroundColor = NSColor.clear.cgColor
        panel.contentView = content

        let safeTop = max(screen.safeAreaInsets.top, 30)
        let notchWidth = notchWidth(for: screen)
        let collapsed = NSRect(
            x: (panelSize.width - notchWidth) / 2,
            y: panelSize.height - safeTop,
            width: notchWidth,
            height: safeTop
        )

        let island = IslandView(frame: collapsed)
        island.owner = self
        island.wantsLayer = true
        if let layer = island.layer {
            layer.backgroundColor = NSColor.black.cgColor
            layer.cornerRadius = 9
            layer.maskedCorners = CACornerMask(arrayLiteral: .layerMinXMinYCorner, .layerMaxXMinYCorner)
            layer.masksToBounds = true
        }
        content.addSubview(island)

        let scrollWidth = panelSize.width - 36
        let scrollHeight = panelSize.height - 75
        let scroll = PrompterScrollView(frame: NSRect(x: 18, y: 43, width: scrollWidth, height: scrollHeight))
        scroll.owner = self
        scroll.drawsBackground = false
        scroll.borderType = .noBorder
        scroll.hasVerticalScroller = false
        scroll.autohidesScrollers = true

        let textView = NSTextView(frame: NSRect(x: 0, y: 0, width: scrollWidth, height: scrollHeight))
        textView.isEditable = false
        textView.isSelectable = true
        textView.drawsBackground = false
        textView.textColor = .white
        textView.font = .systemFont(ofSize: fontSize, weight: .medium)
        textView.textContainerInset = NSSize(width: 8, height: 18)
        textView.textContainer?.widthTracksTextView = true
        textView.textContainer?.lineFragmentPadding = 0
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineHeightMultiple = max(1, lineHeight)
        paragraph.paragraphSpacing = 8
        switch alignment {
        case 1: paragraph.alignment = .center
        case 2: paragraph.alignment = .justified
        default: paragraph.alignment = .left
        }
        textView.defaultParagraphStyle = paragraph
        let body = text.components(separatedBy: .newlines).dropFirst().joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        let readableBody = body.isEmpty ? "No additional content." : body
        textView.string = readableBody + "\n\n"
        textView.typingAttributes[.paragraphStyle] = paragraph
        textView.textStorage?.addAttribute(.paragraphStyle, value: paragraph, range: NSRange(location: 0, length: textView.string.utf16.count))
        textView.layoutManager?.ensureLayout(for: textView.textContainer!)
        let layoutManager = textView.layoutManager
        let usedText = layoutManager?.usedRect(for: textView.textContainer!).maxY ?? 0
        textEndOffset = textView.textContainerInset.height + usedText
        if let layoutManager, !textView.string.isEmpty {
            let finalCharacter = NSRange(location: textView.string.utf16.count - 1, length: 1)
            let finalGlyph = layoutManager.glyphRange(forCharacterRange: finalCharacter, actualCharacterRange: nil).location
            let finalLine = layoutManager.lineFragmentRect(forGlyphAt: finalGlyph, effectiveRange: nil)
            // Three blank lines are appended after the readable text. Their final
            // line is the stable close marker, independent of visible glyph bounds.
            closeOffset = textView.textContainerInset.height + finalLine.maxY
        } else {
            closeOffset = 0
        }
        textView.frame.size.width = scrollWidth
        textView.frame.size.height = max(
            scroll.contentSize.height,
            textEndOffset + scroll.contentSize.height
        )
        scroll.documentView = textView
        island.addSubview(scroll)

        let titleLabel = NSTextField(labelWithString: title.isEmpty ? "Untitled" : title)
        titleLabel.frame = NSRect(x: 14, y: 10, width: panelSize.width - 102, height: 22)
        titleLabel.textColor = NSColor.white.withAlphaComponent(0.72)
        titleLabel.font = .systemFont(ofSize: 12, weight: .medium)
        titleLabel.lineBreakMode = .byTruncatingTail
        island.addSubview(titleLabel)

        let play = NSButton(title: "Ⅱ", target: self, action: #selector(togglePlayback))
        play.frame = NSRect(x: panelSize.width - 78, y: 7, width: 28, height: 28)
        play.isBordered = false
        play.contentTintColor = .white
        play.font = .systemFont(ofSize: 13, weight: .semibold)
        island.addSubview(play)
        playButton = play

        let close = NSButton(title: "×", target: self, action: #selector(closePressed))
        close.frame = NSRect(x: panelSize.width - 38, y: 7, width: 28, height: 28)
        close.isBordered = false
        close.contentTintColor = .white
        close.font = .systemFont(ofSize: 20, weight: .regular)
        island.addSubview(close)

        self.panel = panel
        self.island = island
        self.scrollView = scroll
        self.isPlaying = true
        self.manualEnd = false
        self.hovered = false
        self.scrollPosition = 0
        panel.orderFrontRegardless()

        scroll.alphaValue = 0
        titleLabel.alphaValue = 0
        close.alphaValue = 0
        play.alphaValue = 0
        NSAnimationContext.runAnimationGroup { context in
            context.duration = 0.34
            context.timingFunction = CAMediaTimingFunction(controlPoints: 0.22, 0.9, 0.24, 1)
            island.animator().frame = NSRect(origin: .zero, size: panelSize)
            island.animator().layer?.cornerRadius = 16
        } completionHandler: { [weak self, weak scroll, weak titleLabel, weak close] in
            NSAnimationContext.runAnimationGroup { context in
                context.duration = 0.14
                scroll?.animator().alphaValue = 1
                titleLabel?.animator().alphaValue = 1
                close?.animator().alphaValue = 1
                play.animator().alphaValue = 1
            }
            self?.startScrolling()
        }
    }

    private func startScrolling() {
        timer?.invalidate()
        lastTick = ProcessInfo.processInfo.systemUptime
        timer = Timer.scheduledTimer(withTimeInterval: 1.0 / 60.0, repeats: true) { [weak self] _ in
            self?.tick()
        }
        RunLoop.main.add(timer!, forMode: .common)
    }

    private func tick() {
        let now = ProcessInfo.processInfo.systemUptime
        let elapsed = now - lastTick
        lastTick = now
        guard isPlaying, !(hoverPause && hovered), let scroll = scrollView, let document = scroll.documentView else { return }
        let maximum = max(0, document.frame.height - scroll.contentView.bounds.height)
        scrollPosition = min(maximum, scrollPosition + speed * elapsed)
        let scale = panel?.backingScaleFactor ?? 1
        var origin = scroll.contentView.bounds.origin
        origin.y = (scrollPosition * scale).rounded() / scale
        scroll.contentView.scroll(to: origin)
        scroll.reflectScrolledClipView(scroll.contentView)
        if !manualEnd && autoClose && (maximum <= 0 || origin.y >= min(maximum, closeOffset)) {
            collapseAndClose()
        }
    }

    func userDidScroll() {
        guard let scroll = scrollView, let document = scroll.documentView else { return }
        scrollPosition = scroll.contentView.bounds.origin.y
        let maximum = max(0, document.frame.height - scroll.contentView.bounds.height)
        if scroll.contentView.bounds.origin.y >= maximum - 0.5 {
            manualEnd = true
            isPlaying = false
        }
    }

    @objc private func togglePlayback() {
        isPlaying.toggle()
        playButton?.title = isPlaying ? "Ⅱ" : "▶"
    }

    @objc private func closePressed() { collapseAndClose() }

    private func collapseAndClose() {
        timer?.invalidate()
        guard let panel, let island, let screen = panel.screen else { closeImmediately(); return }
        let safeTop = max(screen.safeAreaInsets.top, 30)
        let notchWidth = notchWidth(for: screen)
        let collapsed = NSRect(x: (panel.frame.width - notchWidth) / 2, y: panel.frame.height - safeTop, width: notchWidth, height: safeTop)
        NSAnimationContext.runAnimationGroup { context in
            context.duration = 0.28
            context.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            island.animator().frame = collapsed
            island.animator().layer?.cornerRadius = 9
            island.subviews.forEach { $0.animator().alphaValue = 0 }
        } completionHandler: { [weak self] in self?.closeImmediately() }
    }

    private func closeImmediately() {
        timer?.invalidate()
        timer = nil
        panel?.orderOut(nil)
        panel = nil
        island = nil
        scrollView = nil
    }
}

@_cdecl("notes_show_native_teleprompter")
public func notesShowNativeTeleprompter(
    _ titlePointer: UnsafePointer<CChar>,
    _ textPointer: UnsafePointer<CChar>,
    _ screenPointer: UnsafePointer<CChar>,
    _ fontSize: Double,
    _ lineHeight: Double,
    _ windowScale: Double,
    _ alignment: Int32,
    _ speed: Double,
    _ hoverPause: Int32,
    _ autoClose: Int32
) -> Int32 {
    let title = String(cString: titlePointer)
    let text = String(cString: textPointer)
    let screenName = String(cString: screenPointer)
    var opened: Int32 = 0
    let open = {
        NativeTeleprompterController.shared.show(
            title: title,
            text: text,
            screenName: screenName,
            fontSize: fontSize,
            lineHeight: lineHeight,
            windowScale: windowScale,
            alignment: alignment,
            speed: speed,
            hoverPause: hoverPause != 0,
            autoClose: autoClose != 0
        )
        opened = 1
    }
    if Thread.isMainThread { open() } else { DispatchQueue.main.sync(execute: open) }
    return opened
}
