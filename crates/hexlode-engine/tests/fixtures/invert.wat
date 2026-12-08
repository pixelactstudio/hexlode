;; A custom node for tests: inverts red, green and blue and keeps alpha. It follows custom node
;; ABI version 1 (docs/platform/contract.md) and imports nothing.
;;
;; Its manifest describes one setting, `mix`, an integer from 0 to 100 that defaults to 100. The
;; node ignores it; it is there so tests can give settings the manifest refuses.
;;
;; `$trap` and `$spin` have the signature of `hexlode_process`. Tests export one of them instead
;; of `$invert` to make a node that traps, or one that loops until its fuel runs out.
(module
  ;; Hosts refuse a memory without a maximum of at most 512 MB (8192 pages).
  (memory (export "memory") 1 8192)
  (global $heap (mut i32) (i32.const 8192))

  ;; The manifest: 193 bytes at offset 16.
  (data (i32.const 16) "{\"name\":\"Invert\",\"version\":\"1.0.0\",\"description\":\"Inverts colours and keeps alpha.\",\"settings\":{\"type\":\"object\",\"properties\":{\"mix\":{\"type\":\"integer\",\"minimum\":0,\"maximum\":100,\"default\":100}}}}")

  (func $abi_version (result i32) (i32.const 1))

  ;; 16 in the high 32 bits, 193 in the low 32 bits.
  (func $manifest (result i64) (i64.const 68719476929))

  ;; A bump allocator that grows memory as needed and returns 0 when it cannot.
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
    (local.get $ptr))

  (func $free (param i32 i32))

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
      (i64.extend_i32_u (local.get $len))))

  (func $trap
    (param i32 i32 i32 i32 i32 i32) (result i64)
    (unreachable))

  (func $spin
    (param i32 i32 i32 i32 i32 i32) (result i64)
    (loop $forever (br $forever))
    (unreachable))

  (export "hexlode_abi_version" (func $abi_version))
  (export "hexlode_alloc" (func $alloc))
  (export "hexlode_free" (func $free))
  (export "hexlode_manifest" (func $manifest))
  (export "hexlode_process" (func $invert)))
