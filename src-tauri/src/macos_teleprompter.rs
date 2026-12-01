use std::ffi::{CString, c_char};

unsafe extern "C" {
    fn notes_show_native_teleprompter(
        title: *const c_char,
        text: *const c_char,
        screen_name: *const c_char,
        font_size: f64,
        line_height: f64,
        window_scale: f64,
        opacity: f64,
        alignment: i32,
        speed: f64,
        voice_follow: i32,
        speech_locale: *const c_char,
        hover_pause: i32,
        auto_close: i32,
        capture_protected: i32,
    ) -> i32;
    fn notes_set_native_teleprompter_capture_protected(protected: i32);
    fn notes_update_native_teleprompter(text: *const c_char) -> i32;
    fn notes_set_native_teleprompter_streaming(streaming: i32);
}

/// Replaces the open teleprompter body. Returns false if the user closed it.
pub fn update(text: &str) -> Result<bool, String> {
    let text = CString::new(text).map_err(|_| "Answer text contains a null byte")?;
    unsafe { Ok(notes_update_native_teleprompter(text.as_ptr()) != 0) }
}

/// While streaming, the teleprompter does not auto-close at the end of the current text.
pub fn set_streaming(streaming: bool) {
    unsafe { notes_set_native_teleprompter_streaming(i32::from(streaming)) }
}

pub fn show(
    title: &str,
    text: &str,
    screen_name: &str,
    font_size: f64,
    line_height: f64,
    window_scale: f64,
    opacity: f64,
    alignment: i32,
    speed: f64,
    voice_follow: bool,
    speech_locale: &str,
    hover_pause: bool,
    auto_close: bool,
    capture_protected: bool,
) -> Result<bool, String> {
    let title = CString::new(title).map_err(|_| "Note title contains a null byte")?;
    let text = CString::new(text).map_err(|_| "Note text contains a null byte")?;
    let screen_name = CString::new(screen_name).map_err(|_| "Screen name contains a null byte")?;
    let speech_locale =
        CString::new(speech_locale).map_err(|_| "Speech locale contains a null byte")?;
    unsafe {
        Ok(notes_show_native_teleprompter(
            title.as_ptr(),
            text.as_ptr(),
            screen_name.as_ptr(),
            font_size,
            line_height,
            window_scale,
            opacity,
            alignment,
            speed,
            i32::from(voice_follow),
            speech_locale.as_ptr(),
            i32::from(hover_pause),
            i32::from(auto_close),
            i32::from(capture_protected),
        ) != 0)
    }
}

pub fn set_content_protected(protected: bool) {
    unsafe { notes_set_native_teleprompter_capture_protected(i32::from(protected)) }
}
