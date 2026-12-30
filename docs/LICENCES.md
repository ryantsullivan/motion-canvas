# Licences

What the plugin is built from, and under which licence. `node scripts/check-licences.mjs --write`
writes this list, and CI fails when it is out of date or names a licence that is not allowed.

The fonts of the starter kit are under the SIL Open Font License, which is beside them in
`starter-kit/kit/fonts/`. ffmpeg and Chromium are not part of the plugin.

## Models and word lists

| What                                                  | Licence    | Where it is                               |
| ----------------------------------------------------- | ---------- | ----------------------------------------- |
| Selfie segmenter, landscape (Google), changed to ONNX | Apache-2.0 | In the page, `canvas/src/person/`         |
| The tokens of Whisper (OpenAI)                        | MIT        | In the engine, `crates/clip-speech/data/` |
| The English pronunciations of misaki (hexgrad)        | Apache-2.0 | In the engine, `crates/clip-speech/data/` |
| Whisper base and small (OpenAI), as ONNX              | MIT        | Downloaded only when the person agrees    |
| Kokoro 82M and its voices (hexgrad), as ONNX          | Apache-2.0 | Downloaded only when the person agrees    |

## In the engine

| Package                        | Licence                                             |
| ------------------------------ | --------------------------------------------------- |
| Inflector                      | BSD-2-Clause                                        |
| adler2                         | 0BSD OR MIT OR Apache-2.0                           |
| aho-corasick                   | Unlicense OR MIT                                    |
| aligned-vec                    | MIT                                                 |
| alloc-no-stdlib                | BSD-3-Clause                                        |
| allocator-api2                 | MIT OR Apache-2.0                                   |
| anyhow                         | MIT OR Apache-2.0                                   |
| arc-swap                       | MIT OR Apache-2.0                                   |
| arrayref                       | BSD-2-Clause                                        |
| arrayvec                       | MIT OR Apache-2.0                                   |
| ascii                          | Apache-2.0 OR MIT                                   |
| ast_node                       | Apache-2.0                                          |
| async-channel                  | Apache-2.0 OR MIT                                   |
| async-lock                     | Apache-2.0 OR MIT                                   |
| async-trait                    | MIT OR Apache-2.0                                   |
| atomic-waker                   | Apache-2.0 OR MIT                                   |
| autocfg                        | Apache-2.0 OR MIT                                   |
| axum                           | MIT                                                 |
| axum-core                      | MIT                                                 |
| base64                         | MIT OR Apache-2.0                                   |
| base64-simd                    | MIT                                                 |
| better_scoped_tls              | Apache-2.0                                          |
| bitflags                       | MIT OR Apache-2.0                                   |
| bitflags                       | MIT/Apache-2.0                                      |
| bitvec                         | MIT                                                 |
| block-buffer                   | MIT OR Apache-2.0                                   |
| boa_ast                        | Unlicense OR MIT                                    |
| boa_engine                     | Unlicense OR MIT                                    |
| boa_gc                         | Unlicense OR MIT                                    |
| boa_interner                   | Unlicense OR MIT                                    |
| boa_macros                     | Unlicense OR MIT                                    |
| boa_parser                     | Unlicense OR MIT                                    |
| boa_string                     | Unlicense OR MIT                                    |
| brotli-decompressor            | BSD-3-Clause/MIT                                    |
| bstr                           | MIT OR Apache-2.0                                   |
| bytemuck                       | Zlib OR Apache-2.0 OR MIT                           |
| bytemuck_derive                | Zlib OR Apache-2.0 OR MIT                           |
| byteorder-lite                 | Unlicense OR MIT                                    |
| bytes                          | MIT                                                 |
| bytes-str                      | Apache-2.0                                          |
| calendrical_calculations       | Apache-2.0                                          |
| castaway                       | MIT                                                 |
| cfg-if                         | MIT OR Apache-2.0                                   |
| chacha20                       | MIT OR Apache-2.0                                   |
| color_quant                    | MIT                                                 |
| compact_str                    | MIT                                                 |
| concurrent-queue               | Apache-2.0 OR MIT                                   |
| core_maths                     | MIT                                                 |
| cow-utils                      | MIT                                                 |
| cpufeatures                    | MIT OR Apache-2.0                                   |
| crc32fast                      | MIT OR Apache-2.0                                   |
| crossbeam-deque                | MIT OR Apache-2.0                                   |
| crossbeam-epoch                | MIT OR Apache-2.0                                   |
| crossbeam-utils                | MIT OR Apache-2.0                                   |
| crypto-common                  | MIT OR Apache-2.0                                   |
| dashmap                        | MIT                                                 |
| data-encoding                  | MIT                                                 |
| data-url                       | MIT OR Apache-2.0                                   |
| debugid                        | Apache-2.0                                          |
| deranged                       | MIT OR Apache-2.0                                   |
| digest                         | MIT OR Apache-2.0                                   |
| displaydoc                     | MIT OR Apache-2.0                                   |
| dragonbox_ecma                 | Apache-2.0 WITH LLVM-exception OR BSL-1.0           |
| dynify                         | MIT OR Apache-2.0                                   |
| dynify-macros                  | MIT OR Apache-2.0                                   |
| either                         | MIT OR Apache-2.0                                   |
| equator                        | MIT                                                 |
| equator-macro                  | MIT                                                 |
| equivalent                     | Apache-2.0 OR MIT                                   |
| errno                          | MIT OR Apache-2.0                                   |
| euclid                         | MIT OR Apache-2.0                                   |
| event-listener                 | Apache-2.0 OR MIT                                   |
| event-listener-strategy        | Apache-2.0 OR MIT                                   |
| extended                       | MIT                                                 |
| fast-float2                    | MIT OR Apache-2.0                                   |
| fastrand                       | Apache-2.0 OR MIT                                   |
| fastrand-contrib               | Apache-2.0 OR MIT                                   |
| fdeflate                       | MIT OR Apache-2.0                                   |
| fearless_simd                  | Apache-2.0 OR MIT                                   |
| filtra                         | Apache-2.0 OR MIT                                   |
| filtra_core                    | Apache-2.0 OR MIT                                   |
| filtra_kernels                 | Apache-2.0 OR MIT                                   |
| filtra_types                   | Apache-2.0 OR MIT                                   |
| fixedbitset                    | MIT OR Apache-2.0                                   |
| flate2                         | MIT OR Apache-2.0                                   |
| float-cmp                      | MIT                                                 |
| float16                        | MIT OR Apache-2.0                                   |
| foldhash                       | Zlib                                                |
| font-types                     | MIT OR Apache-2.0                                   |
| fontdb                         | MIT                                                 |
| form_urlencoded                | MIT OR Apache-2.0                                   |
| from_variant                   | Apache-2.0                                          |
| funty                          | MIT                                                 |
| futures-channel                | MIT OR Apache-2.0                                   |
| futures-concurrency            | MIT OR Apache-2.0                                   |
| futures-core                   | MIT OR Apache-2.0                                   |
| futures-io                     | MIT OR Apache-2.0                                   |
| futures-lite                   | Apache-2.0 OR MIT                                   |
| futures-sink                   | MIT OR Apache-2.0                                   |
| futures-task                   | MIT OR Apache-2.0                                   |
| futures-util                   | MIT OR Apache-2.0                                   |
| generic-array                  | MIT                                                 |
| getrandom                      | MIT OR Apache-2.0                                   |
| gif                            | MIT OR Apache-2.0                                   |
| globset                        | Unlicense OR MIT                                    |
| harfrust                       | MIT                                                 |
| hashbrown                      | MIT OR Apache-2.0                                   |
| heck                           | MIT OR Apache-2.0                                   |
| hstr                           | Apache-2.0                                          |
| http                           | MIT OR Apache-2.0                                   |
| http-body                      | MIT                                                 |
| http-body-util                 | MIT                                                 |
| httparse                       | MIT OR Apache-2.0                                   |
| httpdate                       | MIT OR Apache-2.0                                   |
| hybrid-array                   | MIT OR Apache-2.0                                   |
| hyper                          | MIT                                                 |
| hyper-util                     | MIT                                                 |
| icu_calendar                   | Unicode-3.0                                         |
| icu_calendar_data              | Unicode-3.0                                         |
| icu_collections                | Unicode-3.0                                         |
| icu_locale_core                | Unicode-3.0                                         |
| icu_locale_fallback            | Unicode-3.0                                         |
| icu_locale_fallback_data       | Unicode-3.0                                         |
| icu_normalizer                 | Unicode-3.0                                         |
| icu_normalizer_data            | Unicode-3.0                                         |
| icu_properties                 | Unicode-3.0                                         |
| icu_properties_data            | Unicode-3.0                                         |
| icu_provider                   | Unicode-3.0                                         |
| idna                           | MIT OR Apache-2.0                                   |
| idna_adapter                   | Apache-2.0 OR MIT                                   |
| if_chain                       | MIT/Apache-2.0                                      |
| image                          | MIT OR Apache-2.0                                   |
| image-webp                     | MIT OR Apache-2.0                                   |
| imagesize                      | MIT                                                 |
| indexmap                       | Apache-2.0 OR MIT                                   |
| inotify                        | ISC                                                 |
| inotify-sys                    | ISC                                                 |
| intrusive-collections          | MIT OR Apache-2.0                                   |
| is-macro                       | Apache-2.0                                          |
| itertools                      | MIT OR Apache-2.0                                   |
| itoa                           | MIT OR Apache-2.0                                   |
| ixdtf                          | Unicode-3.0                                         |
| kurbo                          | Apache-2.0 OR MIT                                   |
| lazy_static                    | MIT OR Apache-2.0                                   |
| libc                           | MIT OR Apache-2.0                                   |
| libm                           | MIT                                                 |
| linux-raw-sys                  | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| litemap                        | Unicode-3.0                                         |
| lock_api                       | MIT OR Apache-2.0                                   |
| log                            | MIT OR Apache-2.0                                   |
| matchit                        | MIT AND BSD-3-Clause                                |
| memchr                         | Unlicense OR MIT                                    |
| mime                           | MIT OR Apache-2.0                                   |
| miniz_oxide                    | MIT OR Zlib OR Apache-2.0                           |
| mio                            | MIT                                                 |
| moxcms                         | BSD-3-Clause OR Apache-2.0                          |
| new_debug_unreachable          | MIT                                                 |
| notify                         | CC0-1.0                                             |
| notify-types                   | MIT OR Apache-2.0                                   |
| num-bigint                     | MIT OR Apache-2.0                                   |
| num-complex                    | MIT OR Apache-2.0                                   |
| num-conv                       | MIT OR Apache-2.0                                   |
| num-integer                    | MIT OR Apache-2.0                                   |
| num-traits                     | MIT OR Apache-2.0                                   |
| num_cpus                       | MIT OR Apache-2.0                                   |
| num_enum                       | BSD-3-Clause OR MIT OR Apache-2.0                   |
| num_enum_derive                | BSD-3-Clause OR MIT OR Apache-2.0                   |
| num_threads                    | MIT OR Apache-2.0                                   |
| once_cell                      | MIT OR Apache-2.0                                   |
| oneshot                        | MIT OR Apache-2.0                                   |
| opus-decoder                   | MIT OR Apache-2.0                                   |
| outref                         | MIT                                                 |
| par-core                       | Apache-2.0                                          |
| parking                        | Apache-2.0 OR MIT                                   |
| parking_lot_core               | MIT OR Apache-2.0                                   |
| pastey                         | MIT OR Apache-2.0                                   |
| path-clean                     | MIT OR Apache-2.0                                   |
| pathdiff                       | MIT/Apache-2.0                                      |
| percent-encoding               | MIT OR Apache-2.0                                   |
| phf                            | MIT                                                 |
| phf_generator                  | MIT                                                 |
| phf_macros                     | MIT                                                 |
| phf_shared                     | MIT                                                 |
| pico-args                      | MIT                                                 |
| pin-project                    | Apache-2.0 OR MIT                                   |
| pin-project-internal           | Apache-2.0 OR MIT                                   |
| pin-project-lite               | Apache-2.0 OR MIT                                   |
| png                            | MIT OR Apache-2.0                                   |
| polycool                       | MIT OR Apache-2.0                                   |
| portable-atomic                | Apache-2.0 OR MIT                                   |
| potential_utf                  | Unicode-3.0                                         |
| powerfmt                       | MIT OR Apache-2.0                                   |
| ppv-lite86                     | MIT OR Apache-2.0                                   |
| primal-check                   | MIT OR Apache-2.0                                   |
| proc-macro-crate               | MIT OR Apache-2.0                                   |
| proc-macro2                    | MIT OR Apache-2.0                                   |
| pxfm                           | BSD-3-Clause OR Apache-2.0                          |
| quick-error                    | MIT/Apache-2.0                                      |
| quote                          | MIT OR Apache-2.0                                   |
| radium                         | MIT                                                 |
| rand                           | MIT OR Apache-2.0                                   |
| rand_chacha                    | MIT OR Apache-2.0                                   |
| rand_core                      | MIT OR Apache-2.0                                   |
| rayon                          | MIT OR Apache-2.0                                   |
| rayon-core                     | MIT OR Apache-2.0                                   |
| read-fonts                     | MIT OR Apache-2.0                                   |
| regex                          | MIT OR Apache-2.0                                   |
| regex-automata                 | MIT OR Apache-2.0                                   |
| regex-lite                     | MIT OR Apache-2.0                                   |
| regex-syntax                   | MIT OR Apache-2.0                                   |
| regress                        | MIT OR Apache-2.0                                   |
| resvg                          | Apache-2.0 OR MIT                                   |
| rgb                            | MIT                                                 |
| roxmltree                      | MIT OR Apache-2.0                                   |
| rten                           | MIT OR Apache-2.0                                   |
| rten-base                      | MIT OR Apache-2.0                                   |
| rten-gemm                      | MIT OR Apache-2.0                                   |
| rten-onnx                      | MIT OR Apache-2.0                                   |
| rten-parallel                  | MIT OR Apache-2.0                                   |
| rten-shape-inference           | MIT OR Apache-2.0                                   |
| rten-simd                      | MIT OR Apache-2.0                                   |
| rten-tensor                    | MIT OR Apache-2.0                                   |
| rten-vecmath                   | MIT OR Apache-2.0                                   |
| rustc-hash                     | Apache-2.0 OR MIT                                   |
| rustc_version                  | MIT OR Apache-2.0                                   |
| rustfft                        | MIT OR Apache-2.0                                   |
| rustix                         | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| rustversion                    | MIT OR Apache-2.0                                   |
| rustybuzz                      | MIT                                                 |
| ryu                            | Apache-2.0 OR BSL-1.0                               |
| ryu-js                         | Apache-2.0 OR BSL-1.0                               |
| same-file                      | Unlicense/MIT                                       |
| scoped-tls                     | MIT/Apache-2.0                                      |
| scopeguard                     | MIT OR Apache-2.0                                   |
| semver                         | MIT OR Apache-2.0                                   |
| seq-macro                      | MIT OR Apache-2.0                                   |
| serde                          | MIT OR Apache-2.0                                   |
| serde_core                     | MIT OR Apache-2.0                                   |
| serde_derive                   | MIT OR Apache-2.0                                   |
| serde_json                     | MIT OR Apache-2.0                                   |
| serde_path_to_error            | MIT OR Apache-2.0                                   |
| serde_urlencoded               | MIT/Apache-2.0                                      |
| sha1                           | MIT OR Apache-2.0                                   |
| sha2                           | MIT OR Apache-2.0                                   |
| signal-hook-registry           | MIT OR Apache-2.0                                   |
| simd-adler32                   | MIT                                                 |
| similar                        | Apache-2.0                                          |
| simplecss                      | Apache-2.0 OR MIT                                   |
| siphasher                      | MIT OR Apache-2.0                                   |
| skrifa                         | MIT OR Apache-2.0                                   |
| slab                           | MIT                                                 |
| slotmap                        | Zlib                                                |
| small_btree                    | Unlicense OR MIT                                    |
| smallstr                       | MIT OR Apache-2.0                                   |
| smallvec                       | MIT OR Apache-2.0                                   |
| socket2                        | MIT OR Apache-2.0                                   |
| stable_deref_trait             | MIT OR Apache-2.0                                   |
| static_assertions              | MIT OR Apache-2.0                                   |
| strength_reduce                | MIT OR Apache-2.0                                   |
| strict-num                     | MIT                                                 |
| string_enum                    | Apache-2.0                                          |
| strum                          | MIT                                                 |
| strum_macros                   | MIT                                                 |
| svgtypes                       | Apache-2.0 OR MIT                                   |
| swc_atoms                      | Apache-2.0                                          |
| swc_common                     | Apache-2.0                                          |
| swc_config                     | Apache-2.0                                          |
| swc_config_macro               | Apache-2.0                                          |
| swc_ecma_ast                   | Apache-2.0                                          |
| swc_ecma_codegen               | Apache-2.0                                          |
| swc_ecma_codegen_macros        | Apache-2.0                                          |
| swc_ecma_hooks                 | Apache-2.0                                          |
| swc_ecma_loader                | Apache-2.0                                          |
| swc_ecma_parser                | Apache-2.0                                          |
| swc_ecma_transforms_base       | Apache-2.0                                          |
| swc_ecma_transforms_module     | Apache-2.0                                          |
| swc_ecma_transforms_react      | Apache-2.0                                          |
| swc_ecma_transforms_typescript | Apache-2.0                                          |
| swc_ecma_utils                 | Apache-2.0                                          |
| swc_ecma_visit                 | Apache-2.0                                          |
| swc_eq_ignore_macros           | Apache-2.0                                          |
| swc_macros_common              | Apache-2.0                                          |
| swc_sourcemap                  | BSD-3-Clause                                        |
| swc_visit                      | Apache-2.0                                          |
| symphonia                      | MPL-2.0                                             |
| symphonia-bundle-flac          | MPL-2.0                                             |
| symphonia-bundle-mp3           | MPL-2.0                                             |
| symphonia-codec-aac            | MPL-2.0                                             |
| symphonia-codec-alac           | MPL-2.0                                             |
| symphonia-codec-pcm            | MPL-2.0                                             |
| symphonia-codec-vorbis         | MPL-2.0                                             |
| symphonia-common               | MPL-2.0                                             |
| symphonia-core                 | MPL-2.0                                             |
| symphonia-format-isomp4        | MPL-2.0                                             |
| symphonia-format-mkv           | MPL-2.0                                             |
| symphonia-format-ogg           | MPL-2.0                                             |
| symphonia-format-riff          | MPL-2.0                                             |
| symphonia-metadata             | MPL-2.0                                             |
| syn                            | MIT OR Apache-2.0                                   |
| sync_wrapper                   | Apache-2.0                                          |
| synstructure                   | MIT                                                 |
| tag_ptr                        | Unlicense OR MIT                                    |
| tap                            | MIT                                                 |
| tempfile                       | MIT OR Apache-2.0                                   |
| temporal_rs                    | MIT OR Apache-2.0                                   |
| thin-vec                       | MIT OR Apache-2.0                                   |
| thiserror                      | MIT OR Apache-2.0                                   |
| thiserror-impl                 | MIT OR Apache-2.0                                   |
| time                           | MIT OR Apache-2.0                                   |
| time-core                      | MIT OR Apache-2.0                                   |
| time-macros                    | MIT OR Apache-2.0                                   |
| timezone_provider              | MIT OR Apache-2.0                                   |
| tiny-skia                      | BSD-3-Clause                                        |
| tiny-skia-path                 | BSD-3-Clause                                        |
| tinystr                        | Unicode-3.0                                         |
| tinyvec                        | Zlib OR Apache-2.0 OR MIT                           |
| tokio                          | MIT                                                 |
| tokio-macros                   | MIT                                                 |
| tokio-tungstenite              | MIT                                                 |
| toml_datetime                  | MIT OR Apache-2.0                                   |
| toml_edit                      | MIT OR Apache-2.0                                   |
| toml_parser                    | MIT OR Apache-2.0                                   |
| tower                          | MIT                                                 |
| tower-layer                    | MIT                                                 |
| tower-service                  | MIT                                                 |
| tracing                        | MIT                                                 |
| tracing-attributes             | MIT                                                 |
| tracing-core                   | MIT                                                 |
| transpose                      | MIT OR Apache-2.0                                   |
| triomphe                       | MIT OR Apache-2.0                                   |
| try-lock                       | MIT                                                 |
| ttf-parser                     | MIT OR Apache-2.0                                   |
| tungstenite                    | MIT OR Apache-2.0                                   |
| typeid                         | MIT OR Apache-2.0                                   |
| typenum                        | MIT OR Apache-2.0                                   |
| unicode-bidi                   | MIT OR Apache-2.0                                   |
| unicode-bidi-mirroring         | MIT/Apache-2.0                                      |
| unicode-ccc                    | MIT/Apache-2.0                                      |
| unicode-id-start               | (MIT OR Apache-2.0) AND Unicode-3.0                 |
| unicode-ident                  | (MIT OR Apache-2.0) AND Unicode-3.0                 |
| unicode-properties             | (MIT OR Apache-2.0) AND Unicode-3.0                 |
| unicode-script                 | MIT OR Apache-2.0                                   |
| unicode-vo                     | MIT/Apache-2.0                                      |
| unicode-width                  | MIT OR Apache-2.0                                   |
| url                            | MIT OR Apache-2.0                                   |
| usvg                           | Apache-2.0 OR MIT                                   |
| utf16_iter                     | Apache-2.0 OR MIT                                   |
| utf8_iter                      | Apache-2.0 OR MIT                                   |
| utf_types                      | Apache-2.0 OR MIT                                   |
| uuid                           | Apache-2.0 OR MIT                                   |
| version_check                  | MIT/Apache-2.0                                      |
| vsimd                          | MIT                                                 |
| walkdir                        | Unlicense/MIT                                       |
| want                           | MIT                                                 |
| weezl                          | MIT OR Apache-2.0                                   |
| winapi-util                    | Unlicense OR MIT                                    |
| windows-link                   | MIT OR Apache-2.0                                   |
| windows-sys                    | MIT OR Apache-2.0                                   |
| winnow                         | MIT                                                 |
| write16                        | Apache-2.0 OR MIT                                   |
| writeable                      | Unicode-3.0                                         |
| wuff                           | MIT                                                 |
| wyz                            | MIT                                                 |
| xmlwriter                      | MIT                                                 |
| xsum                           | MIT                                                 |
| yoke                           | Unicode-3.0                                         |
| yoke-derive                    | Unicode-3.0                                         |
| yrs                            | MIT                                                 |
| zerocopy                       | BSD-2-Clause OR Apache-2.0 OR MIT                   |
| zerofrom                       | Unicode-3.0                                         |
| zerofrom-derive                | Unicode-3.0                                         |
| zerotrie                       | Unicode-3.0                                         |
| zerovec                        | Unicode-3.0                                         |
| zerovec-derive                 | Unicode-3.0                                         |
| zlib-rs                        | Zlib                                                |
| zmij                           | MIT                                                 |
| zune-core                      | MIT OR Apache-2.0 OR Zlib                           |
| zune-jpeg                      | MIT OR Apache-2.0 OR Zlib                           |

## In what finds a person in the camera's picture

| Package                    | Licence                             |
| -------------------------- | ----------------------------------- |
| bumpalo                    | MIT OR Apache-2.0                   |
| cfg-if                     | MIT OR Apache-2.0                   |
| crossbeam-deque            | MIT OR Apache-2.0                   |
| crossbeam-epoch            | MIT OR Apache-2.0                   |
| crossbeam-utils            | MIT OR Apache-2.0                   |
| either                     | MIT OR Apache-2.0                   |
| libc                       | MIT OR Apache-2.0                   |
| num_cpus                   | MIT OR Apache-2.0                   |
| proc-macro2                | MIT OR Apache-2.0                   |
| quote                      | MIT OR Apache-2.0                   |
| rayon                      | MIT OR Apache-2.0                   |
| rayon-core                 | MIT OR Apache-2.0                   |
| rten                       | MIT OR Apache-2.0                   |
| rten-base                  | MIT OR Apache-2.0                   |
| rten-gemm                  | MIT OR Apache-2.0                   |
| rten-onnx                  | MIT OR Apache-2.0                   |
| rten-parallel              | MIT OR Apache-2.0                   |
| rten-shape-inference       | MIT OR Apache-2.0                   |
| rten-simd                  | MIT OR Apache-2.0                   |
| rten-tensor                | MIT OR Apache-2.0                   |
| rten-vecmath               | MIT OR Apache-2.0                   |
| rustc-hash                 | Apache-2.0 OR MIT                   |
| rustversion                | MIT OR Apache-2.0                   |
| smallvec                   | MIT OR Apache-2.0                   |
| syn                        | MIT OR Apache-2.0                   |
| typeid                     | MIT OR Apache-2.0                   |
| unicode-ident              | (MIT OR Apache-2.0) AND Unicode-3.0 |
| wasm-bindgen               | MIT OR Apache-2.0                   |
| wasm-bindgen-macro         | MIT OR Apache-2.0                   |
| wasm-bindgen-macro-support | MIT OR Apache-2.0                   |
| wasm-bindgen-shared        | MIT OR Apache-2.0                   |

## In the canvas page

| Package                                 | Licence |
| --------------------------------------- | ------- |
| @floating-ui/core                       | MIT     |
| @floating-ui/dom                        | MIT     |
| @floating-ui/react-dom                  | MIT     |
| @floating-ui/utils                      | MIT     |
| @fontsource-variable/inter              | OFL-1.1 |
| @fontsource-variable/jetbrains-mono     | OFL-1.1 |
| @fontsource-variable/source-serif-4     | OFL-1.1 |
| @radix-ui/react-accessible-icon         | MIT     |
| @radix-ui/react-accordion               | MIT     |
| @radix-ui/react-alert-dialog            | MIT     |
| @radix-ui/react-arrow                   | MIT     |
| @radix-ui/react-aspect-ratio            | MIT     |
| @radix-ui/react-avatar                  | MIT     |
| @radix-ui/react-checkbox                | MIT     |
| @radix-ui/react-collapsible             | MIT     |
| @radix-ui/react-collection              | MIT     |
| @radix-ui/react-compose-refs            | MIT     |
| @radix-ui/react-context                 | MIT     |
| @radix-ui/react-context-menu            | MIT     |
| @radix-ui/react-dialog                  | MIT     |
| @radix-ui/react-direction               | MIT     |
| @radix-ui/react-dismissable-layer       | MIT     |
| @radix-ui/react-dropdown-menu           | MIT     |
| @radix-ui/react-focus-guards            | MIT     |
| @radix-ui/react-focus-scope             | MIT     |
| @radix-ui/react-form                    | MIT     |
| @radix-ui/react-hover-card              | MIT     |
| @radix-ui/react-id                      | MIT     |
| @radix-ui/react-label                   | MIT     |
| @radix-ui/react-menu                    | MIT     |
| @radix-ui/react-menubar                 | MIT     |
| @radix-ui/react-navigation-menu         | MIT     |
| @radix-ui/react-one-time-password-field | MIT     |
| @radix-ui/react-password-toggle-field   | MIT     |
| @radix-ui/react-popover                 | MIT     |
| @radix-ui/react-popper                  | MIT     |
| @radix-ui/react-portal                  | MIT     |
| @radix-ui/react-presence                | MIT     |
| @radix-ui/react-primitive               | MIT     |
| @radix-ui/react-progress                | MIT     |
| @radix-ui/react-radio-group             | MIT     |
| @radix-ui/react-roving-focus            | MIT     |
| @radix-ui/react-scroll-area             | MIT     |
| @radix-ui/react-select                  | MIT     |
| @radix-ui/react-separator               | MIT     |
| @radix-ui/react-slider                  | MIT     |
| @radix-ui/react-slot                    | MIT     |
| @radix-ui/react-switch                  | MIT     |
| @radix-ui/react-tabs                    | MIT     |
| @radix-ui/react-toast                   | MIT     |
| @radix-ui/react-toggle                  | MIT     |
| @radix-ui/react-toggle-group            | MIT     |
| @radix-ui/react-toolbar                 | MIT     |
| @radix-ui/react-tooltip                 | MIT     |
| @radix-ui/react-use-callback-ref        | MIT     |
| @radix-ui/react-use-controllable-state  | MIT     |
| @radix-ui/react-use-effect-event        | MIT     |
| @radix-ui/react-use-escape-keydown      | MIT     |
| @radix-ui/react-use-is-hydrated         | MIT     |
| @radix-ui/react-use-layout-effect       | MIT     |
| @radix-ui/react-use-previous            | MIT     |
| @radix-ui/react-use-size                | MIT     |
| @radix-ui/react-visually-hidden         | MIT     |
| @radix-ui/utils                         | MIT     |
| @types/react                            | MIT     |
| @types/react-dom                        | MIT     |
| clsx                                    | MIT     |
| cmdk                                    | MIT     |
| csstype                                 | MIT     |
| detect-node-es                          | MIT     |
| es-module-lexer                         | MIT     |
| get-nonce                               | MIT     |
| isomorphic.js                           | MIT     |
| lib0                                    | MIT     |
| lucide-react                            | ISC     |
| radix-ui                                | MIT     |
| react                                   | MIT     |
| react-dom                               | MIT     |
| react-remove-scroll                     | MIT     |
| react-remove-scroll-bar                 | MIT     |
| react-style-singleton                   | MIT     |
| scheduler                               | MIT     |
| tslib                                   | 0BSD    |
| use-callback-ref                        | MIT     |
| use-sidecar                             | MIT     |
| y-protocols                             | MIT     |
| y-websocket                             | MIT     |
| yjs                                     | MIT     |
