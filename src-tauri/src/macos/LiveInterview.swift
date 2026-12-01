import AppKit
import AVFoundation
import ScreenCaptureKit

@available(macOS 13.0, *)
private final class LiveInterviewCapture: NSObject, SCStreamOutput, SCStreamDelegate {
    private let report: (Int32, String) -> Void
    private let sendAudio: (UnsafeRawPointer, Int) -> Void
    private var stream: SCStream?
    private var microphone: AVAudioEngine?
    private var stopped = false

    init(report: @escaping (Int32, String) -> Void, sendAudio: @escaping (UnsafeRawPointer, Int) -> Void) {
        self.report = report
        self.sendAudio = sendAudio
    }

    func start(microphoneTest: Bool) {
        Task { @MainActor in
            if microphoneTest {
                await startMicrophone()
            } else {
                await startAudio()
            }
        }
    }

    @MainActor private func startMicrophone() async {
        guard !stopped else { return }
        guard Bundle.main.object(forInfoDictionaryKey: "NSMicrophoneUsageDescription") != nil else {
            fail("Use the packaged macOS app to grant microphone permission.")
            return
        }
        let allowed = await AVCaptureDevice.requestAccess(for: .audio)
        guard !stopped else { return }
        guard allowed else {
            fail("Allow Cuepin to use the microphone in System Settings.")
            return
        }

        let engine = AVAudioEngine()
        let input = engine.inputNode
        let source = input.outputFormat(forBus: 0)
        guard source.sampleRate > 0, source.channelCount > 0,
              let target = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: true),
              let converter = AVAudioConverter(from: source, to: target) else {
            fail("No compatible microphone input is available.")
            return
        }
        let rateRatio = target.sampleRate / source.sampleRate
        let send = sendAudio
        input.installTap(onBus: 0, bufferSize: 1024, format: source) { [weak self] buffer, _ in
            let capacity = AVAudioFrameCount(ceil(Double(buffer.frameLength) * rateRatio)) + 32
            guard let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
            var consumed = false
            let status = converter.convert(to: output, error: nil) { _, state in
                state.pointee = consumed ? .noDataNow : .haveData
                guard !consumed else { return nil }
                consumed = true
                return buffer
            }
            if status == .error {
                DispatchQueue.main.async { [weak self] in self?.fail("Could not convert microphone audio.") }
            } else if output.frameLength > 0, let samples = output.int16ChannelData?[0] {
                send(samples, Int(output.frameLength) * MemoryLayout<Int16>.size)
            }
        }
        microphone = engine
        NotificationCenter.default.addObserver(
            self, selector: #selector(microphoneConfigurationChanged),
            name: .AVAudioEngineConfigurationChange, object: engine
        )
        do {
            try engine.start()
            report(0, "")
        } catch {
            fail("Could not start the microphone. \(error.localizedDescription)")
        }
    }

    @objc private func microphoneConfigurationChanged() {
        DispatchQueue.main.async { [weak self] in
            self?.fail("The microphone configuration changed. Restart the test to continue.")
        }
    }

    @MainActor private func chooseMeetingApp(_ applications: [SCRunningApplication]) -> SCRunningApplication? {
        let picker = NSPopUpButton(frame: NSRect(x: 0, y: 0, width: 280, height: 28), pullsDown: false)
        picker.addItem(withTitle: "Select an app")
        picker.addItems(withTitles: applications.map { "\($0.applicationName) (\($0.processID))" })
        let alert = NSAlert()
        alert.messageText = "Choose your meeting app"
        alert.informativeText = "Cuepin will transcribe the selected app’s playback. If you use a browser, close other tabs that play audio."
        alert.accessoryView = picker
        alert.addButton(withTitle: "Start captions")
        alert.addButton(withTitle: "Cancel")
        guard alert.runModal() == .alertFirstButtonReturn else { return nil }
        let index = picker.indexOfSelectedItem - 1
        guard applications.indices.contains(index) else { return nil }
        return applications[index]
    }

    @MainActor private func startAudio() async {
        guard !stopped else { return }
        do {
            let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
            guard !stopped else { return }
            guard let display = content.displays.first(where: { $0.displayID == CGMainDisplayID() })
                ?? content.displays.first else {
                fail("No display is available for system audio capture.")
                return
            }
            let windowOwners = Set(content.windows.compactMap { $0.owningApplication?.processID })
            let applications = content.applications.filter {
                $0.processID != ProcessInfo.processInfo.processIdentifier && windowOwners.contains($0.processID)
            }.sorted { $0.applicationName.localizedStandardCompare($1.applicationName) == .orderedAscending }
            guard !applications.isEmpty else {
                fail("Open your meeting app before starting captions.")
                return
            }
            guard let application = chooseMeetingApp(applications) else {
                fail("Meeting app selection cancelled.")
                return
            }
            guard !stopped else { return }
            let filter = SCContentFilter(display: display, including: [application], exceptingWindows: [])
            let configuration = SCStreamConfiguration()
            configuration.capturesAudio = true
            configuration.excludesCurrentProcessAudio = true
            configuration.channelCount = 1
            configuration.sampleRate = 16_000
            let stream = SCStream(filter: filter, configuration: configuration, delegate: self)
            try stream.addStreamOutput(self, type: .audio, sampleHandlerQueue: .main)
            self.stream = stream
            try await stream.startCapture()
            if stopped {
                try? await stream.stopCapture()
                return
            }
            report(0, "")
        } catch {
            fail("Could not capture system audio. Allow Screen & System Audio Recording in System Settings. \(error.localizedDescription)")
        }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard !stopped, type == .audio, sampleBuffer.isValid else { return }
        do {
            guard let format = sampleBuffer.formatDescription?.audioStreamBasicDescription,
                  format.mSampleRate == 16_000, format.mChannelsPerFrame == 1,
                  format.mFormatID == kAudioFormatLinearPCM else {
                fail("System audio capture did not supply mono 16 kHz PCM.")
                return
            }
            try sampleBuffer.withAudioBufferList { buffers, _ in
                guard let buffer = buffers.first, let data = buffer.mData else { return }
                if format.mFormatFlags & kAudioFormatFlagIsFloat != 0, format.mBitsPerChannel == 32 {
                    let samples = UnsafeBufferPointer(
                        start: data.assumingMemoryBound(to: Float.self),
                        count: Int(buffer.mDataByteSize) / MemoryLayout<Float>.size
                    )
                    let pcm = samples.map { sample -> Int16 in
                        guard sample.isFinite else { return 0 }
                        return Int16((max(-1, min(1, sample)) * 32767).rounded()).littleEndian
                    }
                    pcm.withUnsafeBytes { bytes in
                        if let base = bytes.baseAddress { sendAudio(base, bytes.count) }
                    }
                } else if format.mBitsPerChannel == 16,
                          format.mFormatFlags & kAudioFormatFlagIsSignedInteger != 0,
                          format.mFormatFlags & kAudioFormatFlagIsBigEndian == 0 {
                    sendAudio(data, Int(buffer.mDataByteSize))
                } else {
                    fail("System audio capture supplied an unsupported PCM format.")
                }
            }
        } catch {
            fail("Could not read system audio samples.")
        }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        DispatchQueue.main.async { [weak self] in
            self?.fail("System audio capture stopped. \(error.localizedDescription)")
        }
    }

    private func fail(_ message: String) {
        guard !stopped else { return }
        stop()
        report(3, message)
    }

    func stop() {
        stopped = true
        if let microphone {
            self.microphone = nil
            NotificationCenter.default.removeObserver(self, name: .AVAudioEngineConfigurationChange, object: microphone)
            microphone.stop()
            microphone.inputNode.removeTap(onBus: 0)
        }
        if let stream {
            self.stream = nil
            stream.stopCapture { _ in }
        }
    }
}

private var activeInterviewCapture: AnyObject?

@_cdecl("notes_start_live_interview")
func notesStartLiveInterview(
    _ token: UInt64,
    _ microphoneTest: Int32,
    _ callback: @escaping @convention(c) (UInt64, Int32, UnsafePointer<CChar>) -> Void,
    _ audio: @escaping @convention(c) (UInt64, UnsafeRawPointer, Int) -> Void
) {
    let report: (Int32, String) -> Void = { kind, text in
        text.withCString { callback(token, kind, $0) }
    }
    guard #available(macOS 13.0, *) else {
        report(3, "System audio captions require macOS 13 or later.")
        return
    }
    (activeInterviewCapture as? LiveInterviewCapture)?.stop()
    let capture = LiveInterviewCapture(report: report) { bytes, count in audio(token, bytes, count) }
    activeInterviewCapture = capture
    capture.start(microphoneTest: microphoneTest != 0)
}

@_cdecl("notes_stop_live_interview")
func notesStopLiveInterview() {
    if #available(macOS 13.0, *) {
        (activeInterviewCapture as? LiveInterviewCapture)?.stop()
    }
    activeInterviewCapture = nil
}
