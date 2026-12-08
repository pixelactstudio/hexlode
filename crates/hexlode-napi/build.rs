//! Sets the linker flags a Node-API library needs. Builds without the `node` feature, which only
//! run the boundary checks' tests, need none.

fn main() {
    if std::env::var_os("CARGO_FEATURE_NODE").is_some() {
        napi_build::setup();
    }
}
