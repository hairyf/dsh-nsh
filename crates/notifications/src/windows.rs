//! ToastGeneric action and input mapping adapted from hairyf/tauri-plugin-notifications
//! 8d0c111 (see LICENSE.notifications). NSH owns the AUMID and COM registration.
use super::{Alert, pressed};
use windows::{
    Data::Xml::Dom::XmlDocument,
    Foundation::{IPropertyValue, TypedEventHandler},
    UI::Notifications::{ToastActivatedEventArgs, ToastNotification, ToastNotificationManager},
    Win32::{System::Com::CoTaskMemFree, UI::Shell::GetCurrentProcessExplicitAppUserModelID},
    core::{HSTRING, Interface, Result},
};

fn escape(text: &str) -> String {
    text.chars()
        .filter(|c| *c >= ' ' && !matches!(c, '\u{fffe}' | '\u{ffff}'))
        .collect::<String>()
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn xml(alert: &Alert) -> String {
    // NSH's COM activator decodes hex for the body press, including cold
    // launches. Button arguments use a distinct namespace, avoiding replay.
    let launch: String = alert.id.bytes().map(|byte| format!("{byte:02x}")).collect();
    let mut actions = String::new();
    for action in &alert.actions {
        let id = escape(&action.id);
        let input = if let Some(placeholder) = &action.placeholder {
            actions.push_str(&format!(
                r#"<input id="answer" type="text" placeHolderContent="{}"/>"#,
                escape(placeholder)
            ));
            r#" hint-inputId="answer""#
        } else {
            ""
        };
        actions.push_str(&format!(
            r#"<action content="{}" arguments="{id}"{input}/>"#,
            escape(&action.label)
        ));
    }
    format!(
        r#"<toast launch="{launch}" duration="long"><visual><binding template="ToastGeneric"><text>{}</text><text>{}</text></binding></visual><actions>{actions}</actions></toast>"#,
        escape(&alert.title),
        escape(&alert.body)
    )
}

// Match NSH 0.11's stable toast identity so Notifications.close(id) also
// removes an interactive toast, and completion replaces an earlier request.
fn tag(id: &str) -> String {
    if id.encode_utf16().count() <= 64 {
        return id.to_owned();
    }
    let hash = id
        .bytes()
        .fold(0x6c62272e07bb014262b821756295c58du128, |hash, byte| {
            (hash ^ u128::from(byte)).wrapping_mul(0x0000000001000000000000000000013b)
        });
    format!("{hash:032x}")
}

pub(super) fn show(alert: Alert) -> Result<()> {
    // SAFETY: the successful shell call returns a CoTaskMem-allocated, null-terminated string.
    let id = unsafe {
        let ptr = GetCurrentProcessExplicitAppUserModelID()?;
        let value = ptr.to_hstring();
        CoTaskMemFree(Some(ptr.0.cast()));
        value
    };
    let notifier = ToastNotificationManager::CreateToastNotifierWithId(&id)?;
    let doc = XmlDocument::new()?;
    doc.LoadXml(&HSTRING::from(xml(&alert)))?;
    let toast = ToastNotification::CreateToastNotification(&doc)?;
    toast.SetGroup(&HSTRING::from("nsh"))?;
    toast.SetTag(&HSTRING::from(tag(&alert.id)))?;
    toast.Activated(&TypedEventHandler::new(
        move |_, args: windows::core::Ref<'_, windows::core::IInspectable>| {
            let Some(args) = args.as_ref() else {
                return Ok(());
            };
            let event = args.cast::<ToastActivatedEventArgs>()?;
            let id = event.Arguments()?.to_string_lossy();
            if alert.actions.iter().any(|action| action.id == id) {
                let answer = event
                    .UserInput()
                    .and_then(|map| map.Lookup(&HSTRING::from("answer")))
                    .and_then(|value| value.cast::<IPropertyValue>())
                    .and_then(|value| value.GetString())
                    .unwrap_or_default();
                pressed(&id, &answer.to_string_lossy());
            }
            Ok(())
        },
    ))?;
    notifier.Show(&toast)
}

#[test]
fn toast_input_and_route_survive_the_system_xml_parser() {
    use super::Action;
    let _apartment = windows::Win32::System::Com::COINIT_MULTITHREADED;
    unsafe {
        windows::Win32::System::Com::CoInitializeEx(None, _apartment)
            .ok()
            .unwrap()
    };
    let alert = Alert {
        id: "a".into(),
        title: "<Chat>".into(),
        body: "&".into(),
        actions: vec![Action {
            id: "dsh-action:1".into(),
            label: "回复".into(),
            placeholder: Some("A \"quote\"".into()),
        }],
    };
    let source = xml(&alert);
    assert!(source.contains(r#"launch="61""#));
    assert!(source.contains(r#"hint-inputId="answer""#));
    XmlDocument::new()
        .unwrap()
        .LoadXml(&HSTRING::from(source))
        .unwrap();
    unsafe { windows::Win32::System::Com::CoUninitialize() };
}
