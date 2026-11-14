use objc2::runtime::{AnyObject, Imp, Sel};
use objc2::{ClassType, MainThreadMarker, sel};
use objc2_app_kit::{
    NSColor, NSDraggingSession, NSEvent, NSScreen, NSStatusWindowLevel, NSView, NSWindow,
    NSWindowOrderingMode,
};
use std::sync::{Mutex, OnceLock};

pub unsafe fn attach_child_window(parent: usize, child: usize) {
    let parent = unsafe { &*(parent as *const NSWindow) };
    let child = unsafe { &*(child as *const NSWindow) };
    unsafe { parent.addChildWindow_ordered(child, NSWindowOrderingMode::Above) };
}

pub unsafe fn detach_child_window(parent: usize, child: usize) {
    let parent = unsafe { &*(parent as *const NSWindow) };
    let child = unsafe { &*(child as *const NSWindow) };
    parent.removeChildWindow(child);
}

type BeginDraggingSession = unsafe extern "C-unwind" fn(
    *mut AnyObject,
    Sel,
    *mut AnyObject,
    *mut AnyObject,
    *mut AnyObject,
) -> *mut NSDraggingSession;

static ORIGINAL_BEGIN_DRAGGING: OnceLock<BeginDraggingSession> = OnceLock::new();

#[repr(C)]
#[derive(Clone, Copy)]
struct NativePoint {
    x: f64,
    y: f64,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct NativeSize {
    width: f64,
    height: f64,
}

type DragImage = unsafe extern "C-unwind" fn(
    *mut AnyObject,
    Sel,
    *mut AnyObject,
    NativePoint,
    NativeSize,
    *mut AnyObject,
    *mut AnyObject,
    *mut AnyObject,
    bool,
);

static ORIGINAL_DRAG_IMAGE: OnceLock<DragImage> = OnceLock::new();

#[derive(Clone, Debug)]
pub struct NativeDragEnd {
    pub screen_name: String,
    pub offset_x: f64,
    pub offset_y: f64,
    pub pixel_width: f64,
    pub pixel_height: f64,
}

static LAST_DRAG_END: Mutex<Option<NativeDragEnd>> = Mutex::new(None);

fn capture_native_drag_end() {
    let point = NSEvent::mouseLocation();
    let mtm = unsafe { MainThreadMarker::new_unchecked() };
    for screen in NSScreen::screens(mtm).iter() {
        let frame = screen.frame();
        let inside = point.x >= frame.origin.x
            && point.x < frame.origin.x + frame.size.width
            && point.y >= frame.origin.y
            && point.y < frame.origin.y + frame.size.height;
        if inside {
            let scale = screen.backingScaleFactor();
            if let Ok(mut drag_end) = LAST_DRAG_END.lock() {
                *drag_end = Some(NativeDragEnd {
                    screen_name: screen.localizedName().to_string(),
                    offset_x: (point.x - frame.origin.x) * scale,
                    offset_y: (frame.origin.y + frame.size.height - point.y) * scale,
                    pixel_width: frame.size.width * scale,
                    pixel_height: frame.size.height * scale,
                });
            }
            break;
        }
    }
}

pub fn take_native_drag_end() -> Option<NativeDragEnd> {
    LAST_DRAG_END.lock().ok()?.take()
}

/// AppKit exposes the user-facing display names that the generic winit/Tauri
/// monitor API may leave empty on macOS (for example "Built-in Retina Display").
pub fn native_screen_names() -> Vec<String> {
    let Some(mtm) = MainThreadMarker::new() else {
        return Vec::new();
    };
    NSScreen::screens(mtm)
        .iter()
        .map(|screen| screen.localizedName().to_string())
        .collect()
}

/// Move an NSWindow to the center of the selected AppKit screen's visible
/// frame. Keeping name enumeration and movement in AppKit guarantees that a
/// menu entry always refers to the display whose localized name it shows.
pub unsafe fn move_window_to_native_screen(window: usize, screen_index: usize) -> bool {
    let Some(mtm) = MainThreadMarker::new() else {
        return false;
    };
    let Some(screen) = NSScreen::screens(mtm).iter().nth(screen_index) else {
        return false;
    };
    let window = unsafe { &*(window as *const NSWindow) };
    let visible = screen.visibleFrame();
    let mut frame = window.frame();
    frame.origin.x = visible.origin.x + (visible.size.width - frame.size.width) / 2.0;
    frame.origin.y = visible.origin.y + (visible.size.height - frame.size.height) / 2.0;
    window.setFrame_display(frame, true);
    window.orderFrontRegardless();
    true
}

#[derive(Clone, Copy, Debug, Default)]
pub struct NotchGeometry {
    pub safe_top: f64,
    pub width: f64,
}

pub fn notch_geometry_for_screen(screen_name: &str) -> NotchGeometry {
    let Some(mtm) = MainThreadMarker::new() else {
        return NotchGeometry::default();
    };
    NSScreen::screens(mtm)
        .iter()
        .find(|screen| screen.localizedName().to_string() == screen_name)
        .map(|screen| {
            let scale = screen.backingScaleFactor();
            let left = screen.auxiliaryTopLeftArea();
            let right = screen.auxiliaryTopRightArea();
            let notch_left = left.origin.x + left.size.width;
            let width = (right.origin.x - notch_left).max(0.0) * scale;
            NotchGeometry {
                safe_top: screen.safeAreaInsets().top * scale,
                width,
            }
        })
        .unwrap_or_default()
}

/// Prompter windows sit above the menu bar and remain visually transparent
/// outside the WebView's animated black notch surface.
pub unsafe fn configure_teleprompter_window(window: usize, screen_name: &str, window_width: f64) {
    let window = unsafe { &*(window as *const NSWindow) };
    // NSStatusWindowLevel is the documented level for content that belongs in
    // the menu-bar band. It is equivalent to the old main-menu + 1 value, but
    // does not rely on arithmetic over a system-reserved level.
    window.setLevel(NSStatusWindowLevel);
    window.setOpaque(false);
    window.setBackgroundColor(Some(&NSColor::clearColor()));
    window.setHasShadow(false);
    window.setMovable(false);
    window.setMovableByWindowBackground(false);

    // AppKit screen coordinates use a bottom-left origin. Anchoring with the
    // screen's frame avoids menu-bar/safe-area offsets introduced by generic
    // cross-platform positioning on notched displays.
    if let Some(mtm) = MainThreadMarker::new() {
        if let Some(screen) = NSScreen::screens(mtm)
            .iter()
            .find(|screen| screen.localizedName().to_string() == screen_name)
        {
            let screen_frame = screen.frame();
            let mut window_frame = window.frame();
            window_frame.origin.x =
                screen_frame.origin.x + (screen_frame.size.width - window_width) / 2.0;
            window_frame.origin.y =
                screen_frame.origin.y + screen_frame.size.height - window_frame.size.height;
            window.setFrame_display(window_frame, true);
            window.orderFrontRegardless();
        }
    }
}

pub fn is_main_thread() -> bool {
    MainThreadMarker::new().is_some()
}

unsafe extern "C-unwind" fn begin_dragging_without_snap_back(
    view: *mut AnyObject,
    command: Sel,
    items: *mut AnyObject,
    event: *mut AnyObject,
    source: *mut AnyObject,
) -> *mut NSDraggingSession {
    let Some(original) = ORIGINAL_BEGIN_DRAGGING.get() else {
        return std::ptr::null_mut();
    };
    let session = unsafe { original(view, command, items, event, source) };
    if let Some(session) = unsafe { session.as_ref() } {
        session.setAnimatesToStartingPositionsOnCancelOrFail(false);
    }
    session
}

unsafe extern "C-unwind" fn drag_image_without_snap_back(
    view: *mut AnyObject,
    command: Sel,
    image: *mut AnyObject,
    location: NativePoint,
    offset: NativeSize,
    event: *mut AnyObject,
    pasteboard: *mut AnyObject,
    source: *mut AnyObject,
    _slide_back: bool,
) {
    if let Some(original) = ORIGINAL_DRAG_IMAGE.get() {
        unsafe {
            original(
                view, command, image, location, offset, event, pasteboard, source, false,
            )
        };
        capture_native_drag_end();
    }
}

pub fn install_no_snap_back() -> Result<(), String> {
    let selector = sel!(beginDraggingSessionWithItems:event:source:);
    let method = NSView::class()
        .instance_method(selector)
        .ok_or_else(|| "NSView dragging session method is unavailable".to_string())?;
    if ORIGINAL_BEGIN_DRAGGING.get().is_some() {
        return Ok(());
    }
    let original: BeginDraggingSession = unsafe { std::mem::transmute(method.implementation()) };
    ORIGINAL_BEGIN_DRAGGING
        .set(original)
        .map_err(|_| "NSView dragging hook was already installed".to_string())?;
    let replacement: Imp = unsafe {
        std::mem::transmute::<BeginDraggingSession, Imp>(begin_dragging_without_snap_back)
    };
    unsafe { method.set_implementation(replacement) };

    let drag_image_selector = sel!(dragImage:at:offset:event:pasteboard:source:slideBack:);
    let drag_image_method = NSView::class()
        .instance_method(drag_image_selector)
        .ok_or_else(|| "NSView legacy dragging method is unavailable".to_string())?;
    let original_drag_image: DragImage =
        unsafe { std::mem::transmute(drag_image_method.implementation()) };
    ORIGINAL_DRAG_IMAGE
        .set(original_drag_image)
        .map_err(|_| "NSView legacy dragging hook was already installed".to_string())?;
    let drag_image_replacement: Imp =
        unsafe { std::mem::transmute::<DragImage, Imp>(drag_image_without_snap_back) };
    unsafe { drag_image_method.set_implementation(drag_image_replacement) };
    Ok(())
}
