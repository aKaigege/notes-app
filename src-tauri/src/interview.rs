use crate::ai::{self, Provider};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::time::{Duration, Instant};
use tauri::{AppHandle, WebviewWindow};
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Intent {
    question: String,
    evidence: String,
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Analysis {
    state: String,
    is_correction: bool,
    intents: Vec<Intent>,
    reason: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisReport {
    analysis: Analysis,
    model: String,
    analysis_ms: f64,
    prompt_tokens: u64,
    output_tokens: u64,
    thinking_tokens: u64,
    total_tokens: u64,
}
fn validate(analysis: Analysis, transcript: &str, context: &str) -> Result<Analysis, String> {
    if !["background", "incomplete", "ambiguous", "request"].contains(&analysis.state.as_str())
        || analysis.intents.len() > 3
        || analysis.reason.chars().count() > 400
    {
        return Err("Invalid intent analysis".into());
    }
    if (analysis.state == "request") != (!analysis.intents.is_empty()) {
        return Err("Intent state and questions do not agree".into());
    }
    for intent in &analysis.intents {
        if intent.question.trim().is_empty()
            || intent.question.chars().count() > 600
            || intent.evidence.trim().is_empty()
            || intent.evidence.chars().count() > 600
            || (!transcript.contains(&intent.evidence) && !context.contains(&intent.evidence))
        {
            return Err("Intent evidence is missing from the supplied transcript/context".into());
        }
    }
    Ok(analysis)
}
#[tauri::command]
pub async fn analyze_interview_turn(
    app: AppHandle,
    window: WebviewWindow,
    model: String,
    transcript: String,
    context: String,
    previous_question: String,
    cloud_consent: bool,
) -> Result<AnalysisReport, String> {
    ai::ensure_main(&window)?;
    if !cloud_consent {
        return Err("Confirm sending test transcripts and context to Google first".into());
    }
    if !model.starts_with("gemini-")
        || model.len() > 120
        || !model
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
    {
        return Err("Select a Google text model".into());
    }
    if transcript.trim().is_empty()
        || transcript.chars().count() > 8000
        || context.chars().count() > 6000
        || previous_question.chars().count() > 2000
    {
        return Err("Transcript/context exceeds the test input limit".into());
    }
    let key = ai::read_key(&app, Provider::Google)?.ok_or("Save a Google API Key first")?;
    classify(
        &model,
        &key,
        &transcript,
        &context,
        &previous_question,
        include_str!("interview_prompt.txt"),
    )
    .await
}

impl AnalysisReport {
    pub(crate) fn questions(&self) -> impl Iterator<Item = &str> {
        self.analysis
            .intents
            .iter()
            .map(|intent| intent.question.as_str())
    }
}

pub(crate) async fn classify_live(
    model: &str,
    key: &str,
    transcript: &str,
) -> Result<AnalysisReport, String> {
    let prompt = concat!(
        include_str!("interview_prompt.txt"),
        "\n实时面试模式只接受需要候选人实质作答的面试问题，例如经历、技能、动机、情境和工作偏好。问候、音视频确认、开会流程、单纯介绍、面试官自问自答、候选人反问和会议结束语归入 background。没有足够证据确定对方在提问时，不生成问题。关键对象因转写疑似误听而无法识别（例如不明的产品名、技术名或 Sタイプ）时标记 ambiguous，不原样当作确定的主题；可以从同一段明确信息确认常见缩写时才展开。在同一句确实分别询问做过什么和如何使用时拆成独立的问题，各自保留术语和诉求。去掉铺垫、称呼和口头赘词。不要把采访对象提到的领域补写成更具体的领域。\n最优先的判定规则：有问号也可能是 ambiguous。如果只有「sタイプへの開発のご経験ってありますか？」且没有任何解释 Sタイプ 的前文或同段信息，必须输出 ambiguous 且 intents 为空，不能假设这就是某个已知技术。相反，当前句明确在谈 AI 的活用且「Air エージェント」只是该领域泛称而非有依据的产品名时，可把 question 写成「AIエージェント」，evidence 仍照录原转写。例如「どのようなものをどういう風に利用している」应拆为「どのようなものを作成していますか」和「どのように利用していますか」，各保留已明确的对象。若前面对同一术语有疑似误听，但真正的问句明确说「diを利用するメリット」，以问句中的 DI 为准；这是有效的技术提问，不因前文的 Ti 判成 ambiguous。"
    );
    classify(model, key, transcript, "", "", prompt).await
}

async fn classify(
    model: &str,
    key: &str,
    transcript: &str,
    context: &str,
    previous_question: &str,
    prompt: &str,
) -> Result<AnalysisReport, String> {
    let schema = json!({"type":"object","additionalProperties":false,"properties":{"state":{"type":"string","enum":["background","incomplete","ambiguous","request"]},"isCorrection":{"type":"boolean"},"intents":{"type":"array","items":{"type":"object","additionalProperties":false,"properties":{"question":{"type":"string"},"evidence":{"type":"string"}},"required":["question","evidence"]}},"reason":{"type":"string"}},"required":["state","isCorrection","intents","reason"]});
    let mut generation = json!({"temperature":0,"maxOutputTokens":2048,"responseMimeType":"application/json","responseJsonSchema":schema});
    if ["gemini-4-hydrogen", "gemini-4-neon"].contains(&model) {
        generation["thinkingConfig"] = json!({"thinkingLevel":"LOW"});
    } else if model.starts_with("gemini-2.5-flash") {
        generation["thinkingConfig"] = json!({"thinkingBudget": 0});
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .connect_timeout(Duration::from_secs(5))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Cannot initialize HTTPS client")?;
    let start = Instant::now();
    let response=client.post(format!("https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent")).header("x-goog-api-key",key).json(&json!({"systemInstruction":{"parts":[{"text":prompt}]},"contents":[{"role":"user","parts":[{"text":json!({"transcript":transcript,"context":context,"previousQuestion":previous_question}).to_string()}]}],"generationConfig":generation})).send().await.map_err(|_|"Intent analysis timed out or could not connect")?;
    if !response.status().is_success() {
        return Err(format!(
            "Google intent analysis HTTP {}",
            response.status().as_u16()
        ));
    }
    let value: Value = response
        .json()
        .await
        .map_err(|_| "Invalid intent response")?;
    let candidate = &value["candidates"][0];
    if candidate["finishReason"] != "STOP" {
        return Err("Intent analysis did not complete".into());
    }
    let text: String = candidate["content"]["parts"]
        .as_array()
        .ok_or("No intent analysis text")?
        .iter()
        .filter(|p| p["thought"] != true)
        .filter_map(|p| p["text"].as_str())
        .collect();
    let analysis: Analysis = serde_json::from_str(&text).map_err(|_| "Invalid intent JSON")?;
    let analysis = validate(analysis, transcript, context)?;
    let usage = &value["usageMetadata"];
    Ok(AnalysisReport {
        analysis,
        model: model.to_owned(),
        analysis_ms: start.elapsed().as_secs_f64() * 1000.0,
        prompt_tokens: usage["promptTokenCount"].as_u64().unwrap_or(0),
        output_tokens: usage["candidatesTokenCount"].as_u64().unwrap_or(0),
        thinking_tokens: usage["thoughtsTokenCount"].as_u64().unwrap_or(0),
        total_tokens: usage["totalTokenCount"].as_u64().unwrap_or(0),
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn evidence_must_be_grounded_and_nonrequests_cannot_invent_questions() {
        let request = |e: &str| Analysis {
            state: "request".into(),
            is_correction: false,
            intents: vec![Intent {
                question: "役割は？".into(),
                evidence: e.into(),
            }],
            reason: "最後に役割を質問".into(),
        };
        assert!(validate(request("役割は？"), "そのときの役割は？", "").is_ok());
        assert!(validate(request("架空の引用"), "役割は？", "").is_err());
        let mut background = request("役割は？");
        background.state = "background".into();
        assert!(validate(background, "役割は？", "").is_err());
    }
}
