use crate::live_interview::CaptionEvent;
use google_cloud_speech_v2::{
    client::Speech,
    model::{
        ExplicitDecodingConfig, RecognitionConfig, RecognitionFeatures, StreamingRecognitionConfig,
        StreamingRecognitionFeatures, StreamingRecognizeRequest, StreamingRecognizeResponse,
        explicit_decoding_config::AudioEncoding,
    },
};
use std::{
    ffi::{CStr, c_char},
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};
use tauri::{AppHandle, ipc::Channel};
use tokio::{
    sync::mpsc,
    time::{sleep, timeout},
};

const REGION: &str = "asia-northeast1";
const MAX_AUDIO_CHUNK: usize = 24_000;
const STREAM_DURATION: Duration = Duration::from_secs(270);

struct Session {
    token: u64,
    channel: Channel<CaptionEvent>,
    audio: mpsc::Sender<Vec<u8>>,
    dispatcher: AppHandle,
    failed: bool,
    abort: Box<dyn FnOnce() + Send>,
}

static ACTIVE: Mutex<Option<Session>> = Mutex::new(None);
static NEXT: AtomicU64 = AtomicU64::new(1);

unsafe extern "C" {
    fn notes_start_live_interview(
        token: u64,
        microphone_test: i32,
        report: extern "C" fn(u64, i32, *const c_char),
        audio: extern "C" fn(u64, *const u8, usize),
    );
    fn notes_stop_live_interview();
}

fn finish(token: u64, error: String) {
    let session = ACTIVE.lock().ok().and_then(|mut active| {
        if active
            .as_ref()
            .is_some_and(|session| session.token == token)
        {
            active.take()
        } else {
            None
        }
    });
    if let Some(session) = session {
        (session.abort)();
        unsafe { notes_stop_live_interview() };
        let _ = session.channel.send(CaptionEvent {
            kind: "error",
            text: error,
        });
    }
}

extern "C" fn report(token: u64, kind: i32, text: *const c_char) {
    if kind == 0 {
        if let Ok(active) = ACTIVE.lock()
            && let Some(session) = active.as_ref().filter(|session| session.token == token)
        {
            let _ = session.channel.send(CaptionEvent {
                kind: "running",
                text: String::new(),
            });
        }
    } else {
        let error = unsafe { CStr::from_ptr(text) }
            .to_string_lossy()
            .into_owned();
        finish(token, error);
    }
}

extern "C" fn audio(token: u64, bytes: *const u8, len: usize) {
    if len == 0 || len > MAX_AUDIO_CHUNK * 4 || len % 2 != 0 {
        return;
    }
    let dispatcher = ACTIVE.lock().ok().and_then(|mut active| {
        let session = active
            .as_mut()
            .filter(|session| session.token == token && !session.failed)?;
        let bytes = unsafe { std::slice::from_raw_parts(bytes, len) };
        if bytes
            .chunks(MAX_AUDIO_CHUNK)
            .any(|chunk| session.audio.try_send(chunk.to_vec()).is_err())
        {
            session.failed = true;
            Some(session.dispatcher.clone())
        } else {
            None
        }
    });
    if let Some(dispatcher) = dispatcher {
        let _ = dispatcher.run_on_main_thread(move || {
            finish(token, "The connection to Google STT could not keep up with audio. Restart captions to retry.".into());
        });
    }
}

pub fn start(
    app: AppHandle,
    project: String,
    locale: String,
    microphone_test: bool,
    channel: Channel<CaptionEvent>,
) -> Result<(), String> {
    let dispatcher = app.clone();
    app.run_on_main_thread(move || {
        stop();
        let token = NEXT.fetch_add(1, Ordering::Relaxed);
        let (audio, receiver) = mpsc::channel(128);
        let Ok(mut active) = ACTIVE.lock() else {
            return;
        };
        let session_channel = channel.clone();
        let session_dispatcher = dispatcher.clone();
        let task = tauri::async_runtime::spawn(async move {
            let result = recognize(
                dispatcher.clone(),
                token,
                project,
                locale,
                microphone_test,
                session_channel,
                receiver,
            )
            .await;
            if let Err(error) = result {
                let _ = dispatcher.run_on_main_thread(move || finish(token, error));
            }
        });
        let abort_handle = task.inner().abort_handle();
        *active = Some(Session {
            token,
            audio,
            channel,
            dispatcher: session_dispatcher,
            failed: false,
            abort: Box::new(move || abort_handle.abort()),
        });
    })
    .map_err(|error| error.to_string())
}

pub fn stop() {
    if let Ok(mut active) = ACTIVE.lock()
        && let Some(session) = active.take()
    {
        (session.abort)();
    }
    unsafe { notes_stop_live_interview() };
}

fn initial_request(project: &str, locale: String) -> StreamingRecognizeRequest {
    let model = if locale == "cmn-Hans-CN" {
        "chirp_3"
    } else {
        "long"
    };
    StreamingRecognizeRequest::new()
        .set_recognizer(format!(
            "projects/{project}/locations/{REGION}/recognizers/_"
        ))
        .set_streaming_config(
            StreamingRecognitionConfig::new()
                .set_config(
                    RecognitionConfig::new()
                        .set_explicit_decoding_config(
                            ExplicitDecodingConfig::new()
                                .set_encoding(AudioEncoding::Linear16)
                                .set_sample_rate_hertz(16_000)
                                .set_audio_channel_count(1),
                        )
                        .set_model(model)
                        .set_language_codes([locale])
                        .set_features(
                            RecognitionFeatures::new().set_enable_automatic_punctuation(true),
                        ),
                )
                .set_streaming_features(
                    StreamingRecognitionFeatures::new().set_interim_results(true),
                ),
        )
}

fn emit(
    response: StreamingRecognizeResponse,
    channel: &Channel<CaptionEvent>,
) -> Result<(), String> {
    let mut interim = Vec::new();
    for result in response.results {
        let Some(alternative) = result.alternatives.into_iter().next() else {
            continue;
        };
        let text = alternative.transcript.trim().to_owned();
        if text.is_empty() {
            continue;
        }
        if result.is_final {
            channel
                .send(CaptionEvent {
                    kind: "final",
                    text,
                })
                .map_err(|_| "Caption window closed")?;
        } else {
            interim.push(text);
        }
    }
    if !interim.is_empty() {
        channel
            .send(CaptionEvent {
                kind: "interim",
                text: interim.join(" "),
            })
            .map_err(|_| "Caption window closed")?;
    }
    Ok(())
}

async fn recognize(
    app: AppHandle,
    token: u64,
    project: String,
    locale: String,
    microphone_test: bool,
    channel: Channel<CaptionEvent>,
    mut audio: mpsc::Receiver<Vec<u8>>,
) -> Result<(), String> {
    let client = timeout(Duration::from_secs(20), Speech::builder()
        .with_endpoint(format!("https://{REGION}-speech.googleapis.com"))
        .build()).await.map_err(|_| "Timed out initializing Google Cloud Speech-to-Text V2")?
        .map_err(|_| "Could not initialize Google Cloud Speech-to-Text V2. Check Application Default Credentials (ADC).")?;
    let config = initial_request(&project, locale);
    app.run_on_main_thread(move || {
        let current = ACTIVE.lock().ok().is_some_and(|active| {
            active
                .as_ref()
                .is_some_and(|session| session.token == token)
        });
        if current {
            unsafe {
                notes_start_live_interview(token, i32::from(microphone_test), report, self::audio)
            };
        }
    })
    .map_err(|error| error.to_string())?;

    loop {
        let Some(first_audio) = audio.recv().await else {
            return Ok(());
        };
        let (sender, mut responses) = client.streaming_recognize().build();
        sender
            .send(config.clone())
            .await
            .map_err(|_| "Google STT closed the request stream")?;
        sender
            .send(StreamingRecognizeRequest::new().set_audio(first_audio))
            .await
            .map_err(|_| "Google STT closed the audio stream")?;
        let rotate = sleep(STREAM_DURATION);
        tokio::pin!(rotate);
        loop {
            tokio::select! {
                _ = &mut rotate => break,
                input = audio.recv() => {
                    let Some(input) = input else { return Ok(()); };
                    sender.send(StreamingRecognizeRequest::new().set_audio(input)).await
                        .map_err(|_| "Google STT closed the audio stream")?;
                }
                response = responses.next() => {
                    let response = response.ok_or("Google STT ended the stream unexpectedly.")?;
                    emit(response.map_err(|error| format!("Google STT: {error}"))?, &channel)?;
                }
            }
        }
        // Half-close before Google's five-minute limit, and collect pending Finals.
        drop(sender);
        let drain = async {
            while let Some(response) = responses.next().await {
                emit(
                    response.map_err(|error| format!("Google STT: {error}"))?,
                    &channel,
                )?;
            }
            Ok::<(), String>(())
        };
        if let Ok(result) = timeout(Duration::from_secs(2), drain).await {
            result?;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn regional_configuration_matches_supported_language_models() {
        for (locale, model) in [
            ("ja-JP", "long"),
            ("en-US", "long"),
            ("cmn-Hans-CN", "chirp_3"),
        ] {
            let request = initial_request("test-project", locale.to_owned());
            assert_eq!(
                request.recognizer,
                "projects/test-project/locations/asia-northeast1/recognizers/_"
            );
            assert!(request.audio().is_none());
            let streaming = request.streaming_config().unwrap();
            let config = streaming.config.as_ref().unwrap();
            assert_eq!(config.model, model);
            assert_eq!(config.language_codes, [locale]);
            assert_eq!(
                config.explicit_decoding_config().unwrap().sample_rate_hertz,
                16_000
            );
            assert!(
                streaming
                    .streaming_features
                    .as_ref()
                    .unwrap()
                    .interim_results
            );
        }
    }
}
