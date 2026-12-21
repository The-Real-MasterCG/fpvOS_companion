//! Windows: WebView2's own ways to save the web page, off. Ctrl+S, and
//! "Save as" in the window's right-click menu, open a Save As for the page
//! itself ("Webpage, complete"): never the log or anything of the unit's, and
//! taken for the page's Save. Only those two go: the rest of the menu (back,
//! refresh, copy, paste) and the browser's other keys (reload, find, zoom)
//! stay. WKWebView and WebKitGTK offer neither.

/// The right-click menu's items that go, by WebView2's name for each
/// (ICoreWebView2ContextMenuItem, Name: "the "Save as" menu item will be
/// "saveAs""). A link's "Save link as" and a picture's "Save image as" are
/// other items, and stay.
pub fn menu_item_goes(name: &str) -> bool {
    name == "saveAs"
}

/// Ctrl+S, by its virtual key. Not with Alt: Windows reports AltGr as
/// Ctrl+Alt, and AltGr+S types a letter on some keyboards.
pub fn saves_the_page(virtual_key: u32, ctrl: bool, alt: bool, shift: bool) -> bool {
    virtual_key == u32::from(b'S') && ctrl && !alt && !shift
}

#[cfg(windows)]
#[link(name = "user32")]
extern "system" {
    fn GetKeyState(virtual_key: i32) -> i16;
}

/// Both off for `window`'s webview. A WebView2 that refuses is logged, and
/// the window opens as before.
#[cfg(windows)]
pub fn turn_off(window: &tauri::WebviewWindow) {
    let asked = window.with_webview(|webview| {
        if let Err(e) = unsafe { attach(&webview.controller()) } {
            eprintln!("the webview's own Save as stays on: {e}");
        }
    });
    if let Err(e) = asked {
        eprintln!("the webview's own Save as stays on: {e}");
    }
}

#[cfg(windows)]
unsafe fn attach(controller: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller) -> windows_core::Result<()> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2AcceleratorKeyPressedEventArgs2, ICoreWebView2_11, COREWEBVIEW2_KEY_EVENT_KIND, COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN,
    };
    use webview2_com::{take_pwstr, AcceleratorKeyPressedEventHandler, ContextMenuRequestedEventHandler};
    use windows_core::{Interface, PWSTR};
    const VK_SHIFT: i32 = 0x10;
    const VK_CONTROL: i32 = 0x11;
    const VK_MENU: i32 = 0x12;
    let down = |key: i32| unsafe { GetKeyState(key) } < 0;

    // (the registrations last as long as the webview: their tokens are not kept)
    let mut token = 0i64;
    // Ctrl+S. The key goes on to the page, which does nothing with it; only
    // the browser's own handling of it is skipped (IsBrowserAcceleratorKey
    // Enabled). A WebView2 from before that takes the key as handled.
    controller.add_AcceleratorKeyPressed(
        &AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let (mut kind, mut key) = (COREWEBVIEW2_KEY_EVENT_KIND::default(), 0u32);
            args.KeyEventKind(&mut kind)?;
            args.VirtualKey(&mut key)?;
            if kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN && saves_the_page(key, down(VK_CONTROL), down(VK_MENU), down(VK_SHIFT)) {
                match args.cast::<ICoreWebView2AcceleratorKeyPressedEventArgs2>() {
                    Ok(args) => args.SetIsBrowserAcceleratorKeyEnabled(false)?,
                    Err(_) => args.SetHandled(true)?,
                }
            }
            Ok(())
        })),
        &mut token,
    )?;
    // "Save as" out of the right-click menu, which WebView2 then shows with
    // what is left (the event's Handled stays false).
    let webview: ICoreWebView2_11 = controller.CoreWebView2()?.cast()?;
    webview.add_ContextMenuRequested(
        &ContextMenuRequestedEventHandler::create(Box::new(|_, args| {
            let Some(args) = args else { return Ok(()) };
            let items = args.MenuItems()?;
            let mut count = 0u32;
            items.Count(&mut count)?;
            for i in (0..count).rev() {
                let mut name = PWSTR::null();
                items.GetValueAtIndex(i)?.Name(&mut name)?;
                if menu_item_goes(&take_pwstr(name)) {
                    items.RemoveValueAtIndex(i)?;
                }
            }
            Ok(())
        })),
        &mut token,
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_save_as_leaves_the_menu() {
        assert!(menu_item_goes("saveAs"));
        for kept in ["back", "forward", "reload", "print", "copy", "cut", "paste", "selectAll", "saveLinkAs", "saveImageAs", "copyImage", "inspectElement", "other", ""] {
            assert!(!menu_item_goes(kept), "{kept} goes too");
        }
    }

    #[test]
    fn only_ctrl_s_is_the_pages_save() {
        let s = u32::from(b'S');
        assert!(saves_the_page(s, true, false, false));
        // typing an s, AltGr+S (Ctrl+Alt), Ctrl+Shift+S, and the browser's other keys
        assert!(!saves_the_page(s, false, false, false));
        assert!(!saves_the_page(s, true, true, false));
        assert!(!saves_the_page(s, true, false, true));
        for other in [b'R', b'F', b'P', b'C', b'V', b'A', b'Z', 0x74 /* F5 */] {
            assert!(!saves_the_page(u32::from(other), true, false, false), "{other:#x} is taken too");
        }
    }
}
