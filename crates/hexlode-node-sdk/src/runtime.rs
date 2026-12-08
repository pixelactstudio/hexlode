//! What a `no_std` node needs on wasm32: an allocator and a panic handler.

/// `dlmalloc`, the allocator Rust's `std` uses on wasm32. It reuses freed memory and grows the
/// module's memory with `memory.grow`, which the host refuses past its limit.
#[global_allocator]
static ALLOCATOR: dlmalloc::GlobalDlmalloc = dlmalloc::GlobalDlmalloc;

/// Stops the module at once. WebAssembly cannot unwind, and returning an error code from a panic
/// is impossible, so the host sees an `unreachable` trap and reports `trap` without spending the
/// rest of the module's fuel.
#[panic_handler]
fn panic(_info: &core::panic::PanicInfo<'_>) -> ! {
    core::arch::wasm32::unreachable()
}
