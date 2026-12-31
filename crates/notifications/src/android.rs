use jni::{
    JNIEnv, JavaVM,
    errors::Result,
    objects::{GlobalRef, JClass, JObject, JValue},
};
use std::sync::OnceLock;

// The helper travels with the Rust module in both nsh run and packaged APKs.
// Only platform classes are used, so the application's parent loader suffices.
fn post(env: &mut JNIEnv<'_>, payload: &str) -> Result<bool> {
    static CLASS: OnceLock<GlobalRef> = OnceLock::new();
    // SAFETY: NSH owns this process-wide application context global reference.
    let context = unsafe { JObject::from_raw(ndk_context::android_context().context().cast()) };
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
            .call_method(&context, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])?
            .l()?;
        let loader = env.new_object(
            "dalvik/system/InMemoryDexClassLoader",
            "(Ljava/nio/ByteBuffer;Ljava/lang/ClassLoader;)V",
            &[JValue::Object(&buffer), JValue::Object(&parent)],
        )?;
        let name = env.new_string("dev.dshnsh.Notices")?;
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
    let data = env.new_string(payload)?;
    env.call_static_method(
        class,
        "post",
        "(Landroid/content/Context;Ljava/lang/String;)Z",
        &[JValue::Object(&context), JValue::Object(&data)],
    )?
    .z()
}

pub(super) fn send(payload: &str) -> bool {
    // SAFETY: the VM pointer comes from the running NSH app.
    let Ok(vm) = (unsafe { JavaVM::from_raw(ndk_context::android_context().vm().cast()) }) else {
        return false;
    };
    let Ok(mut env) = vm.attach_current_thread() else {
        return false;
    };
    env.with_local_frame(24, |env| post(env, payload))
        .unwrap_or_else(|_| {
            let _ = env.exception_clear();
            false
        })
}
