use super::*;

#[test]
fn text_title_preserves_incidental_author_word_and_unicode_byte_offsets() {
    let (temp, db) = database();
    let path = temp.path().join("作者的自我修养.txt");
    fs::write(&path, "作者的简介\n作者：王小明\n").unwrap();
    let b = add(&db, &path);
    assert_eq!(b.title, "作者的自我修养");
    assert_eq!(b.author.as_deref(), Some("王小明"));
    let path = temp.path().join("İstanbul by Orhan Pamuk.txt");
    let text = format!("作者：张三\n{}", "中".repeat(2000));
    fs::write(&path, text).unwrap();
    let b = add(&db, &path);
    assert_eq!(b.title, "İstanbul");
    assert_eq!(b.author.as_deref(), Some("张三"));
}

#[test]
fn epub2_meta_cover_and_epub3_cover_image_produce_300px_jpeg() {
    let (temp, db) = database();
    for (version, meta, manifest) in [
        (
            2,
            r#"<meta name="cover" content="c"/>"#,
            r#"<item id="c" href="cover.png"/>"#,
        ),
        (
            3,
            "",
            r#"<item id="c" href="cover.png" properties="nav cover-image"/>"#,
        ),
    ] {
        let source = temp.path().join(format!("v{version}.epub"));
        epub(
            &source,
            &format!(
                "<dc:title>Title {version} &amp; 中</dc:title><dc:title>Ignored</dc:title><dc:creator>Alice</dc:creator><dc:creator>Bob</dc:creator><dc:language>en</dc:language>{meta}"
            ),
            manifest,
            true,
            None,
        );
        let b = add(&db, &source);
        assert_eq!(b.title, format!("Title {version} & 中"));
        assert_eq!(b.author.as_deref(), Some("Alice, Bob"));
        assert_eq!(b.language.as_deref(), Some("en"));
        let cover = b.cover_path.unwrap();
        let image = image::open(&cover).unwrap();
        assert_eq!((image.width(), image.height()), (300, 450));
        assert!(fs::read(cover).unwrap().starts_with(&[0xff, 0xd8]));
        assert!(db.open_book(&b.id).unwrap().book.last_opened_at.is_some());
    }
}
#[test]
fn missing_or_broken_cover_is_nonfatal_and_title_falls_back_to_stem() {
    let (temp, db) = database();
    for cover in [false, true] {
        let path = temp.path().join(format!("fallback-{cover}.epub"));
        epub(
            &path,
            "",
            r#"<item id="c" href="missing.png" properties="cover-image"/>"#,
            cover,
            None,
        );
        let b = add(&db, &path);
        assert!(b.cover_path.is_none());
        assert!(b.title.starts_with("fallback-"));
    }
}
#[test]
fn malformed_zip_container_and_opf_fail_and_cleanup_all_owned_files() {
    let (temp, db) = database();
    let invalid = temp.path().join("invalid.epub");
    fs::write(&invalid, "not a zip").unwrap();
    let mut journal = Journal::load(&db).unwrap();
    assert_eq!(
        import::pipeline::item(&db, &mut journal, &invalid)
            .unwrap_err()
            .code,
        ErrorCode::EpubInvalid
    );
    let empty = temp.path().join("empty.epub");
    fs::write(&empty, []).unwrap();
    assert_eq!(
        import::pipeline::item(&db, &mut journal, &empty)
            .unwrap_err()
            .code,
        ErrorCode::ImportEmptyFile
    );
    let missing = temp.path().join("missing.epub");
    ZipWriter::new(File::create(&missing).unwrap())
        .finish()
        .unwrap();
    assert_eq!(
        import::pipeline::item(&db, &mut journal, &missing)
            .unwrap_err()
            .code,
        ErrorCode::EpubInvalid
    );
    assert!(db.list().unwrap().is_empty());
    assert_eq!(fs::read_dir(db.library_dir()).unwrap().count(), 0);
    assert_eq!(fs::read(&invalid).unwrap(), b"not a zip");
}
#[test]
fn duplicate_hash_restores_missing_copy_without_changing_record_metadata() {
    let (temp, db) = database();
    let source = temp.path().join("Original.TXT");
    fs::write(&source, "作者：刘慈欣\n内容").unwrap();
    let b = add(&db, &source);
    fs::remove_file(&b.file_path).unwrap();
    let renamed = temp.path().join("Renamed.txt");
    fs::copy(&source, &renamed).unwrap();
    let (outcome, duplicate) =
        import::pipeline::item(&db, &mut Journal::load(&db).unwrap(), &renamed).unwrap();
    assert_eq!(outcome, ImportOutcome::Duplicate);
    let duplicate = duplicate.unwrap();
    assert_eq!(duplicate.file_name, "Original.TXT");
    assert_eq!(duplicate.id, b.id);
    assert!(!duplicate.file_missing);
    assert_eq!(fs::read(&b.file_path).unwrap(), fs::read(&source).unwrap());
    assert_eq!(db.list().unwrap().len(), 1);
}
#[test]
fn drm_precedes_fixed_layout_and_open_revalidates_modified_copies() {
    let (temp, db) = database();
    let source = temp.path().join("restrictions.epub");
    let fixed = r#"<meta property="rendition:layout">pre-paginated</meta>"#;
    let encryption = r#"<encryption><EncryptedData><EncryptionMethod Algorithm="urn:drm"/></EncryptedData></encryption>"#;
    epub(&source, fixed, "", false, Some(encryption));
    let b = add(&db, &source);
    assert_eq!(
        db.open_book(&b.id).unwrap_err().message,
        "This book is DRM-protected and can't be opened"
    );
    assert_eq!(
        db.open_book(&b.id).unwrap_err().code,
        ErrorCode::BookDrmProtected
    );
    assert!(db.get(&b.id).unwrap().last_opened_at.is_none());
    // Same length bookkeeping as a real edit of a larger file: only shorter copies are damaged.
    db.with(|c| {
        c.execute("UPDATE books SET file_size=1", [])
            .map_err(e_reader_lib::db::db_error)
    })
    .unwrap();
    epub(Path::new(&b.file_path), fixed, "", false, None);
    assert_eq!(
        db.open_book(&b.id).unwrap_err().message,
        "Fixed-layout books aren't supported yet"
    );
    assert_eq!(
        db.open_book(&b.id).unwrap_err().code,
        ErrorCode::BookFixedLayout
    );
    epub(Path::new(&b.file_path), "", "", false, None);
    db.open_book(&b.id).unwrap();
    fs::write(&b.file_path, "broken").unwrap();
    assert_eq!(
        db.open_book(&b.id).unwrap_err().code,
        ErrorCode::EpubInvalid
    );
}
#[test]
fn font_obfuscation_and_refined_layout_do_not_restrict_open() {
    let (temp, db) = database();
    for algorithm in [
        "http://www.idpf.org/2008/embedding",
        "http://ns.adobe.com/pdf/enc#RC",
    ] {
        let path = temp.path().join("font.epub");
        epub(
            &path,
            r##"<meta property="rendition:layout" refines="#section">pre-paginated</meta>"##,
            "",
            false,
            Some(&format!(
                r#"<encryption><EncryptedData><EncryptionMethod Algorithm="{algorithm}"/></EncryptedData></encryption>"#
            )),
        );
        let b = add(&db, &path);
        db.open_book(&b.id).unwrap();
    }
}
#[test]
fn text_metadata_cleans_title_and_sniffs_bom_utf8_and_gb18030_prefixes() {
    let (temp, db) = database();
    for (name, encoding, bom) in [
        ("《三体》 作者：刘慈欣.txt", encoding_rs::UTF_8, false),
        ("【书名】 by someone.txt", encoding_rs::GB18030, false),
        ("[UTF16].txt", encoding_rs::UTF_16LE, true),
    ] {
        let path = temp.path().join(name);
        let text = format!("作者：王小明\n{name}");
        let bytes = if bom {
            [
                vec![0xff, 0xfe],
                text.encode_utf16().flat_map(u16::to_le_bytes).collect(),
            ]
            .concat()
        } else {
            encoding.encode(&text).0.into_owned()
        };
        fs::write(&path, bytes).unwrap();
        let b = add(&db, &path);
        assert_eq!(
            b.title,
            if name.starts_with('《') {
                "三体"
            } else if name.starts_with('【') {
                "书名"
            } else {
                "UTF16"
            }
        );
        assert_eq!(
            b.author.as_deref(),
            Some(if name.starts_with('《') {
                "刘慈欣"
            } else {
                "王小明"
            })
        );
        assert!(b.language.is_none());
    }
}

fn special_epub(
    path: &Path,
    spine: &str,
    options: Option<(&str, &str)>,
    href: &str,
    cover_name: &str,
) {
    let mut writer = ZipWriter::new(File::create(path).unwrap());
    let mut entry = |name: &str, bytes: &[u8]| {
        writer
            .start_file(name, SimpleFileOptions::default())
            .unwrap();
        writer.write_all(bytes).unwrap();
    };
    entry(
        "META-INF/container.xml",
        br#"<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>"#,
    );
    entry("OPS/book.opf", format!(r#"<package><metadata/><manifest><item id="cover" href="{href}" properties="cover-image"/></manifest><spine>{spine}</spine></package>"#).as_bytes());
    entry(cover_name, b"cover bytes");
    if let Some((name, xml)) = options {
        entry(name, xml.as_bytes());
    }
    writer.finish().unwrap();
}
#[test]
fn fixed_layout_options_and_a_fully_fixed_spine_reject_before_open_bookkeeping() {
    for (index, options, spine) in [
        (
            0,
            Some((
                "META-INF/com.apple.ibooks.display-options.xml",
                r#"<display_options><platform><option name="fixed-layout">true</option></platform></display_options>"#,
            )),
            "",
        ),
        (
            1,
            Some((
                "META-INF/com.kobobooks.display-options.xml",
                r#"<display_options><platform><option name="fixed-layout">true</option></platform></display_options>"#,
            )),
            "",
        ),
        (
            2,
            None,
            r#"<itemref idref="first" properties="rendition:layout-pre-paginated"/><itemref idref="notes" linear="no"/><itemref idref="second" properties="page-spread-left rendition:layout-pre-paginated"/>"#,
        ),
    ] {
        let (temp, db) = database();
        let source = temp.path().join(format!("fixed-{index}.epub"));
        special_epub(&source, spine, options, "missing.jpg", "unused");
        let book = add(&db, &source);
        assert_eq!(
            db.open_book(&book.id).unwrap_err().code,
            ErrorCode::BookFixedLayout
        );
        assert!(db.get(&book.id).unwrap().last_opened_at.is_none());
    }
}
#[test]
fn percent_encoded_cover_spaces_unicode_and_hash_are_found_but_escapes_refused() {
    for (href, name) in [
        ("Images/My%20Cover.jpg", "OPS/Images/My Cover.jpg"),
        ("Images/%E4%B8%AD.jpg", "OPS/Images/\u{4e2d}.jpg"),
        ("Images/a%23b.jpg#fragment", "OPS/Images/a#b.jpg"),
    ] {
        let (temp, _db) = database();
        let path = temp.path().join("cover.epub");
        special_epub(&path, "", None, href, name);
        assert_eq!(
            import::epub_meta::covers(&path).unwrap().next().unwrap(),
            b"cover bytes"
        );
    }
    for href in [
        "%2e%2e/%2e%2e/secret",
        "%2Fsecret",
        "https%3A//example.org/secret",
        "Images/%ZZ.jpg",
        "Images/%5csecret",
    ] {
        let (temp, _db) = database();
        let path = temp.path().join("escape.epub");
        special_epub(&path, "", None, href, "secret");
        assert_eq!(import::epub_meta::covers(&path).unwrap().count(), 0);
    }
}

/// An EPUB from its package document and further files, for declarations found in the wild.
fn package(path: &Path, opf: &str, files: &[(&str, &[u8])]) {
    let mut writer = ZipWriter::new(File::create(path).unwrap());
    let container: &[u8] =
        br#"<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>"#;
    for (name, bytes) in [
        ("META-INF/container.xml", container),
        ("OPS/book.opf", opf.as_bytes()),
    ]
    .iter()
    .chain(files)
    {
        writer
            .start_file(*name, SimpleFileOptions::default())
            .unwrap();
        writer.write_all(bytes).unwrap();
    }
    writer.finish().unwrap();
}
fn png() -> Vec<u8> {
    let mut bytes = Cursor::new(Vec::new());
    image::RgbImage::from_pixel(40, 60, image::Rgb([30, 100, 150]))
        .write_to(&mut bytes, image::ImageFormat::Png)
        .unwrap();
    bytes.into_inner()
}
#[test]
fn one_fixed_page_in_a_reflowable_book_does_not_block_opening() {
    let (temp, db) = database();
    let path = temp.path().join("plate.epub");
    special_epub(
        &path,
        r#"<itemref idref="cover" properties="rendition:layout-pre-paginated"/><itemref idref="a"/><itemref idref="b"/>"#,
        None,
        "missing.jpg",
        "unused",
    );
    db.open_book(&add(&db, &path).id).unwrap();
}
#[test]
fn doctypes_html_entities_and_broken_option_files_do_not_damage_a_book() {
    let (temp, db) = database();
    let path = temp.path().join("old.epub");
    package(
        &path,
        r#"<?xml version="1.0"?>
<!DOCTYPE package PUBLIC "+//ISBN 0-9673008-1-9//DTD OEB 1.2 Package//EN" "http://openebook.org/dtds/oeb-1.2/oebpkg12.dtd" [<!ENTITY own "x">]>
<package><metadata><dc-metadata><dc:Identifier/><dc:title>Les&nbsp;Mis&eacute;rables &own; &amp; more</dc:title></dc-metadata></metadata><manifest><item id="a" href="a&nbsp;b.html"/></manifest></package>"#,
        &[("META-INF/com.apple.ibooks.display-options.xml", b"")],
    );
    let book = add(&db, &path);
    assert_eq!(book.title, "Les\u{a0}Mis\u{e9}rables & more");
    db.open_book(&book.id).unwrap();
}
#[test]
fn author_ignores_translators_and_tools_and_lines_are_joined() {
    let (temp, db) = database();
    for (index, metadata, author) in [
        (
            0,
            r#"<dc:creator opf:role="aut">A
                Writer</dc:creator><dc:creator opf:role="trl">Tr</dc:creator><dc:creator opf:role="bkp">calibre</dc:creator>"#,
            "A Writer",
        ),
        (
            1,
            r##"<dc:creator id="c1">A</dc:creator><dc:creator id="c2">Tr</dc:creator><meta refines="#c1" property="role" scheme="marc:relators">aut</meta><meta refines="#c2" property="role">trl</meta>"##,
            "A",
        ),
        // Without a marked author nothing is dropped.
        (
            2,
            r#"<dc:creator>A</dc:creator><dc:creator opf:role="edt">B</dc:creator>"#,
            "A, B",
        ),
    ] {
        let path = temp.path().join(format!("{index}.epub"));
        epub(
            &path,
            &format!("<dc:title>A\n      long title</dc:title>{metadata}"),
            "",
            false,
            None,
        );
        let book = add(&db, &path);
        assert_eq!(book.title, "A long title");
        assert_eq!(book.author.as_deref(), Some(author));
    }
}
#[test]
fn covers_are_found_through_every_common_declaration() {
    let (temp, db) = database();
    let page: &[u8] = br#"<html><head><title>Cover</title></head><body><svg><image xlink:href="../img/a.png"/></svg></body></html>"#;
    let title: &[u8] = br#"<html><body><img src="../img/a.png"/><p>Title</p></body></html>"#;
    let image = r#"<item id="x" href="img/a.png" media-type="image/png"/>"#;
    let doc = r#"<item id="p" href="text/p.xhtml" media-type="application/xhtml+xml"/>"#;
    let spine = r#"<spine><itemref idref="p"/></spine>"#;
    for (label, metadata, manifest, rest, text, expected) in [
        (
            "meta holds a path",
            r#"<meta name="cover" content="img/a.png"/>"#,
            image.to_owned(),
            "",
            page,
            true,
        ),
        (
            "meta names the cover page",
            r#"<meta name="cover" content="p"/>"#,
            format!("{image}{doc}"),
            "",
            title,
            true,
        ),
        (
            "guide names the image",
            "",
            image.to_owned(),
            r#"<guide><reference type="cover" href="img/a.png"/></guide>"#,
            page,
            true,
        ),
        (
            "guide names the cover page",
            "",
            format!("{image}{doc}"),
            r##"<guide><reference type="Cover" href="text/p.xhtml#top"/></guide>"##,
            page,
            true,
        ),
        (
            "only the id says so",
            "",
            image.replace("\"x\"", "\"cover-image\""),
            "",
            page,
            true,
        ),
        (
            "first page is just an image",
            "",
            format!("{image}{doc}"),
            spine,
            page,
            true,
        ),
        (
            "a declared cover that does not decode",
            "",
            format!(
                r#"<item id="b" href="broken.jpg" media-type="image/jpeg" properties="cover-image"/>{}"#,
                image.replace("\"x\"", "\"my-cover\"")
            ),
            "",
            page,
            true,
        ),
        (
            "an ornament on the title page",
            "",
            format!("{image}{doc}"),
            spine,
            title,
            false,
        ),
        (
            "an unrelated image",
            "",
            image.replace("\"x\"", "\"discover\""),
            "",
            page,
            false,
        ),
    ] {
        let path = temp.path().join("cover.epub");
        package(
            &path,
            &format!(
                "<package><metadata><dc:title>{label}</dc:title>{metadata}</metadata><manifest>{manifest}</manifest>{rest}</package>"
            ),
            &[
                ("OPS/img/a.png", &png()),
                ("OPS/broken.jpg", b"broken"),
                ("OPS/text/p.xhtml", text),
            ],
        );
        assert_eq!(add(&db, &path).cover_path.is_some(), expected, "{label}");
    }
}
#[test]
fn books_imported_before_the_wider_cover_search_get_their_cover_once() {
    let (temp, db) = database();
    let path = temp.path().join("old.epub");
    package(
        &path,
        r#"<package><metadata/><manifest><item id="cover" href="a.png"/></manifest></package>"#,
        &[("OPS/a.png", &png())],
    );
    let book = add(&db, &path);
    fs::remove_file(book.cover_path.unwrap()).unwrap();
    let plain = temp.path().join("plain.epub");
    package(&plain, "<package><metadata/></package>", &[]);
    let plain = add(&db, &plain);
    db.with(|c| {
        c.execute_batch("UPDATE books SET cover_rel_path=NULL, meta_json='{\"series\":\"kept\"}'")
            .map_err(e_reader_lib::db::db_error)
    })
    .unwrap();
    let (sender, events) = mpsc::channel();
    let library = Library::start(db, move |event| sender.send(event).unwrap());
    let scanned = |l: &Library| {
        l.db.with(|c| {
            c.query_row(
                "SELECT count(*) FROM books WHERE json_extract(meta_json,'$.coverScan')=1 AND json_extract(meta_json,'$.series')='kept'",
                [],
                |r| r.get::<_, i64>(0),
            )
            .map_err(e_reader_lib::db::db_error)
        })
        .unwrap()
    };
    let deadline = std::time::Instant::now() + Duration::from_secs(20);
    while scanned(&library) < 2 && std::time::Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(scanned(&library), 2);
    assert!(Path::new(&library.db.get(&book.id).unwrap().cover_path.unwrap()).is_file());
    assert!(library.db.get(&plain.id).unwrap().cover_path.is_none());
    // One report for the cover that was found; `iter` ends when the upkeep is over.
    drop(library);
    assert!(matches!(
        events.iter().collect::<Vec<_>>().as_slice(),
        [ImportEvent::LibraryChanged]
    ));
}

/// Bytes as compressed data has them.
fn noise(len: usize) -> Vec<u8> {
    let mut state = 0x9e37_79b9_7f4a_7c15_u64;
    std::iter::repeat_with(|| {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        (state >> 32) as u8
    })
    .take(len)
    .collect()
}
fn try_import(db: &Database, path: &Path) -> Result<ImportOutcome, ErrorCode> {
    import::pipeline::item(db, &mut Journal::load(db).unwrap(), path)
        .map(|(outcome, _)| outcome)
        .map_err(|e| e.code)
}
#[test]
fn binary_files_named_txt_are_refused_and_leave_nothing_behind() {
    let (temp, db) = database();
    let image = |format| {
        let mut bytes = Cursor::new(Vec::new());
        image::RgbImage::from_fn(300, 200, |x, y| {
            image::Rgb([x as u8, y as u8, (x * y) as u8])
        })
        .write_to(&mut bytes, format)
        .unwrap();
        bytes.into_inner()
    };
    let archive = temp.path().join("archive.epub");
    epub(&archive, "", "", true, None);
    let program = fs::read(std::env::current_exe().unwrap()).unwrap();
    for (name, bytes) in [
        ("png", image(image::ImageFormat::Png)),
        ("jpeg", image(image::ImageFormat::Jpeg)),
        ("archive", fs::read(&archive).unwrap()),
        ("program", program[..program.len().min(4 << 20)].to_vec()),
        ("compressed", noise(300_000)),
        ("empty download", vec![0; 5000]),
    ] {
        let path = temp.path().join(format!("{name}.txt"));
        fs::write(&path, &bytes).unwrap();
        assert_eq!(
            try_import(&db, &path),
            Err(ErrorCode::TxtDecodeFailed),
            "{name}"
        );
        assert!(fs::read(&path).unwrap() == bytes);
    }
    assert!(db.list().unwrap().is_empty());
    assert_eq!(fs::read_dir(db.library_dir()).unwrap().count(), 0);
    // The job reports the file and goes on with the next one.
    let text = temp.path().join("text.txt");
    fs::write(&text, "A story.").unwrap();
    let paths = [temp.path().join("png.txt"), text].map(|p| p.to_string_lossy().into_owned());
    let events = job(&db, paths.to_vec());
    let ImportEvent::Done(done) = events.last().unwrap() else {
        panic!("no summary")
    };
    assert_eq!((done.added, done.failed.len()), (1, 1));
    assert_eq!(done.failed[0].error.code, ErrorCode::TxtDecodeFailed);
}
#[test]
fn every_text_that_can_be_opened_is_still_added() {
    let (temp, db) = database();
    let text = "他推开旧屋的门，慢慢走进去。\nThe house was empty.\n".repeat(300);
    let utf16 = |unit: fn(u16) -> [u8; 2]| text.encode_utf16().flat_map(unit).collect::<Vec<u8>>();
    let mut stray = text.clone().into_bytes();
    stray.insert(100, 0);
    let mut unfinished = text.clone().into_bytes();
    unfinished.resize(unfinished.len() * 3, 0);
    let mut marked = vec![0xff, 0xfe];
    marked.extend(utf16(u16::to_le_bytes));
    let gb = encoding_rs::GB18030.encode(&text).0.into_owned();
    let mut gb_stray = gb.clone();
    gb_stray.push(0);
    for (name, bytes) in [
        ("plain", text.clone().into_bytes()),
        ("one NUL", stray),
        ("NULs at the end", unfinished),
        ("UTF-16 with a mark", marked.clone()),
        (
            "UTF-16 cut in a character",
            marked[..marked.len() - 1].to_vec(),
        ),
        ("UTF-16 LE", utf16(u16::to_le_bytes)),
        ("UTF-16 BE", utf16(u16::to_be_bytes)),
        ("UTF-8 cut in a character", text.as_bytes()[..100].to_vec()),
        ("GB18030", gb),
        ("GB18030 and a NUL", gb_stray),
        ("a letter", b"a".to_vec()),
    ] {
        let path = temp.path().join(format!("{name}.txt"));
        fs::write(&path, &bytes).unwrap();
        assert_eq!(try_import(&db, &path), Ok(ImportOutcome::Added), "{name}");
        assert!(e_reader_lib::txt::decode::detect(&bytes).is_some());
    }
}
#[test]
fn a_known_book_is_restored_even_if_only_a_chosen_encoding_can_read_it() {
    let (temp, db) = database();
    let path = temp.path().join("records.txt");
    let bytes = "name\0\0\0\0".repeat(200).into_bytes();
    fs::write(&path, &bytes).unwrap();
    assert_eq!(try_import(&db, &path), Err(ErrorCode::TxtDecodeFailed));
    // As version 1 has added it.
    let id = blake3::hash(&bytes).to_hex()[..32].to_owned();
    db.insert(&e_reader_lib::db::NewBook {
        id: id.clone(),
        format: "txt".into(),
        title: "Records".into(),
        author: None,
        language: None,
        file_name: "records.txt".into(),
        file_size: bytes.len() as u64,
        cover: false,
        metadata: serde_json::json!({}),
    })
    .unwrap();
    assert!(db.get(&id).unwrap().file_missing);
    assert_eq!(try_import(&db, &path), Ok(ImportOutcome::Duplicate));
    assert!(!db.get(&id).unwrap().file_missing);
}
#[test]
#[ignore = "performance benchmark; run with --ignored --nocapture"]
fn benchmark_import_50mb() {
    let (temp, db) = database();
    let mut text = "他推开旧屋的门，慢慢走进去。\n"
        .repeat(1_250_000)
        .into_bytes();
    let clean = text.clone();
    text[20] = b'\n';
    text.push(0);
    for (name, bytes) in [
        ("text", clean),
        ("text with a NUL", text),
        ("binary", noise(50 << 20)),
    ] {
        let path = temp.path().join(format!("{name}.txt"));
        fs::write(&path, &bytes).unwrap();
        let start = std::time::Instant::now();
        let result = try_import(&db, &path);
        let import = start.elapsed();
        let start = std::time::Instant::now();
        let found = e_reader_lib::txt::decode::detect(&bytes);
        println!(
            "{name}: {} bytes, import {import:?} {result:?}, judged in {:?} {found:?}",
            bytes.len(),
            start.elapsed()
        );
    }
}
