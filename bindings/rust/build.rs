fn main() {
    let src_dir = std::path::Path::new("src");

    let mut c_config = cc::Build::new();
    c_config
        .std("c11")
        .include(src_dir)
        .warnings(false)
        .file(src_dir.join("parser.c"));

    if c_config.get_compiler().is_like_msvc() {
        c_config.flag("/experimental:c11atomics");
    }

    c_config.compile("tree-sitter-likec4");
    println!(
        "cargo:rerun-if-changed={}",
        src_dir.join("parser.c").display()
    );
}
