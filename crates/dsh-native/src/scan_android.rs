//! NSH's rust-exports native component path. Camera2 draws into the mounted
//! TextureView directly, so decoding never invalidates the preview.
use nsh::{
    ComponentContext, NativeComponent,
    jni::{
        JNIEnv, JavaVM,
        errors::Result,
        objects::{GlobalRef, JByteArray, JClass, JObject, JValue},
    },
    permissions::{self, Permission},
};
use serde_json::{Value, json};
use std::{
    rc::Rc,
    sync::{
        Arc, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
};

fn create_view(env: &mut JNIEnv<'_>, context: &JObject<'_>) -> Result<(GlobalRef, JavaVM)> {
    static CLASS: OnceLock<GlobalRef> = OnceLock::new();
    if CLASS.get().is_none() {
        let bytes =
            env.byte_array_from_slice(include_bytes!(concat!(env!("OUT_DIR"), "/classes.dex")))?;
        let buffer = env
            .call_static_method(
                "java/nio/ByteBuffer",
                "wrap",
                "([B)Ljava/nio/ByteBuffer;",
                &[JValue::Object(&bytes)],
            )?
            .l()?;
        let parent = env
            .call_method(context, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])?
            .l()?;
        let loader = env.new_object(
            "dalvik/system/InMemoryDexClassLoader",
            "(Ljava/nio/ByteBuffer;Ljava/lang/ClassLoader;)V",
            &[JValue::Object(&buffer), JValue::Object(&parent)],
        )?;
        let name = env.new_string("dev.dshnsh.PairCamera")?;
        let class = env
            .call_method(
                loader,
                "loadClass",
                "(Ljava/lang/String;)Ljava/lang/Class;",
                &[JValue::Object(&name)],
            )?
            .l()?;
        let _ = CLASS.set(env.new_global_ref(class)?);
    }
    let class: &JClass = CLASS.get().unwrap().as_obj().into();
    let view = env.new_object(
        class,
        "(Landroid/content/Context;)V",
        &[JValue::Object(context)],
    )?;
    Ok((env.new_global_ref(view)?, env.get_java_vm()?))
}

struct Preview {
    view: GlobalRef,
    stopped: Arc<AtomicBool>,
}

impl NativeComponent for Preview {
    fn view(&self) -> &GlobalRef {
        &self.view
    }
    fn set_prop(&mut self, _: &mut JNIEnv<'_>, _: &str, _: Option<&Value>) {}
    fn destroy(&mut self, env: &mut JNIEnv<'_>) {
        if !self.stopped.swap(true, Ordering::AcqRel) {
            let _ = env.call_method(self.view.as_obj(), "stop", "()V", &[]);
        }
    }
}

fn read(context: &ComponentContext, view: &GlobalRef, stopped: &AtomicBool) -> Result<()> {
    context.with_env(|env| {
        env.call_method(view.as_obj(), "start", "()V", &[])
            .map(drop)
    })?;
    let mut scanner = quircs::Quirc::default();
    let mut ready = false;
    while !stopped.load(Ordering::Acquire) {
        let frame = context.with_env(|env| {
            let result = env.call_method(view.as_obj(), "next", "()[B", &[])?.l()?;
            env.convert_byte_array(JByteArray::from(result))
        })?;
        if frame.len() < 4 || stopped.load(Ordering::Acquire) {
            break;
        }
        if !ready {
            context.emit("ready", json!({}));
            ready = true;
        }
        let width = u16::from_be_bytes([frame[0], frame[1]]) as usize;
        let height = u16::from_be_bytes([frame[2], frame[3]]) as usize;
        if let Some(value) = super::pair_scan::decode(&mut scanner, width, height, &frame[4..]) {
            if !stopped.load(Ordering::Acquire) {
                context.emit("code", json!({"value":value}));
            }
        }
    }
    Ok(())
}

pub fn register(components: &nsh::Components) {
    components.register(
        "dsh.pairCamera",
        Rc::new(|context: ComponentContext| -> Box<dyn NativeComponent> {
            let view = context.with_env(|env| create_view(env, context.android_context().as_obj()));
            let Ok((view, vm)) = view else {
                context.emit("failure", json!({"status":"unavailable"}));
                let fallback = context
                    .with_env(|env| {
                        let plain = env.new_object(
                            "android/view/View",
                            "(Landroid/content/Context;)V",
                            &[JValue::Object(context.android_context().as_obj())],
                        )?;
                        env.new_global_ref(plain)
                    })
                    .expect("Android View");
                return Box::new(Preview {
                    view: fallback,
                    stopped: Arc::new(AtomicBool::new(true)),
                });
            };
            let stopped = Arc::new(AtomicBool::new(false));
            let preview = Preview {
                view: view.clone(),
                stopped: stopped.clone(),
            };
            super::shared_runtime().spawn_blocking(move || {
                // Keep the worker attached until its last GlobalRef is released,
                // even when a page is popped during the permission prompt.
                let Ok(_attached) = vm.attach_current_thread() else {
                    context.emit("failure", json!({"status":"failed"}));
                    return;
                };
                let (view, context) = (view, context);
                let answer = super::shared_runtime()
                    .block_on(permissions::request(&["android.permission.CAMERA"]));
                if stopped.load(Ordering::Acquire) {
                    return;
                }
                if !matches!(answer.as_deref(), Ok([Permission::Granted])) {
                    context.emit("failure", json!({"status":"denied"}));
                    return;
                }
                let _ = read(&context, &view, &stopped);
                if !stopped.load(Ordering::Acquire) {
                    context.emit("failure", json!({"status":"failed"}));
                }
            });
            Box::new(preview)
        }),
    );
}
