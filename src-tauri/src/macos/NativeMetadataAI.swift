import Foundation
import FoundationModels

@available(macOS 26.0, *)
@Generable
private struct GeneratedMetadata {
    @Guide(description: "1–3 reusable categories for the note's main intent, at most 5. Reuse matching existingTags exactly. Exclude incidental background terms.")
    var tags: [String]
    @Guide(description: "3–6 short search phrases for the main intent and key reasons, at most 8. Do not copy tags or list incidental nouns. Fewer is better than irrelevant entries.")
    var keywords: [String]
    @Guide(description: "3–5 distinct interviewer/questioner expressions that this answer fully addresses, at most 8. Questions, requests and short topic prompts are allowed; no question mark is required. Reject adjacent intents needing missing facts and copied answer statements. Keep the main intent, questioner perspective and note language.")
    var triggerQuestions: [String]

}

private func jsonString(_ value: [String: Any]) -> UnsafeMutablePointer<CChar>? {
    guard let data = try? JSONSerialization.data(withJSONObject: value),
          let text = String(data: data, encoding: .utf8) else { return strdup("{\"error\":\"Serialization failed\"}") }
    return strdup(text)
}

@_cdecl("notes_ai_availability")
public func notesAIAvailability() -> UnsafeMutablePointer<CChar>? {
    if #available(macOS 26.0, *) {
        switch SystemLanguageModel.default.availability {
        case .available: return jsonString(["available": true, "reason": ""])
        case .unavailable(let reason): return jsonString(["available": false, "reason": String(describing: reason)])
        }
    }
    return jsonString(["available": false, "reason": "Requires macOS 26 or later."])
}

private final class AIResult: @unchecked Sendable { var output: [String: Any] = [:] }

@_cdecl("notes_ai_generate")
public func notesAIGenerate(_ instructions: UnsafePointer<CChar>, _ note: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>? {
    guard #available(macOS 26.0, *) else { return jsonString(["error": "Requires macOS 26 or later."]) }
    guard case .available = SystemLanguageModel.default.availability else {
        return jsonString(["error": "Apple Intelligence is unavailable. Enable it in System Settings and wait for the model to download."])
    }
    let instructions = String(cString: instructions)
    let note = String(cString: note)
    let result = AIResult()
    let done = DispatchSemaphore(value: 0)
    let task = Task.detached {
        do {
            let session = LanguageModelSession(instructions: instructions)
            let response = try await session.respond(to: note, generating: GeneratedMetadata.self)
            let value = response.content
            result.output = ["metadata": ["keywords": value.keywords, "triggerQuestions": value.triggerQuestions,
                "tags": value.tags]]
        } catch { result.output = ["error": String(describing: error)] }
        done.signal()
    }
    if done.wait(timeout: .now() + 90) == .timedOut {
        task.cancel()
        return jsonString(["error": "Apple Intelligence timed out. Please try a shorter note."])
    }
    return jsonString(result.output)
}

@_cdecl("notes_ai_free")
public func notesAIFree(_ value: UnsafeMutablePointer<CChar>?) { free(value) }
