fn main() {
    // Unoptimized async dispatch and state definitions exceed the Windows main stack in dev builds.
    if std::env::var("PROFILE").as_deref() == Ok("debug")
        && std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc")
    {
        println!("cargo:rustc-link-arg-bin=ftw-core=/STACK:8388608");
    }
    println!("cargo:rerun-if-changed=migrations");
}
