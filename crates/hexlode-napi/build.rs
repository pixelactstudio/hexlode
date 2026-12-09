//! Sets the linker flags a Node-API library needs. Builds without the `node` feature, which only
//! run the boundary checks' tests, need none of napi's.
//!
//! On ELF targets the library links with `-Bsymbolic`, so every symbol it defines binds to its own
//! definition. rav1d (the AVIF decoder, through avif-decode) defines lookup tables such as
//! `dav1d_mc_subpel_filters` as `#[no_mangle]` statics, and its x86 assembly reads them with
//! RIP-relative (`R_X86_64_PC32`) relocations, as dav1d does with tables it marks hidden. rustc
//! exports every `#[no_mangle]` symbol of every crate a `cdylib` links, with default visibility,
//! so the tables become preemptible and the linker refuses those relocations in a shared library.
//! An executable has nothing to preempt, which is why the CLI links. With `-Bsymbolic` the tables
//! are no longer preemptible, the relocations resolve to the library's own copy, and the decoder
//! keeps its assembly. The library only imports Node's `napi_*` functions, which it does not
//! define, so they still resolve to Node's.

fn main() {
    let family = std::env::var("CARGO_CFG_TARGET_FAMILY").unwrap_or_default();
    let vendor = std::env::var("CARGO_CFG_TARGET_VENDOR").unwrap_or_default();
    // Apple's linker has no -Bsymbolic and binds two-level names to their own image already.
    if family.split(',').any(|value| value == "unix") && vendor != "apple" {
        println!("cargo:rustc-cdylib-link-arg=-Wl,-Bsymbolic");
    }
    if std::env::var_os("CARGO_FEATURE_NODE").is_some() {
        napi_build::setup();
    }
}
