use e_reader_lib::{
    contract::*,
    db::{Database, NewBook},
    profile::Profile,
    txt::{decode, html, paragraphs, split},
};
use serde_json::json;
use std::fs;
const ID: &str = "0123456789abcdef0123456789abcdef";
fn database(text: &str) -> (tempfile::TempDir, Database) {
    let temp = tempfile::tempdir().unwrap();
    let p = Profile::resolve(Some(temp.path().join("profile").into_os_string()), || {
        panic!("real profile")
    })
    .unwrap();
    let library = p.default_library(|| panic!("Documents")).unwrap();
    fs::create_dir_all(&library).unwrap();
    fs::write(library.join(format!("{ID}.txt")), text).unwrap();
    let db = Database::open(p, library);
    db.insert(&NewBook {
        id: ID.into(),
        format: "txt".into(),
        title: "TXT".into(),
        author: None,
        language: None,
        file_name: "fixture.txt".into(),
        file_size: text.len() as u64,
        cover: false,
        metadata: json!({}),
    })
    .unwrap();
    (temp, db)
}
fn settings() -> TxtSettings {
    serde_json::from_str::<Settings>(include_str!("../../contract/settings.defaults.json"))
        .unwrap()
        .txt
}
fn loc(progress: f64) -> serde_json::Value {
    json!({"sectionIndex":0,"cfi":null,"charOffset":0,"globalCharOffset":0,"progress":progress,"snippet":"中文😀"})
}
#[test]
fn utf8_and_ascii() {
    for s in ["中文😀", "ASCII\r\nnext\nlast"] {
        let (v, e) = decode::decode(s.as_bytes(), TxtEncoding::Auto, ID).unwrap();
        assert_eq!(v, s);
        assert_eq!(e, TxtEncoding::Utf8);
    }
}
#[test]
fn unicode_boms() {
    for (encoding, bom) in [
        (TxtEncoding::Utf8, vec![0xef, 0xbb, 0xbf]),
        (TxtEncoding::Utf16Le, vec![0xff, 0xfe]),
        (TxtEncoding::Utf16Be, vec![0xfe, 0xff]),
    ] {
        let s = "中文😀\r\n混合\n";
        let mut bytes = bom;
        if encoding == TxtEncoding::Utf8 {
            bytes.extend(s.as_bytes());
        } else {
            for u in s.encode_utf16() {
                bytes.extend(if encoding == TxtEncoding::Utf16Le {
                    u.to_le_bytes()
                } else {
                    u.to_be_bytes()
                });
            }
        }
        let (text, e) = decode::decode(&bytes, TxtEncoding::Auto, ID).unwrap();
        assert_eq!(text, s);
        assert_eq!(e, encoding);
    }
}
#[test]
fn chinese_legacy_detection() {
    let source = include_str!("../../tests/fixtures/xiyouji-ch1-5-utf8.txt");
    for enc in [TxtEncoding::Gb18030, TxtEncoding::Big5] {
        let (bytes, _, _) = decode::encoding(enc).encode(source);
        let (expected, _) = decode::encoding(enc).decode_without_bom_handling(&bytes);
        let (text, e) = decode::decode(&bytes, TxtEncoding::Auto, ID).unwrap();
        assert_eq!(e, enc);
        assert_eq!(text, expected);
    }
}
#[test]
fn gbk_fixture() {
    let (_, e) = decode::decode(
        include_bytes!("../../tests/fixtures/xiyouji-ch1-5-gbk.txt"),
        TxtEncoding::Auto,
        ID,
    )
    .unwrap();
    assert_eq!(e, TxtEncoding::Gb18030);
}
#[test]
fn gb18030_four_byte() {
    let s = "中文𠀀😀";
    let (b, _, bad) = encoding_rs::GB18030.encode(s);
    assert!(!bad);
    assert_eq!(decode::decode(&b, TxtEncoding::Gb18030, ID).unwrap().0, s);
}
#[test]
fn forced_legacy_encodings() {
    for (enc, s) in [
        (TxtEncoding::ShiftJis, "日本語の物語"),
        (TxtEncoding::EucKr, "한국어 이야기"),
        (TxtEncoding::Windows1252, "café €"),
    ] {
        let (b, _, bad) = decode::encoding(enc).encode(s);
        assert!(!bad);
        assert_eq!(decode::decode(&b, enc, ID).unwrap().0, s);
    }
}
#[test]
fn windows1252_detection() {
    let source = "The café’s menu costs €5. A naïve résumé. ".repeat(20);
    let (b, _, _) = encoding_rs::WINDOWS_1252.encode(&source);
    assert_eq!(
        decode::decode(&b, TxtEncoding::Auto, ID).unwrap().1,
        TxtEncoding::Windows1252
    );
}
#[test]
fn truncated_and_forced_bom() {
    assert_eq!(
        decode::decode(&[0xef, 0xbb, 0xbf, 0xe4, 0xb8], TxtEncoding::Auto, ID)
            .unwrap()
            .0,
        "�"
    );
    assert!(
        decode::decode(&[0xff, 0xfe, 0x41], TxtEncoding::Auto, ID)
            .unwrap()
            .0
            .contains('�')
    );
    assert_eq!(
        decode::decode(&[0xef, 0xbb, 0xbf, 0x41], TxtEncoding::Windows1252, ID)
            .unwrap()
            .0,
        "ï»¿A"
    );
}
#[test]
fn binary_and_bomless_utf16() {
    assert_eq!(
        decode::decode(b"binary\0data", TxtEncoding::Auto, ID)
            .unwrap_err()
            .code,
        ErrorCode::TxtDecodeFailed
    );
    assert_eq!(
        decode::decode(b"a\0b\0c\0", TxtEncoding::Auto, ID)
            .unwrap()
            .0,
        "abc"
    );
}
#[test]
fn headings_and_preface_utf16_offsets() {
    let text = "前言😀\r\n第一回 開始\r\n正文\n第１２章 全形\n内容\nChapter XII\nLatin\n楔子\n終";
    let sections = split::split(text, &settings().chapter_regex, 40, 10000).unwrap();
    assert_eq!(sections.len(), 5);
    assert_eq!(sections[0].title, "Preface");
    assert_eq!(sections[1].start_char, 6);
    let mut offset = 0;
    for s in sections {
        assert_eq!(s.start_char, offset);
        offset += s.chars;
    }
    assert_eq!(offset, text.encode_utf16().count() as u64);
}
#[test]
fn long_heading_rejected_and_fallback() {
    let s = format!("Chapter I {}\nbody", "x".repeat(60));
    let parts = split::split(&s, &settings().chapter_regex, 40, 20).unwrap();
    assert!(parts.iter().all(|s| s.title.starts_with("Part")));
    assert_eq!(
        parts.iter().map(|s| s.chars).sum::<u64>(),
        s.encode_utf16().count() as u64
    );
}
#[test]
fn invalid_regex_and_fancy_lookahead() {
    assert_eq!(
        split::regex("[", 40).unwrap_err().code,
        ErrorCode::TxtRegexInvalid
    );
    assert!(split::regex("x", 3).is_err());
    let parts = split::split(
        "Chapter I\nbody\nChapter I\nmore",
        r"^Chapter (?=I)I$",
        40,
        10000,
    )
    .unwrap();
    assert_eq!(parts[0].title, "Chapter I");
}
#[test]
fn paragraph_modes_and_cjk_join_regression() {
    let cjk = "　這是一段很長的中文文字用來測試自動換行與段落辨識\n這是另一段很長的中文文字用來測試自動換行與段落辨識\n最後一行。";
    let joined = paragraphs::paragraphs(cjk, TxtParagraphMode::Auto);
    assert_eq!(joined.len(), 1);
    assert!(!joined[0].contains(' '));
    let latin = "  This is a hard wrapped English source with several\nlines of roughly similar lengths and no terminating\npunctuation until the final line.";
    assert_eq!(
        paragraphs::paragraphs(latin, TxtParagraphMode::Auto).len(),
        1
    );
    assert!(paragraphs::paragraphs(latin, TxtParagraphMode::Auto)[0].contains("several lines"));
    assert_eq!(
        paragraphs::paragraphs(latin, TxtParagraphMode::Line).len(),
        3
    );
    assert_eq!(
        paragraphs::paragraphs("one\ntwo", TxtParagraphMode::Blank),
        vec!["one two"]
    );
    assert_eq!(
        paragraphs::paragraphs("one\n\n\n\n\ntwo", TxtParagraphMode::Line),
        vec!["one", "", "", "two"]
    );
}
#[test]
fn html_escapes_untrusted_text() {
    let html = html::render("<script>", "<&>\"'", "en", TxtParagraphMode::Line);
    assert!(!html.contains("<script>"));
    assert!(html.contains("&lt;&amp;&gt;&quot;&#39;"));
    assert!(html.contains("<meta charset=\"utf-8\">"));
}
#[test]
fn prepare_cache_prefs_metadata_and_readonly_preview() {
    let text = "前言😀\n第一回 起點\n這是書中的故事。\n第二回\n完";
    let (_t, db) = database(text);
    let st = settings();
    let count_before = db
        .with(|c| {
            Ok(c.query_row("SELECT count(*) FROM book_prefs", [], |r| {
                r.get::<_, i64>(0)
            })
            .unwrap())
        })
        .unwrap();
    let preview = db.txt_preview_split(ID, &st.chapter_regex, 40).unwrap();
    assert_eq!(preview.count, 2);
    assert_eq!(
        db.with(|c| Ok(c
            .query_row("SELECT count(*) FROM book_prefs", [], |r| r
                .get::<_, i64>(0))
            .unwrap()))
            .unwrap(),
        count_before
    );
    let m = db.txt_prepare(ID, &st).unwrap();
    assert_eq!(m.lang, "zh-Hant");
    assert_eq!(m.sections.len(), 3);
    assert_eq!(m.total_chars, text.encode_utf16().count() as u64);
    let b = db.get(ID).unwrap();
    assert_eq!(b.total_chars, Some(m.total_chars));
    assert_eq!(b.language, Some("zh-Hant".into()));
    assert_eq!(
        db.txt_prefs(ID).unwrap().detected_encoding,
        Some(TxtEncoding::Utf8)
    );
    let path = &m.sections[0].path;
    let time = fs::metadata(path).unwrap().modified().unwrap();
    assert_eq!(db.txt_prepare(ID, &st).unwrap(), m);
    assert_eq!(fs::metadata(path).unwrap().modified().unwrap(), time);
    fs::remove_file(path).unwrap();
    db.txt_prepare(ID, &st).unwrap();
    assert!(std::path::Path::new(path).exists());
    db.txt_prefs_set(ID, json!({"paragraphMode":"blank","headingMaxChars":20}))
        .unwrap();
    let changed = db.txt_prepare(ID, &st).unwrap();
    assert_ne!(changed.sections[0].path, m.sections[0].path);
    let p = db.txt_prefs_set(ID, json!({"paragraphMode":null})).unwrap();
    assert_eq!(p.paragraph_mode, None);
    assert_eq!(p.heading_max_chars, Some(20));
    assert!(
        db.txt_prefs_set(ID, json!({"headingMaxChars":101}))
            .is_err()
    );
    assert!(
        db.txt_prefs_set(ID, json!({"detectedEncoding":"utf-8"}))
            .is_err()
    );
    assert!(db.txt_prefs_set(ID, json!({"chapterRegex":"["})).is_err());
    fs::remove_file(db.get(ID).unwrap().file_path).unwrap();
    assert_eq!(
        db.txt_prepare(ID, &st).unwrap_err().code,
        ErrorCode::BookFileMissing
    );
}
#[test]
fn bookmarks_crud_validation_and_sorting() {
    let (_t, db) = database("book");
    assert!(db.bookmarks_list(ID).unwrap().is_empty());
    let later = db.bookmark_add(ID, loc(0.9), None, None).unwrap();
    let first = db
        .bookmark_add(ID, loc(0.1), Some("Chapter".into()), Some("😀".repeat(60)))
        .unwrap();
    assert_ne!(first.id, later.id);
    assert_eq!(db.bookmarks_list(ID).unwrap()[0], first);
    assert!(
        db.bookmark_add(ID, loc(0.1), None, Some("😀".repeat(61)))
            .is_err()
    );
    let mut bad = loc(0.1);
    bad.as_object_mut().unwrap().remove("cfi");
    assert!(db.bookmark_add(ID, bad, None, None).is_err());
    assert!(db.bookmark_add(ID, loc(1.1), None, None).is_err());
    assert!(db.position_get(ID).unwrap().is_none());
    assert_eq!(db.get(ID).unwrap().progress, 0.0);
    db.bookmark_remove(&first.id).unwrap();
    assert_eq!(
        db.bookmark_remove(&first.id).unwrap_err().code,
        ErrorCode::BookmarkNotFound
    );
    for id in ["0", "-1", "01", "x", "9223372036854775808"] {
        assert_eq!(
            db.bookmark_remove(id).unwrap_err().code,
            ErrorCode::InvalidArgument
        );
    }
    db.remove(&[ID.into()]).unwrap();
    assert_eq!(
        db.bookmarks_list(ID).unwrap_err().code,
        ErrorCode::BookNotFound
    );
}
#[test]
fn preview_first_twenty_and_language_guess() {
    let text = (0..30)
        .map(|i| format!("Chapter {i}\nbody\n"))
        .collect::<String>();
    let (_t, db) = database(&text);
    let p = db.txt_preview_split(ID, "^Chapter .*", 40).unwrap();
    assert_eq!(p.count, 30);
    assert_eq!(p.first20.len(), 20);
    assert_eq!(
        e_reader_lib::txt::cache::language("这是中国书本"),
        "zh-Hans"
    );
}
#[test]
#[ignore = "release performance benchmark; run with --release --ignored --nocapture"]
fn benchmark_txt_prepare_10mb() {
    let unit = "這是一段很長的中文文字用來測試自動換行與段落辨識\n這是另一段很長的中文文字用來測試自動換行與段落辨識\n最後一行。\n\n";
    let chapter = format!("第十回 測試章節\n{}", unit.repeat(500));
    let (encoded, _, _) = encoding_rs::GB18030.encode(&chapter);
    let bytes = encoded.repeat(10_000_000 / encoded.len() + 1);
    let (_t, db) = database("placeholder");
    fs::write(db.library_dir().join(format!("{ID}.txt")), &bytes).unwrap();
    db.with(|c| {
        c.execute(
            "UPDATE books SET file_size=?1 WHERE id=?2",
            rusqlite::params![bytes.len() as i64, ID],
        )
        .unwrap();
        Ok(())
    })
    .unwrap();
    let start = std::time::Instant::now();
    let manifest = db.txt_prepare(ID, &settings()).unwrap();
    let elapsed = start.elapsed();
    println!(
        "TXT prepare cold cache: {} bytes, {} sections, {:.2} ms",
        bytes.len(),
        manifest.sections.len(),
        elapsed.as_secs_f64() * 1000.0
    );
    assert!(
        elapsed.as_millis() < 400,
        "10 MB preparation exceeded 400 ms: {elapsed:?}"
    );
}
#[test]
fn cr_line_endings_and_whitespace_preface() {
    let text = "　 \r第一回 開始\r正文\r第二回 後續\r內容";
    let parts = split::split(text, &settings().chapter_regex, 40, 10000).unwrap();
    assert_eq!(parts.len(), 2);
    assert_eq!(parts[0].start_char, 0);
    assert_eq!(
        parts.iter().map(|s| s.chars).sum::<u64>(),
        text.encode_utf16().count() as u64
    );
    assert_eq!(
        paragraphs::paragraphs("one\rtwo\r\rthree", TxtParagraphMode::Blank),
        vec!["one two", "", "three"]
    );
}
#[test]
fn auto_does_not_join_irregular_widths() {
    let text = format!(
        "{}\n{}\n{}",
        "a".repeat(25),
        "b".repeat(70),
        "c".repeat(120)
    );
    assert_eq!(
        paragraphs::paragraphs(&text, TxtParagraphMode::Auto).len(),
        3
    );
}
#[test]
fn detection_after_long_ascii_preamble_and_supplementary_chinese() {
    let source = format!(
        "{}{}𠀀",
        "ASCII header ".repeat(10000),
        include_str!("../../tests/fixtures/xiyouji-ch1-5-utf8.txt")
    );
    let (bytes, _, bad) = encoding_rs::GB18030.encode(&source);
    assert!(!bad);
    let (decoded, enc) = decode::decode(&bytes, TxtEncoding::Auto, ID).unwrap();
    assert_eq!(enc, TxtEncoding::Gb18030);
    assert_eq!(decoded, source);
}

// Saved places when a text is prepared differently.
const NOVEL: &str = "　　二愣子睁大着双眼，直直望着茅草和烂泥糊成的黑屋顶，身上盖着的旧棉被，已呈深黄色。\n　　在他身边紧挨着的另一人，是二哥韩铸，酣睡的十分香甜。\n";
fn novel(chapters: usize) -> String {
    (1..=chapters)
        .map(|i| {
            let lines: String = (0..60)
                .map(|n| format!("　　第{i}天，记号{i}之{n}。\n{NOVEL}"))
                .collect();
            format!("〈{i}〉 起点\n{lines}")
        })
        .collect()
}
const CHAPTERS: &str = "^〈[0-9]+〉.*$";
fn page(manifest: &TxtManifest, section: usize) -> String {
    let html = fs::read_to_string(&manifest.sections[section].path).unwrap();
    let body = &html[html.find("<body>").unwrap()..];
    let mut out = String::new();
    let mut tag = false;
    for c in body.chars() {
        match c {
            '<' => tag = true,
            '>' => tag = false,
            c if !tag => out.push(c),
            _ => {}
        }
    }
    out
}
fn units(s: &str) -> u64 {
    s.encode_utf16().count() as u64
}
/// The locator the reader makes for the page that shows `needle` at its top.
fn place(manifest: &TxtManifest, needle: &str) -> serde_json::Value {
    let (index, page, at) = (0..manifest.sections.len())
        .find_map(|i| {
            let page = page(manifest, i);
            page.find(needle).map(|at| (i, page.clone(), at))
        })
        .unwrap();
    let section = &manifest.sections[index];
    let offset = units(&page[..at]);
    let within = offset as f64 / units(&page) as f64;
    json!({"sectionIndex":index,"cfi":null,"charOffset":offset,
        "globalCharOffset":section.start_char + offset.min(section.chars),
        "progress":(section.start_char as f64 + within * section.chars as f64) / manifest.total_chars as f64,
        "snippet":page[at..].chars().take(32).collect::<String>()})
}
fn shows(manifest: &TxtManifest, locator: &Locator, needle: &str) {
    let expected: Locator = serde_json::from_value(place(manifest, needle)).unwrap();
    assert_eq!(
        (
            locator.section_index,
            locator.char_offset,
            locator.global_char_offset
        ),
        (
            expected.section_index,
            expected.char_offset,
            expected.global_char_offset
        )
    );
    assert!((locator.progress - expected.progress).abs() < 1e-9);
    assert!(locator.snippet.starts_with(needle), "{}", locator.snippet);
}
#[test]
fn position_and_bookmarks_follow_the_text_when_it_is_split_again() {
    let (_t, db) = database(&novel(40));
    let mut st = settings();
    let parts = db.txt_prepare(ID, &st).unwrap();
    assert_eq!(parts.sections[1].title, "Part 2");
    let (reading, marked) = ("第31天，记号31之7。", "第9天，记号9之59。");
    db.position_save(ID, place(&parts, reading), true).unwrap();
    db.bookmark_add(
        ID,
        place(&parts, marked),
        Some("Part 5".into()),
        Some(marked.into()),
    )
    .unwrap();
    db.bookmark_add(ID, place(&parts, reading), None, None)
        .unwrap();

    st.chapter_regex = CHAPTERS.into();
    let chapters = db.txt_prepare(ID, &st).unwrap();
    assert_eq!(chapters.sections.len(), 40);
    let position = db.position_get(ID).unwrap().unwrap();
    assert_eq!(position.section_index, 30);
    shows(&chapters, &position, reading);
    assert_eq!(db.get(ID).unwrap().progress, position.progress);
    let marks = db.bookmarks_list(ID).unwrap();
    shows(&chapters, &marks[0].locator, marked);
    assert_eq!(marks[0].chapter_title.as_deref(), Some("〈9〉 起点"));
    assert_eq!(marks[0].snippet.as_deref(), Some(marked));
    assert_eq!(marks[1].chapter_title, None);
    // Nothing moves when the pages stay the same, and the way back is exact too.
    db.txt_prepare(ID, &st).unwrap();
    assert_eq!(db.position_get(ID).unwrap().unwrap(), position);
    st.chapter_regex = settings().chapter_regex;
    let again = db.txt_prepare(ID, &st).unwrap();
    assert_eq!(again, parts);
    shows(&again, &db.position_get(ID).unwrap().unwrap(), reading);
}
#[test]
fn places_from_the_first_generator_are_carried_over() {
    // Version 1 left no record of what its places belong to.
    let text = novel(40);
    let (_t, db) = database(&text);
    let st = TxtSettings {
        chapter_regex: CHAPTERS.into(),
        ..settings()
    };
    let reading = "第31天，记号31之7。";
    let source = units(&text[..text.find(reading).unwrap()]);
    // Its pages lacked about two indent characters and one line end per line, so in a long
    // section the place is thousands of characters away from the same offset in the text.
    let lines = text[..text.find(reading).unwrap()].lines().count() as u64;
    let shown = source - lines * 3;
    assert!(source - shown > 5000);
    db.position_save(ID, json!({"sectionIndex":0,"cfi":null,"charOffset":shown,"globalCharOffset":shown,"progress":0.7,"snippet":reading}), true)
        .unwrap();
    let chapters = db.txt_prepare(ID, &st).unwrap();
    shows(&chapters, &db.position_get(ID).unwrap().unwrap(), reading);
}
/// Regularly wrapped lines without an end of a sentence, 40 characters each. Some start alike.
fn wrapped(same: &[usize]) -> Vec<String> {
    (1..=2200)
        .map(|n| {
            let start = if same.contains(&n) {
                "the same words begin more than one line".to_owned()
            } else {
                format!("line {n:04} goes on and on without any stop")
            };
            format!("{start:x<40}")[..40].to_owned()
        })
        .collect()
}
fn between_chapters(lines: &[String]) -> String {
    format!("Chapter 1\n{}\nChapter 2\nend\n", lines.join("\n"))
}
/// What the reader saved at a character of the only long section of a page.
fn saved(text: &str, page: &str, at: usize) -> serde_json::Value {
    let chars = text.find("Chapter 2").unwrap();
    json!({"sectionIndex":0,"cfi":null,"charOffset":at,"globalCharOffset":at,
        "progress":chars as f64 * (at as f64 / page.len() as f64) / text.len() as f64,
        "snippet":page[at..at + 32].trim()})
}
/// The line at the top of a place, counted from 1.
fn line_at(manifest: &TxtManifest, locator: &Locator, lines: &[String]) -> usize {
    let page = page(manifest, locator.section_index as usize);
    let ink = |s: &str| s.chars().filter(|c| !c.is_whitespace()).count();
    let mut before = ink(&page[..locator.char_offset as usize]) - ink("Chapter 1");
    let mut line = 0;
    while before > 0 {
        before -= ink(&lines[line]);
        line += 1;
    }
    line + 1
}
#[test]
fn places_from_line_mode_do_not_move_to_an_earlier_line_that_starts_alike() {
    let lines = wrapped(&[2001, 2051]);
    let text = between_chapters(&lines);
    let page = format!("Chapter 1{}", lines.concat());
    let place = saved(&text, &page, 9 + 2050 * 40);
    // The mode may have been changed after the last opening with version 1.
    for now in ["line", "auto", "blank"] {
        let (_t, db) = database(&text);
        db.bookmark_add(ID, place.clone(), None, None).unwrap();
        db.txt_prefs_set(ID, json!({"paragraphMode":now})).unwrap();
        let manifest = db.txt_prepare(ID, &settings()).unwrap();
        let mark = &db.bookmarks_list(ID).unwrap()[0].locator;
        assert_eq!(line_at(&manifest, mark, &lines), 2051, "{now}");
    }
}
#[test]
fn places_from_joined_lines_do_not_move_to_another_line_that_starts_alike() {
    let lines = wrapped(&[2001, 2050]);
    let text = between_chapters(&lines);
    let page = format!("Chapter 1{}", lines.join(" "));
    let place = saved(&text, &page, 9 + 2000 * 41);
    for now in ["line", "auto", "blank"] {
        let (_t, db) = database(&text);
        db.position_save(ID, place.clone(), true).unwrap();
        db.txt_prefs_set(ID, json!({"paragraphMode":now})).unwrap();
        let manifest = db.txt_prepare(ID, &settings()).unwrap();
        let at = db.position_get(ID).unwrap().unwrap();
        assert_eq!(line_at(&manifest, &at, &lines), 2001, "{now}");
    }
}
#[test]
fn places_in_a_part_without_a_heading_stay_at_their_line() {
    let lines = wrapped(&[891, 901]);
    let text = lines.join("\n");
    // Version 1 cut a text without blank lines every 20,000 characters, also inside a line, and
    // its pages began with a title that the text does not have.
    let (start, chars) = (20_000, 20_000);
    let shown = |to: usize| text[start..to].replace('\n', "").len();
    let (at, length) = (6 + shown(900 * 41), 6 + shown(start + chars));
    let place = json!({"sectionIndex":1,"cfi":null,"charOffset":at,"globalCharOffset":start + at,
        "progress":(start as f64 + chars as f64 * (at as f64 / length as f64)) / text.len() as f64,
        "snippet":lines[900][..32].trim()});
    let (_t, db) = database(&text);
    db.position_save(ID, place, true).unwrap();
    db.txt_prefs_set(ID, json!({"paragraphMode":"line"}))
        .unwrap();
    let manifest = db.txt_prepare(ID, &settings()).unwrap();
    let at = db.position_get(ID).unwrap().unwrap();
    let section = &manifest.sections[at.section_index as usize];
    let page = page(&manifest, at.section_index as usize);
    let above = &page[section.title.len()..at.char_offset as usize];
    let before = text[..section.start_char as usize].replace('\n', "");
    assert_eq!((before.len() + above.len()) / 40 + 1, 901);
}
#[test]
fn places_stay_at_their_line_through_every_paragraph_mode() {
    let marks: Vec<usize> = (1..44).map(|n| n * 50 + 1).collect();
    let lines = wrapped(&marks);
    let text = between_chapters(&lines);
    let (_t, db) = database(&text);
    let mut st = settings();
    let read_in = |mode: &str, encoding: &str, st: &TxtSettings| {
        db.txt_prefs_set(ID, json!({"paragraphMode":mode,"encoding":encoding}))
            .unwrap();
        db.txt_prepare(ID, st).unwrap()
    };
    read_in("line", "auto", &st);
    let page = format!("Chapter 1{}", lines.concat());
    for line in &marks {
        db.bookmark_add(ID, saved(&text, &page, 9 + (line - 1) * 40), None, None)
            .unwrap();
    }
    let check = |manifest: &TxtManifest, what: &str| {
        let found: Vec<usize> = db
            .bookmarks_list(ID)
            .unwrap()
            .iter()
            .map(|b| line_at(manifest, &b.locator, &lines))
            .collect();
        assert_eq!(found, marks, "{what}");
    };
    for mode in ["auto", "line", "blank", "line", "auto"] {
        check(&read_in(mode, "auto", &st), mode);
    }
    // Another encoding, other rules meanwhile, and back.
    read_in("auto", "utf-16le", &st);
    st.chapter_regex = "^Chapter [0-9]$".into();
    check(&read_in("line", "auto", &st), "after another encoding");
}
/// Where version 1 cut a text without headings: at the blank line before a paragraph.
fn first_generator_parts(text: &str, chunk: u64) -> Vec<u64> {
    let (mut starts, mut count, mut at) = (vec![0], 0, 0);
    for (byte, c) in text.char_indices() {
        if count >= chunk && (text[byte..].starts_with("\n\n") || count >= chunk * 2) {
            starts.push(at);
            count = 0;
        }
        count += c.len_utf16() as u64;
        at += c.len_utf16() as u64;
    }
    starts
}
fn read_mark(start: u64) -> String {
    format!("t:utf-8@{start}")
}
fn read_sections(db: &Database, manifest: &TxtManifest) -> Vec<usize> {
    let keys = db.chapters_read_get(ID).unwrap().chapter_keys;
    let read = |s: &TxtSection| !s.continued && keys.contains(&read_mark(s.start_char));
    (0..manifest.sections.len())
        .filter(|i| read(&manifest.sections[*i]))
        .collect()
}
/// Each mark gets its own time, as in the app.
fn mark_read(db: &Database, key: &str) {
    db.chapter_mark_read(ID, key).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(3));
}
#[test]
fn read_marks_from_the_first_generator_are_carried_over() {
    let text: String = (0..1200)
        .map(|i| {
            format!(
                "Paragraph {i} of a story without chapters. {}\n\n",
                "It goes on. ".repeat(6)
            )
        })
        .collect();
    let (_t, db) = database(&text);
    let old = first_generator_parts(&text, settings().fallback_chunk_chars.into());
    assert!(old.len() > 6);
    for part in [0, 1, 2, 5] {
        mark_read(&db, &read_mark(old[part]));
    }
    // Marks in another form or encoding, and one past the end, are left alone.
    for key in ["t:3", "t:gb18030@7", "t:utf-8@x", "t:utf-8@99999999"] {
        mark_read(&db, key);
    }
    let parts = db.txt_prepare(ID, &settings()).unwrap();
    assert_eq!(parts.sections.len(), old.len());
    assert!(
        parts.sections[1..]
            .iter()
            .all(|s| !old.contains(&s.start_char))
    );
    assert_eq!(read_sections(&db, &parts), [0, 1, 2, 5]);
    assert_eq!(db.chapters_read_get(ID).unwrap().chapter_keys.len(), 8 + 3);
}
#[test]
fn read_marks_follow_new_rules_and_come_back_unchanged() {
    let (_t, db) = database(&novel(40));
    let parts = db.txt_prepare(ID, &settings()).unwrap();
    let start = parts.sections[4].start_char;
    mark_read(&db, &read_mark(start));
    let chapters = TxtSettings {
        chapter_regex: CHAPTERS.into(),
        ..settings()
    };
    let split = db.txt_prepare(ID, &chapters).unwrap();
    let holds = |s: &TxtSection| s.start_char <= start && start < s.start_char + s.chars;
    let chapter = split.sections.iter().position(holds).unwrap();
    assert!(split.sections[chapter].start_char < start);
    assert_eq!(read_sections(&db, &split), [chapter]);
    // The chapter starts in part 4, which was not read.
    for _ in 0..2 {
        let again = db.txt_prepare(ID, &settings()).unwrap();
        assert_eq!(read_sections(&db, &again), [4]);
        let again = db.txt_prepare(ID, &chapters).unwrap();
        assert_eq!(read_sections(&db, &again), [chapter]);
    }
    // A chapter too long for one page has one entry in Contents, at its first page.
    let volumes = TxtSettings {
        chapter_regex: "^〈(1|2)〉.*$".into(),
        fallback_chunk_chars: 1000,
        ..settings()
    };
    let long = db.txt_prepare(ID, &volumes).unwrap();
    assert!(long.sections[2].continued);
    assert_eq!(read_sections(&db, &long), [1]);
}
#[test]
fn position_keeps_its_share_when_the_encoding_changes() {
    let text = novel(40);
    let (_t, db) = database(&text);
    let st = TxtSettings {
        chapter_regex: CHAPTERS.into(),
        ..settings()
    };
    db.txt_prefs_set(ID, json!({"encoding":"windows-1252"}))
        .unwrap();
    let wrong = db.txt_prepare(ID, &st).unwrap();
    assert_eq!(wrong.encoding, TxtEncoding::Windows1252);
    assert_eq!(wrong.detected_encoding, TxtEncoding::Utf8);
    assert_eq!(
        db.txt_prefs(ID).unwrap().detected_encoding,
        Some(TxtEncoding::Utf8)
    );
    let half = wrong.total_chars / 2;
    db.position_save(ID, json!({"sectionIndex":0,"cfi":null,"charOffset":half,"globalCharOffset":half,"progress":0.5,"snippet":"äºŒ"}), true)
        .unwrap();
    db.txt_prefs_set(ID, json!({"encoding":"auto"})).unwrap();
    let right = db.txt_prepare(ID, &st).unwrap();
    assert!(right.total_chars < half);
    let position = db.position_get(ID).unwrap().unwrap();
    assert!(
        (position.progress - 0.5).abs() < 0.02,
        "{}",
        position.progress
    );
    assert!(novel(40).contains(position.snippet.split('。').next().unwrap()));
}
#[test]
fn trying_another_encoding_and_going_back_restores_every_place() {
    let text = novel(40);
    let (_t, db) = database(&text);
    let mut st = TxtSettings {
        chapter_regex: CHAPTERS.into(),
        ..settings()
    };
    let read_in = |encoding: &str, st: &TxtSettings| {
        db.txt_prefs_set(ID, json!({"encoding":encoding})).unwrap();
        db.txt_prepare(ID, st).unwrap()
    };
    let right = read_in("auto", &st);
    let (reading, marked) = ("第31天，记号31之7。", "第9天，记号9之59。");
    db.position_save(ID, place(&right, reading), true).unwrap();
    let title = Some("〈9〉 起点".to_string());
    db.bookmark_add(ID, place(&right, marked), title, Some(marked.into()))
        .unwrap();
    db.bookmark_add(ID, place(&right, reading), None, None)
        .unwrap();
    // The last page: progress 1, whatever its first line is.
    let mut end = place(&right, "第40天，记号40之58。");
    end["progress"] = json!(1.0);
    db.bookmark_add(ID, end, None, None).unwrap();
    let position = db.position_get(ID).unwrap().unwrap();
    let marks = db.bookmarks_list(ID).unwrap();

    let garbled = read_in("windows-1252", &st);
    let guess = db.position_get(ID).unwrap().unwrap();
    assert!((guess.progress - position.progress).abs() < 0.001);
    let guesses = db.bookmarks_list(ID).unwrap();
    assert_ne!(guesses[0].snippet, marks[0].snippet);
    assert!(
        guesses[2].locator.global_char_offset.unwrap() < garbled.total_chars,
        "the first line of the last page, not the end"
    );
    // The reader saves its place again as laid out now, a little before the guess.
    let mut resaved = serde_json::to_value(&guess).unwrap();
    resaved["charOffset"] = json!(guess.char_offset - 90);
    resaved["globalCharOffset"] = json!(guess.global_char_offset.unwrap() - 90);
    db.position_save(ID, resaved, true).unwrap();
    // Another wrong one, another way to split, and back.
    read_in("big5", &st);
    st.chapter_regex = settings().chapter_regex;
    read_in("big5", &st);
    st.chapter_regex = CHAPTERS.into();
    assert_eq!(read_in("auto", &st), right);
    let restored = db.position_get(ID).unwrap().unwrap();
    assert!((restored.progress - position.progress).abs() < 1e-15);
    assert_eq!(db.get(ID).unwrap().progress, restored.progress);
    shows(&right, &restored, reading);
    assert_eq!(restored.snippet, position.snippet);
    let mut back = db.bookmarks_list(ID).unwrap();
    for (mark, before) in back.iter_mut().zip(&marks) {
        // JSON can lose the last bit of a fraction.
        assert!((mark.progress - before.progress).abs() < 1e-15);
        mark.progress = before.progress;
        mark.locator.progress = before.locator.progress;
    }
    assert_eq!(back, marks);

    // Back with another split: the same text, in the new pages.
    read_in("windows-1252", &st);
    st.chapter_regex = settings().chapter_regex;
    let parts = read_in("auto", &st);
    shows(&parts, &db.position_get(ID).unwrap().unwrap(), reading);
    let first = &db.bookmarks_list(ID).unwrap()[0];
    shows(&parts, &first.locator, marked);
    assert_eq!(first.snippet.as_deref(), Some(marked));

    // Reading on in the other encoding counts. The old place does not come back.
    let garbled = read_in("windows-1252", &st);
    let far = garbled.total_chars / 10;
    db.position_save(ID, json!({"sectionIndex":0,"cfi":null,"charOffset":far,"globalCharOffset":far,"progress":0.1,"snippet":"x"}), true)
        .unwrap();
    read_in("auto", &st);
    let position = db.position_get(ID).unwrap().unwrap();
    assert!((position.progress - 0.1).abs() < 0.02);
    // The bookmarks are still where they were set.
    shows(&parts, &db.bookmarks_list(ID).unwrap()[0].locator, marked);
}
#[test]
fn a_page_name_that_is_not_a_plain_file_is_rebuilt() {
    let (_t, db) = database(&novel(3));
    let st = TxtSettings {
        chapter_regex: CHAPTERS.into(),
        ..settings()
    };
    let manifest = db.txt_prepare(ID, &st).unwrap();
    fs::remove_file(&manifest.sections[1].path).unwrap();
    fs::create_dir(&manifest.sections[1].path).unwrap();
    assert!(
        db.txt_prepare(ID, &st).is_err(),
        "never served from the cache"
    );
    fs::remove_dir(&manifest.sections[1].path).unwrap();
    assert_eq!(db.txt_prepare(ID, &st).unwrap(), manifest);
}
#[test]
fn a_page_that_lost_its_content_is_rebuilt() {
    let (_t, db) = database(&novel(3));
    let st = TxtSettings {
        chapter_regex: CHAPTERS.into(),
        ..settings()
    };
    let manifest = db.txt_prepare(ID, &st).unwrap();
    let path = &manifest.sections[1].path;
    let page = fs::read(path).unwrap();
    // What a power loss leaves behind: no data, zeros, or zeros after the first clusters.
    let mut partly = page.clone();
    partly[4096..].fill(0);
    for damaged in [vec![], vec![0; page.len()], partly, page[..4096].to_vec()] {
        fs::write(path, damaged).unwrap();
        assert_eq!(db.txt_prepare(ID, &st).unwrap(), manifest);
        assert!(fs::read(path).unwrap() == page);
    }
    // Pages that were whole long after they were written are not opened each time.
    let dir = std::path::Path::new(path).parent().unwrap();
    let checked = dir.join("checked");
    db.txt_prepare(ID, &st).unwrap();
    assert!(!checked.exists(), "too early to tell");
    let hour_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
    let file = fs::File::options()
        .write(true)
        .open(dir.join("manifest.json"));
    file.unwrap().set_modified(hour_ago).unwrap();
    fs::write(path, []).unwrap();
    db.txt_prepare(ID, &st).unwrap();
    assert!(!checked.exists(), "written again just now");
    let file = fs::File::options()
        .write(true)
        .open(dir.join("manifest.json"));
    file.unwrap().set_modified(hour_ago).unwrap();
    db.txt_prepare(ID, &st).unwrap();
    assert!(checked.exists());
    // A missing page is still noticed, and the new pages count as unchecked.
    fs::remove_file(path).unwrap();
    assert_eq!(db.txt_prepare(ID, &st).unwrap(), manifest);
    assert!(fs::read(path).unwrap() == page && !checked.exists());
}
#[test]
fn new_encodings_can_be_stored() {
    let (_t, db) = database("book");
    for encoding in ["euc-jp", "windows-1251", "koi8-r", "windows-1250"] {
        db.txt_prefs_set(ID, json!({"encoding":encoding})).unwrap();
        db.txt_prepare(ID, &settings()).unwrap();
        assert_eq!(
            serde_json::to_value(db.txt_prefs(ID).unwrap().encoding).unwrap(),
            encoding
        );
    }
}
#[test]
#[ignore = "performance benchmark; run with --ignored --nocapture"]
fn benchmark_reopen_3000_chapters() {
    let text: String = (1..=3000)
        .map(|i| format!("第{i}章 起点\n{NOVEL}"))
        .collect();
    let (_t, db) = database(&text);
    let st = settings();
    let start = std::time::Instant::now();
    let manifest = db.txt_prepare(ID, &st).unwrap();
    let cold = start.elapsed();
    assert_eq!(manifest.sections.len(), 3000);
    let start = std::time::Instant::now();
    assert_eq!(db.txt_prepare(ID, &st).unwrap(), manifest);
    println!("3000 chapters: first {cold:?}, again {:?}", start.elapsed());
}
fn utf16(text: &str, unit: fn(u16) -> [u8; 2]) -> Vec<u8> {
    text.encode_utf16().flat_map(unit).collect()
}
#[test]
fn utf16_of_any_script_without_a_mark_is_text() {
    for text in [
        "그는 오래된 집의 문을 열었다. 바람이 불었다.\n아무도 없었다.\n",
        "เขาเปิดประตูบ้านเก่า แล้วเดินเข้าไป\nไม่มีใครอยู่เลย\n",
        "فتح باب البيت القديم ودخل ببطء.\nلم يكن هناك أحد.\n",
        "他推开旧屋的门，慢慢走进去。\n里面 没有人。\n",
    ] {
        let text = text.repeat(400);
        for (unit, encoding) in [
            (u16::to_le_bytes as fn(u16) -> [u8; 2], TxtEncoding::Utf16Le),
            (u16::to_be_bytes, TxtEncoding::Utf16Be),
        ] {
            let bytes = utf16(&text, unit);
            assert!(bytes.contains(&0));
            assert_eq!(decode::detect(&bytes), Some(encoding), "{}", &text[..30]);
        }
    }
    // UTF-8 Chinese between many NULs is not UTF-16 Korean.
    let records = "他推开旧屋的门，慢慢走进去。\n\0\0\0\0".repeat(200);
    assert_eq!(decode::detect(records.as_bytes()), None);
}
