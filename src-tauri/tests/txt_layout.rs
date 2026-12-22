//! Decoding, splitting and paragraph rules on the kinds of text people really have.
use e_reader_lib::{
    contract::*,
    txt::{
        decode,
        language::language,
        paragraphs::{paragraphs, sample, shape},
        split::split,
    },
};
use serde_json::Value;

const ID: &str = "0123456789abcdef0123456789abcdef";
const XIYOUJI: &str = include_str!("../../tests/fixtures/xiyouji-ch1-5-utf8.txt");
const NOVEL: &str = "　　二愣子睁大着双眼，直直望着茅草和烂泥糊成的黑屋顶，身上盖着的旧棉被，已呈深黄色，看不出原来的本来面目。\n　　“二愣子，起床了！”\n　　在他身边紧挨着的另一人，是二哥韩铸，酣睡的十分香甜，从他身上不时传来轻重不一的阵阵打呼声。\n";
const GUTENBERG: &str = "It was the best of times, it was the worst of times, it was the age\nof wisdom, it was the age of foolishness, it was the epoch of belief,\nit was the epoch of incredulity.\n\nThere were a king with a large jaw and a queen with a plain face, on\nthe throne of England; there were a king with a large jaw and a queen\nwith a fair face, on the throne of France.\n";

fn pattern() -> String {
    let defaults: Value =
        serde_json::from_str(include_str!("../../contract/settings.defaults.json")).unwrap();
    defaults["txt"]["chapterRegex"].as_str().unwrap().into()
}
fn auto(bytes: &[u8]) -> (String, TxtEncoding) {
    decode::decode(bytes, TxtEncoding::Auto, ID).unwrap()
}
fn titles(text: &str) -> Vec<String> {
    split(text, &pattern(), 40, 10_000)
        .unwrap()
        .into_iter()
        .map(|s| s.title)
        .collect()
}
fn auto_paragraphs(text: &str) -> Vec<String> {
    paragraphs(text, TxtParagraphMode::Auto)
        .into_iter()
        .filter(|p| !p.is_empty())
        .collect()
}
/// Fixed-column wrapping, as old Chinese text sites did it.
fn wrap(paragraph: &str, columns: usize) -> String {
    let chars: Vec<char> = paragraph.chars().collect();
    chars
        .chunks(columns)
        .map(|c| c.iter().collect::<String>() + "\n")
        .collect()
}

#[test]
fn a_few_damaged_bytes_do_not_turn_utf8_into_another_encoding() {
    let book = NOVEL.repeat(600);
    let mut bad = book.clone().into_bytes();
    bad.insert(NOVEL.len(), 0xff);
    let (text, encoding) = auto(&bad);
    assert_eq!(encoding, TxtEncoding::Utf8);
    assert_eq!(text.matches('\u{fffd}').count(), 1);
    let cut = &book.as_bytes()[..12_100];
    assert!(std::str::from_utf8(cut).is_err());
    let (text, encoding) = auto(cut);
    assert_eq!(encoding, TxtEncoding::Utf8);
    assert!(text.starts_with("　　二愣子") && text.ends_with('\u{fffd}'));
    let mut quotes = "“I see,” said the Hatter. It was five o’clock.\n"
        .repeat(30)
        .into_bytes();
    quotes.push(0xff);
    assert_eq!(auto(&quotes).1, TxtEncoding::Utf8);
    // A line another program added in its own encoding.
    let mut mixed = book.into_bytes();
    mixed.extend(encoding_rs::GB18030.encode("本书由网友整理上传\n").0.iter());
    let (text, encoding) = auto(&mixed);
    assert_eq!(encoding, TxtEncoding::Utf8);
    assert!(text.contains("轻重不一"));
}
#[test]
fn legacy_chinese_is_still_recognised_when_damaged() {
    for (encoding, text) in [
        (TxtEncoding::Gb18030, NOVEL.repeat(300)),
        (TxtEncoding::Big5, XIYOUJI.replace('﹔', "，")),
    ] {
        let bytes = decode::encoding(encoding).encode(&text).0.into_owned();
        assert_eq!(auto(&bytes[..12_101]).1, encoding);
        let mut bad = bytes;
        bad.insert(301, 0xff);
        assert_eq!(auto(&bad).1, encoding);
    }
}
#[test]
fn stray_nul_bytes_are_tolerated_and_keep_offsets() {
    let book = NOVEL.repeat(20);
    for encoding in [TxtEncoding::Utf8, TxtEncoding::Gb18030] {
        let mut bytes = decode::encoding(encoding).encode(&book).0.into_owned();
        bytes.insert(0, 0);
        let (text, found) = auto(&bytes);
        assert_eq!(found, encoding);
        assert_eq!(text, format!(" {book}"));
    }
    // A download that was cut off, in a file of the full size.
    let mut padded = book.clone().into_bytes();
    padded.extend([0; 4000]);
    assert_eq!(auto(&padded).0.trim_end(), book.trim_end());
    let noise: Vec<u8> = (0..20_000u32).map(|i| ((i * i) >> 5) as u8).collect();
    for binary in [&noise[..], b"PK\x03\x04\0\0\0\x08\0\0\0", b"\0\0\0\0"] {
        assert!(decode::decode(binary, TxtEncoding::Auto, ID).is_err());
    }
}
#[test]
fn utf16_without_a_byte_order_mark() {
    for text in [NOVEL.repeat(3), GUTENBERG.into()] {
        let units: Vec<u16> = text.encode_utf16().collect();
        let le: Vec<u8> = units.iter().flat_map(|u| u.to_le_bytes()).collect();
        let be: Vec<u8> = units.iter().flat_map(|u| u.to_be_bytes()).collect();
        assert_eq!(auto(&le), (text.clone(), TxtEncoding::Utf16Le));
        assert_eq!(auto(&be), (text, TxtEncoding::Utf16Be));
    }
}
#[test]
fn cyrillic_central_european_and_euc_jp() {
    for (encoding, text) in [
        (
            TxtEncoding::Windows1251,
            "Глава первая. Все счастливые семьи похожи друг на друга, каждая несчастливая семья несчастлива по-своему.\n",
        ),
        (
            TxtEncoding::Koi8R,
            "Глава первая. Все счастливые семьи похожи друг на друга, каждая несчастливая семья несчастлива по-своему.\n",
        ),
        (
            TxtEncoding::Windows1250,
            "Przyszła wiosna. Źdźbła trawy zieleniły się, a żaby śpiewały nad wodą, gdzie książę już czekał.\n",
        ),
        (
            TxtEncoding::EucJp,
            "吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。\n",
        ),
    ] {
        let text = text.repeat(20);
        let (bytes, _, lossy) = decode::encoding(encoding).encode(&text);
        assert!(!lossy);
        assert_eq!(auto(&bytes), (text, encoding));
    }
}

#[test]
fn default_pattern_knows_the_common_headings() {
    let found = |line: &str| {
        titles(&format!("第1章 a\nx\n{line}\ny\n第9章 z\nx")).contains(&line.to_string())
    };
    for heading in [
        "第一章 初遇",
        "第一章初遇",
        "第1章重生",
        "第一回风雪",
        "第一章（上）",
        "第三章《风起》",
        "第十二话 相遇",
        "第一幕",
        "正文 第一章 开始",
        "☆、第5章 你好",
        "【第一章】",
        "终章 归来",
        "最终章",
        "大结局（下）",
        "第９章决战！",
        "卷一风起",
        "第一卷 风云",
        "番外",
        "番外一 重逢",
        "番外：他们",
        "序",
        "後記",
        "Chapter One",
        "Chapter Twenty-One",
        "Chapter 12 the gate",
        "CHAPTER I. Down the Rabbit-Hole",
        "PART I",
        "Part II. The Return",
        "Prologue",
        "PROLOGUE",
        "Epilogue",
        "第三回四海千山皆拱伏，九幽十類盡除名",
        "第八章你是谁？",
        "第八章听雨",
        "第九章他说“好”",
    ] {
        assert!(found(heading), "missed {heading}");
    }
    for prose in [
        "番外的故事他没有说完，转身离开了。",
        "卷一百里外有人。",
        "第一章的内容很长",
        "第二章写完了，他松了口气。",
        "第三节课",
        "第一部分是说明",
        "第三回合，他被击倒",
        "后记得给我打电话",
        "Part I played in it",
        "Book One of the series",
        "第一回见到他，他就笑了！",
        "第一回听说这种事！",
        "第一回他来的时候，我没在？",
        "第一章我已经看完了，你呢？",
        "第一章我已经看完了，你呢？”",
        "第二回去的时候下着雨",
        "第三话说得不错",
    ] {
        assert!(!found(prose), "wrongly took {prose}");
    }
}
#[test]
fn contents_list_folds_into_the_preface() {
    let names = ["初遇", "风起", "夜雨", "旧事", "归途"];
    let heading = |i: usize| format!("第{}章 {}", i + 1, names[i]);
    let list: String = (0..5).map(|i| heading(i) + "\n").collect();
    let body: String = (0..5)
        .map(|i| format!("{}\n\n{NOVEL}\n", heading(i)))
        .collect();
    for text in [
        format!("书名\n目录\n{list}\n{body}"),
        format!("书名\n目录\n{list}\n内容简介：山村少年。\n\n{body}"),
        format!("书名\n目录\n{}\n{body}", list.replace('\n', "……12\n")),
    ] {
        let sections = split(&text, &pattern(), 40, 10_000).unwrap();
        let found: Vec<_> = sections.iter().map(|s| s.title.as_str()).collect();
        assert_eq!(found[0], "Preface");
        assert_eq!(found[1..], (0..5).map(heading).collect::<Vec<_>>());
        assert_eq!(sections.last().unwrap().end, text.len());
    }
    // Gutenberg lists "CHAPTER I. Title" and prints the title on a line of its own.
    let text = format!(
        "ALICE\n\nCHAPTER I.     Down the Rabbit-Hole\nCHAPTER II.    The Pool of Tears\nCHAPTER III.   A Caucus-Race\n\nCHAPTER I.\nDown the Rabbit-Hole\n\n{GUTENBERG}\nCHAPTER II.\nThe Pool of Tears\n\n{GUTENBERG}\nCHAPTER III.\nA Caucus-Race\n\n{GUTENBERG}"
    );
    assert_eq!(
        titles(&text),
        ["Preface", "CHAPTER I.", "CHAPTER II.", "CHAPTER III."]
    );
    // Chapters that really are empty stay.
    let text = "第1章 a\n第2章 b\n第3章 c\n第4章 d\n正文";
    assert_eq!(titles(text).len(), 4);
}
#[test]
fn short_chapters_of_several_volumes_are_not_a_contents_list() {
    let long = NOVEL.replace('\n', "").repeat(6) + "\n";
    let prose = GUTENBERG.replace('\n', " ").repeat(4) + "\n";
    for lines in 1..=4 {
        let mut chinese = String::new();
        let mut english = String::new();
        for volume in ["一", "二", "三"] {
            chinese += &format!("第{volume}卷\n");
            for chapter in ["一", "二", "三", "四", "五"] {
                chinese += &format!("第{chapter}章\n{}", long.repeat(lines));
            }
        }
        for part in ["ONE", "TWO"] {
            english += &format!("PART {part}\n\n");
            for chapter in 1..=3 {
                english += &format!("Chapter {chapter}\n\n{}\n", prose.repeat(lines));
            }
        }
        assert_eq!(titles(&chinese).len(), 18, "{lines} lines");
        assert_eq!(titles(&english).len(), 8, "{lines} lines");
        assert_eq!(titles(&english)[1], "Chapter 1");
    }
}
#[test]
fn a_folded_contents_list_keeps_its_lines() {
    let names = [
        "宴桃園豪傑三結義，斬黃巾英雄首立功",
        "張翼德怒鞭督郵，何國舅謀誅宦豎",
        "議溫明董卓叱丁原，饋金珠李肅說呂布",
        "廢漢帝陳留踐位，謀董賊孟德獻刀",
        "發矯詔諸鎮應曹公，破關兵三英戰呂布",
        "焚金闕董卓行兇，匿玉璽孫堅背約",
    ];
    let heading = |i: usize| format!("第{}回：{}\n", i + 1, names[i % 6]);
    let list: String = (0..30).map(heading).collect();
    let long =
        "話說天下大勢，分久必合，合久必分，這一段說的是戰國以後歷代興亡的故事，讀來令人感歎不已";
    let line = NOVEL.replace('\n', "") + "\n";
    let wrapped: String = NOVEL.lines().map(|l| wrap(l, 20)).collect();
    for body in [line.repeat(8), wrapped.repeat(8)] {
        let chapters: String = (0..30).map(|i| heading(i) + &body).collect();
        let text = format!("三國演義\n目錄\n{list}{long}\n{chapters}");
        let sections = split(&text, &pattern(), 40, 10_000).unwrap();
        assert_eq!(sections.len(), 31);
        let shape = shape(&text);
        let preface: Vec<_> = sections[0]
            .paragraphs(&text, TxtParagraphMode::Auto, shape)
            .into_iter()
            .filter(|p| !p.is_empty())
            .collect();
        let mut expected = vec!["三國演義".to_string(), "目錄".into()];
        expected.extend(list.lines().map(String::from));
        expected.push(long.into());
        assert_eq!(preface, expected);
    }
}
#[test]
#[ignore = "performance benchmark; run with --release --ignored --nocapture"]
fn benchmark_split_10000_chapters() {
    let list: String = (1..=10_000).map(|i| format!("第{i}章 起点{i}\n")).collect();
    let body: String = (1..=10_000)
        .map(|i| format!("第{i}章 起点{i}\n{NOVEL}"))
        .collect();
    for text in [body.clone(), format!("书名\n目录\n{list}\n{body}")] {
        let start = std::time::Instant::now();
        let sections = split(&text, &pattern(), 40, 10_000).unwrap();
        println!("{} sections: {:?}", sections.len(), start.elapsed());
        assert!(sections.len() >= 10_000);
    }
}
#[test]
fn heading_printed_twice_is_one_chapter() {
    let text = format!("第1章\n\n第1章 初遇\n{NOVEL}第2章 风起\n第2章 风起\n{NOVEL}");
    assert_eq!(titles(&text), ["第1章 初遇", "第2章 风起"]);
}
#[test]
fn text_without_headings_is_cut_between_paragraphs() {
    let wrapped: String = NOVEL
        .lines()
        .map(|l| wrap(l, 20))
        .collect::<String>()
        .repeat(300);
    let crlf = NOVEL.repeat(300).replace("　　", "").replace('\n', "\r\n");
    for (text, starts) in [
        (NOVEL.repeat(300), "　　"),
        (wrapped, "　　"),
        (
            GUTENBERG.replace("France.\n", "France.\n\n").repeat(100),
            "It|There",
        ),
        (crlf, "二愣子|“|在他身边"),
    ] {
        let parts = split(&text, &pattern(), 40, 10_000).unwrap();
        assert!(parts.len() > 2);
        for part in &parts {
            let page = text[part.start..part.end].trim_start_matches('\n');
            assert!(
                starts.split('|').any(|s| page.starts_with(s)),
                "{:?}",
                &page[..60]
            );
            assert!(part.chars < 16_000, "{}", part.chars);
        }
        assert_eq!(parts.last().unwrap().end, text.len());
    }
    // One endless line is still cut, at the end of a sentence.
    let line = NOVEL.replace('\n', "").repeat(300);
    let parts = split(&line, &pattern(), 40, 10_000).unwrap();
    assert!(parts.len() > 2);
    assert!(
        parts
            .iter()
            .all(|p| p.chars <= 20_001 && line[p.start..p.end].ends_with(['。', '！', '”']))
    );
}
#[test]
fn an_endless_chapter_continues_in_further_sections() {
    let text = format!("第1章 a\n短\n第2章 b\n{}", NOVEL.repeat(4000));
    let sections = split(&text, &pattern(), 40, 10_000).unwrap();
    assert!(sections.len() > 5);
    assert!(sections.iter().all(|s| s.chars <= 100_000));
    assert!(!sections[1].continued);
    assert!(
        sections[2..]
            .iter()
            .all(|s| s.continued && s.title == "第2章 b")
    );
    let mut at = 0;
    for s in &sections {
        assert_eq!((s.start_char, &text[s.start..s.start]), (at, ""));
        at += s.chars;
    }
    assert_eq!(at, text.encode_utf16().count() as u64);
}

#[test]
fn wrapped_chinese_with_indents_keeps_its_paragraphs() {
    let paragraphs: Vec<&str> = NOVEL.lines().collect();
    let text: String = paragraphs
        .iter()
        .cycle()
        .take(12)
        .map(|p| wrap(p, 20))
        .collect();
    let found = auto_paragraphs(&text);
    assert_eq!(found.len(), 12);
    assert_eq!(found[0], paragraphs[0].trim_start_matches('　'));
    // One line per paragraph is not wrapped text.
    assert_eq!(auto_paragraphs(&NOVEL.repeat(4)).len(), 12);
}
#[test]
fn wrapped_text_without_indents_or_blank_lines_ends_paragraphs_at_short_lines() {
    let text: String = NOVEL
        .replace('　', "")
        .lines()
        .map(|p| wrap(p, 20))
        .collect::<String>()
        .repeat(4);
    assert_eq!(auto_paragraphs(&text).len(), 12);
}
#[test]
fn wrapped_english_with_indents_or_blank_lines() {
    let blank = auto_paragraphs(GUTENBERG);
    assert_eq!(blank.len(), 2);
    assert!(blank[0].contains("the age of wisdom"));
    let indented = format!("    {}", GUTENBERG.replace("\n\n", "\n    ")).repeat(2);
    assert_eq!(auto_paragraphs(&indented), [blank.clone(), blank].concat());
    let hyphen = "The boy came down the stairs very slowly, wearing a well-\nknown hat, and he looked round the crowded little room--\nwithout a word--at everyone who was in it.\n";
    assert_eq!(auto_paragraphs(hyphen)[0].matches("well-known").count(), 1);
}
#[test]
fn verse_keeps_its_lines() {
    let start = XIYOUJI.find("詩曰").unwrap();
    let found = auto_paragraphs(&XIYOUJI[start..start + 9000]);
    assert_eq!(found[0], "詩曰：");
    assert_eq!(found[1], "混沌未分天地亂，茫茫渺渺無人見。");
    assert!(
        found[5].starts_with("蓋聞天地之數，有十二萬九千六百歲為一元。")
            && found[5].contains("乃子、丑、寅、卯")
    );
    let sonnet = "Shall I compare thee to a summer's day?\nThou art more lovely and more temperate:\nRough winds do shake the darling buds of May,\nAnd summer's lease hath all too short a date;\nSometime too hot the eye of heaven shines,\nAnd often is his gold complexion dimm'd;\nAnd every fair from fair sometime declines,\nBy chance or nature's changing course untrimm'd;\n";
    assert_eq!(auto_paragraphs(sonnet).len(), 8);
    let quoted = format!(
        "{GUTENBERG}\n     \"MY DEAR SIR,--The disagreement subsisting between yourself\n     and my late honoured father always gave me much uneasiness, and\n     I have often wished to heal the breach.\n\nHe sang:\n\n  Twinkle, twinkle, little bat!\n  How I wonder what you're at!\n\n{GUTENBERG}"
    );
    let found = auto_paragraphs(&quoted);
    assert_eq!(found.len(), 2 + 1 + 1 + 2 + 2);
    assert!(found[2].ends_with("much uneasiness, and I have often wished to heal the breach."));
}
#[test]
fn chinese_quotes_join_without_a_space() {
    let text = "他慢慢地走到窗前，望着外面的大雪，忽然转过身来对着众人说道，\n“你们都回去吧，今天不会再有什么人来了，明天一早我们再商量，”\n众人听了这话都不肯动，只是互相望着，谁也没有先开口的意思，\n过了很久。";
    assert_eq!(auto_paragraphs(text), [text.replace('\n', "")]);
}

#[test]
fn language_by_script() {
    for (text, expected) in [
        ("吾輩は猫である。名前はまだ無い。", "ja"),
        ("한국어로 쓴 이야기입니다. 漢字", "ko"),
        ("Все счастливые семьи похожи друг на друга, но мы", "ru"),
        ("Όλες οι ευτυχισμένες οικογένειες", "und"),
        ("這是一本書", "zh-Hant"),
        ("这是一本书 by Smith", "zh-Hans"),
        (
            "Mr. Smith met Wang (王小明) in the spring of that year.",
            "en",
        ),
        ("Tous les bonheurs se ressemblent à peu près", "en"),
        ("", "en"),
    ] {
        assert_eq!(language(text), expected, "{text}");
    }
}
#[test]
fn a_sample_of_a_large_text_says_the_same() {
    let wrapped: String = NOVEL.lines().map(|l| wrap(l, 20)).collect();
    for text in [
        wrapped.repeat(5000),
        NOVEL.repeat(5000),
        GUTENBERG.repeat(5000),
    ] {
        let part = sample(&text);
        assert!(part.len() < text.len() * 3 / 4);
        assert_eq!(shape(&part), shape(&text));
        assert_eq!(language(&part), language(&text));
    }
}
