//! Loads and runs custom nodes written in WebAssembly text, compiled when the tests run.

use std::sync::Arc;

use hexlode_wasm_host::{
    CustomNodeModule, Host, HostError, Image, Limits, MAX_MODULE_BYTES, ObjectType, Setting,
    sha256_hex,
};

/// Where the test modules keep their manifest.
const MANIFEST_AT: u32 = 16;
/// Where the test modules' bump allocator starts.
const HEAP_START: u32 = 8_192;
const PAGE: usize = 65_536;

/// A bump allocator that grows memory as needed and returns 0 when it cannot.
const ALLOC: &str = r"
  (func $alloc (param $len i32) (result i32)
    (local $ptr i32) (local $end i32)
    (local.set $ptr (i32.and (i32.add (global.get $heap) (i32.const 7)) (i32.const -8)))
    (local.set $end (i32.add (local.get $ptr) (local.get $len)))
    (if (i32.gt_u (local.get $end) (i32.shl (memory.size) (i32.const 16)))
      (then
        (if (i32.eq
              (memory.grow
                (i32.sub
                  (i32.shr_u (i32.add (local.get $end) (i32.const 65535)) (i32.const 16))
                  (memory.size)))
              (i32.const -1))
          (then (return (i32.const 0))))))
    (global.set $heap (local.get $end))
    (local.get $ptr))";

/// Inverts red, green and blue and keeps alpha.
const INVERT: &str = r"
  (func $invert
    (param $settings i32) (param $settings_len i32) (param $width i32) (param $height i32)
    (param $rgba i32) (param $rgba_len i32) (result i64)
    (local $out i32) (local $len i32) (local $i i32) (local $value i32)
    (local.set $len (i32.add (local.get $rgba_len) (i32.const 8)))
    (local.set $out (call $alloc (local.get $len)))
    (if (i32.eqz (local.get $out)) (then (return (i64.const -3))))
    (i32.store (local.get $out) (local.get $width))
    (i32.store offset=4 (local.get $out) (local.get $height))
    (block $done
      (loop $next
        (br_if $done (i32.ge_u (local.get $i) (local.get $rgba_len)))
        (local.set $value (i32.load8_u (i32.add (local.get $rgba) (local.get $i))))
        (i32.store8 offset=8 (i32.add (local.get $out) (local.get $i))
          (select
            (local.get $value)
            (i32.sub (i32.const 255) (local.get $value))
            (i32.eq (i32.and (local.get $i) (i32.const 3)) (i32.const 3))))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $next)))
    (i64.or
      (i64.shl (i64.extend_i32_u (local.get $out)) (i64.const 32))
      (i64.extend_i32_u (local.get $len))))";

/// The pieces of a test module. The default is a valid invert node; a test replaces one piece.
struct Parts {
    imports: String,
    memory: String,
    abi_version: String,
    alloc: String,
    free: String,
    manifest: String,
    process: String,
    extra: String,
    manifest_json: String,
}

impl Default for Parts {
    fn default() -> Self {
        Self {
            imports: String::new(),
            memory: r#"(memory (export "memory") 1 8192)"#.to_owned(),
            abi_version: r#"(export "hexlode_abi_version" (func $abi_version))"#.to_owned(),
            alloc: r#"(export "hexlode_alloc" (func $alloc))"#.to_owned(),
            free: r#"(export "hexlode_free" (func $free))"#.to_owned(),
            manifest: r#"(export "hexlode_manifest" (func $manifest))"#.to_owned(),
            process: r#"(export "hexlode_process" (func $invert))"#.to_owned(),
            extra: String::new(),
            manifest_json: manifest_json("Invert"),
        }
    }
}

impl Parts {
    fn wat(&self) -> String {
        let manifest_len = u32::try_from(self.manifest_json.len()).expect("a short manifest");
        format!(
            r#"(module
  {imports}
  {memory}
  (global $heap (mut i32) (i32.const {HEAP_START}))
  (data (i32.const {MANIFEST_AT}) "{data}")
  (func $abi_version (result i32) (i32.const 1))
  (func $free (param i32 i32))
  (func $manifest (result i64) (i64.const {packed_manifest}))
  {ALLOC}
  {INVERT}
  {abi_version}
  {alloc}
  {free}
  {manifest}
  {process}
  {extra})"#,
            imports = self.imports,
            memory = self.memory,
            data = escape(self.manifest_json.as_bytes()),
            packed_manifest = packed(MANIFEST_AT, manifest_len),
            abi_version = self.abi_version,
            alloc = self.alloc,
            free = self.free,
            manifest = self.manifest,
            process = self.process,
            extra = self.extra,
        )
    }

    fn bytes(&self) -> Vec<u8> {
        wat::parse_str(self.wat()).expect("the test module is valid WebAssembly text")
    }
}

fn manifest_json(name: &str) -> String {
    format!(
        r#"{{"name":"{name}","version":"1.0.0","description":"Inverts colours and keeps alpha.","settings":{{"type":"object","properties":{{}}}}}}"#
    )
}

/// A manifest with one integer setting, `levels`, from 2 to 16 and 4 by default.
const LEVELS_MANIFEST: &str = r#"{"name":"Posterize","version":"1.0.0","description":"","settings":{"type":"object","properties":{"levels":{"type":"integer","minimum":2,"maximum":16,"default":4}}}}"#;

/// A pointer and length packed the way the ABI returns them.
fn packed(ptr: u32, len: u32) -> i64 {
    (i64::from(ptr) << 32) | i64::from(len)
}

/// Bytes as a WebAssembly text string, every byte escaped.
fn escape(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut text = String::with_capacity(bytes.len() * 3);
    for byte in bytes {
        text.push('\\');
        text.push(char::from(HEX[usize::from(byte >> 4)]));
        text.push(char::from(HEX[usize::from(byte & 0x0f)]));
    }
    text
}

/// A `hexlode_process` export with this body and the ABI's parameters.
fn process_export(body: &str) -> String {
    format!(
        r#"(func (export "hexlode_process") (param i32 i32 i32 i32 i32 i32) (result i64) {body})"#
    )
}

fn load(parts: &Parts, limits: &Limits) -> Result<CustomNodeModule, HostError> {
    CustomNodeModule::load(&parts.bytes(), limits)
}

fn load_error(parts: &Parts, limits: &Limits) -> HostError {
    load(parts, limits).expect_err("the module must be rejected")
}

fn process_error(parts: &Parts, limits: &Limits, width: u32, height: u32) -> HostError {
    let module = load(parts, limits).expect("the module loads");
    let rgba = vec![0; width as usize * height as usize * 4];
    module
        .process(b"{}", width, height, &rgba)
        .expect_err("the call must fail")
}

#[test]
fn an_invert_node_inverts_colour_and_keeps_alpha() {
    let module = load(&Parts::default(), &Limits::default()).expect("the module loads");
    let image = module
        .process(b"{}", 2, 1, &[10, 20, 30, 40, 250, 0, 128, 255])
        .expect("the node runs");
    assert_eq!(
        image,
        Image {
            width: 2,
            height: 1,
            rgba: vec![245, 235, 225, 40, 5, 255, 127, 255],
        }
    );
}

#[test]
fn every_call_starts_from_a_fresh_instance() {
    // The node fails with -9 when it has run before in the same instance.
    let parts = Parts {
        process: r#"
          (global $calls (mut i32) (i32.const 0))
          (func (export "hexlode_process")
            (param $a i32) (param $b i32) (param $c i32) (param $d i32) (param $e i32) (param $f i32)
            (result i64)
            (global.set $calls (i32.add (global.get $calls) (i32.const 1)))
            (if (i32.ne (global.get $calls) (i32.const 1)) (then (return (i64.const -9))))
            (call $invert
              (local.get $a) (local.get $b) (local.get $c) (local.get $d) (local.get $e)
              (local.get $f)))"#
            .to_owned(),
        ..Parts::default()
    };
    let module = load(&parts, &Limits::default()).expect("the module loads");
    for _ in 0..3 {
        let image = module
            .process(b"{}", 1, 1, &[0, 0, 0, 9])
            .expect("the node runs");
        assert_eq!(image.rgba, vec![255, 255, 255, 9]);
    }
}

/// A node that returns the settings it received as its pixels: one row, a pixel per four bytes.
/// The settings the tests send are a whole number of pixels long, twelve bytes.
fn settings_echo() -> Parts {
    Parts {
        process: r#"
          (func (export "hexlode_process")
            (param $settings i32) (param $settings_len i32) (param i32 i32 i32 i32) (result i64)
            (local $out i32) (local $len i32)
            (local.set $len (i32.add (local.get $settings_len) (i32.const 8)))
            (local.set $out (call $alloc (local.get $len)))
            (i32.store (local.get $out) (i32.shr_u (local.get $settings_len) (i32.const 2)))
            (i32.store offset=4 (local.get $out) (i32.const 1))
            (memory.copy
              (i32.add (local.get $out) (i32.const 8)) (local.get $settings) (local.get $settings_len))
            (i64.or
              (i64.shl (i64.extend_i32_u (local.get $out)) (i64.const 32))
              (i64.extend_i32_u (local.get $len))))"#
            .to_owned(),
        manifest_json: LEVELS_MANIFEST.to_owned(),
        ..Parts::default()
    }
}

#[test]
fn the_module_receives_checked_settings_with_defaults_filled_in() {
    let module = load(&settings_echo(), &Limits::default()).expect("the module loads");
    let received = |settings: &[u8]| {
        module
            .process(settings, 1, 1, &[0; 4])
            .expect("the node runs")
            .rgba
    };
    assert_eq!(received(br#"{"levels":8}"#), br#"{"levels":8}"#.to_vec());
    assert_eq!(received(b"{}"), br#"{"levels":4}"#.to_vec());
    assert_eq!(received(b"null"), br#"{"levels":4}"#.to_vec());
    // A whole number written with a fraction reaches the module as an integer.
    assert_eq!(
        received(br#"{"levels":8.0}"#),
        br#"{"levels":8}"#.to_vec()
    );
}

#[test]
fn settings_the_manifest_does_not_allow_are_rejected_before_the_module_runs() {
    let module = load(&settings_echo(), &Limits::default()).expect("the module loads");
    let refused: [&[u8]; 7] = [
        br#"{"levels":1}"#,
        br#"{"levels":17}"#,
        br#"{"levels":2.5}"#,
        br#"{"levels":"4"}"#,
        br#"{"levels":4,"extra":true}"#,
        b"[]",
        b"",
    ];
    for settings in refused {
        let error = module
            .process(settings, 1, 1, &[0; 4])
            .expect_err("the settings must be rejected");
        assert_eq!(
            error.code(),
            "bad_settings",
            "{}",
            String::from_utf8_lossy(settings)
        );
    }
}

#[test]
fn the_manifest_is_read_when_the_module_loads() {
    let module = load(&Parts::default(), &Limits::default()).expect("the module loads");
    let manifest = module.manifest();
    assert_eq!(manifest.name, "Invert");
    assert_eq!(manifest.version, "1.0.0");
    assert_eq!(manifest.description, "Inverts colours and keeps alpha.");
    assert_eq!(manifest.settings.kind, ObjectType::Object);
    assert!(manifest.settings.properties.is_empty());

    let module = load(&settings_echo(), &Limits::default()).expect("the module loads");
    let settings = &module.manifest().settings;
    assert!(matches!(settings.properties["levels"], Setting::Integer(_)));
    assert_eq!(settings.defaults(), serde_json::json!({ "levels": 4 }));
}

#[test]
fn the_sha256_is_the_digest_of_the_module_bytes() {
    let parts = Parts::default();
    let bytes = parts.bytes();
    let module = CustomNodeModule::load(&bytes, &Limits::default()).expect("the module loads");
    assert_eq!(module.sha256(), sha256_hex(&bytes));
    assert_eq!(module.sha256().len(), 64);
    assert!(
        module
            .sha256()
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    );
    assert_eq!(
        sha256_hex(b"abc"),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
}

#[test]
fn a_module_with_an_import_is_rejected() {
    let parts = Parts {
        imports: r#"(import "env" "log" (func $log (param i32)))"#.to_owned(),
        ..Parts::default()
    };
    let error = load_error(&parts, &Limits::default());
    assert_eq!(error, HostError::HasImports { count: 1 });
    assert_eq!(error.code(), "has_imports");
}

#[test]
fn a_module_missing_an_export_is_rejected() {
    let parts = Parts {
        free: String::new(),
        ..Parts::default()
    };
    let error = load_error(&parts, &Limits::default());
    assert_eq!(
        error,
        HostError::MissingExport {
            name: "hexlode_free"
        }
    );
    assert_eq!(error.code(), "missing_export");

    let parts = Parts {
        memory: "(memory 1)".to_owned(),
        ..Parts::default()
    };
    let error = load_error(&parts, &Limits::default());
    assert_eq!(error, HostError::MissingExport { name: "memory" });
}

#[test]
fn an_export_with_the_wrong_signature_is_rejected() {
    let parts = Parts {
        free: r#"(func (export "hexlode_free") (param i32))"#.to_owned(),
        ..Parts::default()
    };
    let error = load_error(&parts, &Limits::default());
    assert_eq!(
        error,
        HostError::BadSignature {
            name: "hexlode_free"
        }
    );
    assert_eq!(error.code(), "bad_signature");

    let parts = Parts {
        process: r#"(func (export "hexlode_process")
            (param i32 i32 i32 i32 i32 i32) (result i32) (i32.const 0))"#
            .to_owned(),
        ..Parts::default()
    };
    let error = load_error(&parts, &Limits::default());
    assert_eq!(
        error,
        HostError::BadSignature {
            name: "hexlode_process"
        }
    );

    // A memory export that is not a memory.
    let parts = Parts {
        memory: r#"(memory 1) (global (export "memory") i32 (i32.const 0))"#.to_owned(),
        ..Parts::default()
    };
    let error = load_error(&parts, &Limits::default());
    assert_eq!(error, HostError::BadSignature { name: "memory" });

    // A 64-bit memory, whose addresses the ABI's 32-bit pointers cannot reach.
    let memory64 = wat::parse_str(
        r#"(module
          (memory (export "memory") i64 1)
          (func (export "hexlode_abi_version") (result i32) (i32.const 1))
          (func (export "hexlode_alloc") (param i32) (result i32) (i32.const 0))
          (func (export "hexlode_free") (param i32 i32))
          (func (export "hexlode_manifest") (result i64) (i64.const 0))
          (func (export "hexlode_process") (param i32 i32 i32 i32 i32 i32) (result i64)
            (i64.const 0)))"#,
    )
    .expect("the test module is valid WebAssembly text");
    let error = CustomNodeModule::load(&memory64, &Limits::default())
        .expect_err("the module must be rejected");
    assert_eq!(error, HostError::BadSignature { name: "memory" });
}

#[test]
fn exports_are_checked_in_the_same_order_as_the_browser_host() {
    // Every export's presence comes before any signature.
    let parts = Parts {
        abi_version: r#"(func (export "hexlode_abi_version") (result i64) (i64.const 1))"#
            .to_owned(),
        process: String::new(),
        ..Parts::default()
    };
    assert_eq!(
        load_error(&parts, &Limits::default()),
        HostError::MissingExport {
            name: "hexlode_process"
        }
    );

    // Every signature comes before the memory's initial size.
    let limits = Limits {
        max_memory_bytes: 4 * PAGE,
        ..Limits::default()
    };
    let parts = Parts {
        memory: r#"(memory (export "memory") 8 8192)"#.to_owned(),
        free: r#"(func (export "hexlode_free") (param i32))"#.to_owned(),
        ..Parts::default()
    };
    assert_eq!(
        load_error(&parts, &limits),
        HostError::BadSignature {
            name: "hexlode_free"
        }
    );
}

#[test]
fn a_module_with_another_abi_version_is_rejected() {
    let parts = Parts {
        abi_version: r#"(func (export "hexlode_abi_version") (result i32) (i32.const 2))"#
            .to_owned(),
        ..Parts::default()
    };
    let error = load_error(&parts, &Limits::default());
    assert_eq!(error, HostError::AbiVersion { found: 2 });
    assert_eq!(error.code(), "abi_version");
}

#[test]
fn a_module_larger_than_the_limit_is_rejected_before_it_is_read() {
    let error = CustomNodeModule::load(&vec![0; MAX_MODULE_BYTES + 1], &Limits::default())
        .expect_err("the module must be rejected");
    assert_eq!(
        error,
        HostError::ModuleTooLarge {
            size: MAX_MODULE_BYTES + 1,
            limit: MAX_MODULE_BYTES,
        }
    );
    assert_eq!(error.code(), "module_too_large");

    let bytes = Parts::default().bytes();
    let limits = Limits {
        max_module_bytes: bytes.len() - 1,
        ..Limits::default()
    };
    let error = CustomNodeModule::load(&bytes, &limits).expect_err("the module must be rejected");
    assert_eq!(error.code(), "module_too_large");
}

#[test]
fn bytes_that_are_not_webassembly_are_rejected() {
    let error = CustomNodeModule::load(b"\0asm\x02\0\0\0", &Limits::default())
        .expect_err("the module must be rejected");
    assert_eq!(error, HostError::InvalidModule);
    assert_eq!(error.code(), "invalid_module");
}

#[test]
fn a_memory_that_grows_past_the_limit_fails_as_out_of_memory() {
    let limits = Limits {
        max_memory_bytes: 4 * PAGE,
        ..Limits::default()
    };
    let parts = Parts {
        process: process_export(
            "(if (i32.eq (memory.grow (i32.const 16)) (i32.const -1)) (then (unreachable)))
             (i64.const 0)",
        ),
        ..Parts::default()
    };
    let error = process_error(&parts, &limits, 1, 1);
    assert_eq!(error, HostError::OutOfMemory { limit: 4 * PAGE });
    assert_eq!(error.code(), "out_of_memory");
}

#[test]
fn growing_within_the_limit_is_allowed() {
    // The node grows by two pages, then fails with its own code 5 only if that succeeded.
    let limits = Limits {
        max_memory_bytes: 4 * PAGE,
        ..Limits::default()
    };
    let parts = Parts {
        process: process_export(
            "(if (i32.eq (memory.grow (i32.const 2)) (i32.const -1)) (then (unreachable)))
             (i64.const -5)",
        ),
        ..Parts::default()
    };
    let error = process_error(&parts, &limits, 1, 1);
    assert_eq!(error, HostError::GuestError { code: 5 });
}

#[test]
fn an_image_too_large_for_the_memory_limit_fails_as_out_of_memory() {
    // The input fits in two pages; the output does not, so the node's allocator gets -1 from
    // `memory.grow`, returns 0, and the node returns its own error code.
    let limits = Limits {
        max_memory_bytes: 2 * PAGE,
        ..Limits::default()
    };
    let error = process_error(&Parts::default(), &limits, 200, 100);
    assert_eq!(error, HostError::OutOfMemory { limit: 2 * PAGE });
}

#[test]
fn an_allocation_outside_the_memory_fails_as_out_of_memory() {
    let parts = Parts {
        alloc: r#"(func (export "hexlode_alloc") (param i32) (result i32) (i32.const 0x70000000))"#
            .to_owned(),
        ..Parts::default()
    };
    let error = process_error(&parts, &Limits::default(), 1, 1);
    assert_eq!(error.code(), "out_of_memory");

    let parts = Parts {
        alloc: r#"(func (export "hexlode_alloc") (param i32) (result i32) (i32.const 0))"#
            .to_owned(),
        ..Parts::default()
    };
    let error = process_error(&parts, &Limits::default(), 1, 1);
    assert_eq!(error.code(), "out_of_memory");
}

#[test]
fn a_memory_that_starts_past_the_limit_is_rejected_when_it_loads() {
    let limits = Limits {
        max_memory_bytes: 4 * PAGE,
        ..Limits::default()
    };
    let parts = Parts {
        memory: r#"(memory (export "memory") 8 8192)"#.to_owned(),
        ..Parts::default()
    };
    assert_eq!(
        load_error(&parts, &limits),
        HostError::OutOfMemory { limit: 4 * PAGE }
    );
}

#[test]
fn a_memory_without_a_maximum_of_at_most_512_mb_is_rejected_when_it_loads() {
    for memory in [
        r#"(memory (export "memory") 1)"#,
        r#"(memory (export "memory") 1 8193)"#,
        r#"(memory (export "memory") 1 65536)"#,
    ] {
        let parts = Parts {
            memory: memory.to_owned(),
            ..Parts::default()
        };
        let error = load_error(&parts, &Limits::default());
        assert_eq!(
            error,
            HostError::UnboundedMemory {
                limit: 512 * 1024 * 1024
            },
            "{memory}"
        );
        assert_eq!(error.code(), "out_of_memory");
    }

    // A maximum of exactly 512 MB loads.
    let parts = Parts {
        memory: r#"(memory (export "memory") 1 8192)"#.to_owned(),
        ..Parts::default()
    };
    assert!(CustomNodeModule::load(&parts.bytes(), &Limits::default()).is_ok());

    // The initial size is checked first, as the browser host checks it.
    let limits = Limits {
        max_memory_bytes: 4 * PAGE,
        ..Limits::default()
    };
    let parts = Parts {
        memory: r#"(memory (export "memory") 8)"#.to_owned(),
        ..Parts::default()
    };
    assert_eq!(
        load_error(&parts, &limits),
        HostError::OutOfMemory { limit: 4 * PAGE }
    );
}

#[test]
fn an_infinite_loop_runs_out_of_fuel() {
    let limits = Limits {
        process_fuel: 1_000_000,
        ..Limits::default()
    };
    let parts = Parts {
        process: process_export("(loop $forever (br $forever)) (i64.const 0)"),
        ..Parts::default()
    };
    let error = process_error(&parts, &limits, 1, 1);
    assert_eq!(error, HostError::Timeout);
    assert_eq!(error.code(), "timeout");
}

#[test]
fn an_infinite_loop_in_the_start_function_runs_out_of_fuel_when_it_loads() {
    let limits = Limits {
        inspect_fuel: 1_000_000,
        ..Limits::default()
    };
    let parts = Parts {
        extra: "(func $spin (loop $forever (br $forever))) (start $spin)".to_owned(),
        ..Parts::default()
    };
    assert_eq!(load_error(&parts, &limits), HostError::Timeout);
}

#[test]
fn an_infinite_loop_in_the_manifest_runs_out_of_fuel_when_it_loads() {
    let limits = Limits {
        inspect_fuel: 1_000_000,
        ..Limits::default()
    };
    let parts = Parts {
        manifest: r#"(func (export "hexlode_manifest") (result i64) (loop $forever (br $forever)) (i64.const 0))"#
            .to_owned(),
        ..Parts::default()
    };
    assert_eq!(load_error(&parts, &limits), HostError::Timeout);
}

#[test]
fn a_trap_is_reported_as_a_trap() {
    let parts = Parts {
        process: process_export("(unreachable)"),
        ..Parts::default()
    };
    let error = process_error(&parts, &Limits::default(), 1, 1);
    assert_eq!(error.code(), "trap");
    assert!(matches!(error, HostError::Trap { .. }));
}

#[test]
fn a_negative_result_is_the_module_error_code() {
    let parts = Parts {
        process: process_export("(i64.const -7)"),
        ..Parts::default()
    };
    let error = process_error(&parts, &Limits::default(), 1, 1);
    assert_eq!(error, HostError::GuestError { code: 7 });
    assert_eq!(error.code(), "guest_error");
}

#[test]
fn an_output_pointer_outside_memory_is_rejected() {
    for (ptr, len) in [
        (0x7000_0000, 12),
        (HEAP_START, 0x7fff_ffff),
        (u32::MAX >> 1, 12),
    ] {
        let parts = Parts {
            process: process_export(&format!("(i64.const {})", packed(ptr, len))),
            ..Parts::default()
        };
        let error = process_error(&parts, &Limits::default(), 1, 1);
        assert_eq!(
            error.code(),
            "bad_output",
            "pointer {ptr:#x}, length {len:#x}"
        );
    }
}

#[test]
fn an_output_header_that_lies_about_the_length_is_rejected() {
    // The header says 100 x 100, but the output holds one pixel.
    let parts = Parts {
        process: process_export(&format!(
            "(i32.store (i32.const 4096) (i32.const 100))
             (i32.store (i32.const 4100) (i32.const 100))
             (i64.const {})",
            packed(4096, 12)
        )),
        ..Parts::default()
    };
    let error = process_error(&parts, &Limits::default(), 1, 1);
    assert_eq!(
        error,
        HostError::BadOutput {
            reason: "the output header does not match the output length",
        }
    );
}

#[test]
fn an_output_larger_than_the_image_limit_is_rejected() {
    // The node returns a 2 x 1 image from a 1 x 1 input, when images may hold one pixel.
    let parts = Parts {
        process: process_export(&format!(
            "(i32.store (i32.const 4096) (i32.const 2))
             (i32.store (i32.const 4100) (i32.const 1))
             (i64.const {})",
            packed(4096, 16)
        )),
        ..Parts::default()
    };
    let limits = Limits {
        max_image_bytes: 4,
        ..Limits::default()
    };
    let error = process_error(&parts, &limits, 1, 1);
    assert_eq!(
        error,
        HostError::BadOutput {
            reason: "the output size is outside the limits",
        }
    );
}

#[test]
fn bad_inputs_and_settings_are_rejected_before_the_module_runs() {
    let module = load(&Parts::default(), &Limits::default()).expect("the module loads");
    let code = |result: Result<Image, HostError>| result.map_err(|error| error.code());

    assert_eq!(code(module.process(b"{}", 2, 1, &[0; 4])), Err("bad_input"));
    assert_eq!(code(module.process(b"{}", 0, 1, &[])), Err("bad_input"));
    assert_eq!(
        code(module.process(b"{}", 16_384, 1, &vec![0; 16_384 * 4])),
        Err("bad_input")
    );
    assert_eq!(
        code(module.process(b"[]", 1, 1, &[0; 4])),
        Err("bad_settings")
    );
    assert_eq!(
        code(module.process(b"{", 1, 1, &[0; 4])),
        Err("bad_settings")
    );
    assert_eq!(
        code(module.process(br#"{"a":1}"#, 1, 1, &[0; 4])),
        Err("bad_settings")
    );
    let large = format!(r#"{{"a":"{}"}}"#, "x".repeat(16 * 1024));
    assert_eq!(
        code(module.process(large.as_bytes(), 1, 1, &[0; 4])),
        Err("bad_settings")
    );
}

#[test]
fn the_manifest_is_bounded_and_checked() {
    let code = |parts: &Parts, limits: &Limits| load_error(parts, limits).code();

    let small = Limits {
        max_manifest_bytes: 32,
        ..Limits::default()
    };
    assert_eq!(code(&Parts::default(), &small), "bad_manifest");

    let outside = Parts {
        manifest: format!(
            r#"(func (export "hexlode_manifest") (result i64) (i64.const {}))"#,
            packed(0x7000_0000, 10)
        ),
        ..Parts::default()
    };
    assert_eq!(code(&outside, &Limits::default()), "bad_manifest");

    let failing = Parts {
        manifest: r#"(func (export "hexlode_manifest") (result i64) (i64.const -1))"#.to_owned(),
        ..Parts::default()
    };
    assert_eq!(code(&failing, &Limits::default()), "bad_manifest");

    let empty = Parts {
        manifest: format!(
            r#"(func (export "hexlode_manifest") (result i64) (i64.const {}))"#,
            packed(MANIFEST_AT, 0)
        ),
        ..Parts::default()
    };
    assert_eq!(code(&empty, &Limits::default()), "bad_manifest");

    let not_json = Parts {
        manifest_json: "not json".to_owned(),
        ..Parts::default()
    };
    assert_eq!(code(&not_json, &Limits::default()), "bad_manifest");

    let outside_the_subset = Parts {
        manifest_json: r#"{"name":"Array","version":"1.0.0","description":"","settings":{"type":"object","properties":{"x":{"type":"array"}}}}"#
            .to_owned(),
        ..Parts::default()
    };
    assert_eq!(
        code(&outside_the_subset, &Limits::default()),
        "bad_manifest"
    );
}

#[test]
fn the_host_caches_modules_by_sha256() {
    let host = Host::new(Limits::default()).expect("the host starts");
    let bytes = Parts::default().bytes();
    let first = host.load(&bytes).expect("the module loads");
    let second = host.load(&bytes).expect("the module loads");
    assert!(Arc::ptr_eq(&first, &second));
    assert_eq!(host.cached_count(), 1);
    let cached = host
        .cached(&sha256_hex(&bytes))
        .expect("the module is cached");
    assert!(Arc::ptr_eq(&first, &cached));
}

#[test]
fn a_module_must_match_the_sha256_it_was_fetched_under() {
    let host = Host::new(Limits::default()).expect("the host starts");
    let bytes = Parts::default().bytes();
    let error = host
        .load_expecting(&bytes, &sha256_hex(b"other bytes"))
        .expect_err("the module must be rejected");
    assert_eq!(error, HostError::HashMismatch);
    assert_eq!(error.code(), "hash_mismatch");
    assert_eq!(host.cached_count(), 0);

    let module = host
        .load_expecting(&bytes, &sha256_hex(&bytes))
        .expect("the module loads");
    assert_eq!(module.sha256(), sha256_hex(&bytes));
}

#[test]
fn the_module_cache_is_bounded_and_evicts_the_least_recently_used() {
    let host = Host::with_cache_capacity(Limits::default(), 2).expect("the host starts");
    let module = |name: &str| {
        Parts {
            manifest_json: manifest_json(name),
            ..Parts::default()
        }
        .bytes()
    };
    let (a, b, c) = (module("A"), module("B"), module("C"));

    host.load(&a).expect("A loads");
    host.load(&b).expect("B loads");
    host.load(&a).expect("A loads again");
    host.load(&c).expect("C loads");

    assert_eq!(host.cached_count(), 2);
    assert!(host.cached(&sha256_hex(&a)).is_some());
    assert!(host.cached(&sha256_hex(&b)).is_none());
    assert!(host.cached(&sha256_hex(&c)).is_some());
    assert_eq!(host.load(&c).expect("C is cached").manifest().name, "C");
}

#[test]
fn a_host_without_a_cache_compiles_every_time() {
    let host = Host::with_cache_capacity(Limits::default(), 0).expect("the host starts");
    let bytes = Parts::default().bytes();
    let first = host.load(&bytes).expect("the module loads");
    let second = host.load(&bytes).expect("the module loads");
    assert!(!Arc::ptr_eq(&first, &second));
    assert_eq!(host.cached_count(), 0);
}

#[test]
fn hosts_and_modules_can_be_shared_across_threads() {
    fn shared<T: Send + Sync>() {}
    shared::<Host>();
    shared::<CustomNodeModule>();

    let host = Arc::new(Host::new(Limits::default()).expect("the host starts"));
    let module = host
        .load(&Parts::default().bytes())
        .expect("the module loads");
    let mut handles = Vec::new();
    for value in 0..4_u8 {
        let module = Arc::clone(&module);
        let handle = std::thread::spawn(move || module.process(b"{}", 1, 1, &[value, 0, 0, 255]));
        handles.push((value, handle));
    }
    for (value, handle) in handles {
        let image = handle
            .join()
            .expect("the thread finishes")
            .expect("the node runs");
        assert_eq!(image.rgba, vec![255 - value, 255, 255, 255]);
    }
}
