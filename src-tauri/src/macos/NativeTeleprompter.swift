import AppKit
import QuartzCore
import AVFoundation
import Speech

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

private final class VoiceWaveView: NSView {
    private var level: CGFloat = 0
    private var phase: CGFloat = 0

    override var isFlipped: Bool { true }

    func update(level next: CGFloat) {
        let target = min(max(next, 0), 1)
        // A fast attack makes louder speech immediately visible, while a
        // slower release keeps the waveform fluid instead of flickering.
        let response: CGFloat = target > level ? 0.78 : 0.24
        level += (target - level) * response
        phase += 0.24 + level * 0.46
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)
        let waves: [(color: NSColor, frequency: CGFloat, offset: CGFloat, strength: CGFloat, primary: Bool)] = [
            (.systemBlue, 2.72, 1.35, 0.62, false),
            (.systemPurple, 1.82, 2.7, 0.52, false),
            (.white, 2.15, 0, 1, true),
        ]
        for wave in waves {
            let path = NSBezierPath()
            path.lineWidth = 1.05
            path.lineCapStyle = .round
            path.lineJoinStyle = .round
            for index in 0...48 {
                let progress = CGFloat(index) / 48
                let x = progress * bounds.width
                let envelope = pow(sin(progress * .pi), 2)
                let amplitude = bounds.height * (0.05 + level * 0.47) * wave.strength
                let angle = progress * .pi * 2 * wave.frequency + phase + wave.offset
                let y = bounds.midY + sin(angle) * envelope * amplitude
                if index == 0 { path.move(to: NSPoint(x: x, y: y)) }
                else { path.line(to: NSPoint(x: x, y: y)) }
            }
            if wave.primary {
                // AppKit's native shadow plus two translucent under-strokes
                // creates a visible Siri-like bloom without a shader or an
                // additional rendering dependency.
                NSGraphicsContext.saveGraphicsState()
                let glow = NSShadow()
                glow.shadowColor = NSColor.white.withAlphaComponent(0.95)
                glow.shadowBlurRadius = 8
                glow.shadowOffset = .zero
                glow.set()
                NSColor.white.withAlphaComponent(0.12).setStroke()
                path.lineWidth = 4
                path.stroke()
                NSColor.white.withAlphaComponent(0.24).setStroke()
                path.lineWidth = 2
                path.stroke()
                NSGraphicsContext.restoreGraphicsState()

                path.lineWidth = 0.9
                NSColor.white.withAlphaComponent(0.92).setStroke()
                path.stroke()
            } else {
                path.lineWidth = 1
                wave.color.withAlphaComponent(0.5).setStroke()
                path.stroke()
            }
        }
    }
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
    private var voiceFollow = false
    private var desiredScrollPosition: CGFloat = 0
    private var speechRecognizer: SFSpeechRecognizer?
    private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
    private var recognitionTask: SFSpeechRecognitionTask?
    private let audioEngine = AVAudioEngine()
    private var hasAudioTap = false
    private var speechSessionID = UUID()
    private var normalizedBody = ""
    private var normalizedOffsets: [Int] = []
    private var scriptSectionEnds: [Int] = []
    private var matchedOffset = 0
    private var pendingMatchOffset: Int?
    private var pendingMatchConfirmations = 0
    private var voiceFinishedAt: TimeInterval?
    private var speechContext: [String] = []
    private var cueRanges: [NSRange] = []
    private var hoverPause = true
    private var autoClose = true
    private var textEndOffset: CGFloat = 0
    private var closeOffset: CGFloat = 0
    private weak var playButton: NSButton?
    private weak var waveView: VoiceWaveView?
    private weak var prompterTextView: NSTextView?
    private var readableTextLength = 0
    var hovered = false
    /// True while a live answer is still being generated; auto-close waits until it finishes.
    var streaming = false

    private func notchWidth(for screen: NSScreen) -> CGFloat {
        guard let left = screen.auxiliaryTopLeftArea,
              let right = screen.auxiliaryTopRightArea else { return 180 }
        return max(1, right.minX - left.maxX)
    }

    func show(title: String, text: String, screenName: String, fontSize: CGFloat, lineHeight: CGFloat, windowScale: CGFloat, opacity: CGFloat, alignment: Int32, speed: CGFloat, voiceFollow: Bool, speechLocale: String, hoverPause: Bool, autoClose: Bool, captureProtected: Bool) {
        closeImmediately()
        self.speed = speed
        self.voiceFollow = voiceFollow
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
        panel.sharingType = captureProtected ? .none : .readOnly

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
            layer.backgroundColor = NSColor.black.withAlphaComponent(min(max(opacity, 0.55), 1)).cgColor
            layer.cornerRadius = 9
            layer.maskedCorners = CACornerMask(arrayLiteral: .layerMinXMinYCorner, .layerMaxXMinYCorner)
            layer.masksToBounds = true
        }
        content.addSubview(island)

        let scrollWidth = panelSize.width - 36
        let scrollBottom: CGFloat = voiceFollow ? 48 : 43
        let scrollHeight = panelSize.height - scrollBottom - 32
        let scroll = PrompterScrollView(frame: NSRect(x: 18, y: scrollBottom, width: scrollWidth, height: scrollHeight))
        scroll.owner = self
        scroll.drawsBackground = false
        scroll.borderType = .noBorder
        scroll.hasVerticalScroller = false
        scroll.autohidesScrollers = true

        let textView = NSTextView(frame: NSRect(x: 0, y: 0, width: scrollWidth, height: scrollHeight))
        textView.isEditable = false
        textView.isSelectable = true
        textView.drawsBackground = false
        textView.textColor = voiceFollow ? NSColor.white.withAlphaComponent(0.42) : .white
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
        readableTextLength = readableBody.utf16.count
        cueRanges = bracketCueRanges(in: readableBody)
        let normalized = normalizedText(readableBody, withOffsets: true, excluding: cueRanges)
        normalizedBody = normalized.text
        normalizedOffsets = normalized.offsets
        scriptSectionEnds = sectionEnds(in: readableBody, excluding: cueRanges)
        let recognitionBody = removingRanges(cueRanges, from: readableBody)
        speechContext = recognitionHints(from: readableBody, recognitionBody: recognitionBody)
        matchedOffset = 0
        pendingMatchOffset = nil
        pendingMatchConfirmations = 0
        desiredScrollPosition = 0
        voiceFinishedAt = nil
        textView.string = readableBody + "\n\n"
        textView.typingAttributes[.paragraphStyle] = paragraph
        textView.textStorage?.addAttribute(.paragraphStyle, value: paragraph, range: NSRange(location: 0, length: textView.string.utf16.count))
        textView.textStorage?.addAttribute(
            .foregroundColor,
            value: voiceFollow ? NSColor.white.withAlphaComponent(0.42) : NSColor.white,
            range: NSRange(location: 0, length: textView.string.utf16.count)
        )
        textView.frame.size.width = scrollWidth
        relayout(textView, in: scroll)
        scroll.documentView = textView
        prompterTextView = textView
        island.addSubview(scroll)

        if voiceFollow {
            let waveWidth: CGFloat = 126
            let wave = VoiceWaveView(frame: NSRect(
                x: (panelSize.width - waveWidth) / 2,
                y: 6,
                width: waveWidth,
                height: 27
            ))
            wave.wantsLayer = true
            wave.layer?.backgroundColor = NSColor.clear.cgColor
            wave.layer?.masksToBounds = false
            island.addSubview(wave)
            waveView = wave
        }

        let titleLabel = NSTextField(labelWithString: title.isEmpty ? "Untitled" : title)
        let titleWidth = voiceFollow ? max(48, (panelSize.width - 126) / 2 - 24) : panelSize.width - 102
        titleLabel.frame = NSRect(x: 14, y: 10, width: titleWidth, height: 22)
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
        waveView?.alphaValue = 0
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
                self?.waveView?.animator().alphaValue = 1
            }
            self?.startScrolling()
            if voiceFollow { self?.requestAndStartVoiceFollowing(locale: speechLocale) }
        }
    }

    func setCaptureProtected(_ protected: Bool) {
        panel?.sharingType = protected ? .none : .readOnly
    }

    private func relayout(_ textView: NSTextView, in scroll: NSScrollView) {
        textView.layoutManager?.ensureLayout(for: textView.textContainer!)
        let layoutManager = textView.layoutManager
        let usedText = layoutManager?.usedRect(for: textView.textContainer!).maxY ?? 0
        textEndOffset = textView.textContainerInset.height + usedText
        if let layoutManager, !textView.string.isEmpty {
            let finalCharacter = NSRange(location: textView.string.utf16.count - 1, length: 1)
            let finalGlyph = layoutManager.glyphRange(forCharacterRange: finalCharacter, actualCharacterRange: nil).location
            let finalLine = layoutManager.lineFragmentRect(forGlyphAt: finalGlyph, effectiveRange: nil)
            // Blank lines are appended after the readable text. Their final
            // line is the stable close marker, independent of visible glyph bounds.
            closeOffset = textView.textContainerInset.height + finalLine.maxY
        } else {
            closeOffset = 0
        }
        textView.frame.size.height = max(
            scroll.contentSize.height,
            textEndOffset + scroll.contentSize.height
        )
    }

    /// Replaces the body of the open teleprompter while keeping the reading position.
    /// Returns false when the panel was closed by the user.
    func updateStreamingText(_ text: String) -> Bool {
        guard panel != nil, let scroll = scrollView, let textView = prompterTextView else { return false }
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let readable = body.isEmpty ? " " : body
        let font = textView.font ?? .systemFont(ofSize: 25, weight: .medium)
        let paragraph = textView.defaultParagraphStyle ?? NSParagraphStyle.default
        readableTextLength = readable.utf16.count
        if voiceFollow {
            cueRanges = bracketCueRanges(in: readable)
            let normalized = normalizedText(readable, withOffsets: true, excluding: cueRanges)
            normalizedBody = normalized.text
            normalizedOffsets = normalized.offsets
            scriptSectionEnds = sectionEnds(in: readable, excluding: cueRanges)
            matchedOffset = min(matchedOffset, readableTextLength)
        }
        textView.string = readable + "\n\n"
        let range = NSRange(location: 0, length: textView.string.utf16.count)
        let baseColor = voiceFollow ? NSColor.white.withAlphaComponent(0.42) : NSColor.white
        textView.textStorage?.addAttributes([
            .font: font,
            .paragraphStyle: paragraph,
            .foregroundColor: baseColor,
        ], range: range)
        if voiceFollow && matchedOffset > 0 {
            let spokenLength = min(matchedOffset, textView.string.utf16.count)
            textView.textStorage?.addAttribute(
                .foregroundColor,
                value: NSColor.white,
                range: NSRange(location: 0, length: spokenLength)
            )
        }
        relayout(textView, in: scroll)
        var origin = scroll.contentView.bounds.origin
        origin.y = scrollPosition
        scroll.contentView.scroll(to: origin)
        scroll.reflectScrolledClipView(scroll.contentView)
        return true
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
        if voiceFollow {
            let distance = desiredScrollPosition - scrollPosition
            let maximumStep = max(220, speed * 7) * elapsed
            scrollPosition += min(max(distance, -maximumStep), maximumStep)
            scrollPosition = min(maximum, max(0, scrollPosition))
        } else {
            scrollPosition = min(maximum, scrollPosition + speed * elapsed)
        }
        let scale = panel?.backingScaleFactor ?? 1
        var origin = scroll.contentView.bounds.origin
        origin.y = (scrollPosition * scale).rounded() / scale
        scroll.contentView.scroll(to: origin)
        scroll.reflectScrolledClipView(scroll.contentView)
        if voiceFollow {
            if !manualEnd, autoClose, let finishedAt = voiceFinishedAt, now - finishedAt >= 2 {
                collapseAndClose()
            }
        } else if !manualEnd && autoClose && !streaming && (maximum <= 0 || origin.y >= min(maximum, closeOffset)) {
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

    @objc private func closePressed() {
        streaming = false
        collapseAndClose()
    }

    private func bracketCueRanges(in value: String) -> [NSRange] {
        let fullRange = NSRange(location: 0, length: value.utf16.count)
        guard let expression = try? NSRegularExpression(pattern: #"\[[^\]\n]*\]|【[^】\n]*】"#) else { return [] }
        return expression.matches(in: value, range: fullRange).map(\.range)
    }

    private func removingRanges(_ ranges: [NSRange], from value: String) -> String {
        let result = NSMutableString(string: value)
        for range in ranges.reversed() { result.replaceCharacters(in: range, with: "") }
        return result as String
    }

    private func recognitionHints(from source: String, recognitionBody: String) -> [String] {
        var hints: [String] = []
        var seen = Set<String>()
        func append(_ candidate: String) {
            let value = candidate.trimmingCharacters(in: .whitespacesAndNewlines)
            guard value.count >= 2, value.count <= 16, seen.insert(value).inserted else { return }
            hints.append(value)
        }

        // Attached square brackets act as a reading hint: 収穫[しゅうかく].
        // Both spellings help Speech.framework, but the bracketed text remains
        // excluded from visible reading progress.
        let fullRange = NSRange(location: 0, length: source.utf16.count)
        if let expression = try? NSRegularExpression(
            pattern: #"([\p{L}\p{N}]{1,16})\[([^\]\n]{1,16})\]"#
        ) {
            for match in expression.matches(in: source, range: fullRange) {
                if let termRange = Range(match.range(at: 1), in: source) { append(String(source[termRange])) }
                if let readingRange = Range(match.range(at: 2), in: source) { append(String(source[readingRange])) }
            }
        }

        let separators = CharacterSet.whitespacesAndNewlines.union(
            CharacterSet(charactersIn: "。！？!?；;、，,：:")
        )
        for phrase in recognitionBody.components(separatedBy: separators) {
            let compact = phrase.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !compact.isEmpty else { continue }
            var chunk = ""
            for character in compact {
                chunk.append(character)
                if chunk.count >= 12 {
                    append(chunk)
                    chunk = ""
                }
            }
            append(chunk)
            if hints.count >= 100 { break }
        }
        return Array(hints.prefix(100))
    }

    private func sectionEnds(in value: String, excluding excludedRanges: [NSRange]) -> [Int] {
        let terminators = CharacterSet(charactersIn: "。！？!?；;\n")
        var ends: [Int] = []
        var normalizedCount = 0
        var utf16Offset = 0
        for character in value {
            let sourceLength = String(character).utf16.count
            let excluded = excludedRanges.contains { NSLocationInRange(utf16Offset, $0) }
            if !excluded {
                let folded = String(character).folding(
                    options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive],
                    locale: .current
                ).lowercased()
                normalizedCount += folded.unicodeScalars.filter {
                    CharacterSet.alphanumerics.contains($0)
                }.count
                if String(character).unicodeScalars.contains(where: { terminators.contains($0) }),
                   normalizedCount > (ends.last ?? 0) {
                    ends.append(normalizedCount)
                }
            }
            utf16Offset += sourceLength
        }
        if normalizedCount > (ends.last ?? 0) { ends.append(normalizedCount) }
        return ends
    }

    private func normalizedText(
        _ value: String,
        withOffsets: Bool,
        excluding excludedRanges: [NSRange] = []
    ) -> (text: String, offsets: [Int]) {
        var text = ""
        var offsets: [Int] = []
        var utf16Offset = 0
        for character in value {
            let sourceLength = String(character).utf16.count
            if excludedRanges.contains(where: { NSLocationInRange(utf16Offset, $0) }) {
                utf16Offset += sourceLength
                continue
            }
            let folded = String(character).folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: .current).lowercased()
            for scalar in folded.unicodeScalars where CharacterSet.alphanumerics.contains(scalar) {
                text.unicodeScalars.append(scalar)
                if withOffsets { offsets.append(utf16Offset) }
            }
            utf16Offset += sourceLength
        }
        return (text, offsets)
    }

    private func requestAndStartVoiceFollowing(locale: String) {
        // TCC terminates a raw development executable when it requests Speech
        // permission, even if the Mach-O contains an embedded plist section.
        // Only a real .app bundle has an Info.plist TCC can reliably validate.
        let isApplicationBundle = Bundle.main.bundleURL.pathExtension == "app"
        let hasSpeechDescription = Bundle.main.object(
            forInfoDictionaryKey: "NSSpeechRecognitionUsageDescription"
        ) as? String != nil
        let hasMicrophoneDescription = Bundle.main.object(
            forInfoDictionaryKey: "NSMicrophoneUsageDescription"
        ) as? String != nil
        guard isApplicationBundle, hasSpeechDescription, hasMicrophoneDescription else {
            fallBackToAutomaticScrolling()
            return
        }
        let identifier: String
        switch locale {
        case "zh-CN": identifier = "zh-CN"
        case "zh-TW": identifier = "zh-TW"
        case "ja": identifier = "ja-JP"
        default: identifier = "en-US"
        }
        SFSpeechRecognizer.requestAuthorization { [weak self] speechStatus in
            guard speechStatus == .authorized else {
                DispatchQueue.main.async { self?.fallBackToAutomaticScrolling() }
                return
            }
            AVCaptureDevice.requestAccess(for: .audio) { granted in
                DispatchQueue.main.async {
                    guard granted else { self?.fallBackToAutomaticScrolling(); return }
                    self?.startVoiceFollowing(locale: identifier)
                }
            }
        }
    }

    private func startVoiceFollowing(locale: String) {
        stopVoiceFollowing()
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: locale)), recognizer.isAvailable else {
            fallBackToAutomaticScrolling()
            return
        }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.taskHint = .dictation
        request.addsPunctuation = false
        request.contextualStrings = speechContext
        if recognizer.supportsOnDeviceRecognition {
            request.requiresOnDeviceRecognition = true
        }
        let input = audioEngine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            fallBackToAutomaticScrolling()
            return
        }
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
            request.append(buffer)
            guard let channel = buffer.floatChannelData?.pointee else { return }
            let frames = Int(buffer.frameLength)
            guard frames > 0 else { return }
            var sum: Float = 0
            var samples = 0
            for index in stride(from: 0, to: frames, by: 8) {
                let value = channel[index]
                sum += value * value
                samples += 1
            }
            let rms = samples > 0 ? sqrt(sum / Float(samples)) : 0
            let decibels = 20 * log10(max(rms, 0.000_001))
            // Map roughly -52 dB (quiet room) ... -10 dB (loud speech) to
            // the full visual range. Decibels reflect perceived loudness much
            // better than a linear RMS multiplier.
            let visualLevel = min(1, max(0, (decibels + 52) / 42))
            DispatchQueue.main.async { [weak self] in
                self?.waveView?.update(level: CGFloat(visualLevel))
            }
        }
        hasAudioTap = true
        audioEngine.prepare()
        do {
            try audioEngine.start()
        } catch {
            input.removeTap(onBus: 0)
            hasAudioTap = false
            fallBackToAutomaticScrolling()
            return
        }
        speechRecognizer = recognizer
        recognitionRequest = request
        let sessionID = UUID()
        speechSessionID = sessionID
        recognitionTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
            guard self?.speechSessionID == sessionID else { return }
            if let result {
                DispatchQueue.main.async { self?.followRecognizedText(result.bestTranscription.formattedString) }
            }
            if error != nil || result?.isFinal == true {
                DispatchQueue.main.async { self?.restartVoiceFollowing(locale: locale) }
            }
        }
    }

    private func restartVoiceFollowing(locale: String) {
        guard voiceFollow, panel != nil else { return }
        stopVoiceFollowing()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in
            guard self?.voiceFollow == true, self?.panel != nil else { return }
            self?.startVoiceFollowing(locale: locale)
        }
    }

    private func followRecognizedText(_ transcript: String) {
        guard voiceFollow, isPlaying, !normalizedBody.isEmpty else { return }
        let spoken = normalizedText(transcript, withOffsets: false).text as NSString
        let body = normalizedBody as NSString
        let hasCJK = transcript.unicodeScalars.contains { scalar in
            (0x3040...0x30ff).contains(Int(scalar.value)) ||
            (0x3400...0x9fff).contains(Int(scalar.value))
        }
        // Four CJK characters are responsive enough for Japanese, while the
        // confirmation and per-update advance limits below prevent a short
        // phrase from lighting several later paragraphs at once.
        let minimumNeedle = hasCJK ? 4 : 9
        guard spoken.length >= minimumNeedle else { return }
        let searchStart = max(0, matchedOffset - 18)
        let currentSection = scriptSectionEnds.firstIndex(where: { $0 > matchedOffset })
            ?? max(0, scriptSectionEnds.count - 1)
        let recoverySection = min(currentSection + 3, max(0, scriptSectionEnds.count - 1))
        let sectionEnd = scriptSectionEnds.isEmpty ? body.length : scriptSectionEnds[recoverySection]
        let searchEnd = min(body.length, max(matchedOffset + minimumNeedle, sectionEnd))
        let searchRange = NSRange(
            location: searchStart,
            length: max(0, searchEnd - searchStart)
        )
        let maximumNeedle = min(48, spoken.length)
        var match: NSRange?
        if maximumNeedle >= minimumNeedle {
            for length in stride(from: maximumNeedle, through: minimumNeedle, by: -1) {
                let suffix = spoken.substring(with: NSRange(location: spoken.length - length, length: length))
                let found = body.range(of: suffix, options: [], range: searchRange)
                if found.location != NSNotFound { match = found; break }
            }
        }
        guard let match else { return }
        let next = match.location + match.length
        guard next >= matchedOffset else { return }

        // Speech.framework can replace a large part of a partial result. Do
        // not let one rewritten hypothesis jump across several sentences.
        // Small, local advances remain immediate; larger advances need a
        // second nearby hypothesis before they are committed.
        let gapFromCurrent = max(0, match.location - matchedOffset)
        let advance = next - matchedOffset
        let needsConfirmation = gapFromCurrent > (hasCJK ? 14 : 28)
            || advance > (hasCJK ? 18 : 36)
        if needsConfirmation {
            if let pending = pendingMatchOffset, abs(pending - next) <= (hasCJK ? 12 : 24) {
                pendingMatchConfirmations += 1
                pendingMatchOffset = max(pending, next)
            } else {
                pendingMatchOffset = next
                pendingMatchConfirmations = 1
            }
            guard pendingMatchConfirmations >= 2 else { return }
        }
        pendingMatchOffset = nil
        pendingMatchConfirmations = 0
        // Even after a recovery match is confirmed, advance progressively.
        // This lets recognition catch up after a missed phrase without ever
        // turning multiple paragraphs white in one callback.
        let maximumAdvance = hasCJK ? 20 : 40
        matchedOffset = min(next, matchedOffset + maximumAdvance)
        let acceptedOffset = matchedOffset
        guard let scroll = scrollView,
              let textView = scroll.documentView as? NSTextView,
              !normalizedOffsets.isEmpty else { return }
        let normalizedIndex = min(max(0, acceptedOffset - 1), normalizedOffsets.count - 1)
        let characterOffset = normalizedOffsets[normalizedIndex]
        let spokenEnd: Int
        if normalizedIndex + 1 < normalizedOffsets.count {
            spokenEnd = min(readableTextLength, normalizedOffsets[normalizedIndex + 1])
        } else {
            spokenEnd = readableTextLength
        }
        if spokenEnd > 0 {
            prompterTextView?.textStorage?.addAttribute(
                .foregroundColor,
                value: NSColor.white,
                range: NSRange(location: 0, length: spokenEnd)
            )
            // Reading aids and stage directions stay visible but muted. They
            // are intentionally excluded from both recognition context and
            // progress matching.
            for cueRange in cueRanges {
                let visibleLength = max(0, min(NSMaxRange(cueRange), spokenEnd) - cueRange.location)
                guard visibleLength > 0, cueRange.location < spokenEnd else { continue }
                prompterTextView?.textStorage?.addAttribute(
                    .foregroundColor,
                    value: NSColor.white.withAlphaComponent(0.42),
                    range: NSRange(location: cueRange.location, length: visibleLength)
                )
            }
        }
        let glyph = textView.layoutManager?.glyphRange(
            forCharacterRange: NSRange(location: characterOffset, length: 1),
            actualCharacterRange: nil
        ).location ?? 0
        let line = textView.layoutManager?.lineFragmentRect(forGlyphAt: glyph, effectiveRange: nil) ?? .zero
        desiredScrollPosition = max(0, textView.textContainerInset.height + line.minY - scroll.contentView.bounds.height * 0.38)
        if acceptedOffset >= normalizedOffsets.count - 2 {
            desiredScrollPosition = closeOffset
            if voiceFinishedAt == nil {
                voiceFinishedAt = ProcessInfo.processInfo.systemUptime
            }
        }
    }

    private func fallBackToAutomaticScrolling() {
        stopVoiceFollowing()
        voiceFollow = false
    }

    private func stopVoiceFollowing() {
        speechSessionID = UUID()
        recognitionTask?.cancel()
        recognitionTask = nil
        recognitionRequest?.endAudio()
        recognitionRequest = nil
        speechRecognizer = nil
        if audioEngine.isRunning { audioEngine.stop() }
        if hasAudioTap {
            audioEngine.inputNode.removeTap(onBus: 0)
            hasAudioTap = false
        }
    }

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
        stopVoiceFollowing()
        timer?.invalidate()
        timer = nil
        panel?.orderOut(nil)
        panel = nil
        island = nil
        scrollView = nil
        waveView = nil
        prompterTextView = nil
        readableTextLength = 0
        cueRanges = []
        scriptSectionEnds = []
        speechContext = []
        voiceFinishedAt = nil
        streaming = false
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
    _ opacity: Double,
    _ alignment: Int32,
    _ speed: Double,
    _ voiceFollow: Int32,
    _ speechLocalePointer: UnsafePointer<CChar>,
    _ hoverPause: Int32,
    _ autoClose: Int32,
    _ captureProtected: Int32
) -> Int32 {
    let title = String(cString: titlePointer)
    let text = String(cString: textPointer)
    let screenName = String(cString: screenPointer)
    let speechLocale = String(cString: speechLocalePointer)
    var opened: Int32 = 0
    let open = {
        NativeTeleprompterController.shared.show(
            title: title,
            text: text,
            screenName: screenName,
            fontSize: fontSize,
            lineHeight: lineHeight,
            windowScale: windowScale,
            opacity: opacity,
            alignment: alignment,
            speed: speed,
            voiceFollow: voiceFollow != 0,
            speechLocale: speechLocale,
            hoverPause: hoverPause != 0,
            autoClose: autoClose != 0,
            captureProtected: captureProtected != 0
        )
        opened = 1
    }
    if Thread.isMainThread { open() } else { DispatchQueue.main.sync(execute: open) }
    return opened
}

@_cdecl("notes_update_native_teleprompter")
public func notesUpdateNativeTeleprompter(_ textPointer: UnsafePointer<CChar>) -> Int32 {
    let text = String(cString: textPointer)
    var updated: Int32 = 0
    let update = { updated = NativeTeleprompterController.shared.updateStreamingText(text) ? 1 : 0 }
    if Thread.isMainThread { update() } else { DispatchQueue.main.sync(execute: update) }
    return updated
}

@_cdecl("notes_set_native_teleprompter_streaming")
public func notesSetNativeTeleprompterStreaming(_ streaming: Int32) {
    let update = { NativeTeleprompterController.shared.streaming = streaming != 0 }
    if Thread.isMainThread { update() } else { DispatchQueue.main.async(execute: update) }
}

@_cdecl("notes_set_native_teleprompter_capture_protected")
public func notesSetNativeTeleprompterCaptureProtected(_ protected: Int32) {
    let update = { NativeTeleprompterController.shared.setCaptureProtected(protected != 0) }
    if Thread.isMainThread { update() } else { DispatchQueue.main.async(execute: update) }
}
