use crate::ai::{Provider, ensure_main, read_key};
use serde::Serialize;
use serde_json::Value;
use std::time::Duration;
use tauri::{AppHandle, WebviewWindow};

#[derive(Debug, Serialize, PartialEq)]
pub struct ModelOption {
    id: String,
    label: String,
}

fn modern_family(id: &str, prefix: &str, minimum: u32) -> bool {
    id.strip_prefix(prefix)
        .and_then(|suffix| suffix.split(['.', '-']).next())
        .and_then(|version| version.parse::<u32>().ok())
        .is_some_and(|version| version >= minimum)
}

fn models_from_response(provider: Provider, response: &Value) -> Result<Vec<ModelOption>, String> {
    let items = match provider {
        Provider::Google => response["models"].as_array(),
        Provider::Openai | Provider::Claude | Provider::Deepseek | Provider::Kimi => response["data"].as_array(),
        Provider::Apple => return Err("Apple Intelligence uses the system model.".into()),
    }
    .ok_or("Invalid model list response")?;
    let mut models = Vec::new();
    for item in items {
        let raw = if provider == Provider::Google {
            item["name"].as_str()
        } else {
            item["id"].as_str()
        };
        let Some(raw) = raw else {
            continue;
        };
        let id = raw.strip_prefix("models/").unwrap_or(raw);
        if id.len() > 120
            || !id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
        {
            continue;
        }
        let lower = id.to_ascii_lowercase();
        // Model listing is not a capability guarantee. Only surface modern
        // general text families and exclude dedicated media/tool models.
        if [
            "image",
            "audio",
            "tts",
            "live",
            "realtime",
            "transcrib",
            "embedding",
            "cyber",
            "search",
            "computer",
            "robotic",
        ]
        .iter()
        .any(|part| lower.contains(part))
        {
            continue;
        }
        if provider == Provider::Google {
            if !modern_family(&lower, "gemini-", 3) {
                continue;
            }
            if !item["supportedGenerationMethods"]
                .as_array()
                .is_some_and(|methods| methods.iter().any(|method| method == "generateContent"))
            {
                continue;
            }
        } else if provider == Provider::Openai {
            if !modern_family(&lower, "gpt-", 5) {
                continue;
            }
            if item["shutdown_date"].as_str().is_some_and(|date| {
                date <= chrono::Utc::now().format("%Y-%m-%d").to_string().as_str()
            }) {
                continue;
            }
        }
        if item["lifecycle"] == "retired" { continue; }
        if !models.iter().any(|model: &ModelOption| model.id == id) {
            let label = item.get("displayName").or_else(|| item.get("display_name")).or_else(|| item.get("name")).unwrap_or(&Value::Null)
                .as_str()
                .filter(|label| label.chars().count() <= 160)
                .unwrap_or(id);
            models.push(ModelOption {
                id: id.into(),
                label: label.into(),
            });
        }
    }
    Ok(models)
}

#[tauri::command]
pub async fn list_ai_models(
    app: AppHandle,
    window: WebviewWindow,
    provider: Provider,
    api_key: Option<String>,
) -> Result<Vec<ModelOption>, String> {
    ensure_main(&window)?;
    if provider == Provider::Apple {
        return Err("Apple Intelligence uses the system model.".into());
    }
    let key = tauri::async_runtime::spawn_blocking(move || {
        match api_key.filter(|key| !key.trim().is_empty()) {
            Some(key) => {
                let key = key.trim().to_string();
                if key.len() > 4096 || key.chars().any(char::is_control) {
                    return Err("Invalid API Key".to_string());
                }
                Ok(key)
            }
            None => read_key(&app, provider)?
                .ok_or("Save or enter an API Key to fetch online models.".into()),
        }
    })
    .await
    .map_err(|_| "Unable to access API Key")??;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .connect_timeout(Duration::from_secs(5))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Unable to initialize HTTPS client")?;
    let mut models = Vec::new();
    let mut page_token = String::new();
    for _ in 0..5 {
        let request = match provider {
            Provider::Openai => client
                .get("https://api.openai.com/v1/models")
                .bearer_auth(&key),
            Provider::Google => {
                let mut request = client
                    .get("https://generativelanguage.googleapis.com/v1beta/models")
                    .header("x-goog-api-key", &key)
                    .query(&[("pageSize", "100")]);
                if !page_token.is_empty() {
                    request = request.query(&[("pageToken", &page_token)]);
                }
                request
            }
            Provider::Claude => {
                let mut request = client.get("https://api.anthropic.com/v1/models").bearer_auth(&key)
                    .header("anthropic-version", "2026-10-21").query(&[("limit", "100")]);
                if !page_token.is_empty() { request = request.query(&[("after_id", &page_token)]); }
                request
            },
            Provider::Deepseek => client.get("https://api.deepseek.com/models").bearer_auth(&key),
            Provider::Kimi => client.get("https://api.moonshot.ai/v1/models").bearer_auth(&key),
            Provider::Apple => unreachable!(),
        };
        let response = request
            .send()
            .await
            .map_err(|_| "Unable to fetch online models. Check the network and try again.")?;
        if !response.status().is_success() {
            return Err(format!(
                "Model list returned HTTP {}. Check the API Key and permissions.",
                response.status().as_u16()
            ));
        }
        if response
            .content_length()
            .is_some_and(|length| length > 2_000_000)
        {
            return Err("Model list was too large".into());
        }
        let response: Value = response
            .json()
            .await
            .map_err(|_| "Invalid model list response")?;
        models.extend(models_from_response(provider, &response)?);
        page_token = if provider == Provider::Claude && response["has_more"] == true {
            response["last_id"].as_str().unwrap_or("")
        } else { response["nextPageToken"].as_str().unwrap_or("") }.to_string();
        if page_token.is_empty() || models.len() >= 100 {
            break;
        }
    }
    models.sort_by(|a, b| a.id.cmp(&b.id));
    models.dedup_by(|a, b| a.id == b.id);
    if models.is_empty() {
        return Err("No suitable text models were returned.".into());
    }
    Ok(models)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn google_only_exposes_general_generation_models_and_strips_resource_prefix() {
        let response = json!({"models":[
            {"name":"models/gemini-3.8-flash","displayName":"Gemini 3.8 Flash","supportedGenerationMethods":["generateContent"]},
            {"name":"models/gemini-3.8-flash","supportedGenerationMethods":["generateContent"]},
            {"name":"models/gemini-3-tts","supportedGenerationMethods":["generateContent"]},
            {"name":"models/gemini-3.5-flash-lite","supportedGenerationMethods":["embedContent"]},
            {"name":"models/../bad?key=secret","supportedGenerationMethods":["generateContent"]}
        ]});
        let models = models_from_response(Provider::Google, &response).unwrap();
        assert_eq!(
            models,
            vec![ModelOption {
                id: "gemini-3.8-flash".into(),
                label: "Gemini 3.8 Flash".into()
            }]
        );
    }
    #[test]
    fn new_providers_use_online_data_and_display_names() {
        for provider in [Provider::Claude, Provider::Deepseek, Provider::Kimi] {
            let models = models_from_response(provider, &json!({"data":[{"id":"text-model","display_name":"Text Model"},{"id":"retired-model","lifecycle":"retired"},{"id":"audio-model"}]})).unwrap();
            assert_eq!(models, vec![ModelOption {id:"text-model".into(),label:"Text Model".into()}]);
        }
    }
    #[test]
    fn openai_excludes_media_and_shutdown_models() {
        let response = json!({"data":[{"id":"gpt-6-luna"},{"id":"gpt-6.2-sol"},{"id":"gpt-6-audio"},{"id":"gpt-5.4-mini","shutdown_date":"2020-01-01"},{"id":"text-embedding-3-small"}]});
        let models = models_from_response(Provider::Openai, &response).unwrap();
        assert_eq!(models.len(), 2);
        assert!(models_from_response(Provider::Openai, &json!({"error":"unauthorized"})).is_err());
    }
}
